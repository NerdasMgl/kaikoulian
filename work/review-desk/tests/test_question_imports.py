"""Exercise ordinary spreadsheet exports through the preview and confirmation APIs."""
import codecs
import io
import re
import sqlite3
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from openpyxl import Workbook

from test_blind_review import reviewer_clients
from question_files import MAX_FILE
from server import create_app


def workbook(rows):
    book = Workbook()
    for row in rows:
        book.active.append(row)
    book.create_sheet("不导入的第二页").append(["第二页的题目"])
    output = io.BytesIO()
    book.save(output)
    book.close()
    return output.getvalue()


def replace_sheet(contents, change):
    output = io.BytesIO()
    with ZipFile(io.BytesIO(contents)) as source, ZipFile(output, "w") as edited:
        for name in source.namelist():
            document = source.read(name)
            if name == "xl/worksheets/sheet1.xml":
                document = change(document)
            edited.writestr(name, document)
    return output.getvalue()


class QuestionImports(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)
        self.clients = reviewer_clients(create_app(self.folder, start_worker=False))
        self.expert = self.clients["uploader"]

    def preview(self, contents, name):
        response = self.expert.post("/api/questions/preview", data={"file": (io.BytesIO(contents), name)})
        response.request.input_stream.close()
        return response

    def confirm(self, rows):
        response = self.expert.post("/api/questions", json={"questions": rows})
        self.assertEqual(response.status_code, 200)
        return response.get_json()

    def test_csv_exports_retain_actual_rows_and_multiline_cells(self):
        expected = [{"title": "午餐", "body": '第一行，甲；\n第二行"请答"。'}]
        for delimiter, encoding, prefix, directive in [
            (",", "utf-8", b"", ""), (",", "utf-8", codecs.BOM_UTF8, ""),
            (",", "gb18030", b"", ""), (";", "utf-8", b"", ""),
            (";", "utf-8", b"", "sep=;\r\n"),
            ("\t", "utf-16-le", codecs.BOM_UTF16_LE, ""),
            ("\t", "utf-16-be", codecs.BOM_UTF16_BE, ""),
        ]:
            with self.subTest(delimiter=delimiter, encoding=encoding, prefix=prefix, directive=directive):
                text = (directive + "序号{d}标题{d}题干\r\n\r\n1{d}午餐{d}"
                        '"第一行，甲；\r\n第二行""请答""。"\r\n').format(d=delimiter)
                result = self.preview(prefix + text.encode(encoding), "讲义 (副本 2).CSV")
                self.assertEqual(result.status_code, 200, result.get_json())
                self.assertEqual(result.get_json()["questions"], expected)
        self.assertFalse(self.expert.get("/api/state").get_json()["questions"])
        self.assertEqual(self.confirm(expected)["created"], 1)
        self.assertEqual(self.confirm(expected)["created"], 0)

    def test_excel_uses_actual_rows_even_when_export_has_stale_dimensions(self):
        contents = workbook([["题干"], ["第一题"], [], ["第二题"]])
        stale_range = replace_sheet(contents, lambda xml: re.sub(br'<dimension ref="[^"]+"', b'<dimension ref="A1"', xml))
        for version in (contents, stale_range):
            result = self.preview(version, "微信保存的题目 (1).XLSX")
            self.assertEqual(result.status_code, 200, result.get_json())
            self.assertEqual(result.get_json()["questions"], [
                {"title": "", "body": "第一题"}, {"title": "", "body": "第二题"}])

    def test_bad_or_oversized_files_are_rejected_without_partial_questions(self):
        valid = workbook([["标题", "题干"], ["演练", "安排？"]])
        truncated_sheet = replace_sheet(valid, lambda xml: xml[:xml.index(b"</sheetData>")])
        cases = [
            (truncated_sheet, "传输中断.xlsx", "另存"),
            (valid[:70], "不完整.xlsx", "另存"),
            ("标题,题干\n有正文,一段\n漏写,".encode(), "待修.csv", "第 3 行"),
            ("标题,题干\n标题,\"未闭合".encode(), "错引号.csv", "引号"),
            (b"\x00"*4, "无法读取.csv", "UTF-8"),
            ("题干\n".encode(), "只有表头.csv", "没有读到"),
            ("题干\n".encode() + ("x\n"*2001).encode(), "超题数.csv", "2000"),
            (b"x" * (MAX_FILE + 1), "过大的.csv", "8 MB"),
            (valid, "旧版格式.xls", ".xlsx"),
        ]
        for contents, name, hint in cases:
            with self.subTest(name=name):
                rejected = self.preview(contents, name)
                self.assertEqual(rejected.status_code, 400)
                self.assertIn(hint, rejected.get_json()["error"])
        self.assertFalse(self.expert.get("/api/state").get_json()["questions"])

    def test_untitled_multiline_import_matches_typed_question_and_legacy_import(self):
        contents = '题干\r\n"情况一\r\n请谈处理。"\r\n'.encode()
        rows = self.preview(contents, "题目.csv").get_json()["questions"]
        typed = self.confirm([{"body": "情况一\n请谈处理。"}])
        imported = self.confirm(rows)
        self.assertEqual(imported["created"], 0)
        self.assertEqual(imported["ids"], typed["ids"])

        # Past versions inferred the first line as the title and kept Excel's CRLF.
        with sqlite3.connect(self.folder / "desk.sqlite3") as db:
            prior = db.execute("INSERT INTO questions(title,body,created_by) VALUES (?,?,?)",
                               ("旧材料", "旧材料\r\n如何改进？", "admin")).lastrowid
        rows = self.preview('题干\n"旧材料\n如何改进？"'.encode(), "备份.csv").get_json()["questions"]
        replay = self.confirm(rows)
        self.assertEqual((replay["ids"], replay["created"]), ([prior], 0))
        old = next(q for q in self.expert.get("/api/state").get_json()["questions"] if q["id"] == prior)
        self.assertTrue(old["can_delete"])
        other_title = self.confirm([{"title": "另一套材料", "body": "旧材料\n如何改进？"}])
        self.assertEqual(other_title["created"], 1)
