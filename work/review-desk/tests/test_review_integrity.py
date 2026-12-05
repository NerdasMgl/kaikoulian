import io
import tempfile
import threading
import unittest
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from test_blind_review import reviewer_clients
from server import create_app


def recording(sample=1, frames=1600):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setparams((1, 2, 16000, frames, "NONE", "not compressed"))
        wav.writeframes(sample.to_bytes(2, "little") * frames)
    buffer.seek(0)
    return buffer


class ReviewIntegrity(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.app = create_app(self.folder, start_worker=False)
        self.clients = reviewer_clients(self.app)
        uploader = self.clients["uploader"]
        question_id = uploader.post("/api/questions", json={
            "questions": [{"title": "临时测试题", "body": "请介绍你的安排。"}],
        }).get_json()["ids"][0]
        self.answer_id = uploader.post(f"/api/questions/{question_id}/answers", data={
            "student": "测试考生", "audio": (recording(), "回答.wav"),
        }).get_json()["id"]
        self.endpoint = f"/api/answers/{self.answer_id}/review"

    def reviews(self, role):
        state = self.clients[role].get("/api/state").get_json()
        return {r["role"]: r for r in state["questions"][0]["answers"][0]["reviews"]}

    def test_unplayable_upload_does_not_replace_existing_review(self):
        reviewer = self.clients["reviewer"]
        original = recording(2).getvalue()
        self.assertEqual(reviewer.post(self.endpoint, data={
            "audio": (io.BytesIO(original), "原点评.wav"), "text": "保留原有文字",
        }).status_code, 200)
        before = self.reviews("admin")
        # A recorder stopped before its first sample can still produce a valid WAV header.
        response = reviewer.post(self.endpoint, data={
            "audio": (recording(frames=0), "空录音.wav"), "text": "不应保存这次变更",
        })
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.reviews("admin"), before)
        with self.clients["admin"].get(before["reviewer"]["audio_url"]) as media:
            self.assertEqual(media.data, original)

    def test_replacing_audio_changes_the_player_source(self):
        reviewer = self.clients["reviewer"]
        reviewer.post(self.endpoint, data={"audio": (recording(1), "第一次点评.wav")})
        old_url = self.reviews("admin")["reviewer"]["audio_url"]
        replacement = recording(2).getvalue()
        reviewer.post(self.endpoint, data={"audio": (io.BytesIO(replacement), "第二次点评.wav")})
        new_url = self.reviews("admin")["reviewer"]["audio_url"]
        self.assertNotEqual(old_url, new_url)
        with self.clients["admin"].get(old_url) as old_media:
            self.assertEqual(old_media.status_code, 404)
        for url in (new_url, new_url.split("?")[0]):
            with self.clients["admin"].get(url) as media:
                self.assertEqual(media.data, replacement)

    def test_concurrent_modalities_and_roles_survive_reopen(self):
        cases = [(role, kind) for role in ("uploader", "reviewer") for kind in ("text", "audio")]
        barrier = threading.Barrier(len(cases))
        audio = {role: recording(i + 3).getvalue() for i, role in enumerate(("uploader", "reviewer"))}

        def submit(case):
            role, kind = case
            client = reviewer_clients(self.app)[role]
            data = {"text": role} if kind == "text" else {"audio": (io.BytesIO(audio[role]), "点评.wav")}
            barrier.wait(timeout=10)
            return client.post(self.endpoint, data=data).status_code

        with ThreadPoolExecutor(max_workers=len(cases)) as pool:
            self.assertEqual(list(pool.map(submit, cases)), [200] * len(cases))
        self.clients = reviewer_clients(create_app(self.folder, start_worker=False))
        combined = self.reviews("admin")
        self.assertEqual(set(combined), set(audio))
        for role, expected in audio.items():
            self.assertEqual(set(self.reviews(role)), {"uploader","reviewer"})
            self.assertEqual(combined[role]["text"], role)
            with self.clients["admin"].get(combined[role]["audio_url"]) as media:
                self.assertEqual(media.data, expected)
            peer = "reviewer" if role == "uploader" else "uploader"
            own_url = self.reviews(role)[role]["audio_url"]
            with self.clients[peer].get(own_url) as other_media:
                self.assertIn(other_media.status_code, (401, 403))
