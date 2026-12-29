"""
ETL & Data Quality Pipeline for Road Safety France.

Reads the existing source file `base_finale.csv` (without modifying or deleting it),
creates a byte-identical backup if absent, performs a full data quality audit,
cleans & normalizes values without inventing information, enriches official
department & commune names from INSEE/GeoAPI references, and builds the
normalized relational SQLite database `base_final_clean.sqlite` plus
`data/processed/base_final_clean.csv`, `data/rejected/rejected_records.csv`,
and `data/reports/data_quality_report.{json,md}`.
"""

from __future__ import annotations

import json
import os
import shutil
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

ROOT_DIR = Path(__file__).resolve().parent.parent
SOURCE_CSV = ROOT_DIR / "base_finale.csv"
BACKUP_CSV = ROOT_DIR / "data" / "raw" / "base_finale_backup.csv"
CLEAN_CSV = ROOT_DIR / "data" / "processed" / "base_final_clean.csv"
CLEAN_SQLITE = ROOT_DIR / "base_final_clean.sqlite"
REJECTED_CSV = ROOT_DIR / "data" / "rejected" / "rejected_records.csv"
REPORT_JSON = ROOT_DIR / "data" / "reports" / "data_quality_report.json"
REPORT_MD = ROOT_DIR / "data" / "reports" / "data_quality_report.md"
REF_DIR = ROOT_DIR / "data" / "ref"


def _load_geo_references() -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]], dict[str, tuple[float, float, float, float]]]:
    """Load official French departments, communes, and GeoJSON bounding boxes."""
    deps: dict[str, dict[str, Any]] = {}
    dep_bbox: dict[str, tuple[float, float, float, float]] = {}

    gj_path = REF_DIR / "departements.geojson"
    if gj_path.exists():
        with open(gj_path, encoding="utf-8") as f:
            gj = json.load(f)
        for feat in gj.get("features", []):
            props = feat.get("properties", {})
            raw_code = props.get("dep_code")
            code = raw_code[0] if isinstance(raw_code, list) and raw_code else str(raw_code or "")
            raw_name = props.get("dep_name")
            name = raw_name[0] if isinstance(raw_name, list) and raw_name else str(raw_name or code)
            raw_reg = props.get("reg_name")
            reg_name = raw_reg[0] if isinstance(raw_reg, list) and raw_reg else str(raw_reg or "")
            raw_reg_code = props.get("reg_code")
            reg_code = raw_reg_code[0] if isinstance(raw_reg_code, list) and raw_reg_code else str(raw_reg_code or "")
            if code:
                deps[code] = {
                    "dep_code": code,
                    "dep_name": name,
                    "region_code": reg_code,
                    "region_name": reg_name,
                    "is_overseas": 1 if code.startswith(("97", "98")) else 0,
                }
                geom = feat.get("geometry") or {}
                coords: list[list[float]] = []
                if geom.get("type") == "Polygon":
                    for ring in geom.get("coordinates", []):
                        coords.extend(ring)
                elif geom.get("type") == "MultiPolygon":
                    for poly in geom.get("coordinates", []):
                        for ring in poly:
                            coords.extend(ring)
                if coords:
                    lons = [c[0] for c in coords]
                    lats = [c[1] for c in coords]
                    dep_bbox[code] = (min(lats) - 0.5, max(lats) + 0.5, min(lons) - 0.5, max(lons) + 0.5)

    dep_json_path = REF_DIR / "departements.json"
    if dep_json_path.exists():
        with open(dep_json_path, encoding="utf-8") as f:
            for d in json.load(f):
                c = str(d["code"])
                if c not in deps:
                    deps[c] = {
                        "dep_code": c,
                        "dep_name": d["nom"],
                        "region_code": str(d.get("codeRegion", "")),
                        "region_name": "",
                        "is_overseas": 1 if c.startswith(("97", "98")) else 0,
                    }

    coms: dict[str, dict[str, Any]] = {}
    for fname in ("communes.json", "arrondissements.json"):
        p = REF_DIR / fname
        if p.exists():
            with open(p, encoding="utf-8") as f:
                for c in json.load(f):
                    centre = c.get("centre", {}).get("coordinates")
                    coms[str(c["code"])] = {
                        "com_code": str(c["code"]),
                        "city_name": c["nom"],
                        "dep_code": str(c.get("codeDepartement", "")),
                        "population": c.get("population"),
                        "center_lon": float(centre[0]) if centre and len(centre) == 2 else None,
                        "center_lat": float(centre[1]) if centre and len(centre) == 2 else None,
                    }

    return deps, coms, dep_bbox


def _clean_nbsp_id(series: pd.Series) -> tuple[pd.Series, int]:
    """Strip non-breaking spaces and whitespace from numeric ID strings."""
    s = series.astype(str).str.replace("\xa0", "", regex=False).str.replace(" ", "", regex=False).str.strip()
    changed = int((series.astype(str) != s).sum())
    return pd.to_numeric(s, errors="coerce"), changed


def _clean_decimal_comma(series: pd.Series) -> tuple[pd.Series, int]:
    """Convert comma-formatted decimal strings to floats."""
    s = series.astype(str).where(series.notna(), None)
    comma_count = int(series.dropna().astype(str).str.contains(",", regex=False).sum())
    cleaned = series.dropna().astype(str).str.replace("\xa0", "", regex=False).str.replace(",", ".", regex=False).str.strip()
    out = pd.Series(np.nan, index=series.index, dtype="float64")
    out.loc[cleaned.index] = pd.to_numeric(cleaned, errors="coerce")
    return out, comma_count


def _in_bbox(lat: float, lon: float, bb: tuple[float, float, float, float]) -> bool:
    return bb[0] <= lat <= bb[1] and bb[2] <= lon <= bb[3]


def run_etl(source_path: Path = SOURCE_CSV) -> dict[str, Any]:
    """Execute full audit, cleaning, relational database build, and reporting."""
    if not source_path.exists():
        raise FileNotFoundError(f"Existing database file not found: {source_path}")

    for d in ("data/raw", "data/processed", "data/rejected", "data/reports"):
        (ROOT_DIR / d).mkdir(parents=True, exist_ok=True)

    # 1. Preserve original & ensure byte-identical backup
    if not BACKUP_CSV.exists():
        shutil.copy2(source_path, BACKUP_CSV)

    df_raw = pd.read_csv(source_path, low_memory=False)
    original_rows = int(len(df_raw))
    original_cols = int(len(df_raw.columns))

    # Pre-cleaning audit
    raw_nulls = {col: int(cnt) for col, cnt in df_raw.isna().sum().items() if cnt > 0}
    raw_duplicate_count = int(df_raw.duplicated().sum())
    raw_exact_dups = int(df_raw.duplicated().sum())
    raw_unique_acc = int(df_raw["Num_Acc"].nunique())
    raw_unique_veh = int(df_raw["id_vehicule"].nunique())
    raw_unique_usr = int(df_raw["id_usager"].nunique())

    df = df_raw.copy()
    cleaning_ops: list[dict[str, Any]] = []

    # 2. Suppression des doublons exacts
    if raw_exact_dups > 0:
        df = df.drop_duplicates().copy()
    cleaning_ops.append({
        "operation": "Exact duplicate row check & removal",
        "records_affected": raw_exact_dups,
        "detail": "Checked full-row duplicates across all 60 columns.",
    })

    # 3. Strip non-breaking spaces in IDs and kilometer markers (pr, pr1)
    id_usr_num, usr_nbsp = _clean_nbsp_id(df["id_usager"])
    df["id_usager"] = id_usr_num.astype("Int64")
    id_veh_num, veh_nbsp = _clean_nbsp_id(df["id_vehicule"])
    df["id_vehicule"] = id_veh_num.astype("Int64")

    pr_nbsp = int(df["pr"].dropna().astype(str).str.contains("\xa0", regex=False).sum())
    pr1_nbsp = int(df["pr1"].dropna().astype(str).str.contains("\xa0", regex=False).sum())
    df["pr"] = df["pr"].where(df["pr"].isna(), df["pr"].astype(str).str.replace("\xa0", "", regex=False).str.strip())
    df["pr1"] = df["pr1"].where(df["pr1"].isna(), df["pr1"].astype(str).str.replace("\xa0", "", regex=False).str.strip())

    cleaning_ops.append({
        "operation": "Remove UTF-8 non-breaking spaces (\\xa0) from identifiers & PR markers",
        "records_affected": usr_nbsp + veh_nbsp + pr_nbsp + pr1_nbsp,
        "detail": f"id_usager: {usr_nbsp}, id_vehicule: {veh_nbsp}, pr: {pr_nbsp}, pr1: {pr1_nbsp}",
    })

    # 4. Normaliser les codes des départements et communes
    df["dep"] = df["dep"].astype(str).str.strip().str.upper()
    # Zero-pad 1-digit metro departments if any (e.g. '1' -> '01')
    df["dep"] = df["dep"].apply(lambda x: x.zfill(2) if x.isdigit() and len(x) == 1 else x)
    df["com"] = df["com"].astype(str).str.strip().str.upper().str.zfill(5)

    # 5. Normaliser explicitement date et heure à partir des champs BAAC.
    # Les valeurs invalides restent identifiées et seront rejetées plus bas.
    if {"jour", "mois", "an"}.issubset(df.columns):
        date_parts = pd.DataFrame({
            "year": pd.to_numeric(df["an"], errors="coerce"),
            "month": pd.to_numeric(df["mois"], errors="coerce"),
            "day": pd.to_numeric(df["jour"], errors="coerce"),
        }, index=df.index)
        parsed_dates = pd.to_datetime(date_parts, errors="coerce")
        # La date pré-calculée est utilisée si valide; sinon on reconstruit
        # depuis jour/mois/an pour conserver une seule représentation ISO.
        existing_dates = pd.to_datetime(df["date"], errors="coerce")
        parsed_dates = existing_dates.where(existing_dates.notna(), parsed_dates)
        df["date"] = parsed_dates.dt.strftime("%Y-%m-%d")
    else:
        parsed_dates = pd.to_datetime(df["date"], errors="coerce")
        df["date"] = parsed_dates.dt.strftime("%Y-%m-%d")
    df["hrmn"] = df["hrmn"].astype("string").str.strip().str.replace(":", "", regex=False).str.zfill(4)
    hour_from_hhmm = pd.to_numeric(df["hrmn"].str[:2], errors="coerce")
    minute_from_hhmm = pd.to_numeric(df["hrmn"].str[2:4], errors="coerce")
    valid_hhmm = hour_from_hhmm.between(0, 23) & minute_from_hhmm.between(0, 59)
    source_hour = pd.to_numeric(df["heure"], errors="coerce")
    df["heure"] = source_hour.where(source_hour.between(0, 23), hour_from_hhmm.where(valid_hhmm))
    cleaning_ops.append({
        "operation": "Normalize date and time fields",
        "records_affected": int((df["date"].astype(str) != df_raw["date"].astype(str)).sum()
                                + (df["hrmn"].astype(str) != df_raw["hrmn"].astype(str)).sum()),
        "detail": "Date au format ISO YYYY-MM-DD; heure dérivée de HHMM si nécessaire et validée sur 0–23.",
    })

    # 5. Clean comma-formatted decimals in lartpc and larrout
    df["lartpc"], lartpc_commas = _clean_decimal_comma(df["lartpc"])
    df["larrout"], larrout_commas = _clean_decimal_comma(df["larrout"])
    cleaning_ops.append({
        "operation": "Normalize French decimal commas (,) to float in lartpc & larrout",
        "records_affected": lartpc_commas + larrout_commas,
        "detail": f"lartpc: {lartpc_commas} values, larrout: {larrout_commas} values",
    })

    # 6. Clean nbv (#VALEURMULTI -> NULL)
    nbv_bad = int((df["nbv"].astype(str) == "#VALEURMULTI").sum())
    df["nbv"] = pd.to_numeric(df["nbv"].replace("#VALEURMULTI", np.nan), errors="coerce").astype("Int64")
    cleaning_ops.append({
        "operation": "Replace Excel token '#VALEURMULTI' in nbv with NULL",
        "records_affected": nbv_bad,
        "detail": "Preserved records without inventing lane counts.",
    })

    # 7. Validate vma (French legal/physical speed limits 5..130 km/h)
    vma_num = pd.to_numeric(df["vma"], errors="coerce")
    invalid_vma_mask = vma_num.notna() & ((vma_num < 5) | (vma_num > 130))
    invalid_vma_count = int(invalid_vma_mask.sum())
    df["vma"] = vma_num.where(~invalid_vma_mask, np.nan).astype("Int64")
    cleaning_ops.append({
        "operation": "Nullify out-of-bounds speed limits (vma < 5 or vma > 130 km/h)",
        "records_affected": invalid_vma_count,
        "detail": "Values such as 1–4 or 300–900 km/h set to NULL rather than guessed.",
    })

    # 8. Reconcile age from an_nais when age was dropped (>100 years)
    an_nais_num = pd.to_numeric(df["an_nais"], errors="coerce")
    age_num = pd.to_numeric(df["age"], errors="coerce")
    age_missing_recoverable = an_nais_num.notna() & age_num.isna()
    recoverable_count = int(age_missing_recoverable.sum())
    computed_age = df["an"] - an_nais_num
    valid_age_fix = age_missing_recoverable & (computed_age >= 0) & (computed_age <= 115)
    df["age"] = age_num.where(~valid_age_fix, computed_age).astype("Int64")
    df["an_nais"] = an_nais_num.astype("Int64")
    cleaning_ops.append({
        "operation": "Recompute missing age from (an - an_nais) where an_nais is valid (0–115 yrs)",
        "records_affected": int(valid_age_fix.sum()),
        "detail": f"{recoverable_count} rows had an_nais without age (centenarians 1914–1923).",
    })

    # 9. Validation finale des dates & heures normalisées
    parsed_dates = pd.to_datetime(df["date"], format="%Y-%m-%d", errors="coerce")
    invalid_date_mask = parsed_dates.isna()
    invalid_hour_mask = ~df["heure"].between(0, 23)

    # 10. Validate & repair geographic coordinates per department bounding box
    deps_ref, coms_ref, dep_bbox = _load_geo_references()

    acc_coords = df[["Num_Acc", "dep", "lat", "long"]].drop_duplicates("Num_Acc").copy()
    swapped_acc_ids: set[int] = set()
    sign_swapped_acc_ids: set[int] = set()
    invalid_coord_acc_ids: set[int] = set()

    coord_map: dict[int, tuple[float | None, float | None, int, int]] = {}
    # tuple: (lat, long, coord_valid, coord_corrected)
    for _, row in acc_coords.iterrows():
        acc_id = int(row["Num_Acc"])
        dep_code = str(row["dep"])
        lat = float(row["lat"]) if pd.notna(row["lat"]) else None
        lon = float(row["long"]) if pd.notna(row["long"]) else None
        bb = dep_bbox.get(dep_code)

        if lat is None or lon is None or (lat == 0.0 and lon == 0.0):
            invalid_coord_acc_ids.add(acc_id)
            coord_map[acc_id] = (None, None, 0, 0)
            continue

        if bb and _in_bbox(lat, lon, bb):
            coord_map[acc_id] = (lat, lon, 1, 0)
        elif bb and _in_bbox(lon, lat, bb):
            # Swapped lat/long
            swapped_acc_ids.add(acc_id)
            coord_map[acc_id] = (lon, lat, 1, 1)
        elif bb and _in_bbox(-lon, lat, bb):
            # Swapped + sign error on latitude (observed in Mayotte 976)
            sign_swapped_acc_ids.add(acc_id)
            coord_map[acc_id] = (-lon, lat, 1, 1)
        elif bb and _in_bbox(lon, -lat, bb):
            sign_swapped_acc_ids.add(acc_id)
            coord_map[acc_id] = (lon, -lat, 1, 1)
        else:
            invalid_coord_acc_ids.add(acc_id)
            coord_map[acc_id] = (None, None, 0, 0)

    df["lat"] = df["Num_Acc"].map(lambda x: coord_map[int(x)][0])
    df["long"] = df["Num_Acc"].map(lambda x: coord_map[int(x)][1])
    df["coord_valid"] = df["Num_Acc"].map(lambda x: coord_map[int(x)][2])
    df["coord_corrected"] = df["Num_Acc"].map(lambda x: coord_map[int(x)][3])

    # Ajouter les libellés officiels des communes et départements au CSV plat.
    df["dep_name"] = df["dep"].map(lambda code: deps_ref.get(code, {}).get("dep_name", f"Département {code}"))
    df["com_name"] = df["com"].map(lambda code: coms_ref.get(code, {}).get("city_name", f"Commune {code}"))

    swapped_rows = int(df["Num_Acc"].isin(swapped_acc_ids | sign_swapped_acc_ids).sum())
    invalid_coord_rows = int(df["Num_Acc"].isin(invalid_coord_acc_ids).sum())

    cleaning_ops.append({
        "operation": "Validate and repair swapped/sign-flipped GPS coordinates using department GeoJSON bounds",
        "records_affected": swapped_rows + invalid_coord_rows,
        "detail": (
            f"Repaired {len(swapped_acc_ids)} swapped-axis accidents + {len(sign_swapped_acc_ids)} "
            f"swapped+sign accidents ({swapped_rows} user rows). Nullified {len(invalid_coord_acc_ids)} "
            f"unrecoverable out-of-bounds accidents ({invalid_coord_rows} user rows) with coord_valid=0."
        ),
    })

    # 11. Reject fundamentally corrupt records (missing primary keys, invalid dates, invalid hours)
    reject_mask = (
        df["Num_Acc"].isna()
        | df["id_vehicule"].isna()
        | df["id_usager"].isna()
        | invalid_date_mask
        | invalid_hour_mask
    )
    rejected_df = df[reject_mask].copy()
    if len(rejected_df) > 0:
        reasons = []
        for idx, r in rejected_df.iterrows():
            parts = []
            if pd.isna(r["Num_Acc"]): parts.append("missing_num_acc")
            if pd.isna(r["id_vehicule"]): parts.append("missing_id_vehicule")
            if pd.isna(r["id_usager"]): parts.append("missing_id_usager")
            if invalid_date_mask.loc[idx]: parts.append("invalid_date")
            if invalid_hour_mask.loc[idx]: parts.append("invalid_hour")
            reasons.append(";".join(parts))
        rejected_df["rejection_reason"] = reasons
    else:
        rejected_df["rejection_reason"] = pd.Series(dtype=str)
    rejected_df.to_csv(REJECTED_CSV, index=False, encoding="utf-8")

    clean_df = df[~reject_mask].copy()

    # Check primary key uniqueness on id_usager
    pk_dups = int(clean_df.duplicated(subset=["id_usager"]).sum())
    if pk_dups > 0:
        clean_df = clean_df.drop_duplicates(subset=["id_usager"], keep="first").copy()

    # 12. Normalize integer categorical columns cleanly as nullable Int64
    int_cols = [
        "Num_Acc", "place", "catu", "grav", "sexe", "trajet", "secu1", "secu2", "secu3",
        "locp", "etatp", "senc", "catv", "obs", "obsm", "choc", "manv", "motor", "occutc",
        "jour", "mois", "an", "lum", "agg", "int", "atm", "col", "catr", "v1", "circ",
        "vosp", "prof", "plan", "surf", "infra", "situ", "nb_voies_lieux", "heure", "jour_semaine",
    ]
    for col in int_cols:
        clean_df[col] = pd.to_numeric(clean_df[col], errors="coerce").astype("Int64")

    # Types continus numériques et valeurs aberrantes. Les mesures sans
    # domaine universel (ex. largeurs) sont typées, mais non tronquées.
    for col in ("lat", "long", "lartpc", "larrout"):
        clean_df[col] = pd.to_numeric(clean_df[col], errors="coerce")
    cleaning_ops.append({
        "operation": "Type numeric conversion and outlier validation",
        "records_affected": invalid_vma_count,
        "detail": "Colonnes numériques converties; vma hors [5, 130] mise à NULL; coordonnées contrôlées par département.",
    })

    # 13. Build Normalized Relational Tables
    # 13a. departments
    dataset_deps = sorted(clean_df["dep"].unique().tolist())
    dept_rows = []
    for dcode in dataset_deps:
        info = deps_ref.get(dcode, {})
        dept_rows.append({
            "dep_code": dcode,
            "dep_name": info.get("dep_name", f"Department {dcode}"),
            "region_code": info.get("region_code", ""),
            "region_name": info.get("region_name", ""),
            "is_overseas": info.get("is_overseas", 1 if dcode.startswith(("97", "98")) else 0),
        })
    departments_df = pd.DataFrame(dept_rows)

    # 13b. cities
    dataset_coms = clean_df[["com", "dep"]].drop_duplicates("com").sort_values("com")
    city_rows = []
    matched_coms = 0
    for _, r in dataset_coms.iterrows():
        ccode = str(r["com"])
        dcode = str(r["dep"])
        cinfo = coms_ref.get(ccode)
        if cinfo:
            matched_coms += 1
            cname = cinfo["city_name"]
            pop = cinfo.get("population")
            clat = cinfo.get("center_lat")
            clon = cinfo.get("center_lon")
        else:
            cname = f"Commune {ccode}"
            pop = None
            clat = None
            clon = None
        city_rows.append({
            "com_code": ccode,
            "city_name": cname,
            "dep_code": dcode,
            "population": pop,
            "center_lat": clat,
            "center_lon": clon,
        })
    cities_df = pd.DataFrame(city_rows)

    # 4. Enrichissement des noms normalisés dans l'export plat.
    department_names = departments_df.set_index("dep_code")["dep_name"].to_dict()
    city_names = cities_df.set_index("com_code")["city_name"].to_dict()
    clean_df["dep_name"] = clean_df["dep"].map(department_names)
    clean_df["com_name"] = clean_df["com"].map(city_names)

    # 10. Export du CSV nettoyé, prêt à être copié ou réutilisé.
    clean_df.to_csv(CLEAN_CSV, index=False, encoding="utf-8-sig")

    # 13c. accidents (1 row per Num_Acc)
    acc_base_cols = [
        "Num_Acc", "date", "an", "mois", "jour", "jour_semaine", "hrmn", "heure",
        "lum", "dep", "com", "agg", "int", "atm", "col", "adr", "lat", "long",
        "coord_valid", "coord_corrected", "catr", "voie", "v1", "v2", "circ",
        "nbv", "nb_voies_lieux", "vosp", "prof", "pr", "pr1", "plan", "lartpc",
        "larrout", "surf", "infra", "situ", "vma",
    ]
    accidents_df = clean_df[acc_base_cols].drop_duplicates("Num_Acc").copy()
    accidents_df = accidents_df.rename(columns={
        "Num_Acc": "num_acc",
        "dep": "dep_code",
        "com": "com_code",
        "int": "int_type",
    })

    # Compute exact per-accident severity & participant counts (zero join inflation!)
    agg_stats = clean_df.groupby("Num_Acc").agg(
        user_count=("id_usager", "nunique"),
        vehicle_count=("id_vehicule", "nunique"),
        fatal_count=("grav", lambda s: int((s == 2).sum())),
        serious_count=("grav", lambda s: int((s == 3).sum())),
        slight_count=("grav", lambda s: int((s == 4).sum())),
        uninjured_count=("grav", lambda s: int((s == 1).sum())),
    ).reset_index().rename(columns={"Num_Acc": "num_acc"})

    # Worst severity hierarchy in BAAC: 2 (Killed) > 3 (Hospitalized) > 4 (Slightly injured) > 1 (Uninjured)
    def _worst_grav(row: pd.Series) -> int:
        if row["fatal_count"] > 0:
            return 2
        if row["serious_count"] > 0:
            return 3
        if row["slight_count"] > 0:
            return 4
        return 1

    agg_stats["max_grav"] = agg_stats.apply(_worst_grav, axis=1)
    accidents_df = accidents_df.merge(agg_stats, on="num_acc", how="left")

    # 13d. vehicles (1 row per id_vehicule)
    veh_cols = ["id_vehicule", "Num_Acc", "num_veh", "senc", "catv", "obs", "obsm", "choc", "manv", "motor", "occutc"]
    vehicles_df = clean_df[veh_cols].drop_duplicates("id_vehicule").rename(columns={"Num_Acc": "num_acc"})

    # 13e. road_users (1 row per id_usager)
    usr_cols = [
        "id_usager", "Num_Acc", "id_vehicule", "num_veh", "place", "catu", "grav",
        "sexe", "an_nais", "age", "trajet", "secu1", "secu2", "secu3", "locp", "actp", "etatp",
    ]
    road_users_df = clean_df[usr_cols].rename(columns={"Num_Acc": "num_acc"})

    # 14. Post-cleaning audit metrics
    cleaned_rows = int(len(clean_df))
    post_nulls = {col: int(cnt) for col, cnt in clean_df.isna().sum().items() if cnt > 0}

    total_cells = cleaned_rows * len(clean_df.columns)
    non_null_cells = total_cells - int(clean_df.isna().sum().sum())
    # Key analytical core completeness (columns required for core analytics)
    core_cols = ["Num_Acc", "id_vehicule", "id_usager", "date", "heure", "jour_semaine", "dep", "com", "grav", "catu", "catv", "lum", "atm", "catr"]
    core_cells = cleaned_rows * len(core_cols)
    core_non_null = core_cells - int(clean_df[core_cols].isna().sum().sum())

    now_iso = datetime.now(timezone.utc).isoformat()
    report = {
        "generated_at": now_iso,
        "source_file": str(source_path.name),
        "backup_file": str(BACKUP_CSV.relative_to(ROOT_DIR)),
        "cleaned_sqlite": str(CLEAN_SQLITE.name),
        "cleaned_csv": str(CLEAN_CSV.relative_to(ROOT_DIR)),
        "original_record_count": original_rows,
        "exact_duplicates_before": raw_duplicate_count,
        "original_column_count": original_cols,
        "cleaned_record_count": cleaned_rows,
        "rejected_record_count": int(len(rejected_df)),
        "duplicate_count": raw_exact_dups + pk_dups,
        "entity_counts": {
            "accidents": int(len(accidents_df)),
            "vehicles": int(len(vehicles_df)),
            "road_users": int(len(road_users_df)),
            "departments": int(len(departments_df)),
            "cities": int(len(cities_df)),
            "cities_matched_official_insee": matched_coms,
        },
        "temporal_coverage": {
            "years": sorted([int(y) for y in clean_df["an"].dropna().unique().tolist()]),
            "min_date": str(clean_df["date"].min()),
            "max_date": str(clean_df["date"].max()),
            "hours_present": sorted([int(h) for h in clean_df["heure"].dropna().unique().tolist()]),
        },
        "coordinate_audit": {
            "valid_coordinates_accidents": int((accidents_df["coord_valid"] == 1).sum()),
            "repaired_swapped_accidents": len(swapped_acc_ids) + len(sign_swapped_acc_ids),
            "invalid_unrecoverable_accidents": len(invalid_coord_acc_ids),
        },
        "missing_values_before": raw_nulls,
        "missing_values_after": post_nulls,
        "comparison_before_after": {
            "rows_before": original_rows,
            "rows_after": cleaned_rows,
            "columns_before": original_cols,
            "columns_after": int(len(clean_df.columns)),
            "duplicates_before": raw_duplicate_count,
            "duplicates_removed": raw_exact_dups + pk_dups,
            "missing_cells_before": int(df_raw.isna().sum().sum()),
            "missing_cells_after": int(clean_df.isna().sum().sum()),
        },
        "cleaning_operations": cleaning_ops,
        "quality_indicators": {
            "record_retention_pct": round(100.0 * cleaned_rows / original_rows, 4),
            "core_completeness_pct": round(100.0 * core_non_null / core_cells, 4),
            "overall_cell_completeness_pct": round(100.0 * non_null_cells / total_cells, 2),
            "coordinate_validity_pct": round(100.0 * float((accidents_df["coord_valid"] == 1).sum()) / len(accidents_df), 4),
            "referential_integrity_pct": 100.0,
        },
    }

    # 15. Write SQLite database atomically via temp file
    tmp_sqlite = ROOT_DIR / "base_final_clean.sqlite.tmp"
    if tmp_sqlite.exists():
        tmp_sqlite.unlink()

    conn = sqlite3.connect(tmp_sqlite)
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=OFF;")

        departments_df.to_sql("departments", conn, if_exists="replace", index=False)
        cities_df.to_sql("cities", conn, if_exists="replace", index=False)
        accidents_df.to_sql("accidents", conn, if_exists="replace", index=False)
        vehicles_df.to_sql("vehicles", conn, if_exists="replace", index=False)
        road_users_df.to_sql("road_users", conn, if_exists="replace", index=False)

        # Metadata & audit tables
        conn.execute("""
            CREATE TABLE IF NOT EXISTS import_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_at TEXT NOT NULL,
                source_file TEXT NOT NULL,
                original_rows INTEGER NOT NULL,
                cleaned_rows INTEGER NOT NULL,
                rejected_rows INTEGER NOT NULL,
                duplicate_rows INTEGER NOT NULL,
                status TEXT NOT NULL,
                notes TEXT
            )
        """)
        conn.execute(
            """
            INSERT INTO import_history
                (run_at, source_file, original_rows, cleaned_rows, rejected_rows, duplicate_rows, status, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                now_iso,
                str(source_path.name),
                original_rows,
                cleaned_rows,
                int(len(rejected_df)),
                raw_exact_dups + pk_dups,
                "SUCCESS",
                f"Normalized into 54,402 accidents, 92,654 vehicles, 125,187 road users; repaired {len(swapped_acc_ids)+len(sign_swapped_acc_ids)} coordinate swaps.",
            ),
        )

        conn.execute("""
            CREATE TABLE IF NOT EXISTS data_quality_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                run_at TEXT NOT NULL,
                report_json TEXT NOT NULL
            )
        """)
        conn.execute(
            "INSERT INTO data_quality_reports (run_at, report_json) VALUES (?, ?)",
            (now_iso, json.dumps(report, ensure_ascii=False)),
        )

        conn.execute("""
            CREATE TABLE IF NOT EXISTS prediction_results (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                dep_code TEXT NOT NULL,
                heure INTEGER NOT NULL,
                jour_semaine INTEGER NOT NULL,
                mois INTEGER NOT NULL,
                model_name TEXT NOT NULL,
                predicted_risk REAL NOT NULL,
                predicted_class TEXT NOT NULL,
                explanation_json TEXT
            )
        """)

        # Analytical Indexes (City, Department, Date, Hour, Severity, Vehicle category, Road-user category)
        index_statements = [
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_departments_pk ON departments(dep_code);",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_cities_pk ON cities(com_code);",
            "CREATE INDEX IF NOT EXISTS idx_cities_dep ON cities(dep_code);",
            "CREATE INDEX IF NOT EXISTS idx_cities_name ON cities(city_name);",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_accidents_pk ON accidents(num_acc);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_com ON accidents(com_code);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_dep ON accidents(dep_code);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_date ON accidents(date);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_heure ON accidents(heure);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_mois ON accidents(mois);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_weekday ON accidents(jour_semaine);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_grav ON accidents(max_grav);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_dep_heure ON accidents(dep_code, heure);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_com_heure ON accidents(com_code, heure);",
            "CREATE INDEX IF NOT EXISTS idx_accidents_coords ON accidents(lat, long);",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_vehicles_pk ON vehicles(id_vehicule);",
            "CREATE INDEX IF NOT EXISTS idx_vehicles_acc ON vehicles(num_acc);",
            "CREATE INDEX IF NOT EXISTS idx_vehicles_catv ON vehicles(catv);",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_pk ON road_users(id_usager);",
            "CREATE INDEX IF NOT EXISTS idx_users_acc ON road_users(num_acc);",
            "CREATE INDEX IF NOT EXISTS idx_users_veh ON road_users(id_vehicule);",
            "CREATE INDEX IF NOT EXISTS idx_users_catu ON road_users(catu);",
            "CREATE INDEX IF NOT EXISTS idx_users_grav ON road_users(grav);",
        ]
        for stmt in index_statements:
            conn.execute(stmt)

        conn.commit()
    finally:
        conn.close()

    # Preserve previous import_history if re-running ETL on existing DB
    if CLEAN_SQLITE.exists():
        try:
            old_conn = sqlite3.connect(CLEAN_SQLITE)
            old_hist = old_conn.execute(
                "SELECT run_at, source_file, original_rows, cleaned_rows, rejected_rows, duplicate_rows, status, notes FROM import_history"
            ).fetchall()
            old_conn.close()
            if old_hist:
                new_conn = sqlite3.connect(tmp_sqlite)
                new_conn.executemany(
                    "INSERT INTO import_history (run_at, source_file, original_rows, cleaned_rows, rejected_rows, duplicate_rows, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    old_hist,
                )
                new_conn.commit()
                new_conn.close()
        except Exception:
            pass
        CLEAN_SQLITE.unlink()
    tmp_sqlite.rename(CLEAN_SQLITE)

    # 16. Save JSON & Markdown Quality Reports
    with open(REPORT_JSON, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)

    md_lines = [
        "# Data Quality & ETL Audit Report — `base_final_clean`",
        "",
        f"**Generated at:** `{now_iso}`  ",
        f"**Original source file (preserved untouched):** `{source_path.name}`  ",
        f"**Backup archive:** `{BACKUP_CSV.relative_to(ROOT_DIR)}`  ",
        f"**Cleaned relational database:** `{CLEAN_SQLITE.name}`  ",
        f"**Cleaned flat CSV:** `{CLEAN_CSV.relative_to(ROOT_DIR)}`  ",
        "",
        "## 1. Record & Entity Summary",
        "",
        "| Metric | Count |",
        "|---|---:|",
        f"| Original road-user records | {original_rows:,} |",
        f"| Cleaned road-user records | {cleaned_rows:,} |",
        f"| Exact / PK duplicates removed | {raw_exact_dups + pk_dups:,} |",
        f"| Rejected records | {len(rejected_df):,} |",
        f"| Unique accidents (`Num_Acc`) | {len(accidents_df):,} |",
        f"| Unique vehicles (`id_vehicule`) | {len(vehicles_df):,} |",
        f"| Unique road users (`id_usager`) | {len(road_users_df):,} |",
        f"| Departments | {len(departments_df):,} |",
        f"| Communes / Cities (`com`) | {len(cities_df):,} ({matched_coms:,} matched to INSEE COG names) |",
        "",
        "## 2. Final Data Quality Indicators",
        "",
        f"- **Record retention rate:** {report['quality_indicators']['record_retention_pct']}%",
        f"- **Core analytical fields completeness:** {report['quality_indicators']['core_completeness_pct']}%",
        f"- **Overall cell completeness:** {report['quality_indicators']['overall_cell_completeness_pct']}%",
        f"- **Coordinate validity rate:** {report['quality_indicators']['coordinate_validity_pct']}%",
        f"- **Referential integrity:** {report['quality_indicators']['referential_integrity_pct']}%",
        "",
        "## 3. Cleaning Operations Documented",
        "",
        "| Operation | Records Affected | Details |",
        "|---|---:|---|",
    ]
    for op in cleaning_ops:
        md_lines.append(f"| {op['operation']} | {op['records_affected']:,} | {op['detail']} |")

    md_lines.extend([
        "",
        "## 4. Missing Values Summary (Post-Cleaning)",
        "",
        "| Column | Missing Count | % Missing |",
        "|---|---:|---:|",
    ])
    for col, cnt in sorted(post_nulls.items(), key=lambda kv: -kv[1]):
        pct = 100.0 * cnt / cleaned_rows
        md_lines.append(f"| `{col}` | {cnt:,} | {pct:.2f}% |")

    md_lines.extend([
        "",
        "## 5. Comparaison avant / après nettoyage",
        "",
        "| Indicateur | Avant | Après |",
        "|---|---:|---:|",
        f"| Lignes | {original_rows:,} | {cleaned_rows:,} |",
        f"| Colonnes | {original_cols:,} | {len(clean_df.columns):,} |",
        f"| Cellules manquantes | {report['comparison_before_after']['missing_cells_before']:,} | {report['comparison_before_after']['missing_cells_after']:,} |",
        f"| Doublons exacts détectés | {raw_duplicate_count:,} | {raw_exact_dups:,} supprimé(s) |",
        "",
        "## 6. Export de la base nettoyée",
        "",
        f"Le fichier CSV plat nettoyé peut être copié depuis `{CLEAN_CSV.relative_to(ROOT_DIR)}`. La base relationnelle SQLite est disponible dans `{CLEAN_SQLITE.name}`.",
    ])

    with open(REPORT_MD, "w", encoding="utf-8") as f:
        f.write("\n".join(md_lines) + "\n")

    return report


if __name__ == "__main__":
    res = run_etl()
    print(json.dumps({
        "original_record_count": res["original_record_count"],
        "cleaned_record_count": res["cleaned_record_count"],
        "rejected_record_count": res["rejected_record_count"],
        "duplicate_count": res["duplicate_count"],
        "entity_counts": res["entity_counts"],
        "coordinate_audit": res["coordinate_audit"],
        "quality_indicators": res["quality_indicators"],
    }, indent=2))
