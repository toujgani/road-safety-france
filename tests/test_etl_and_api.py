"""Automated verification tests for Road Safety France ETL, SQLite DB, ML, and API."""

from __future__ import annotations

import hashlib
import sqlite3
import unittest
from pathlib import Path

from backend.main import (
    PredictionRequest,
    get_city_analytics,
    get_data_quality,
    get_department_analytics,
    get_map_departments,
    get_map_density,
    get_overview,
    get_time_analytics,
    health_check,
    ml_metadata,
    ml_predict,
)

ROOT_DIR = Path(__file__).resolve().parent.parent


class TestRoadSafetyFrance(unittest.TestCase):
    def test_density_complete_valid_coordinates(self):
        points = get_map_density()
        self.assertEqual(len(points), 54399)
        self.assertTrue(all(-90 <= lat <= 90 and -180 <= lon <= 180 and 0 <= h < 24
                            for lat, lon, h in points))

    def test_density_matches_filtered_events(self):
        with sqlite3.connect(ROOT_DIR / "base_final_clean.sqlite") as db:
            rows = db.execute(
                "SELECT lat, long, heure FROM accidents WHERE coord_valid=1 "
                "AND dep_code='75' AND com_code='75116' AND date BETWEEN '2024-03-01' AND '2024-09-30' "
                "AND max_grav=4 AND atm=1 AND catr=4"
            ).fetchall()
        self.assertTrue(rows)
        self.assertCountEqual(get_map_density(
            date_from="2024-03-01", date_to="2024-09-30", dep_code="75", com_code="75116",
            grav=4, atm=1, catr=4), rows)
        self.assertEqual(get_map_density(date_to="2023-12-31"), [])

    def test_original_preserved_identical_to_backup(self):
        orig = ROOT_DIR / "base_finale.csv"
        backup = ROOT_DIR / "data" / "raw" / "base_finale_backup.csv"
        self.assertTrue(orig.exists(), "Original base_finale.csv must exist untouched")
        self.assertTrue(backup.exists(), "Backup file must exist")
        h_orig = hashlib.sha256(orig.read_bytes()).hexdigest()
        h_bak = hashlib.sha256(backup.read_bytes()).hexdigest()
        self.assertEqual(h_orig, h_bak)

    def test_cleaned_sqlite_indexes_and_counts(self):
        db_path = ROOT_DIR / "base_final_clean.sqlite"
        self.assertTrue(db_path.exists())
        conn = sqlite3.connect(db_path)
        acc_cnt = conn.execute("SELECT COUNT(*) FROM accidents").fetchone()[0]
        veh_cnt = conn.execute("SELECT COUNT(*) FROM vehicles").fetchone()[0]
        usr_cnt = conn.execute("SELECT COUNT(*) FROM road_users").fetchone()[0]
        dep_cnt = conn.execute("SELECT COUNT(*) FROM departments").fetchone()[0]
        com_cnt = conn.execute("SELECT COUNT(*) FROM cities").fetchone()[0]
        indexes = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='index'").fetchall()]
        conn.close()

        self.assertEqual(acc_cnt, 54402)
        self.assertEqual(veh_cnt, 92654)
        self.assertEqual(usr_cnt, 125187)
        self.assertEqual(dep_cnt, 107)
        self.assertEqual(com_cnt, 11285)
        for req_idx in [
            "idx_accidents_com",
            "idx_accidents_dep",
            "idx_accidents_date",
            "idx_accidents_heure",
            "idx_accidents_grav",
            "idx_vehicles_catv",
            "idx_users_catu",
        ]:
            self.assertIn(req_idx, indexes)

    def test_coordinates_repaired_and_validated(self):
        conn = sqlite3.connect(ROOT_DIR / "base_final_clean.sqlite")
        repaired = conn.execute("SELECT COUNT(*) FROM accidents WHERE coord_corrected = 1").fetchone()[0]
        invalid = conn.execute("SELECT COUNT(*) FROM accidents WHERE coord_valid = 0").fetchone()[0]
        # Verify 2B033 Bastia swapped coord is now lat ~42.67, long ~9.44
        row = conn.execute("SELECT lat, long FROM accidents WHERE num_acc = 202400008235").fetchone()
        conn.close()
        self.assertEqual(repaired, 9)
        self.assertEqual(invalid, 3)
        self.assertAlmostEqual(row[0], 42.6772, places=3)
        self.assertAlmostEqual(row[1], 9.4446, places=3)

    def test_overview_no_join_inflation(self):
        ov = get_overview()
        self.assertEqual(ov["kpis"]["total_accidents"], 54402)
        self.assertEqual(ov["kpis"]["total_vehicles"], 92654)
        self.assertEqual(ov["kpis"]["total_users"], 125187)
        self.assertEqual(sum(h["accidents"] for h in ov["charts"]["by_hour"]), 54402)
        self.assertEqual(sum(m["accidents"] for m in ov["charts"]["by_month"]), 54402)

    def test_city_and_department_24h_analytics(self):
        city = get_city_analytics("75116")
        self.assertEqual(len(city["hourly_24"]), 24)
        self.assertEqual(len(city["heatmap"]), 7)
        self.assertEqual(sum(h["accidents"] for h in city["hourly_24"]), city["summary"]["total_accidents"])

        dep = get_department_analytics("75")
        self.assertEqual(dep["summary"]["total_accidents"], 4191)
        self.assertEqual(len(dep["hourly_24"]), 24)

    def test_time_map_ml_and_quality(self):
        t = get_time_analytics()
        self.assertGreaterEqual(len(t["insights"]), 4)
        m = get_map_departments()
        self.assertEqual(len(m), 107)
        meta = ml_metadata()
        self.assertEqual(len(meta["occurrence"]["benchmarks"]), 3)
        self.assertEqual(len(meta["severity"]["benchmarks"]), 3)
        pred = ml_predict(PredictionRequest(dep_code="75", heure=17, jour_semaine=4, mois=10), )
        self.assertTrue(0.0 <= pred["occurrence_probability"] <= 1.0)
        self.assertEqual(len(pred["hourly_curve"]), 24)
        dq = get_data_quality()
        self.assertEqual(dq["report"]["cleaned_record_count"], 125187)
        h = health_check()
        self.assertEqual(h["status"], "ok")


if __name__ == "__main__":
    unittest.main()
