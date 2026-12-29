"""ML Inference & Explainability service for Road Safety France."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sqlalchemy import text

from backend.db import get_engine

ROOT_DIR = Path(__file__).resolve().parent.parent
ARTIFACTS_DIR = ROOT_DIR / "ml" / "artifacts"

_occ_model = None
_sev_model = None
_rates = None
_metadata = None


def load_ml_artifacts() -> tuple[Any, Any, dict[str, Any], dict[str, Any]]:
    global _occ_model, _sev_model, _rates, _metadata
    if _occ_model is None:
        _occ_model = joblib.load(ARTIFACTS_DIR / "occurrence_model.joblib")
        _sev_model = joblib.load(ARTIFACTS_DIR / "severity_model.joblib")
        _rates = joblib.load(ARTIFACTS_DIR / "exposure_rates.joblib")
        with open(ARTIFACTS_DIR / "ml_metadata.json", encoding="utf-8") as f:
            _metadata = json.load(f)
    return _occ_model, _sev_model, _rates, _metadata


def get_ml_metadata() -> dict[str, Any]:
    _, _, _, meta = load_ml_artifacts()
    return meta


def _build_occ_row(dep_code: str, heure: int, jour_semaine: int, mois: int, rates: dict[str, Any]) -> dict[str, Any]:
    g = rates["global_rate"]
    dep_base = rates["dep_rate_map"].get(dep_code, g)
    dep_hr = rates["dep_hour_map"].get((dep_code, heure), dep_base)
    dep_wd = rates["dep_wd_map"].get((dep_code, jour_semaine), dep_base)
    return {
        "heure": heure,
        "jour_semaine": jour_semaine,
        "mois": mois,
        "heure_sin": float(np.sin(2 * np.pi * heure / 24.0)),
        "heure_cos": float(np.cos(2 * np.pi * heure / 24.0)),
        "mois_sin": float(np.sin(2 * np.pi * mois / 12.0)),
        "mois_cos": float(np.cos(2 * np.pi * mois / 12.0)),
        "is_weekend": int(jour_semaine >= 5),
        "is_rush_hour": int(heure in (7, 8, 9, 16, 17, 18, 19)),
        "is_night": int(heure in (22, 23, 0, 1, 2, 3, 4, 5)),
        "dep_base_rate": dep_base,
        "dep_hour_rate": dep_hr,
        "dep_weekday_rate": dep_wd,
    }


def predict_risk(
    dep_code: str,
    heure: int,
    jour_semaine: int,
    mois: int,
    lum: int = 1,
    atm: int = 1,
    catr: int = 3,
    agg: int = 2,
    int_type: int = 1,
    vma: float = 50.0,
    log_to_db: bool = True,
) -> dict[str, Any]:
    occ_model, sev_model, rates, meta = load_ml_artifacts()
    occ_features = meta["occurrence"]["features"]
    sev_features = meta["severity"]["features"]

    # 1. Occurrence probability for target (dep_code, heure, jour_semaine, mois)
    row = _build_occ_row(dep_code, heure, jour_semaine, mois, rates)
    X_occ = pd.DataFrame([row])[occ_features]
    occ_prob = float(occ_model.predict_proba(X_occ)[0, 1])

    # Baseline national slot probability
    national_avg_prob = float(meta["methodology"]["positive_slot_rate"])
    relative_risk_index = round(occ_prob / max(national_avg_prob, 1e-6), 2)

    # 2. 24-hour curve for this department/weekday/month
    rows_24h = [_build_occ_row(dep_code, h, jour_semaine, mois, rates) for h in range(24)]
    probs_24h = occ_model.predict_proba(pd.DataFrame(rows_24h)[occ_features])[:, 1]
    hourly_curve = [
        {
            "heure": h,
            "label": f"{h:02d}:00",
            "occurrence_probability": round(float(p), 4),
            "relative_risk_index": round(float(p) / max(national_avg_prob, 1e-6), 2),
        }
        for h, p in enumerate(probs_24h)
    ]

    # 3. Conditional severity probability P(Fatal or Hospitalized | Accident)
    sev_row = {
        "heure": heure,
        "jour_semaine": jour_semaine,
        "mois": mois,
        "vma": vma,
        "dep_code": dep_code,
        "lum": lum,
        "atm": atm,
        "catr": catr,
        "agg": agg,
        "int_type": int_type,
    }
    X_sev = pd.DataFrame([sev_row])[sev_features]
    sev_prob = float(sev_model.predict_proba(X_sev)[0, 1])

    # 4. Marginal / sensitivity explanation for occurrence & severity drivers
    # Compute delta vs national baseline inputs (neutral hour=12, weekday=2, national dep rate)
    neutral_occ = _build_occ_row("__NATIONAL__", 12, 2, 6, rates)
    explanations = []
    checks = [
        ("Department baseline activity", {"dep_base_rate": neutral_occ["dep_base_rate"], "dep_hour_rate": neutral_occ["dep_hour_rate"], "dep_weekday_rate": neutral_occ["dep_weekday_rate"]}),
        ("Selected hour & rush/night profile", {"heure": 12, "heure_sin": neutral_occ["heure_sin"], "heure_cos": neutral_occ["heure_cos"], "is_rush_hour": 0, "is_night": 0, "dep_hour_rate": row["dep_base_rate"]}),
        ("Day of week (weekday vs weekend)", {"jour_semaine": 2, "is_weekend": 0, "dep_weekday_rate": row["dep_base_rate"]}),
        ("Seasonality (month)", {"mois": 6, "mois_sin": neutral_occ["mois_sin"], "mois_cos": neutral_occ["mois_cos"]}),
    ]
    for label, overrides in checks:
        cf = dict(row)
        cf.update(overrides)
        cf_prob = float(occ_model.predict_proba(pd.DataFrame([cf])[occ_features])[0, 1])
        explanations.append({
            "factor": label,
            "impact": round(occ_prob - cf_prob, 4),
            "direction": "increases_risk" if (occ_prob - cf_prob) >= 0 else "decreases_risk",
        })

    # Severity drivers
    sev_neutral = {"heure": 12, "jour_semaine": 2, "mois": 6, "vma": 50.0, "dep_code": "75", "lum": 1, "atm": 1, "catr": 4, "agg": 2, "int_type": 1}
    sev_explanations = []
    for label, col in [
        ("Speed limit (VMA)", "vma"),
        ("Road category", "catr"),
        ("Built-up area (agg)", "agg"),
        ("Lighting condition", "lum"),
        ("Weather condition", "atm"),
        ("Department", "dep_code"),
    ]:
        cf = dict(sev_row)
        cf[col] = sev_neutral[col]
        cf_p = float(sev_model.predict_proba(pd.DataFrame([cf])[sev_features])[0, 1])
        sev_explanations.append({
            "factor": label,
            "impact": round(sev_prob - cf_p, 4),
            "direction": "increases_severity" if (sev_prob - cf_p) >= 0 else "decreases_severity",
        })

    if occ_prob >= 0.25 or relative_risk_index >= 3.5:
        risk_tier = "Very High"
    elif occ_prob >= 0.12 or relative_risk_index >= 1.8:
        risk_tier = "High"
    elif occ_prob >= 0.05 or relative_risk_index >= 0.9:
        risk_tier = "Moderate"
    else:
        risk_tier = "Low"

    result = {
        "input": {
            "dep_code": dep_code,
            "heure": heure,
            "jour_semaine": jour_semaine,
            "mois": mois,
            "lum": lum,
            "atm": atm,
            "catr": catr,
            "agg": agg,
            "int_type": int_type,
            "vma": vma,
        },
        "occurrence_model": meta["occurrence"]["selected_model"],
        "severity_model": meta["severity"]["selected_model"],
        "occurrence_probability": round(occ_prob, 4),
        "national_slot_baseline": round(national_avg_prob, 4),
        "relative_risk_index": relative_risk_index,
        "risk_tier": risk_tier,
        "conditional_severity_probability": round(sev_prob, 4),
        "national_severity_baseline": meta["methodology"]["severity_positive_rate"],
        "hourly_curve": hourly_curve,
        "occurrence_drivers": sorted(explanations, key=lambda x: -abs(x["impact"])),
        "severity_drivers": sorted(sev_explanations, key=lambda x: -abs(x["impact"])),
    }

    if log_to_db:
        try:
            eng = get_engine()
            with eng.begin() as conn:
                conn.execute(
                    text(
                        """
                        INSERT INTO prediction_results
                            (created_at, dep_code, heure, jour_semaine, mois, model_name, predicted_risk, predicted_class, explanation_json)
                        VALUES (:created_at, :dep_code, :heure, :jour_semaine, :mois, :model_name, :predicted_risk, :predicted_class, :explanation_json)
                        """
                    ),
                    {
                        "created_at": datetime.now(timezone.utc).isoformat(),
                        "dep_code": dep_code,
                        "heure": heure,
                        "jour_semaine": jour_semaine,
                        "mois": mois,
                        "model_name": meta["occurrence"]["selected_model"],
                        "predicted_risk": round(occ_prob, 4),
                        "predicted_class": risk_tier,
                        "explanation_json": json.dumps(
                            {
                                "relative_risk_index": relative_risk_index,
                                "conditional_severity_probability": round(sev_prob, 4),
                                "drivers": result["occurrence_drivers"],
                            },
                            ensure_ascii=False,
                        ),
                    },
                )
        except Exception:
            pass

    return result
