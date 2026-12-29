"""Read-only report queries shared by the PDF and the Excel template."""
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
import json
from typing import Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from sqlalchemy import text

from .baac_labels import MONTH_LABELS, GRAV_LABELS, CATR_LABELS, ATM_LABELS
from .db import ROOT_DIR, build_accident_where, get_engine

ASSETS = Path(__file__).parent / "report_assets"
LABELS = json.loads((ROOT_DIR / "frontend/src/languages.json").read_text("utf-8"))
router = APIRouter()


class Report:
    def __init__(self, connection, language, **filters):
        self.connection = connection
        self.lang = language
        self.where, self.params = build_accident_where(**filters)
        self.stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        self.totals = Counter()
        self.departments = {}
        self.months = [Counter() for _ in range(12)]
        self.hours = [Counter() for _ in range(24)]
        self.points = []
        self.weather = Counter()
        self.place = self.t("France")
        for row in self.rows("""a.dep_code,d.dep_name,c.city_name,a.mois,a.heure,a.max_grav,
                a.user_count,a.vehicle_count,a.fatal_count,a.serious_count,a.slight_count,
                a.uninjured_count,a.atm,a.coord_valid,a.lat,a.long""", names=True):
            dep, name, city, month, hour, severity, users, vehicles, deaths, serious, slight, safe, weather, valid, lat, lon = row
            if filters.get("com_code"):
                self.place = city + " · " + filters["com_code"]
            elif filters.get("dep_code"):
                self.place = name + " · " + dep
            if valid and lat is not None and lon is not None and -90 <= lat <= 90 and -180 <= lon <= 180:
                self.points.append((lat, lon))
            counts = self.departments.setdefault((dep, name), Counter())
            for bucket in (self.totals, self.months[month - 1], self.hours[hour], counts):
                bucket["n"] += 1
                bucket[severity] += 1
                bucket["deaths"] += deaths
                bucket["serious"] += serious
            self.totals.update(users=users, vehicles=vehicles, slight=slight, safe=safe)
            self.weather[weather] += 1
        self.ranking = sorted(self.departments.items(), key=lambda pair: (-pair[1]["n"], pair[0]))
        self.n = self.totals["n"]
        start, end = filters.get("date_from") or "2024-01-01", filters.get("date_to") or "2024-12-31"
        self.period = f"{start}  /  {end}"
        parts = [self.place, self.period]
        for key, labels in (("grav", GRAV_LABELS), ("atm", ATM_LABELS), ("catr", CATR_LABELS)):
            if filters.get(key) is not None:
                parts.append(self.t(labels.get(filters[key], "Unknown")))
        self.scope = "   ·   ".join(parts)
        self.month_names = [self.t(v) for v in MONTH_LABELS.values()]
        self.models = json.loads((ROOT_DIR / "ml/artifacts/ml_metadata.json").read_text("utf-8"))

    def t(self, key):
        if self.lang == "en" or key not in LABELS:
            return key
        return LABELS[key][0 if self.lang == "fr" else 1]

    def rows(self, fields, join="", names=False, order=""):
        if names:
            join += " JOIN departments d ON a.dep_code=d.dep_code JOIN cities c ON a.com_code=c.com_code"
        sql = text(f"SELECT {fields} FROM accidents a {join} WHERE {self.where} {order}")
        yield from self.connection.execute(sql, self.params)

    def scores(self):
        for key, title in (("occurrence", "Occurrence"), ("severity", "Severity")):
            data = self.models[key]
            for b in data["benchmarks"]:
                yield [self.t(title), b["model"], self.t("Yes" if b["model"] == data["selected_model"] else "No"),
                       b["roc_auc"], b["pr_auc"], b["brier_score"], b["log_loss"]]


@router.get("/api/reports/{kind}", response_class=Response)
def download_report(kind: Literal["pdf", "xlsx"], lang: Literal["fr", "en", "ar"] = "fr",
                    date_from: str | None = None, date_to: str | None = None,
                    dep_code: str | None = None, com_code: str | None = None,
                    grav: int | None = None, atm: int | None = None, catr: int | None = None):
    from .report_excel import excel_report
    from .report_pdf import pdf_report
    with get_engine().connect() as connection:
        report = Report(connection, lang, date_from=date_from, date_to=date_to, dep_code=dep_code,
                        com_code=com_code, grav=grav, atm=atm, catr=catr)
        if not report.n:
            raise HTTPException(404, report.t("No matching accidents"))
        if kind == "pdf":
            content, mime = pdf_report(report), "application/pdf"
        else:
            content = excel_report(report)
            mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return Response(content, media_type=mime, headers={
        "Content-Disposition": f'attachment; filename="BAAC-2024-{lang}.{kind}"',
        "Cache-Control": "no-store",
    })
