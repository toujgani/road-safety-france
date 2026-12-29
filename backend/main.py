"""
FastAPI Backend for ROAD SAFETY FRANCE — Intelligent Accident Analytics Platform.
Directly queries `base_final_clean.sqlite` (or DATABASE_URL PostgreSQL) with zero hardcoded stats.
"""

from __future__ import annotations

import asyncio
import csv
import io
import json
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.reporting import router as report_router
from backend.baac_labels import (
    AGG_LABELS,
    ATM_LABELS,
    CATR_LABELS,
    CATU_LABELS,
    CATV_LABELS,
    COL_LABELS,
    GRAV_LABELS,
    INT_LABELS,
    LUM_LABELS,
    MONTH_LABELS,
    SECU_LABELS,
    SEXE_LABELS,
    SURF_LABELS,
    TRAJET_LABELS,
    WEEKDAY_LABELS,
)
from backend.db import DEFAULT_SQLITE_PATH, build_accident_where, query_all, query_one, reset_engine
from backend.etl import REPORT_JSON, ROOT_DIR, run_etl
from backend.ml_service import get_ml_metadata, predict_risk

REF_DIR = ROOT_DIR / "data" / "ref"

app = FastAPI(
    title="Road Safety France API",
    description="Intelligent Road Accident Analytics & Predictive Dashboard powered by BAAC data",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class PredictionRequest(BaseModel):
    dep_code: str = Field(..., description="Department code, e.g. '75', '13', '69'")
    heure: int = Field(..., ge=0, le=23)
    jour_semaine: int = Field(..., ge=0, le=6, description="0=Monday .. 6=Sunday")
    mois: int = Field(..., ge=1, le=12)
    lum: int = Field(1, ge=1, le=5)
    atm: int = Field(1, ge=1, le=9)
    catr: int = Field(3, ge=1, le=9)
    agg: int = Field(2, ge=1, le=2)
    int_type: int = Field(1, ge=1, le=9)
    vma: float = Field(50.0, ge=5, le=130)


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    counts = query_one(
        """
        SELECT
            (SELECT COUNT(*) FROM accidents) AS accidents,
            (SELECT COUNT(*) FROM vehicles) AS vehicles,
            (SELECT COUNT(*) FROM road_users) AS road_users,
            (SELECT COUNT(*) FROM departments) AS departments,
            (SELECT COUNT(*) FROM cities) AS cities,
            (SELECT MIN(date) FROM accidents) AS min_date,
            (SELECT MAX(date) FROM accidents) AS max_date
        """
    )
    last_import = query_one(
        "SELECT run_at, source_file, status, cleaned_rows FROM import_history ORDER BY id DESC LIMIT 1"
    )
    return {
        "status": "ok",
        "database": DEFAULT_SQLITE_PATH.name,
        "counts": counts,
        "last_import": last_import,
    }


@app.get("/api/filters/options")
def get_filter_options() -> dict[str, Any]:
    years = query_all("SELECT DISTINCT an FROM accidents ORDER BY an DESC")
    date_bounds = query_one("SELECT MIN(date) AS min_date, MAX(date) AS max_date FROM accidents")
    deps = query_all(
        """
        SELECT d.dep_code, d.dep_name, d.region_name, COUNT(a.num_acc) AS accident_count
        FROM departments d
        LEFT JOIN accidents a ON a.dep_code = d.dep_code
        GROUP BY d.dep_code, d.dep_name, d.region_name
        ORDER BY accident_count DESC, d.dep_code ASC
        """
    )
    return {
        "years": [r["an"] for r in years],
        "date_bounds": date_bounds,
        "departments": deps,
        "severities": [{"code": k, "label": v} for k, v in GRAV_LABELS.items()],
        "weather": [{"code": k, "label": v} for k, v in ATM_LABELS.items()],
        "road_types": [{"code": k, "label": v} for k, v in CATR_LABELS.items()],
        "lighting": [{"code": k, "label": v} for k, v in LUM_LABELS.items()],
        "vehicle_categories": [{"code": k, "label": v} for k, v in CATV_LABELS.items()],
        "user_categories": [{"code": k, "label": v} for k, v in CATU_LABELS.items()],
        "weekdays": [{"code": k, "label": v} for k, v in WEEKDAY_LABELS.items()],
        "months": [{"code": k, "label": v} for k, v in MONTH_LABELS.items()],
    }


@app.get("/api/cities/search")
def search_cities(
    q: str = Query("", description="Search city name or INSEE code"),
    dep_code: str | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
) -> list[dict[str, Any]]:
    clauses = ["1=1"]
    params: dict[str, Any] = {"limit": limit}
    if dep_code:
        clauses.append("c.dep_code = :dep_code")
        params["dep_code"] = dep_code.strip().upper()
    if q.strip():
        clauses.append("(LOWER(c.city_name) LIKE :q OR c.com_code LIKE :q_code)")
        params["q"] = f"%{q.strip().lower()}%"
        params["q_code"] = f"%{q.strip().upper()}%"

    where_sql = " AND ".join(clauses)
    return query_all(
        f"""
        SELECT c.com_code, c.city_name, c.dep_code, d.dep_name, c.population,
               COUNT(a.num_acc) AS accident_count,
               SUM(COALESCE(a.fatal_count, 0)) AS fatal_count
        FROM cities c
        JOIN departments d ON d.dep_code = c.dep_code
        LEFT JOIN accidents a ON a.com_code = c.com_code
        WHERE {where_sql}
        GROUP BY c.com_code, c.city_name, c.dep_code, d.dep_name, c.population
        ORDER BY accident_count DESC, c.city_name ASC
        LIMIT :limit
        """,
        params,
    )


@app.get("/api/overview")
def get_overview(
    date_from: str | None = None,
    date_to: str | None = None,
    dep_code: str | None = None,
    com_code: str | None = None,
    grav: int | None = None,
    atm: int | None = None,
    catr: int | None = None,
    catv: int | None = None,
    catu: int | None = None,
) -> dict[str, Any]:
    where_sql, params = build_accident_where(
        date_from=date_from,
        date_to=date_to,
        dep_code=dep_code,
        com_code=com_code,
        grav=grav,
        atm=atm,
        catr=catr,
        catv=catv,
        catu=catu,
        alias="a",
    )

    kpis = query_one(
        f"""
        SELECT
            COUNT(*) AS total_accidents,
            COALESCE(SUM(a.vehicle_count), 0) AS total_vehicles,
            COALESCE(SUM(a.user_count), 0) AS total_users,
            COALESCE(SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END), 0) AS fatal_accidents,
            COALESCE(SUM(a.fatal_count), 0) AS fatal_users,
            COALESCE(SUM(a.serious_count), 0) AS serious_injuries,
            COUNT(DISTINCT a.date) AS active_days
        FROM accidents a
        WHERE {where_sql}
        """,
        params,
    ) or {}

    total_acc = int(kpis.get("total_accidents") or 0)
    active_days = max(int(kpis.get("active_days") or 1), 1)
    avg_per_day = round(total_acc / active_days, 2) if total_acc > 0 else 0.0

    top_dep = query_one(
        f"""
        SELECT a.dep_code, d.dep_name, COUNT(*) AS count
        FROM accidents a
        JOIN departments d ON d.dep_code = a.dep_code
        WHERE {where_sql}
        GROUP BY a.dep_code, d.dep_name
        ORDER BY count DESC
        LIMIT 1
        """,
        params,
    )
    top_hour = query_one(
        f"""
        SELECT a.heure, COUNT(*) AS count
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.heure
        ORDER BY count DESC
        LIMIT 1
        """,
        params,
    )

    # Half-year comparison inside filtered slice when possible (H2 vs H1 2024)
    h1_h2 = query_one(
        f"""
        SELECT
            SUM(CASE WHEN a.mois <= 6 THEN 1 ELSE 0 END) AS h1_acc,
            SUM(CASE WHEN a.mois >= 7 THEN 1 ELSE 0 END) AS h2_acc,
            SUM(CASE WHEN a.mois <= 6 AND a.max_grav = 2 THEN 1 ELSE 0 END) AS h1_fatal,
            SUM(CASE WHEN a.mois >= 7 AND a.max_grav = 2 THEN 1 ELSE 0 END) AS h2_fatal
        FROM accidents a
        WHERE {where_sql}
        """,
        params,
    ) or {}
    h1_acc = int(h1_h2.get("h1_acc") or 0)
    h2_acc = int(h1_h2.get("h2_acc") or 0)
    h2_vs_h1_pct = round(100.0 * (h2_acc - h1_acc) / h1_acc, 1) if h1_acc > 0 and h2_acc > 0 else None

    # Charts
    daily_evolution = query_all(
        f"""
        SELECT a.date,
               COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav IN (2, 3) THEN 1 ELSE 0 END) AS severe_accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.date
        ORDER BY a.date ASC
        """,
        params,
    )

    raw_hours = query_all(
        f"""
        SELECT a.heure,
               COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END) AS fatal_accidents,
               SUM(CASE WHEN a.max_grav IN (2, 3) THEN 1 ELSE 0 END) AS severe_accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.heure
        ORDER BY a.heure ASC
        """,
        params,
    )
    hr_map = {r["heure"]: r for r in raw_hours}
    by_hour = [
        {
            "heure": h,
            "label": f"{h:02d}:00",
            "accidents": int(hr_map.get(h, {}).get("accidents") or 0),
            "fatal_accidents": int(hr_map.get(h, {}).get("fatal_accidents") or 0),
            "severe_accidents": int(hr_map.get(h, {}).get("severe_accidents") or 0),
        }
        for h in range(24)
    ]

    raw_wd = query_all(
        f"""
        SELECT a.jour_semaine,
               COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav IN (2, 3) THEN 1 ELSE 0 END) AS severe_accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.jour_semaine
        ORDER BY a.jour_semaine ASC
        """,
        params,
    )
    wd_map = {r["jour_semaine"]: r for r in raw_wd}
    by_weekday = [
        {
            "jour_semaine": d,
            "label": WEEKDAY_LABELS[d],
            "accidents": int(wd_map.get(d, {}).get("accidents") or 0),
            "severe_accidents": int(wd_map.get(d, {}).get("severe_accidents") or 0),
        }
        for d in range(7)
    ]

    raw_months = query_all(
        f"""
        SELECT a.mois,
               COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END) AS fatal_accidents,
               SUM(CASE WHEN a.max_grav IN (2, 3) THEN 1 ELSE 0 END) AS severe_accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.mois
        ORDER BY a.mois ASC
        """,
        params,
    )
    m_map = {r["mois"]: r for r in raw_months}
    by_month = [
        {
            "mois": m,
            "label": MONTH_LABELS[m],
            "accidents": int(m_map.get(m, {}).get("accidents") or 0),
            "fatal_accidents": int(m_map.get(m, {}).get("fatal_accidents") or 0),
            "severe_accidents": int(m_map.get(m, {}).get("severe_accidents") or 0),
        }
        for m in range(1, 13)
    ]

    by_severity_raw = query_all(
        f"""
        SELECT u.grav, COUNT(*) AS users
        FROM road_users u
        JOIN accidents a ON a.num_acc = u.num_acc
        WHERE {where_sql}
        GROUP BY u.grav
        ORDER BY u.grav ASC
        """,
        params,
    )
    by_severity = [
        {"code": r["grav"], "label": GRAV_LABELS.get(r["grav"], str(r["grav"])), "count": int(r["users"])}
        for r in by_severity_raw
    ]

    by_user_raw = query_all(
        f"""
        SELECT u.catu,
               COUNT(*) AS users,
               SUM(CASE WHEN u.grav IN (2, 3) THEN 1 ELSE 0 END) AS severe_users
        FROM road_users u
        JOIN accidents a ON a.num_acc = u.num_acc
        WHERE {where_sql}
        GROUP BY u.catu
        ORDER BY users DESC
        """,
        params,
    )
    by_user_category = [
        {
            "code": r["catu"],
            "label": CATU_LABELS.get(r["catu"], str(r["catu"])),
            "count": int(r["users"]),
            "severe_count": int(r["severe_users"] or 0),
        }
        for r in by_user_raw
    ]

    by_weather_raw = query_all(
        f"""
        SELECT a.atm, COUNT(*) AS accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.atm
        ORDER BY accidents DESC
        """,
        params,
    )
    by_weather = [
        {"code": r["atm"], "label": ATM_LABELS.get(r["atm"], "Unknown"), "count": int(r["accidents"])}
        for r in by_weather_raw
    ]

    top_departments = query_all(
        f"""
        SELECT a.dep_code, d.dep_name,
               COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END) AS fatal_accidents,
               SUM(CASE WHEN a.max_grav IN (2, 3) THEN 1 ELSE 0 END) AS severe_accidents
        FROM accidents a
        JOIN departments d ON d.dep_code = a.dep_code
        WHERE {where_sql}
        GROUP BY a.dep_code, d.dep_name
        ORDER BY accidents DESC
        LIMIT 10
        """,
        params,
    )

    return {
        "kpis": {
            "total_accidents": total_acc,
            "total_vehicles": int(kpis.get("total_vehicles") or 0),
            "total_users": int(kpis.get("total_users") or 0),
            "fatal_accidents": int(kpis.get("fatal_accidents") or 0),
            "fatal_users": int(kpis.get("fatal_users") or 0),
            "serious_injuries": int(kpis.get("serious_injuries") or 0),
            "avg_accidents_per_day": avg_per_day,
            "active_days": active_days,
            "h2_vs_h1_pct": h2_vs_h1_pct,
            "most_dangerous_department": top_dep,
            "most_dangerous_hour": {
                "heure": top_hour["heure"],
                "label": f"{top_hour['heure']:02d}:00",
                "count": top_hour["count"],
            } if top_hour else None,
        },
        "charts": {
            "daily_evolution": daily_evolution,
            "by_hour": by_hour,
            "by_weekday": by_weekday,
            "by_month": by_month,
            "by_severity": by_severity,
            "by_user_category": by_user_category,
            "by_weather": by_weather,
            "top_departments": top_departments,
        },
    }


@app.get("/api/accidents")
def list_accidents(
    date_from: str | None = None,
    date_to: str | None = None,
    dep_code: str | None = None,
    com_code: str | None = None,
    grav: int | None = None,
    atm: int | None = None,
    catr: int | None = None,
    heure: int | None = None,
    catv: int | None = None,
    catu: int | None = None,
    search: str | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=5, le=100),
) -> dict[str, Any]:
    where_sql, params = build_accident_where(
        date_from=date_from,
        date_to=date_to,
        dep_code=dep_code,
        com_code=com_code,
        grav=grav,
        atm=atm,
        catr=catr,
        heure=heure,
        catv=catv,
        catu=catu,
        alias="a",
    )
    if search and search.strip():
        where_sql += " AND (CAST(a.num_acc AS TEXT) LIKE :search OR LOWER(COALESCE(a.adr,'')) LIKE :search_l OR LOWER(c.city_name) LIKE :search_l)"
        params["search"] = f"%{search.strip()}%"
        params["search_l"] = f"%{search.strip().lower()}%"

    total = (
        query_one(
            f"""
            SELECT COUNT(*) AS cnt
            FROM accidents a
            JOIN cities c ON c.com_code = a.com_code
            WHERE {where_sql}
            """,
            params,
        )
        or {}
    ).get("cnt", 0)

    params["limit"] = page_size
    params["offset"] = (page - 1) * page_size

    rows = query_all(
        f"""
        SELECT a.num_acc, a.date, a.hrmn, a.heure, a.jour_semaine,
               a.dep_code, d.dep_name, a.com_code, c.city_name,
               a.adr, a.lat, a.long, a.coord_valid,
               a.max_grav, a.fatal_count, a.serious_count, a.slight_count, a.uninjured_count,
               a.vehicle_count, a.user_count, a.lum, a.atm, a.catr, a.surf, a.col, a.vma
        FROM accidents a
        JOIN departments d ON d.dep_code = a.dep_code
        JOIN cities c ON c.com_code = a.com_code
        WHERE {where_sql}
        ORDER BY a.date DESC, a.hrmn DESC
        LIMIT :limit OFFSET :offset
        """,
        params,
    )

    for r in rows:
        r["severity_label"] = GRAV_LABELS.get(r["max_grav"], "Unknown")
        r["weekday_label"] = WEEKDAY_LABELS.get(r["jour_semaine"], "")
        r["weather_label"] = ATM_LABELS.get(r["atm"], "Unknown")
        r["road_type_label"] = CATR_LABELS.get(r["catr"], "Unknown")
        r["lighting_label"] = LUM_LABELS.get(r["lum"], "Unknown")

    return {
        "total": int(total),
        "page": page,
        "page_size": page_size,
        "items": rows,
    }


@app.get("/api/accidents/{num_acc}")
def get_accident_detail(num_acc: int) -> dict[str, Any]:
    acc = query_one(
        """
        SELECT a.*, d.dep_name, c.city_name
        FROM accidents a
        JOIN departments d ON d.dep_code = a.dep_code
        JOIN cities c ON c.com_code = a.com_code
        WHERE a.num_acc = :num_acc
        """,
        {"num_acc": num_acc},
    )
    if not acc:
        raise HTTPException(status_code=404, detail="Accident not found")

    acc["severity_label"] = GRAV_LABELS.get(acc["max_grav"], "Unknown")
    acc["weather_label"] = ATM_LABELS.get(acc["atm"], "Unknown")
    acc["road_type_label"] = CATR_LABELS.get(acc["catr"], "Unknown")
    acc["lighting_label"] = LUM_LABELS.get(acc["lum"], "Unknown")
    acc["surface_label"] = SURF_LABELS.get(acc["surf"], "Unknown")
    acc["collision_label"] = COL_LABELS.get(acc["col"], "Unknown")
    acc["intersection_label"] = INT_LABELS.get(acc["int_type"], "Unknown")
    acc["agg_label"] = AGG_LABELS.get(acc["agg"], "Unknown")
    acc["weekday_label"] = WEEKDAY_LABELS.get(acc["jour_semaine"], "")

    vehicles = query_all("SELECT * FROM vehicles WHERE num_acc = :num_acc ORDER BY num_veh", {"num_acc": num_acc})
    for v in vehicles:
        v["catv_label"] = CATV_LABELS.get(v["catv"], f"Code {v['catv']}")

    users = query_all("SELECT * FROM road_users WHERE num_acc = :num_acc ORDER BY id_usager", {"num_acc": num_acc})
    for u in users:
        u["catu_label"] = CATU_LABELS.get(u["catu"], str(u["catu"]))
        u["grav_label"] = GRAV_LABELS.get(u["grav"], str(u["grav"]))
        u["sexe_label"] = SEXE_LABELS.get(u["sexe"], "Unspecified")
        u["trajet_label"] = TRAJET_LABELS.get(u["trajet"], "Unspecified")
        u["secu1_label"] = SECU_LABELS.get(u["secu1"], "Unspecified")

    return {"accident": acc, "vehicles": vehicles, "road_users": users}


def _compute_location_analytics(
    where_sql: str,
    params: dict[str, Any],
) -> dict[str, Any]:
    summary = query_one(
        f"""
        SELECT
            COUNT(*) AS total_accidents,
            COALESCE(SUM(a.vehicle_count), 0) AS total_vehicles,
            COALESCE(SUM(a.user_count), 0) AS total_users,
            COALESCE(SUM(a.fatal_count), 0) AS fatal_users,
            COALESCE(SUM(a.serious_count), 0) AS serious_injuries,
            COALESCE(SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END), 0) AS fatal_accidents,
            COALESCE(SUM(CASE WHEN a.max_grav IN (2,3) THEN 1 ELSE 0 END), 0) AS severe_accidents
        FROM accidents a
        WHERE {where_sql}
        """,
        params,
    ) or {}

    # 24-hour distribution (00:00 .. 23:00)
    raw_hours = query_all(
        f"""
        SELECT a.heure,
               COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END) AS fatal_accidents,
               SUM(CASE WHEN a.max_grav IN (2, 3) THEN 1 ELSE 0 END) AS severe_accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.heure
        """,
        params,
    )
    h_map = {r["heure"]: r for r in raw_hours}
    hourly_24 = []
    max_hour_val = max((int(r["accidents"]) for r in raw_hours), default=0)
    for h in range(24):
        cnt = int(h_map.get(h, {}).get("accidents") or 0)
        hourly_24.append({
            "heure": h,
            "label": f"{h:02d}:00",
            "accidents": cnt,
            "fatal_accidents": int(h_map.get(h, {}).get("fatal_accidents") or 0),
            "severe_accidents": int(h_map.get(h, {}).get("severe_accidents") or 0),
            "is_peak": cnt > 0 and cnt == max_hour_val,
        })

    most_dangerous_hour = max(hourly_24, key=lambda x: x["accidents"]) if int(summary.get("total_accidents") or 0) > 0 else None

    # Weekday x Hour heatmap (7 rows x 24 cols)
    heat_raw = query_all(
        f"""
        SELECT a.jour_semaine, a.heure, COUNT(*) AS accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.jour_semaine, a.heure
        """,
        params,
    )
    heat_lookup = {(r["jour_semaine"], r["heure"]): int(r["accidents"]) for r in heat_raw}
    heatmap = []
    weekday_totals = []
    for wd in range(7):
        row_hours = [heat_lookup.get((wd, h), 0) for h in range(24)]
        wd_sum = sum(row_hours)
        weekday_totals.append({"jour_semaine": wd, "label": WEEKDAY_LABELS[wd], "accidents": wd_sum})
        heatmap.append({
            "jour_semaine": wd,
            "weekday": WEEKDAY_LABELS[wd],
            "total": wd_sum,
            "hours": row_hours,
        })

    most_dangerous_weekday = max(weekday_totals, key=lambda x: x["accidents"]) if int(summary.get("total_accidents") or 0) > 0 else None

    # Monthly trend
    m_raw = query_all(
        f"""
        SELECT a.mois, COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav IN (2, 3) THEN 1 ELSE 0 END) AS severe_accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.mois
        """,
        params,
    )
    m_map = {r["mois"]: r for r in m_raw}
    by_month = [
        {
            "mois": m,
            "label": MONTH_LABELS[m],
            "accidents": int(m_map.get(m, {}).get("accidents") or 0),
            "severe_accidents": int(m_map.get(m, {}).get("severe_accidents") or 0),
        }
        for m in range(1, 13)
    ]

    # Severity distribution (road users)
    sev_raw = query_all(
        f"""
        SELECT u.grav, COUNT(*) AS count
        FROM road_users u
        JOIN accidents a ON a.num_acc = u.num_acc
        WHERE {where_sql}
        GROUP BY u.grav
        """,
        params,
    )
    severity_dist = [
        {"code": r["grav"], "label": GRAV_LABELS.get(r["grav"], str(r["grav"])), "count": int(r["count"])}
        for r in sev_raw
    ]

    # Road & weather conditions
    road_conds = query_all(
        f"""
        SELECT a.catr, a.surf, a.lum, a.atm, COUNT(*) AS count
        FROM accidents a
        WHERE {where_sql}
        GROUP BY a.catr, a.surf, a.lum, a.atm
        ORDER BY count DESC
        LIMIT 8
        """,
        params,
    )
    for rc in road_conds:
        rc["label"] = f"{CATR_LABELS.get(rc['catr'], 'Road')} · {SURF_LABELS.get(rc['surf'], 'Surface')} · {ATM_LABELS.get(rc['atm'], 'Weather')}"

    # Vehicle categories
    veh_cats_raw = query_all(
        f"""
        SELECT v.catv, COUNT(*) AS count
        FROM vehicles v
        JOIN accidents a ON a.num_acc = v.num_acc
        WHERE {where_sql}
        GROUP BY v.catv
        ORDER BY count DESC
        LIMIT 10
        """,
        params,
    )
    vehicle_categories = [
        {"code": r["catv"], "label": CATV_LABELS.get(r["catv"], f"Category {r['catv']}"), "count": int(r["count"])}
        for r in veh_cats_raw
    ]

    return {
        "summary": {
            "total_accidents": int(summary.get("total_accidents") or 0),
            "total_vehicles": int(summary.get("total_vehicles") or 0),
            "total_users": int(summary.get("total_users") or 0),
            "fatal_accidents": int(summary.get("fatal_accidents") or 0),
            "fatal_users": int(summary.get("fatal_users") or 0),
            "serious_injuries": int(summary.get("serious_injuries") or 0),
            "severe_accidents": int(summary.get("severe_accidents") or 0),
            "most_dangerous_hour": most_dangerous_hour,
            "most_dangerous_weekday": most_dangerous_weekday,
        },
        "hourly_24": hourly_24,
        "heatmap": heatmap,
        "by_weekday": weekday_totals,
        "by_month": by_month,
        "severity_distribution": severity_dist,
        "road_conditions": road_conds,
        "vehicle_categories": vehicle_categories,
    }


@app.get("/api/analytics/city/{com_code}")
def get_city_analytics(
    com_code: str,
    date_from: str | None = None,
    date_to: str | None = None,
    grav: int | None = None,
    atm: int | None = None,
    catr: int | None = None,
) -> dict[str, Any]:
    city = query_one(
        """
        SELECT c.com_code, c.city_name, c.dep_code, d.dep_name, d.region_name, c.population
        FROM cities c
        JOIN departments d ON d.dep_code = c.dep_code
        WHERE c.com_code = :com_code
        """,
        {"com_code": com_code.strip().upper()},
    )
    if not city:
        raise HTTPException(status_code=404, detail="City not found")

    where_sql, params = build_accident_where(
        date_from=date_from,
        date_to=date_to,
        com_code=com_code,
        grav=grav,
        atm=atm,
        catr=catr,
        alias="a",
    )
    analytics = _compute_location_analytics(where_sql, params)
    return {"scope": "city", "entity": city, **analytics}


@app.get("/api/analytics/department/{dep_code}")
def get_department_analytics(
    dep_code: str,
    date_from: str | None = None,
    date_to: str | None = None,
    grav: int | None = None,
    atm: int | None = None,
    catr: int | None = None,
) -> dict[str, Any]:
    dep = query_one(
        "SELECT dep_code, dep_name, region_code, region_name, is_overseas FROM departments WHERE dep_code = :dep_code",
        {"dep_code": dep_code.strip().upper()},
    )
    if not dep:
        raise HTTPException(status_code=404, detail="Department not found")

    where_sql, params = build_accident_where(
        date_from=date_from,
        date_to=date_to,
        dep_code=dep_code,
        grav=grav,
        atm=atm,
        catr=catr,
        alias="a",
    )
    analytics = _compute_location_analytics(where_sql, params)
    top_cities = query_all(
        f"""
        SELECT a.com_code, c.city_name, COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END) AS fatal_accidents
        FROM accidents a
        JOIN cities c ON c.com_code = a.com_code
        WHERE {where_sql}
        GROUP BY a.com_code, c.city_name
        ORDER BY accidents DESC
        LIMIT 15
        """,
        params,
    )
    return {"scope": "department", "entity": dep, "top_cities": top_cities, **analytics}


@app.get("/api/analytics/time")
def get_time_analytics(
    date_from: str | None = None,
    date_to: str | None = None,
    dep_code: str | None = None,
    com_code: str | None = None,
    grav: int | None = None,
    atm: int | None = None,
    catr: int | None = None,
) -> dict[str, Any]:
    where_sql, params = build_accident_where(
        date_from=date_from,
        date_to=date_to,
        dep_code=dep_code,
        com_code=com_code,
        grav=grav,
        atm=atm,
        catr=catr,
        alias="a",
    )

    loc = _compute_location_analytics(where_sql, params)

    # Hourly severity rate
    hourly_severity = []
    for h in loc["hourly_24"]:
        acc = h["accidents"]
        sev = h["severe_accidents"]
        fat = h["fatal_accidents"]
        hourly_severity.append({
            **h,
            "severe_rate_pct": round(100.0 * sev / acc, 2) if acc > 0 else 0.0,
            "fatal_rate_pct": round(100.0 * fat / acc, 2) if acc > 0 else 0.0,
        })

    # Weekend vs Weekday
    wk_cmp = query_all(
        f"""
        SELECT CASE WHEN a.jour_semaine >= 5 THEN 'Weekend' ELSE 'Weekday' END AS period,
               COUNT(*) AS accidents,
               COUNT(DISTINCT a.date) AS days,
               SUM(CASE WHEN a.max_grav IN (2,3) THEN 1 ELSE 0 END) AS severe_accidents,
               SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END) AS fatal_accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY period
        """,
        params,
    )
    for row in wk_cmp:
        days = max(int(row["days"] or 1), 1)
        row["avg_per_day"] = round(row["accidents"] / days, 1)
        row["severe_rate_pct"] = round(100.0 * row["severe_accidents"] / row["accidents"], 1) if row["accidents"] else 0.0

    # Day vs Night (BAAC lum: 1=Daylight, 2=Twilight, 3/4/5=Night)
    day_night = query_all(
        f"""
        SELECT CASE
                 WHEN a.lum = 1 THEN 'Daylight'
                 WHEN a.lum = 2 THEN 'Twilight / Dawn'
                 ELSE 'Nighttime'
               END AS lighting_period,
               COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav IN (2,3) THEN 1 ELSE 0 END) AS severe_accidents,
               SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END) AS fatal_accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY lighting_period
        ORDER BY accidents DESC
        """,
        params,
    )
    for row in day_night:
        row["severe_rate_pct"] = round(100.0 * row["severe_accidents"] / row["accidents"], 1) if row["accidents"] else 0.0

    # Seasonal breakdown
    seasons_raw = query_all(
        f"""
        SELECT CASE
                 WHEN a.mois IN (12, 1, 2) THEN 'Winter'
                 WHEN a.mois IN (3, 4, 5) THEN 'Spring'
                 WHEN a.mois IN (6, 7, 8) THEN 'Summer'
                 ELSE 'Autumn'
               END AS season,
               COUNT(*) AS accidents,
               SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END) AS fatal_accidents,
               SUM(CASE WHEN a.max_grav IN (2,3) THEN 1 ELSE 0 END) AS severe_accidents
        FROM accidents a
        WHERE {where_sql}
        GROUP BY season
        """,
        params,
    )
    s_order = {"Winter": 0, "Spring": 1, "Summer": 2, "Autumn": 3}
    seasons = sorted(seasons_raw, key=lambda x: s_order.get(x["season"], 9))

    # Dynamic automated insights (100% computed from query output, never hardcoded)
    insights: list[str] = []
    total = loc["summary"]["total_accidents"]
    if total > 0:
        peak_h = loc["summary"]["most_dangerous_hour"]
        low_h = min(hourly_severity, key=lambda x: x["accidents"])
        peak_sev_h = max((h for h in hourly_severity if h["accidents"] >= 5), key=lambda x: x["severe_rate_pct"], default=None)
        peak_wd = loc["summary"]["most_dangerous_weekday"]
        low_wd = min(loc["by_weekday"], key=lambda x: x["accidents"])
        peak_m = max(loc["by_month"], key=lambda x: x["accidents"])

        if peak_h:
            insights.append(
                f"Peak accident hour is {peak_h['label']} with {peak_h['accidents']:,} accidents, compared to the quietest hour at {low_h['label']} ({low_h['accidents']:,} accidents)."
            )
        if peak_wd and low_wd:
            ratio = round(peak_wd["accidents"] / max(low_wd["accidents"], 1), 2)
            insights.append(
                f"{peak_wd['label']} is the most accident-prone weekday ({peak_wd['accidents']:,} accidents), recording {ratio}x more accidents than {low_wd['label']} ({low_wd['accidents']:,})."
            )
        if peak_sev_h:
            insights.append(
                f"Highest severity concentration occurs at {peak_sev_h['label']}, where {peak_sev_h['severe_rate_pct']}% of accidents result in fatal or hospitalized injuries."
            )
        if peak_m["accidents"] > 0:
            insights.append(
                f"{peak_m['label']} records the highest monthly total in the selected slice with {peak_m['accidents']:,} accidents ({peak_m['severe_accidents']:,} severe/fatal)."
            )
        night_row = next((r for r in day_night if r["lighting_period"] == "Nighttime"), None)
        day_row = next((r for r in day_night if r["lighting_period"] == "Daylight"), None)
        if night_row and day_row:
            insights.append(
                f"Nighttime accidents have a {night_row['severe_rate_pct']}% severe/fatal share versus {day_row['severe_rate_pct']}% in full daylight."
            )

    return {
        "summary": loc["summary"],
        "hourly_severity": hourly_severity,
        "heatmap": loc["heatmap"],
        "by_weekday": loc["by_weekday"],
        "by_month": loc["by_month"],
        "seasons": seasons,
        "weekend_vs_weekday": wk_cmp,
        "day_vs_night": day_night,
        "insights": insights,
    }


@app.get("/api/map/departments")
def get_map_departments(
    date_from: str | None = None,
    date_to: str | None = None,
    grav: int | None = None,
    atm: int | None = None,
    catr: int | None = None,
) -> list[dict[str, Any]]:
    where_sql, params = build_accident_where(
        date_from=date_from,
        date_to=date_to,
        grav=grav,
        atm=atm,
        catr=catr,
        alias="a",
    )
    rows = query_all(
        f"""
        SELECT d.dep_code, d.dep_name, d.region_name, d.is_overseas,
               COUNT(a.num_acc) AS accidents,
               COALESCE(SUM(CASE WHEN a.max_grav = 2 THEN 1 ELSE 0 END), 0) AS fatal_accidents,
               COALESCE(SUM(CASE WHEN a.max_grav IN (2,3) THEN 1 ELSE 0 END), 0) AS severe_accidents,
               COALESCE(SUM(a.user_count), 0) AS road_users
        FROM departments d
        LEFT JOIN accidents a ON a.dep_code = d.dep_code AND ({where_sql})
        GROUP BY d.dep_code, d.dep_name, d.region_name, d.is_overseas
        ORDER BY accidents DESC, d.dep_code ASC
        """,
        params,
    )
    for idx, r in enumerate(rows, start=1):
        r["rank"] = idx
        r["severity_rate_pct"] = round(100.0 * r["severe_accidents"] / r["accidents"], 1) if r["accidents"] > 0 else 0.0
    return rows


@app.get("/api/map/geojson")
def get_map_geojson() -> dict[str, Any]:
    gj_path = REF_DIR / "departements.geojson"
    if not gj_path.exists():
        raise HTTPException(status_code=404, detail="GeoJSON not found")
    with open(gj_path, encoding="utf-8") as f:
        gj = json.load(f)
    # Normalize properties for easy Leaflet binding
    for feat in gj.get("features", []):
        p = feat.get("properties", {})
        code = p.get("dep_code")
        name = p.get("dep_name")
        reg = p.get("reg_name")
        p["code"] = code[0] if isinstance(code, list) and code else str(code or "")
        p["nom"] = name[0] if isinstance(name, list) and name else str(name or "")
        p["region"] = reg[0] if isinstance(reg, list) and reg else str(reg or "")
    return gj


@app.get("/api/map/density")
def get_map_density(
    dep_code: str | None = None,
    com_code: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    grav: int | None = None,
    atm: int | None = None,
    catr: int | None = None,
) -> list[tuple[float, float, int]]:
    """One [latitude, longitude, local hour] per valid accident, including coincident events."""
    where_sql, params = build_accident_where(
        date_from=date_from, date_to=date_to, dep_code=dep_code, com_code=com_code,
        grav=grav, atm=atm, catr=catr,
    )
    rows = query_all(
        f"""
        SELECT a.lat, a.long, a.heure
        FROM accidents a
        WHERE a.coord_valid = 1 AND a.lat BETWEEN -90 AND 90
              AND a.long BETWEEN -180 AND 180 AND ({where_sql})
        """,
        params,
    )
    return [(row["lat"], row["long"], row["heure"]) for row in rows]


@app.get("/api/map/points")
def get_map_points(
    dep_code: str | None = None,
    com_code: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    grav: int | None = None,
    limit: int = Query(1500, ge=50, le=5000),
) -> dict[str, Any]:
    where_sql, params = build_accident_where(
        date_from=date_from,
        date_to=date_to,
        dep_code=dep_code,
        com_code=com_code,
        grav=grav,
        alias="a",
    )
    params["limit"] = limit
    points = query_all(
        f"""
        SELECT a.num_acc, a.date, a.hrmn, a.heure, a.dep_code, d.dep_name,
               a.com_code, c.city_name, a.adr, a.lat, a.long, a.max_grav,
               a.fatal_count, a.serious_count, a.vehicle_count, a.user_count
        FROM accidents a
        JOIN departments d ON d.dep_code = a.dep_code
        JOIN cities c ON c.com_code = a.com_code
        WHERE a.coord_valid = 1 AND a.lat IS NOT NULL AND a.long IS NOT NULL AND ({where_sql})
        ORDER BY a.max_grav ASC, a.date DESC
        LIMIT :limit
        """,
        params,
    )
    total_valid = (
        query_one(
            f"SELECT COUNT(*) AS cnt FROM accidents a WHERE a.coord_valid = 1 AND ({where_sql})",
            {k: v for k, v in params.items() if k != "limit"},
        )
        or {}
    ).get("cnt", 0)
    for pt in points:
        pt["severity_label"] = GRAV_LABELS.get(pt["max_grav"], "Unknown")
    return {"total_matching": int(total_valid), "returned": len(points), "points": points}


@app.get("/api/ml/metadata")
def ml_metadata() -> dict[str, Any]:
    return get_ml_metadata()


@app.post("/api/ml/predict")
def ml_predict(req: PredictionRequest) -> dict[str, Any]:
    dep = req.dep_code.strip().upper()
    exists = query_one("SELECT dep_code, dep_name FROM departments WHERE dep_code = :d", {"d": dep})
    if not exists:
        raise HTTPException(status_code=404, detail=f"Unknown department code: {dep}")
    res = predict_risk(
        dep_code=dep,
        heure=req.heure,
        jour_semaine=req.jour_semaine,
        mois=req.mois,
        lum=req.lum,
        atm=req.atm,
        catr=req.catr,
        agg=req.agg,
        int_type=req.int_type,
        vma=req.vma,
    )
    res["department"] = exists
    return res


@app.get("/api/ml/history")
def ml_history(limit: int = Query(20, ge=1, le=100)) -> list[dict[str, Any]]:
    return query_all(
        """
        SELECT p.*, d.dep_name
        FROM prediction_results p
        LEFT JOIN departments d ON d.dep_code = p.dep_code
        ORDER BY p.id DESC
        LIMIT :limit
        """,
        {"limit": limit},
    )


@app.get("/api/data-quality")
def get_data_quality() -> dict[str, Any]:
    report_data: dict[str, Any] = {}
    if REPORT_JSON.exists():
        with open(REPORT_JSON, encoding="utf-8") as f:
            report_data = json.load(f)
    history = query_all("SELECT * FROM import_history ORDER BY id DESC LIMIT 20")
    return {"report": report_data, "import_history": history}


@app.post("/api/etl/run")
def trigger_etl() -> dict[str, Any]:
    report = run_etl()
    reset_engine()
    return {"status": "completed", "report": report}


@app.get("/api/reports/export")
def export_accidents(
    format: str = Query("csv", pattern="^(csv|json)$"),
    date_from: str | None = None,
    date_to: str | None = None,
    dep_code: str | None = None,
    com_code: str | None = None,
    grav: int | None = None,
    limit: int = Query(5000, ge=1, le=55000),
):
    where_sql, params = build_accident_where(
        date_from=date_from,
        date_to=date_to,
        dep_code=dep_code,
        com_code=com_code,
        grav=grav,
        alias="a",
    )
    params["limit"] = limit
    rows = query_all(
        f"""
        SELECT a.num_acc, a.date, a.hrmn, a.heure, a.jour_semaine,
               a.dep_code, d.dep_name, a.com_code, c.city_name,
               a.adr, a.lat, a.long, a.max_grav, a.fatal_count, a.serious_count,
               a.vehicle_count, a.user_count, a.lum, a.atm, a.catr, a.vma
        FROM accidents a
        JOIN departments d ON d.dep_code = a.dep_code
        JOIN cities c ON c.com_code = a.com_code
        WHERE {where_sql}
        ORDER BY a.date ASC, a.hrmn ASC
        LIMIT :limit
        """,
        params,
    )
    if format == "json":
        payload = json.dumps({"is_real_historical_baac": True, "count": len(rows), "records": rows}, ensure_ascii=False, indent=2)
        return StreamingResponse(
            io.BytesIO(payload.encode("utf-8")),
            media_type="application/json",
            headers={"Content-Disposition": "attachment; filename=road_safety_france_export.json"},
        )

    buf = io.StringIO()
    if rows:
        writer = csv.DictWriter(buf, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    return StreamingResponse(
        io.BytesIO(buf.getvalue().encode("utf-8")),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=road_safety_france_export.csv"},
    )


@app.websocket("/ws/simulation")
async def live_simulation_ws(websocket: WebSocket):
    """
    Replay historical 2024 BAAC accidents chronologically from base_final_clean.sqlite.
    Always explicitly tags each event with `is_simulation: true`.
    """
    await websocket.accept()
    dep_code = websocket.query_params.get("dep_code") or None
    speed = float(websocket.query_params.get("speed") or 2.0)
    speed = max(0.5, min(speed, 50.0))

    where_sql, params = build_accident_where(dep_code=dep_code, alias="a")
    params["limit"] = 500
    events = query_all(
        f"""
        SELECT a.num_acc, a.date, a.hrmn, a.heure, a.dep_code, d.dep_name,
               a.com_code, c.city_name, a.adr, a.lat, a.long, a.coord_valid,
               a.max_grav, a.fatal_count, a.serious_count, a.vehicle_count, a.user_count,
               a.atm, a.lum, a.catr
        FROM accidents a
        JOIN departments d ON d.dep_code = a.dep_code
        JOIN cities c ON c.com_code = a.com_code
        WHERE {where_sql}
        ORDER BY a.date ASC, a.hrmn ASC
        LIMIT :limit
        """,
        params,
    )

    paused = False
    idx = 0
    try:
        while True:
            # Non-blocking control check
            try:
                msg = await asyncio.wait_for(websocket.receive_text(), timeout=0.05)
                ctrl = json.loads(msg)
                if ctrl.get("action") == "pause":
                    paused = True
                elif ctrl.get("action") == "resume":
                    paused = False
                elif ctrl.get("action") == "reset":
                    idx = 0
                elif "speed" in ctrl:
                    speed = max(0.5, min(float(ctrl["speed"]), 50.0))
            except asyncio.TimeoutError:
                pass
            except json.JSONDecodeError:
                pass

            if not paused and events:
                ev = dict(events[idx])
                ev["is_simulation"] = True
                ev["simulation_notice"] = "HISTORICAL REPLAY SIMULATION (2024 BAAC) — NOT A LIVE OFFICIAL STREAM"
                ev["severity_label"] = GRAV_LABELS.get(ev["max_grav"], "Unknown")
                ev["weather_label"] = ATM_LABELS.get(ev["atm"], "Unknown")
                ev["road_type_label"] = CATR_LABELS.get(ev["catr"], "Unknown")
                ev["sequence_index"] = idx + 1
                ev["sequence_total"] = len(events)
                await websocket.send_json(ev)
                idx = (idx + 1) % len(events)

            await asyncio.sleep(max(0.08, 1.2 / speed))
    except WebSocketDisconnect:
        return


app.include_router(report_router)

FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith(("api/", "ws/")):
            raise HTTPException(status_code=404, detail="Not found")
        target = (FRONTEND_DIST / full_path).resolve()
        if full_path and target.is_file() and str(target).startswith(str(FRONTEND_DIST.resolve())):
            return FileResponse(target)
        return FileResponse(FRONTEND_DIST / "index.html")
