"""Integration tests for the downloadable reports. No live database writes."""
from io import BytesIO
import unittest
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from fastapi import HTTPException

from backend.reporting import download_report
from backend.report_excel import cell


class TestReports(unittest.TestCase):
    def test_pdf_languages(self):
        for lang in ("fr", "en", "ar"):
            with self.subTest(lang=lang):
                result = download_report("pdf", lang, dep_code="974", grav=2)
                self.assertEqual(result.media_type, "application/pdf")
                self.assertTrue(result.body.startswith(b"%PDF"))
                self.assertIn(b"/Count 3", result.body)
                self.assertIn(b"/FontFile2", result.body)
                self.assertIn(b"/Subtype /Image", result.body)

    def test_excel_languages_and_links(self):
        for lang, title in (("fr", "Synthèse"), ("en", "Summary"), ("ar", "الملخص")):
            with self.subTest(lang=lang):
                result = download_report("xlsx", lang, dep_code="75", grav=2)
                with ZipFile(BytesIO(result.body)) as z:
                    self.assertIsNone(z.testzip())
                    book = ET.fromstring(z.read("xl/workbook.xml"))
                    sheets = book.findall(".//{*}sheet")
                    self.assertEqual(len(sheets), 8)
                    self.assertEqual(sheets[0].get("name"), title)
                    self.assertIn(sheets[1].get("name"), z.read("xl/drawings/charts/chart1.xml").decode())
                    for i in range(1, 9):
                        tab = ET.fromstring(z.read(f"xl/worksheets/sheet{i}.xml"))
                        view = tab.find(".//{*}sheetView")
                        self.assertEqual(view.get("rightToLeft") == "1", lang == "ar")
                        if i == 1:
                            totals = [int(c.find("{*}v").text) for c in tab.findall(".//{*}c")
                                      if c.find("{*}f") is not None]
                            self.assertEqual(totals, [31, 31, 39, 65])
                        if i in (4, 5, 6):
                            rows = tab.findall(".//{*}row")[2:]
                            self.assertEqual(len(rows), {4: 31, 5: 39, 6: 65}[i])
                            self.assertIsNotNone(tab.find("{*}autoFilter"))
                            self.assertIsNotNone(view.find("{*}pane"))
                            ids = {row[0].find(".//{*}t").text for row in rows}
                            if i == 4:
                                accident_ids = ids
                            else:
                                self.assertEqual(ids, accident_ids)

    def test_no_data(self):
        with self.assertRaises(HTTPException) as caught:
            download_report("pdf", date_to="2023-12-31")
        self.assertEqual(caught.exception.status_code, 404)

    def test_literal_address(self):
        xml = cell("H3", 0, "=1+2 & <rue>")
        self.assertNotIn("<x:f>", xml)
        self.assertIn("inlineStr", xml)
        self.assertIn("&amp; &lt;rue&gt;", xml)
