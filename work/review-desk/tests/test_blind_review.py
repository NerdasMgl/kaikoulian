"""Run from review-desk with: python -m unittest discover -s tests -v."""
import io
import sys
import tempfile
import threading
import time
import unittest
import wave
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import create_app, entry_links


def wav():
    """A genuine little WAV; the deterministic transcriber below supplies its text."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as audio:
        audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        audio.writeframes(b"\0\0" * 16000)
    buffer.seek(0)
    return buffer


def reviewer_clients(app):
    result = {}
    for role, link in entry_links(app).items():
        client = app.test_client()
        response = client.get(urlsplit(link).path)
        if response.status_code not in {302, 303}:
            raise AssertionError(f"Entering {role} failed ({response.status_code})")
        client.environ_base["HTTP_X_DESK_ROLE"] = role
        result[role] = client
    return result


class DeskWorkflow(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.app = create_app(data_dir=Path(self.folder.name), start_worker=False)
        self.clients = reviewer_clients(self.app)
        self.admin = self.clients["admin"]
        self.first = self.clients["uploader"]
        self.second = self.clients["reviewer"]

    def state(self, client):
        response = client.get("/api/state")
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        return response.get_json()

    def ok(self, response):
        self.assertGreaterEqual(response.status_code, 200)
        self.assertLess(response.status_code, 300, response.get_data(as_text=True))
        return response.get_json()

    def forbidden(self, response):
        self.assertIn(response.status_code, (401, 403, 404))

    def assert_audio(self, client, url):
        with client.get(url) as response:
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.data, wav().getvalue())

    def question(self, client, prefix=""):
        body = {"questions": [{"title": prefix + "活动组织", "body": "你会如何筹备读书会？"},
                              {"title": prefix + "人际关系", "body": "你会如何与同事沟通？"}]}
        return self.ok(client.post("/api/questions", json=body))["ids"][0]

    def upload(self, client, question_id, student):
        response = client.post(f"/api/questions/{question_id}/answers", data={
            "student": student, "audio": (wav(), "回答.wav")})
        return self.ok(response)["id"]

    def answer(self, client, aid):
        return next(answer for question in self.state(client)["questions"]
                    for answer in question["answers"] if answer["id"] == aid)

    def test_roles_audio_and_persistence(self):
        guest = self.app.test_client()
        self.forbidden(guest.get("/api/state"))
        for role, client in self.clients.items():
            self.assertEqual(self.state(client)["role"], role)

        question = self.question(self.first)
        self.question(self.admin, "另一组")
        self.ok(self.second.post("/api/questions", json={
            "questions": [{"title": "测试题", "body": "测试题干"}]}))
        aid = self.upload(self.first, question, "学生甲")
        self.assertEqual(self.upload(self.first, question, "学生甲"), aid)
        other = self.upload(self.first, question, "学生乙")
        self.assertNotEqual(aid, other)
        self.ok(self.second.post(f"/api/questions/{question}/answers", data={
            "student": "学生丙", "audio": (wav(), "回答.wav")}))
        edit = f"/api/answers/{aid}/transcript"
        self.ok(self.first.patch(edit, json={"text": "初稿"}))
        self.ok(self.second.patch(edit, json={"text":"共同核对"}))
        self.ok(self.admin.patch(edit, json={"text": "管理员核对的转写"}))

        endpoint = f"/api/answers/{aid}/review"
        self.ok(self.first.post(endpoint, data={"audio": (wav(), "语音点评.wav")}))
        self.ok(self.first.post(endpoint, data={"text": "第一位老师补充的文字"}))
        self.assertEqual(self.answer(self.second, aid)["reviews"], [])
        self.forbidden(self.second.get(f"/media/reviewer/review/{aid}/uploader"))
        self.ok(self.second.post(endpoint, data={"text": "第二位老师独立的文字"}))
        self.assertIsNone(self.answer(self.second, aid)["reviews"][0]["audio_url"])
        self.ok(self.second.post(endpoint, data={"audio": (wav(), "点评.wav")}))
        self.forbidden(self.admin.post(endpoint, data={"text": "不是提交点评的角色"}))
        for role, client in (("uploader", self.first), ("reviewer", self.second)):
            answers = self.answer(client, aid)
            self.assertEqual(answers["transcript"], "管理员核对的转写")
            self.assertTrue(answers["transcript_checked"])
            self.assertEqual({r["role"] for r in answers["reviews"]}, {"uploader","reviewer"})
            self.assert_audio(client, answers["audio_url"])
            own_audio = next(r["audio_url"] for r in answers["reviews"] if r["role"]==role)
            self.assertTrue(own_audio)
            self.assert_audio(client, own_audio)
            other_client = self.second if role == "uploader" else self.first
            self.forbidden(other_client.get(own_audio))
            self.forbidden(guest.get(own_audio))
            self.assertFalse(self.answer(client, other)["reviews"])

        admin_answer = self.answer(self.admin, aid)
        reviews = {r["role"]: r for r in admin_answer["reviews"]}
        self.assertEqual(reviews["uploader"]["text"], "第一位老师补充的文字")
        self.assertEqual(reviews["reviewer"]["text"], "第二位老师独立的文字")
        for review in reviews.values():
            self.assert_audio(self.admin, review["audio_url"])

        reopened = create_app(data_dir=Path(self.folder.name), start_worker=False)
        self.assertEqual(entry_links(self.app), entry_links(reopened))
        self.assertEqual(self.answer(reviewer_clients(reopened)["admin"], aid), admin_answer)

    def test_teacher_previews_spreadsheet_before_adding(self):
        from openpyxl import Workbook
        workbook = Workbook()
        sheet = workbook.active
        sheet.append(["序号", "标题", "题干"])
        sheet.append([1, "沟通", "社区座谈怎样准备？"])
        sheet.append([2, "协调", "请说明活动期间如何协调。"])
        original = io.BytesIO()
        workbook.save(original)
        workbook.close()
        files = [(original.getvalue(), "例题.xlsx"),
                 ("序号,标题,题干\n1,沟通,社区座谈怎样准备？\n2,协调,请说明活动期间如何协调。".encode("gb18030"), "例题.csv")]
        for contents, filename in files:
            with self.subTest(filename=filename):
                preview = self.ok(self.first.post("/api/questions/preview", data={
                    "file": (io.BytesIO(contents), filename)}))["questions"]
                self.assertEqual([row["title"] for row in preview], ["沟通", "协调"])
                self.assertFalse(self.state(self.first)["questions"])
        self.ok(self.second.post("/api/questions/preview", data={
            "file": (io.BytesIO(original.getvalue()), "例题.xlsx")}))
        self.assertEqual(self.ok(self.first.post("/api/questions", json={"questions": preview}))["created"], 2)

    def test_transcription_failure_retry_and_review_audio(self):
        failures = []
        def transcribe(path):
            self.assertGreater(Path(path).stat().st_size, 44)
            if not failures:
                failures.append(True)
                raise ValueError("测试转写暂时失败")
            return "这是一段转写结果"

        app = create_app(data_dir=Path(self.folder.name), start_worker=True,
                         transcriber=transcribe)
        self.addCleanup(app.extensions["review_worker"].stop)
        clients = reviewer_clients(app)
        first = clients["uploader"]
        second = clients["reviewer"]
        aid = self.upload(first, self.question(first), "学生甲")

        def wait_status(wanted):
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                answer = self.answer(first, aid)
                if answer["transcript_status"] == wanted:
                    return answer
                time.sleep(0.05)
            self.fail(f"Expected {wanted}, last status was {answer['transcript_status']}")

        failed = wait_status("failed")
        self.assertTrue(failed["transcript_error"])
        self.assert_audio(first, failed["audio_url"])
        self.ok(second.post(f"/api/answers/{aid}/retry"))
        self.assertEqual(wait_status("ready")["transcript"], "这是一段转写结果")
        result = self.ok(second.post("/api/transcribe", data={"audio": (wav(), "点评.wav")}))
        self.assertEqual(result["text"], "这是一段转写结果")

    def test_manual_correction_while_recognizer_runs(self):
        started = threading.Event()
        finish = threading.Event()

        def transcribe(path):
            started.set()
            if not finish.wait(8):
                raise RuntimeError("转写等待超时")
            return "晚到的自动稿"

        app = create_app(data_dir=Path(self.folder.name), start_worker=True,
                         transcriber=transcribe)
        worker = app.extensions["review_worker"]
        self.addCleanup(worker.stop)
        self.addCleanup(finish.set)
        roles = reviewer_clients(app)
        aid = self.upload(roles["uploader"], self.question(roles["uploader"]), "学生乙")
        self.assertTrue(started.wait(5), "转写没有开始")
        self.ok(roles["admin"].patch(f"/api/answers/{aid}/transcript",
                                     json={"text": "已经核对过的稿子"}))
        finish.set()
        worker.stop()
        saved = self.answer(roles["admin"], aid)
        self.assertEqual(saved["transcript"], "已经核对过的稿子")
        self.assertTrue(saved["transcript_checked"])


if __name__ == "__main__":
    unittest.main()
