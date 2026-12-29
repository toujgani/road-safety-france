"""Database connection and SQL query helpers for Road Safety France."""

from __future__ import annotations

import os
import sqlite3
from pathlib import Path
from typing import Any

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_SQLITE_PATH = ROOT_DIR / "base_final_clean.sqlite"


def get_database_url() -> str:
    env_url = os.getenv("DATABASE_URL")
    if env_url:
        return env_url
    return f"sqlite:///{DEFAULT_SQLITE_PATH.as_posix()}"


_engine: Engine | None = None


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        url = get_database_url()
        connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
        _engine = create_engine(url, connect_args=connect_args, pool_pre_ping=True)
    return _engine


def reset_engine() -> None:
    global _engine
    if _engine is not None:
        _engine.dispose()
        _engine = None


def get_sqlite_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DEFAULT_SQLITE_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def build_accident_where(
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
    alias: str = "a",
) -> tuple[str, dict[str, Any]]:
    """Build parameterized SQL WHERE clause for accidents table."""
    clauses = ["1=1"]
    params: dict[str, Any] = {}

    if date_from:
        clauses.append(f"{alias}.date >= :date_from")
        params["date_from"] = date_from
    if date_to:
        clauses.append(f"{alias}.date <= :date_to")
        params["date_to"] = date_to
    if dep_code:
        clauses.append(f"{alias}.dep_code = :dep_code")
        params["dep_code"] = dep_code.strip().upper()
    if com_code:
        clauses.append(f"{alias}.com_code = :com_code")
        params["com_code"] = com_code.strip().upper()
    if grav is not None:
        clauses.append(f"{alias}.max_grav = :grav")
        params["grav"] = grav
    if atm is not None:
        clauses.append(f"{alias}.atm = :atm")
        params["atm"] = atm
    if catr is not None:
        clauses.append(f"{alias}.catr = :catr")
        params["catr"] = catr
    if heure is not None:
        clauses.append(f"{alias}.heure = :heure")
        params["heure"] = heure
    if catv is not None:
        clauses.append(
            f"EXISTS (SELECT 1 FROM vehicles v WHERE v.num_acc = {alias}.num_acc AND v.catv = :catv)"
        )
        params["catv"] = catv
    if catu is not None:
        clauses.append(
            f"EXISTS (SELECT 1 FROM road_users u WHERE u.num_acc = {alias}.num_acc AND u.catu = :catu)"
        )
        params["catu"] = catu

    return " AND ".join(clauses), params


def query_all(sql: str, params: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    eng = get_engine()
    with eng.connect() as conn:
        res = conn.execute(text(sql), params or {})
        cols = list(res.keys())
        return [dict(zip(cols, row)) for row in res.fetchall()]


def query_one(sql: str, params: dict[str, Any] | None = None) -> dict[str, Any] | None:
    rows = query_all(sql, params)
    return rows[0] if rows else None
