#!/usr/bin/env python3
"""
Unit tests for scripts/export-live-excel.py formula prefix sanitization and workbook generation.
"""
import importlib.util
import os
import tempfile
import unittest
from datetime import datetime

try:
    import openpyxl
    HAS_OPENPYXL = True
except ImportError:
    HAS_OPENPYXL = False


def _load_export_module():
    script_path = os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", "export-live-excel.py")
    )
    spec = importlib.util.spec_from_file_location("export_live_excel", script_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


export_live_excel = _load_export_module()
sanitize_excel_cell = export_live_excel.sanitize_excel_cell


class TestSanitizeExcelCell(unittest.TestCase):
    def test_neutralizes_direct_formula_prefixes(self):
        payloads = [
            "=CMD|' /C calc'!A0",
            "=1+1",
            "+1+1",
            "-1+1",
            "@SUM(A1:A10)",
            "\t=1+1",
            "\tIndented",
            "\r=1+1",
            "\rCarriage",
        ]
        for payload in payloads:
            with self.subTest(payload=payload):
                self.assertEqual(sanitize_excel_cell(payload), f"'{payload}")

    def test_neutralizes_leading_ascii_whitespace_before_formula_prefixes(self):
        payloads = [
            " =1+1",
            "   =HYPERLINK(\"http://evil.example\")",
            " +2+2",
            "  -3+1",
            " @SUM(A1:A2)",
            "\n=1+1",
            " \t=1+1",
            " \r=1+1",
            " \tplain",
            " \rplain",
            "\x0b=1+1",
            "\x0c+1",
        ]
        for payload in payloads:
            with self.subTest(payload=payload):
                self.assertEqual(sanitize_excel_cell(payload), f"'{payload}")

    def test_preserves_normal_strings_none_and_numbers(self):
        self.assertEqual(sanitize_excel_cell(None), "")
        self.assertEqual(sanitize_excel_cell(""), "")
        self.assertEqual(sanitize_excel_cell("   "), "   ")
        self.assertEqual(sanitize_excel_cell("Max Mustermann"), "Max Mustermann")
        self.assertEqual(sanitize_excel_cell("  Normal text with = inside"), "  Normal text with = inside")
        self.assertEqual(sanitize_excel_cell("Note: 2+2=4"), "Note: 2+2=4")
        self.assertEqual(sanitize_excel_cell(0), 0)
        self.assertEqual(sanitize_excel_cell(42), 42)
        self.assertEqual(sanitize_excel_cell(-3), -3)
        self.assertEqual(sanitize_excel_cell(3.14), 3.14)


@unittest.skipUnless(HAS_OPENPYXL, "openpyxl is required for workbook generation tests")
class TestWorkbookGeneration(unittest.TestCase):
    def test_workbook_neutralizes_formulas_and_preserves_numbers(self):
        dt = datetime(2026, 3, 15, 10, 30)

        rows1 = [
            (101, "=1+1", " 2A", "@Rank", 3, 0, 0, 0),
            (102, "Normal Name", "3B", "Geselle", 0, 2, 1, 1),
        ]
        rows2 = [
            (dt, "+Pupil", "-Class", 2, "@Stage", "\tStatus", "\rSL", " =HYPERLINK(\"http://evil\")"),
            (dt, "Anna", "1A", -1, "Elterngespräch", "Offen", "ME", None),
            (None, "Ben", "1B", 0, "Hinweis", "Erledigt", "SL", "Normale Notiz"),
        ]
        rows3_cards = [
            (dt, "Gelbe Karte", "=Name", "+Class", " @TR", "-Note", "Aktiv"),
            (dt, "Grüne Karte", "Clara", "4A", "ME", "Sehr hilfsbereit", "Aktiv"),
        ]
        rows3_timeouts = [
            (dt, "Time-Out (LW)", "\tPupil", "\rClass", "=SL", " =CMD|' /C calc'!A0", "Aktiv"),
            (dt, "Time-Out (LW)", "David", "4B", "ME", None, "Erledigt"),
        ]

        wb = export_live_excel.build_workbook(rows1, rows2, rows3_cards, rows3_timeouts)

        ws1 = wb["Schüler & Verhaltensstatus"]
        ws2 = wb["Maßnahmen & Interventionen"]
        ws3 = wb["Karten & Time-Outs"]

        # Sheet 1: formula-prefixed strings are neutralized as strings; numbers stay numeric
        self.assertEqual(ws1.cell(row=2, column=1).value, 101)
        self.assertEqual(ws1.cell(row=2, column=1).data_type, "n")
        self.assertEqual(ws1.cell(row=2, column=2).value, "'=1+1")
        self.assertEqual(ws1.cell(row=2, column=2).data_type, "s")
        self.assertEqual(ws1.cell(row=2, column=3).value, " 2A")
        self.assertEqual(ws1.cell(row=2, column=3).data_type, "s")
        self.assertEqual(ws1.cell(row=2, column=4).value, "'@Rank")
        self.assertEqual(ws1.cell(row=2, column=4).data_type, "s")
        for col_idx, expected in [(5, 3), (6, 0), (7, 0), (8, 0)]:
            cell = ws1.cell(row=2, column=col_idx)
            self.assertEqual(cell.value, expected)
            self.assertEqual(cell.data_type, "n")
        self.assertEqual(ws1.cell(row=2, column=9).value, "Sehr gut")
        self.assertEqual(ws1.cell(row=2, column=9).data_type, "s")

        # Sheet 1 row 3: normal text unchanged
        self.assertEqual(ws1.cell(row=3, column=2).value, "Normal Name")
        self.assertEqual(ws1.cell(row=3, column=2).data_type, "s")

        # Sheet 2: formula strings neutralized, slevel kept as int with +#;-#;0 number format
        self.assertEqual(ws2.cell(row=2, column=2).value, "'+Pupil")
        self.assertEqual(ws2.cell(row=2, column=2).data_type, "s")
        self.assertEqual(ws2.cell(row=2, column=3).value, "'-Class")
        self.assertEqual(ws2.cell(row=2, column=3).data_type, "s")
        slevel_pos = ws2.cell(row=2, column=4)
        self.assertEqual(slevel_pos.value, 2)
        self.assertEqual(slevel_pos.data_type, "n")
        self.assertEqual(slevel_pos.number_format, "+#;-#;0")
        self.assertEqual(ws2.cell(row=2, column=5).value, "'@Stage")
        self.assertEqual(ws2.cell(row=2, column=5).data_type, "s")
        self.assertEqual(ws2.cell(row=2, column=6).value, "'\tStatus")
        self.assertEqual(ws2.cell(row=2, column=6).data_type, "s")
        self.assertEqual(ws2.cell(row=2, column=7).value, "'\rSL")
        self.assertEqual(ws2.cell(row=2, column=7).data_type, "s")
        self.assertEqual(ws2.cell(row=2, column=8).value, "' =HYPERLINK(\"http://evil\")")
        self.assertEqual(ws2.cell(row=2, column=8).data_type, "s")

        slevel_neg = ws2.cell(row=3, column=4)
        self.assertEqual(slevel_neg.value, -1)
        self.assertEqual(slevel_neg.data_type, "n")
        self.assertEqual(slevel_neg.number_format, "+#;-#;0")
        self.assertEqual(ws2.cell(row=3, column=8).value, "")

        slevel_zero = ws2.cell(row=4, column=4)
        self.assertEqual(slevel_zero.value, 0)
        self.assertEqual(slevel_zero.data_type, "n")
        self.assertEqual(slevel_zero.number_format, "+#;-#;0")
        self.assertEqual(ws2.cell(row=4, column=1).value, "")
        self.assertEqual(ws2.cell(row=4, column=8).value, "Normale Notiz")

        # Sheet 3: cards and timeouts formula strings neutralized
        self.assertEqual(ws3.cell(row=2, column=3).value, "'=Name")
        self.assertEqual(ws3.cell(row=2, column=3).data_type, "s")
        self.assertEqual(ws3.cell(row=2, column=4).value, "'+Class")
        self.assertEqual(ws3.cell(row=2, column=4).data_type, "s")
        self.assertEqual(ws3.cell(row=2, column=5).value, "' @TR")
        self.assertEqual(ws3.cell(row=2, column=5).data_type, "s")
        self.assertEqual(ws3.cell(row=2, column=6).value, "'-Note")
        self.assertEqual(ws3.cell(row=2, column=6).data_type, "s")

        self.assertEqual(ws3.cell(row=3, column=6).value, "Sehr hilfsbereit")
        self.assertEqual(ws3.cell(row=3, column=6).data_type, "s")

        self.assertEqual(ws3.cell(row=4, column=3).value, "'\tPupil")
        self.assertEqual(ws3.cell(row=4, column=3).data_type, "s")
        self.assertEqual(ws3.cell(row=4, column=4).value, "'\rClass")
        self.assertEqual(ws3.cell(row=4, column=4).data_type, "s")
        self.assertEqual(ws3.cell(row=4, column=5).value, "'=SL")
        self.assertEqual(ws3.cell(row=4, column=5).data_type, "s")
        self.assertEqual(ws3.cell(row=4, column=6).value, "' =CMD|' /C calc'!A0")
        self.assertEqual(ws3.cell(row=4, column=6).data_type, "s")

        self.assertEqual(ws3.cell(row=5, column=6).value, "")

        # Verify round-trip save and reload produces no formula cells anywhere in workbook
        with tempfile.TemporaryDirectory() as tmpdir:
            xlsx_path = os.path.join(tmpdir, "test_overview.xlsx")
            wb.save(xlsx_path)
            reloaded = openpyxl.load_workbook(xlsx_path, data_only=False)
            for sheet in reloaded.worksheets:
                for row in sheet.iter_rows():
                    for cell in row:
                        self.assertNotEqual(
                            cell.data_type,
                            "f",
                            f"Unexpected formula cell at {sheet.title}!{cell.coordinate}: {cell.value!r}",
                        )
            self.assertEqual(reloaded["Schüler & Verhaltensstatus"].cell(row=2, column=2).data_type, "s")
            self.assertEqual(reloaded["Maßnahmen & Interventionen"].cell(row=2, column=4).value, 2)
            self.assertEqual(reloaded["Maßnahmen & Interventionen"].cell(row=2, column=4).number_format, "+#;-#;0")
            self.assertEqual(reloaded["Karten & Time-Outs"].cell(row=4, column=6).data_type, "s")


if __name__ == "__main__":
    unittest.main()
