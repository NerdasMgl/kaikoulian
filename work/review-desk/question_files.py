"""Read a teacher's spreadsheet into a preview. Nothing is written until confirmed."""
import csv
import io
from codecs import BOM_UTF16_BE, BOM_UTF16_LE, BOM_UTF8
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from defusedxml.common import DefusedXmlException
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from xml.etree.ElementTree import ParseError


MAX_FILE = 8 * 1024 * 1024
BODY_NAMES = {"题干", "题目正文", "题目内容", "正文", "试题内容", "内容", "body", "question"}
TITLE_NAMES = {"标题", "题名", "题目标题", "名称", "title"}
NUMBER_NAMES = {"序号", "题号", "编号", "id"}
HEADER_NAMES = BODY_NAMES | TITLE_NAMES | NUMBER_NAMES | {"题目"}


class QuestionFileError(ValueError):
    """A validation message suitable for the import dialog."""


def questions_from_rows(rows):
    result = []
    mapping = None
    for index, row in enumerate(rows, start=1):
        cells = [str(value).strip() if value is not None else "" for value in row]
        while cells and not cells[-1]:
            cells.pop()
        if not cells:
            continue
        if mapping is None:
            names = [name.lower() for name in cells]
            body = next((i for i, name in enumerate(names) if name in BODY_NAMES), None)
            title = next((i for i, name in enumerate(names) if name in TITLE_NAMES), None)
            if "题目" in names:
                if body is None:
                    body = names.index("题目")
                elif title is None:
                    title = names.index("题目")
            if body is not None:
                mapping = (title, body)
                continue
            if names[0] in NUMBER_NAMES or title is not None:
                raise QuestionFileError("表头需要包含“题干”或“题目”列，可另加“标题”列。")
            mapping = ()
        if mapping:
            title_index, body_index = mapping
            title = cells[title_index] if title_index is not None and title_index < len(cells) else ""
            body = cells[body_index] if body_index < len(cells) else ""
        else:
            if len(cells) >= 2 and cells[0].isdigit():
                cells = cells[1:]
            if len(cells) > 2:
                raise QuestionFileError(f"第 {index} 行有多列。请用“标题”和“题干”表头标明要导入的列。")
            title, body = (cells[0], cells[1]) if len(cells) == 2 else ("", cells[0])
        if not body:
            raise QuestionFileError(f"第 {index} 行缺少题干，请补全后再导入。")
        body = body.replace("\r\n", "\n").replace("\r", "\n")
        if len(body) > 50000 or len(title) > 500:
            raise QuestionFileError(f"第 {index} 行超过长度限制，请检查标题和题干是否放在正确的列。")
        result.append({"title": title, "body": body})
        if len(result) > 2000:
            raise QuestionFileError("请将文件分成每批最多 2000 道题，分批导入。")
    if not result:
        raise QuestionFileError("没有读到题目，请在表头下面每行填写一道题。")
    return result


def read_csv(data):
    try:
        if data.startswith((BOM_UTF16_LE, BOM_UTF16_BE)):
            content = data.decode("utf-16")
        elif data.startswith(BOM_UTF8):
            content = data.decode("utf-8-sig")
        else:
            try:
                content = data.decode("utf-8")
            except UnicodeDecodeError:
                content = data.decode("gb18030")
    except UnicodeDecodeError as exc:
        raise QuestionFileError("CSV 编码无法读取，请用 UTF-8 格式重新导出。") from exc
    if "\0" in content:
        raise QuestionFileError("CSV 中含有无法读取的字符，请用 UTF-8 格式重新导出。")
    with io.StringIO(content, newline="") as lines:
        # Excel can declare the separator or use a tab/semicolon for some locales.
        # Only infer from column labels, so punctuation inside a question stays intact.
        first_line = next((line for line in lines if line.strip()), "")
        first = first_line.rstrip("\r\n")
        try:
            if first.lower() in ("sep=,", "sep=;", "sep=\t"):
                delimiter = first[-1]
            else:
                delimiter = ","
                for candidate in (",", ";", "\t"):
                    fields = next(csv.reader([first], delimiter=candidate), [])
                    if len(fields) > 1 and any(cell.strip().lower() in HEADER_NAMES for cell in fields):
                        delimiter = candidate
                        break
                # Rewind to keep leading blank rows in validation row numbers.
                lines.seek(0)
            return questions_from_rows(csv.reader(lines, delimiter=delimiter, strict=True))
        except csv.Error as exc:
            raise QuestionFileError("CSV 格式有误，请检查分隔符、引号和换行。") from exc


def worksheet_rows(sheet):
    message = "首张工作表范围过大，请将有题目的行和列复制到新工作簿后导入。"
    if (sheet.max_column or 0) > 256 or (sheet.max_row or 0) > 10000:
        raise QuestionFileError(message)
    # Some spreadsheet exporters write A1 or omit the stored range despite having
    # multiple rows. Read the real range and enforce the same limits while streaming.
    sheet.reset_dimensions()
    for index, row in enumerate(sheet.values, start=1):
        if index > 10000 or len(row) > 256:
            raise QuestionFileError(message)
        yield row


def parse_question_file(upload):
    extension = Path(upload.filename or "").suffix.lower()
    data = upload.read(MAX_FILE + 1)
    if len(data) > MAX_FILE:
        raise QuestionFileError("题目文件超过 8 MB，请分成几份导入。")
    if extension == ".csv":
        return read_csv(data)
    if extension != ".xlsx":
        raise QuestionFileError("请选择 .xlsx 或 .csv 格式的题目文件。")
    try:
        with ZipFile(io.BytesIO(data)) as archive:
            if sum(entry.file_size for entry in archive.infolist()) > 40 * 1024 * 1024:
                raise QuestionFileError("工作簿解压后过大，请另存只包含题目的工作表。")
        book = load_workbook(io.BytesIO(data), read_only=True, data_only=True, keep_links=False)
        try:
            if not book.worksheets:
                raise QuestionFileError("Excel 文件中找不到工作表。")
            return questions_from_rows(worksheet_rows(book.worksheets[0]))
        finally:
            book.close()
    except QuestionFileError:
        raise
    except (BadZipFile, KeyError, IndexError, InvalidFileException, OSError, ParseError,
            DefusedXmlException, ValueError, TypeError) as exc:
        raise QuestionFileError("无法读取 Excel 文件，请另存为 .xlsx 后再试。") from exc
