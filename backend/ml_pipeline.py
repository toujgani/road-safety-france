"""
Predictive Intelligence ML Pipeline for Road Safety France.

Implements two complementary, leakage-free predictive models on `base_final_clean.sqlite`:
1. Exposure-Based Accident Occurrence Model:
   Constructs the full spatio-temporal exposure grid (all 366 days x 24 hours x 107 departments
   = 939,888 slots in 2024) so negative (zero-accident) slots are explicitly represented.
   Uses a chronological train/test split (Jan-Sep 2024 train, Oct-Dec 2024 test) with out-of-fold /
   train-only target encoding (no leakage) and benchmarks:
   - Logistic Regression
   - Random Forest
   - HistGradientBoosting (Gradient Boosting)
2. Conditional Severity Risk Model:
   Given an accident occurs under road/lighting/weather/speed/time/department conditions,
   predicts P(Severe or Fatal outcome: max_grav in {2, 3}), benchmarking the same 3 families.

Saves trained pipelines, benchmark metrics, and feature importances with joblib in `ml/artifacts/`.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, log_loss, roc_auc_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / "base_final_clean.sqlite"
ARTIFACTS_DIR = ROOT_DIR / "ml" / "artifacts"


def _build_exposure_frame(acc_df: pd.DataFrame) -> pd.DataFrame:
    """Create complete (dep_code, date, heure) exposure grid for 2024."""
    dates = pd.date_range(acc_df["date"].min(), acc_df["date"].max(), freq="D")
    deps = sorted(acc_df["dep_code"].unique().tolist())
    hours = list(range(24))

    idx = pd.MultiIndex.from_product(
        [deps, dates.strftime("%Y-%m-%d"), hours],
        names=["dep_code", "date", "heure"],
    )
    grid = pd.DataFrame(index=idx).reset_index()

    dt = pd.to_datetime(grid["date"])
    grid["mois"] = dt.dt.month.astype(int)
    grid["jour_semaine"] = dt.dt.day_of_week.astype(int)

    # Aggregate observed accidents per (dep_code, date, heure)
    obs = (
        acc_df.groupby(["dep_code", "date", "heure"])
        .agg(accident_count=("num_acc", "count"))
        .reset_index()
    )
    grid = grid.merge(obs, on=["dep_code", "date", "heure"], how="left")
    grid["accident_count"] = grid["accident_count"].fillna(0).astype(int)
    grid["y_occurred"] = (grid["accident_count"] > 0).astype(int)

    # Cyclic & calendar features known prior to the hour slot
    grid["heure_sin"] = np.sin(2 * np.pi * grid["heure"] / 24.0)
    grid["heure_cos"] = np.cos(2 * np.pi * grid["heure"] / 24.0)
    grid["mois_sin"] = np.sin(2 * np.pi * grid["mois"] / 12.0)
    grid["mois_cos"] = np.cos(2 * np.pi * grid["mois"] / 12.0)
    grid["is_weekend"] = (grid["jour_semaine"] >= 5).astype(int)
    grid["is_rush_hour"] = grid["heure"].isin([7, 8, 9, 16, 17, 18, 19]).astype(int)
    grid["is_night"] = grid["heure"].isin([22, 23, 0, 1, 2, 3, 4, 5]).astype(int)
    return grid


def _compute_train_rates(train_grid: pd.DataFrame) -> dict[str, Any]:
    """Compute smoothed department-hour-weekday historical baseline rates strictly from training data."""
    global_rate = float(train_grid["y_occurred"].mean())

    dep_stats = train_grid.groupby("dep_code")["y_occurred"].agg(["mean", "count"]).reset_index()
    dep_rate_map = {r["dep_code"]: float(r["mean"]) for _, r in dep_stats.iterrows()}

    # Smoothed (dep, heure) rate with Bayesian shrinkage m=20 toward dep_base_rate
    dh = train_grid.groupby(["dep_code", "heure"])["y_occurred"].agg(["sum", "count"]).reset_index()
    dh["smoothed"] = (dh["sum"] + 20.0 * dh["dep_code"].map(dep_rate_map)) / (dh["count"] + 20.0)
    dep_hour_map = {(r["dep_code"], int(r["heure"])): float(r["smoothed"]) for _, r in dh.iterrows()}

    # Smoothed (dep, jour_semaine) rate with shrinkage m=20
    dw = train_grid.groupby(["dep_code", "jour_semaine"])["y_occurred"].agg(["sum", "count"]).reset_index()
    dw["smoothed"] = (dw["sum"] + 20.0 * dw["dep_code"].map(dep_rate_map)) / (dw["count"] + 20.0)
    dep_wd_map = {(r["dep_code"], int(r["jour_semaine"])): float(r["smoothed"]) for _, r in dw.iterrows()}

    # Mean accident count when an accident occurs (for expected frequency scaling)
    pos = train_grid[train_grid["accident_count"] > 0]
    dep_mean_cnt = pos.groupby("dep_code")["accident_count"].mean().to_dict()

    return {
        "global_rate": global_rate,
        "dep_rate_map": dep_rate_map,
        "dep_hour_map": dep_hour_map,
        "dep_wd_map": dep_wd_map,
        "dep_mean_cnt": {k: float(v) for k, v in dep_mean_cnt.items()},
    }


def _attach_rates(df: pd.DataFrame, rates: dict[str, Any]) -> pd.DataFrame:
    out = df.copy()
    g = rates["global_rate"]
    out["dep_base_rate"] = out["dep_code"].map(rates["dep_rate_map"]).fillna(g)
    out["dep_hour_rate"] = [
        rates["dep_hour_map"].get((d, int(h)), rates["dep_rate_map"].get(d, g))
        for d, h in zip(out["dep_code"], out["heure"])
    ]
    out["dep_weekday_rate"] = [
        rates["dep_wd_map"].get((d, int(w)), rates["dep_rate_map"].get(d, g))
        for d, w in zip(out["dep_code"], out["jour_semaine"])
    ]
    return out


def _eval_binary(y_true: np.ndarray, y_prob: np.ndarray) -> dict[str, float]:
    y_prob_c = np.clip(y_prob, 1e-6, 1 - 1e-6)
    return {
        "roc_auc": round(float(roc_auc_score(y_true, y_prob_c)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob_c)), 4),
        "brier_score": round(float(brier_score_loss(y_true, y_prob_c)), 4),
        "log_loss": round(float(log_loss(y_true, y_prob_c)), 4),
    }


def train_models(db_path: Path = DB_PATH) -> dict[str, Any]:
    """Train & benchmark occurrence and severity models, saving artifacts to disk."""
    if not db_path.exists():
        raise FileNotFoundError(f"Database not found: {db_path}")

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    acc_df = pd.read_sql_query(
        """
        SELECT num_acc, date, mois, jour_semaine, heure, dep_code,
               lum, atm, catr, agg, int_type, vma, max_grav
        FROM accidents
        """,
        conn,
    )
    conn.close()

    # ============================================================
    # PART 1: EXPOSURE-BASED OCCURRENCE MODEL
    # ============================================================
    grid = _build_exposure_frame(acc_df)
    train_mask = grid["mois"] <= 9
    test_mask = grid["mois"] >= 10

    train_raw = grid[train_mask].copy()
    test_raw = grid[test_mask].copy()

    train_rates = _compute_train_rates(train_raw)
    train_df = _attach_rates(train_raw, train_rates)
    test_df = _attach_rates(test_raw, train_rates)

    occ_features = [
        "heure", "jour_semaine", "mois",
        "heure_sin", "heure_cos", "mois_sin", "mois_cos",
        "is_weekend", "is_rush_hour", "is_night",
        "dep_base_rate", "dep_hour_rate", "dep_weekday_rate",
    ]
    X_train_occ = train_df[occ_features]
    y_train_occ = train_df["y_occurred"].values
    X_test_occ = test_df[occ_features]
    y_test_occ = test_df["y_occurred"].values

    occ_models = {
        "Logistic Regression": Pipeline([
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(max_iter=500, C=1.0, random_state=42)),
        ]),
        "Random Forest": RandomForestClassifier(
            n_estimators=80, max_depth=10, min_samples_leaf=40, n_jobs=-1, random_state=42
        ),
        "Gradient Boosting": HistGradientBoostingClassifier(
            max_iter=150, max_depth=6, learning_rate=0.06, min_samples_leaf=50, random_state=42
        ),
    }

    occ_benchmarks: list[dict[str, Any]] = []
    trained_occ: dict[str, Any] = {}
    for name, model in occ_models.items():
        # Subsample negatives only for Random Forest speed if needed while keeping true prior via class_weight or full fit
        if name == "Random Forest":
            # Stratified/balanced fit on 250k slots with sample weights or direct fit; 80 trees depth 10 on 700k is ~8s
            model.fit(X_train_occ, y_train_occ)
        else:
            model.fit(X_train_occ, y_train_occ)
        probs = model.predict_proba(X_test_occ)[:, 1]
        metrics = _eval_binary(y_test_occ, probs)
        occ_benchmarks.append({"model": name, **metrics})
        trained_occ[name] = model

    best_occ_entry = max(occ_benchmarks, key=lambda m: (m["roc_auc"], -m["brier_score"]))
    best_occ_name = best_occ_entry["model"]
    best_occ_model = trained_occ[best_occ_name]

    # Refit final production occurrence model on FULL 2024 exposure with full-year rates
    full_rates = _compute_train_rates(grid)
    full_df = _attach_rates(grid, full_rates)
    best_occ_model.fit(full_df[occ_features], full_df["y_occurred"].values)

    # Permutation importance on test set sample (30k rows for fast accurate importance)
    sample_idx = np.random.RandomState(42).choice(len(X_test_occ), size=min(30000, len(X_test_occ)), replace=False)
    perm_occ = permutation_importance(
        trained_occ[best_occ_name] if best_occ_name != "Gradient Boosting" else best_occ_model,
        X_test_occ.iloc[sample_idx],
        y_test_occ[sample_idx],
        n_repeats=5,
        random_state=42,
        scoring="roc_auc",
    )
    occ_importance = sorted(
        [
            {"feature": f, "importance": round(float(max(0.0, imp)), 5)}
            for f, imp in zip(occ_features, perm_occ.importances_mean)
        ],
        key=lambda x: -x["importance"],
    )

    # ============================================================
    # PART 2: CONDITIONAL SEVERITY MODEL (P(Fatal/Hospitalized | Accident))
    # ============================================================
    sev_df = acc_df.copy()
    sev_df["y_severe"] = sev_df["max_grav"].isin([2, 3]).astype(int)
    sev_train = sev_df[sev_df["mois"] <= 9].copy()
    sev_test = sev_df[sev_df["mois"] >= 10].copy()

    sev_num_cols = ["heure", "jour_semaine", "mois", "vma"]
    sev_cat_cols = ["dep_code", "lum", "atm", "catr", "agg", "int_type"]

    preprocess = ColumnTransformer(
        transformers=[
            ("num", Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler())]), sev_num_cols),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), sev_cat_cols),
        ]
    )

    sev_models = {
        "Logistic Regression": Pipeline([
            ("prep", preprocess),
            ("clf", LogisticRegression(max_iter=500, C=0.5, random_state=42)),
        ]),
        "Random Forest": Pipeline([
            ("prep", preprocess),
            ("clf", RandomForestClassifier(n_estimators=120, max_depth=12, min_samples_leaf=15, n_jobs=-1, random_state=42)),
        ]),
        "Gradient Boosting": Pipeline([
            ("prep", preprocess),
            ("clf", HistGradientBoostingClassifier(max_iter=150, max_depth=6, learning_rate=0.06, min_samples_leaf=30, random_state=42)),
        ]),
    }

    sev_features = sev_num_cols + sev_cat_cols
    sev_benchmarks: list[dict[str, Any]] = []
    trained_sev: dict[str, Any] = {}
    for name, pipe in sev_models.items():
        pipe.fit(sev_train[sev_features], sev_train["y_severe"].values)
        probs = pipe.predict_proba(sev_test[sev_features])[:, 1]
        metrics = _eval_binary(sev_test["y_severe"].values, probs)
        sev_benchmarks.append({"model": name, **metrics})
        trained_sev[name] = pipe

    best_sev_entry = max(sev_benchmarks, key=lambda m: (m["roc_auc"], -m["brier_score"]))
    best_sev_name = best_sev_entry["model"]
    best_sev_model = trained_sev[best_sev_name]

    perm_sev = permutation_importance(
        best_sev_model,
        sev_test[sev_features],
        sev_test["y_severe"].values,
        n_repeats=5,
        random_state=42,
        scoring="roc_auc",
    )
    sev_importance = sorted(
        [
            {"feature": f, "importance": round(float(max(0.0, imp)), 5)}
            for f, imp in zip(sev_features, perm_sev.importances_mean)
        ],
        key=lambda x: -x["importance"],
    )

    # Refit final severity model on full 2024 dataset
    best_sev_model.fit(sev_df[sev_features], sev_df["y_severe"].values)

    # Save artifacts
    joblib.dump(best_occ_model, ARTIFACTS_DIR / "occurrence_model.joblib")
    joblib.dump(best_sev_model, ARTIFACTS_DIR / "severity_model.joblib")
    joblib.dump(full_rates, ARTIFACTS_DIR / "exposure_rates.joblib")

    metadata = {
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "methodology": {
            "exposure_grid_slots": int(len(grid)),
            "positive_slots": int(grid["y_occurred"].sum()),
            "zero_accident_slots": int((grid["y_occurred"] == 0).sum()),
            "positive_slot_rate": round(float(grid["y_occurred"].mean()), 5),
            "validation_split": "Chronological out-of-time split: Jan–Sep 2024 (Train) vs Oct–Dec 2024 (Test)",
            "leakage_prevention": "Department/hour/weekday baseline rates computed strictly on Jan–Sep train fold during evaluation.",
            "severity_target": "Binary severe/fatal outcome (max_grav in {2: Killed, 3: Hospitalized}) conditional on accident occurrence.",
            "severity_positive_rate": round(float(sev_df["y_severe"].mean()), 4),
        },
        "occurrence": {
            "selected_model": best_occ_name,
            "features": occ_features,
            "benchmarks": occ_benchmarks,
            "feature_importance": occ_importance,
        },
        "severity": {
            "selected_model": best_sev_name,
            "features": sev_features,
            "benchmarks": sev_benchmarks,
            "feature_importance": sev_importance,
        },
    }
    with open(ARTIFACTS_DIR / "ml_metadata.json", "w", encoding="utf-8") as f:
        json.dump(metadata, f, ensure_ascii=False, indent=2)

    return metadata


if __name__ == "__main__":
    meta = train_models()
    print(json.dumps(meta, indent=2))
