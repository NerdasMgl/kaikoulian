"""Simulated speech and real recordings have separate provenance throughout editing."""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import json
import secrets
import sqlite3
import subprocess
from pathlib import Path
import tempfile
from threading import Event
import unittest
from unittest.mock import patch

import imageio_ffmpeg
import editorial_simulation
import editorial_voice
from zipfile import ZipFile

from backup import create_backup
from deploy.daily.drive_snapshot import verify_zip
from deploy.daily.studio_snapshot import check_restored
from server import create_app
from storage import connect, validate_audio
from test_blind_review import reviewer_clients
import test_editorial as workflow_fixtures
from test_review_integrity import recording


@lru_cache(maxsize=4)
def encoded_voice(frequency=300):
    with tempfile.TemporaryDirectory() as folder:
        audio = Path(folder) / "answer.m4a"
        signal = f"sine=frequency={frequency}:duration=4" if frequency else "anullsrc=r=48000:cl=mono"
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error", "-f", "lavfi", "-i", signal,
                        "-t", "4", "-c:a", "aac", "-b:a", "64k", str(audio)], check=True)
        return audio.read_bytes()


class SimulatedAnswer(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name) / "desk"
        self.app = create_app(self.folder, start_worker=False)
        self.staff = reviewer_clients(self.app)
        self.client = self.staff["uploader"]
        self.calls = []
        self.speech = "嗯，我会先问问社区里几位家长，看看他们最想听的是哪本书。"
        self.body = "社区要组织阅读分享会，你会如何安排？"
        self.app.config["EDITORIAL_RUNNER"] = self.model
        self.qid = self.ok(self.client.post("/api/questions", json={"questions":[
            dict(title="读书",body=self.body,category="计划组织")]}))["ids"][0]
        self.url = f"/api/editorial/questions/{self.qid}"
        self.revision = self.ok(self.client.post(self.url+"/start",json=dict(topic="activity",rubric="看是否核实居民需求。")))["revision"]
        self.equipment = self.app.test_client()
        self.headers = self.pair("mini")

    def pair(self, name):
        handoff = self.folder.parent / (name + ".json")
        editorial_voice.create_pairing(self.folder, "https://desk.example/mount", handoff)
        config = json.loads(handoff.read_text())
        credential = secrets.token_urlsafe(32)
        self.ok(self.equipment.post(editorial_voice.BASE + "/pair", json={"code": config["code"], "token": credential}))
        return {"Authorization": "Bearer " + credential, "X-Vox-Lease": secrets.token_urlsafe(32), "X-Vox-Engine": editorial_voice.ENGINE}

    def claim(self, headers=None):
        return self.equipment.post(editorial_voice.BASE + "/claim", headers=headers or self.headers)

    def upload(self, sid, data=None, headers=None):
        return self.equipment.post(f"{editorial_voice.BASE}/{sid}/audio", data=encoded_voice() if data is None else data,
                                   headers=headers or self.headers, content_type="audio/mp4")

    def ok(self, response):
        self.assertEqual(response.status_code, 200, response.get_json())
        return response.get_json()

    def model(self, purpose, payload):
        if purpose == "simulate":
            self.assertEqual(json.loads(payload), {"题干和材料": self.body})
            self.calls.append((purpose,json.loads(payload)))
            return json.dumps({"transcript":self.speech})
        return workflow_fixtures.EditorialWorkflow.model(self,purpose,payload)

    def test_same_recording_across_versions_backup_and_gate(self):
        self.assertIsNone(self.ok(self.client.get(self.url))["simulation"])
        sample = self.ok(self.client.post(self.url+"/simulation"))
        sample_id = sample["id"]
        self.assertEqual(sample["source"],"ai")
        self.assertEqual(self.ok(self.staff["reviewer"].post(self.url+"/simulation")), sample)
        self.assertIsNone(sample["audio_url"])
        self.assertEqual(sample["audio_status"], "queued")
        self.assertEqual(self.ok(self.claim()), {"id": sample_id, "text": self.speech})
        self.ok(self.upload(sample_id))
        sample = self.ok(self.client.get(self.url))["simulation"]
        self.assertEqual((sample["audio_engine"], sample["audio_status"]), ("VoxCPM2", "ready"))
        # Archive and restore before any trial references this audio file.
        archive = self.folder.parent / "test.zip"
        self.assertEqual(create_backup(self.folder,archive),1)
        verify_zip(archive,self.folder.parent)
        recovered = self.folder.parent/"restored"
        with ZipFile(archive) as copy:
            copy.extractall(recovered)
        self.assertEqual(check_restored(recovered)["rows"]["editorial_simulations"],1)
        restored = reviewer_clients(create_app(recovered,start_worker=False))["admin"]
        page = self.ok(restored.get(self.url))
        self.assertEqual(page["simulation"],sample)
        self.assertEqual(page["answers"],[])
        self.assertFalse(self.ok(restored.get("/api/state"))["questions"][0]["answers"])
        with restored.get(sample["audio_url"]) as audio:
            self.assertEqual(audio.content_type,"audio/mp4")
            self.assertIn(b"ftyp",audio.data[:12])
        validate_audio(next((recovered/"media").iterdir()))
        with self.client.get(sample["audio_url"],headers={"Range":"bytes=0-15"}) as partial:
            self.assertEqual(partial.status_code,206)
            self.assertEqual(len(partial.data),16)
        self.assertEqual(self.app.test_client().get(sample["audio_url"]).status_code,401)
        params = dict(revision=self.revision,simulation_id=sample_id)
        self.assertEqual(self.client.post(self.url+"/test",json=dict(params,answer_id=1)).status_code,400)
        self.assertEqual(self.client.post(self.url+"/test",json=dict(params,simulation_id=sample_id+100)).status_code,409)
        first = self.ok(self.client.post(self.url+"/test",json=params))["id"]
        self.assertEqual(self.ok(self.client.post(self.url+"/test",json=params))["id"],first)
        run = self.ok(self.client.get(self.url))["revisions"][0]["trials"][0]
        self.assertEqual(run["simulation_id"],sample_id)
        self.assertTrue(run["matches_current"])
        self.assertEqual(self.client.post(self.url+"/decision",json=dict(revision=self.revision,decision="approve")).status_code,409)
        self.assertEqual(self.staff["admin"].post(self.url+"/publish",json=dict(revision=self.revision,generate=True)).status_code,409)
        self.ok(self.client.post(f"{self.url}/trials/{first}/opinions",json={"text":"请看是否主动核对需求。","operation_id":"op-1"}))
        next_rev = self.ok(self.client.post(self.url+"/revise",json={"revision":self.revision}))["revision"]
        self.ok(self.client.post(self.url+"/test",json={"revision":next_rev,"simulation_id":sample_id}))
        assessments = [p for purpose,p in self.calls if purpose=="assess"]
        self.assertEqual([p["学生作答"] for p in assessments],[self.speech]*2)
        self.assertNotEqual(assessments[-2]["本题细则"],assessments[-1]["本题细则"])
        compare = self.ok(self.client.get(self.url))["revisions"][0]["trials"][0]
        self.assertTrue(compare["before_output"] and compare["after_output"])
        self.assertEqual(compare["simulation_id"],sample_id)

    def test_concurrent_text_generation_has_one_sample_and_retries_on_failure(self):
        entered, release = Event(), Event()
        def failed_model(*args):
            entered.set()
            release.wait(4)
            raise OSError("text model unavailable")
        self.app.config["EDITORIAL_RUNNER"] = failed_model
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(self.client.post, self.url + "/simulation")
            self.assertTrue(entered.wait(3))
            self.assertEqual(self.staff["admin"].post(self.url + "/simulation").status_code, 409)
            self.assertIsNone(self.ok(self.staff["admin"].get(self.url))["simulation"])
            release.set()
            self.assertEqual(pending.result(3).status_code, 502)
        self.assertEqual(self.claim().status_code, 204)
        self.app.config["EDITORIAL_RUNNER"] = self.model
        self.ok(self.client.post(self.url + "/simulation"))
        self.assertTrue(self.ok(self.claim())["id"])

    def test_real_sample_remains_identifiable_when_transcript_changes(self):
        aid = self.ok(self.client.post(f"/api/questions/{self.qid}/answers", data={
            "student":"考生甲","audio":(recording(1),"answer.wav")}))["id"]
        endpoint = f"/api/answers/{aid}/transcript"
        self.ok(self.client.patch(endpoint,json={"text":"我先看场地。"}))
        self.ok(self.client.post(self.url+"/test",json={"revision":self.revision,"answer_id":aid}))
        page = self.ok(self.client.get(self.url))
        self.assertEqual(page["answers"][0]["transcript"],"我先看场地。")
        with self.client.get(page["answers"][0]["audio_url"]) as audio:
            self.assertEqual(audio.data,recording(1).read())
        self.assertIsNone(page["revisions"][0]["trials"][0]["simulation_id"])
        self.assertTrue(page["revisions"][0]["trials"][0]["matches_current"])
        with connect(self.folder) as db:
            db.execute("UPDATE answers SET transcript=? WHERE id=?",("已订正",aid))
        self.assertFalse(self.ok(self.client.get(self.url))["revisions"][0]["trials"][0]["matches_current"])

    def test_offline_work_and_backup_resume_without_rerunning_review(self):
        sample = self.ok(self.client.post(self.url + "/simulation"))
        params = dict(revision=self.revision, simulation_id=sample["id"])
        first = self.ok(self.client.post(self.url + "/test", json=params))["id"]
        self.assertFalse(self.ok(self.client.get(self.url))["revisions"][0]["trials"][0]["audio_url"])
        archive = self.folder.parent / "pending.zip"
        self.assertEqual(create_backup(self.folder, archive), 0)
        verify_zip(archive, self.folder.parent)
        restored = self.folder.parent / "offline-restored"
        with ZipFile(archive) as saved:
            saved.extractall(restored)
        other_app = create_app(restored, start_worker=False)
        other_client = reviewer_clients(other_app)["admin"]
        machine = other_app.test_client()
        self.assertEqual(self.ok(machine.post(editorial_voice.BASE + "/claim", headers=self.headers))["id"], sample["id"])
        self.ok(machine.post(f"{editorial_voice.BASE}/{sample['id']}/audio", data=encoded_voice(),
                             content_type="audio/mp4", headers=self.headers))
        run = self.ok(other_client.get(self.url))["revisions"][0]["trials"][0]
        self.assertTrue(run["audio_url"] and run["matches_current"])
        self.assertEqual(self.ok(other_client.post(self.url + "/test", json=params))["id"], first)
        self.assertEqual(len([c for c in self.calls if c[0] == "assess"]), 1)

    def test_lease_ownership_expiration_and_idempotent_delivery(self):
        sid = self.ok(self.client.post(self.url + "/simulation"))["id"]
        other = self.pair("second")
        with ThreadPoolExecutor(max_workers=2) as pool:
            claims = list(pool.map(lambda h: self.app.test_client().post(editorial_voice.BASE + "/claim", headers=h),
                                   (self.headers, other)))
        self.assertEqual(sorted(c.status_code for c in claims), [200, 204])
        winner, spare = (self.headers, other) if claims[0].status_code == 200 else (other, self.headers)
        self.assertEqual(self.ok(self.claim(winner)), dict(id=sid, text=self.speech))
        self.assertEqual(self.claim(dict(winner, **{"X-Vox-Lease": secrets.token_urlsafe(32)})).status_code, 204)
        self.assertEqual(self.upload(sid, headers=spare).status_code, 409)
        self.assertEqual(self.equipment.get(self.url, headers=winner).status_code, 401)
        self.assertEqual(self.equipment.get("/api/state", headers=winner).status_code, 401)
        self.assertEqual(self.client.post(editorial_voice.BASE + "/claim", headers={"X-Vox-Lease": winner["X-Vox-Lease"]}).status_code, 401)
        self.assertEqual(self.equipment.post(f"{editorial_voice.BASE}/{sid}/renew", headers=spare).status_code, 409)
        self.ok(self.equipment.post(f"{editorial_voice.BASE}/{sid}/renew", headers=winner))
        with connect(self.folder) as db:
            db.execute("UPDATE editorial_voice_jobs SET lease_until=0 WHERE sample=?", (sid,))
        self.assertEqual(self.upload(sid, headers=winner).status_code, 409)
        self.assertEqual(self.ok(self.claim(spare))["id"], sid)
        self.assertEqual(self.upload(sid, headers=winner).status_code, 409)
        self.assertEqual(self.upload(sid, data=b"corrupt", headers=spare).status_code, 400)
        self.assertEqual(self.upload(sid, data=b"\0\0\0\x18ftypM4A " * 300, headers=spare).status_code, 400)
        self.assertEqual(self.upload(sid, data=encoded_voice(0), headers=spare).status_code, 400)
        self.assertEqual(self.upload(sid, headers=dict(spare, **{"X-Vox-Engine": "other"})).status_code, 400)
        self.assertFalse(list((self.folder / "media").iterdir()))
        self.ok(self.upload(sid, headers=spare))
        self.ok(self.upload(sid, headers=spare))
        self.assertEqual(self.upload(sid, data=encoded_voice(400), headers=spare).status_code, 409)
        self.assertEqual(self.claim(winner).status_code, 204)
        self.assertEqual(len(list((self.folder / "media").iterdir())), 1)

    def test_pairing_is_single_use_and_revocation_returns_task(self):
        code = json.loads((self.folder.parent / "mini.json").read_text())["code"]
        self.assertEqual((self.folder.parent / "mini.json").stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.equipment.post(editorial_voice.BASE + "/pair", json=dict(code=code,token=secrets.token_urlsafe(32))).status_code, 401)
        self.ok(self.equipment.post(editorial_voice.BASE + "/pair", json=dict(code=code,token=self.headers["Authorization"].split()[1])))
        sid = self.ok(self.client.post(self.url + "/simulation"))["id"]
        self.ok(self.claim())
        with connect(self.folder, mode="ro") as db:
            worker = db.execute("SELECT * FROM editorial_voice_workers").fetchone()
            self.assertNotIn(code, tuple(worker))
            self.assertNotIn(self.headers["Authorization"].split()[1], tuple(worker))
        self.assertEqual(editorial_voice.revoke(self.folder, worker["id"]), 1)
        self.assertEqual(self.upload(sid).status_code, 401)
        self.assertEqual(self.ok(self.claim(self.pair("replacement")))["id"], sid)

    def test_error_backoff_and_independent_simulated_transcripts(self):
        sample = self.ok(self.client.post(self.url + "/simulation"))
        sid = sample["id"]
        self.ok(self.claim())
        self.ok(self.equipment.post(f"{editorial_voice.BASE}/{sid}/failed", headers=self.headers))
        self.assertEqual(self.claim().status_code, 204)
        self.assertEqual(self.ok(self.client.get(self.url))["simulation"]["audio_status"], "retrying")
        self.ok(self.client.post(f"{self.url}/simulations/{sid}/retry-voice"))
        self.assertEqual(self.ok(self.claim())["id"], sid)
        variants = iter([self.speech.replace("，", "。"), "这一次我想先去看看社区的场地，再问读者愿意什么时候聚在一起。"])
        def independent(purpose, payload):
            data = json.loads(payload)
            self.assertEqual(set(data), {"题干和材料", "模拟场次", "考生情境"})
            self.assertEqual(data["模拟场次"], "validation-10")
            self.assertNotIn(self.speech, payload)
            return json.dumps(dict(transcript=next(variants)))
        self.app.config["EDITORIAL_RUNNER"] = independent
        new = editorial_simulation.ensure_sample(self.app, self.folder, self.qid, slot="validation-10", exclude_transcripts=[self.speech])
        self.assertNotEqual(new["id"], sid)
        self.assertNotEqual(new["transcript"], self.speech)
        cached = editorial_simulation.ensure_sample(self.app, self.folder, self.qid, slot="validation-10")
        self.assertEqual(cached["id"], new["id"])
        with connect(self.folder, mode="ro") as db:
            self.assertEqual([s["id"] for s in editorial_simulation.current_samples(db, self.qid)], [sid, new["id"]])

    def test_original_schema_preserves_legacy_audio_trials_opinions_and_high_water_mark(self):
        sid = self.ok(self.client.post(self.url + "/simulation"))["id"]
        self.ok(self.claim())
        self.ok(self.upload(sid))
        tid = self.ok(self.client.post(self.url + "/test", json=dict(revision=self.revision, simulation_id=sid)))["id"]
        self.ok(self.client.post(f"{self.url}/trials/{tid}/opinions", json={"text": "请看是否主动核对需求。", "operation_id": "migration"}))
        media = next((self.folder / "media").iterdir())
        contents = media.read_bytes()
        # Build the original parent-table layout, preserving its real child records.
        with sqlite3.connect(self.folder / "desk.sqlite3") as old:
            old.execute("PRAGMA foreign_keys=OFF")
            old.executescript("""BEGIN;
                DROP TABLE editorial_voice_jobs; DROP TABLE editorial_voice_checks; DROP TABLE editorial_voice_workers;
                CREATE TABLE original (id INTEGER PRIMARY KEY AUTOINCREMENT,question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
                  question TEXT NOT NULL,transcript TEXT NOT NULL,audio TEXT NOT NULL,model TEXT NOT NULL,
                  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(question_id,question));
                INSERT INTO original SELECT id,question_id,question,transcript,audio,model,created_at FROM editorial_simulations;
                DROP TABLE editorial_simulations; ALTER TABLE original RENAME TO editorial_simulations;
                UPDATE sqlite_sequence SET seq=97 WHERE name='editorial_simulations'; COMMIT;""")
        reboot = create_app(self.folder, start_worker=False)
        restored = reviewer_clients(reboot)["admin"]
        page = self.ok(restored.get(self.url))
        self.assertEqual(page["simulation"]["audio_engine"], "legacy")
        self.assertEqual(page["simulation"]["id"], sid)
        self.assertEqual(page["revisions"][0]["trials"][0]["opinions"][0]["text"], "请看是否主动核对需求。")
        with restored.get(page["simulation"]["audio_url"]) as response:
            self.assertEqual(response.data, contents)
        with connect(self.folder, mode="ro") as db:
            self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())
            self.assertEqual(db.execute("SELECT count(*) FROM editorial_voice_jobs").fetchone()[0], 0)
        reboot.config["EDITORIAL_RUNNER"] = lambda *_: json.dumps(dict(transcript="我想先联系社区的工作人员，了解这次大家愿意分享什么。"))
        other = editorial_simulation.ensure_sample(reboot, self.folder, self.qid, slot="validation-100")
        self.assertGreater(other["id"], 97)
        self.assertEqual(media.read_bytes(), contents)

    def test_private_voice_check_persists_only_a_receipt(self):
        import hashlib
        path = editorial_voice.BASE + "/check"
        counts = lambda db: [db.execute("SELECT count(*) FROM " + t).fetchone()[0] for t in
                             ("questions", "editorial_simulations", "editorial_trials", "editorial_voice_jobs")]
        with connect(self.folder, mode="ro") as db:
            before = counts(db)
        self.assertEqual(self.client.post(path).status_code, 401)
        self.assertEqual(self.ok(self.equipment.post(path, headers=self.headers)), dict(id="check", text=editorial_voice.CHECK_TEXT))
        self.ok(self.equipment.post(path + "/renew", headers=self.headers))
        peer = self.pair("calibration-peer")
        def upload(data, headers):
            return self.equipment.post(path + "/audio", data=data, headers=headers, content_type="audio/mp4")
        self.assertEqual(upload(encoded_voice(), peer).status_code, 409)
        self.assertEqual(upload(encoded_voice(0), self.headers).status_code, 400)
        receipt = self.ok(upload(encoded_voice(), self.headers))
        self.assertEqual(receipt["engine"], "VoxCPM2-MLX-8bit")
        self.assertEqual(receipt["received_sha256"], hashlib.sha256(encoded_voice()).hexdigest())
        with connect(self.folder, mode="ro") as db:
            self.assertEqual(counts(db), before)
            check = db.execute("SELECT checked_at,received_hash FROM editorial_voice_checks").fetchone()
            self.assertEqual(tuple(check), (receipt["checked_at"], receipt["received_sha256"]))
        self.assertFalse(list((self.folder / "media").iterdir()))

    def test_machine_retries_same_bytes_after_lost_delivery_receipt(self):
        import urllib.error
        from deploy.vox import worker as mini
        local = self.folder.parent / "machine"
        local.mkdir()
        config = dict(token=self.headers["Authorization"].split()[1],base_url="https://desk.example",pairing="fixture")
        mini.save_json(local / "device.json", config)
        sid = self.ok(self.client.post(self.url + "/simulation"))["id"]
        first = True
        def exchange(auth, route, *, data=b"", headers=None):
            nonlocal first
            fields = dict(Authorization="Bearer " + auth["token"], **(headers or {}))
            reply = self.equipment.post(editorial_voice.BASE + route, data=data, headers=fields)
            self.assertIn(reply.status_code, (200, 204), reply.get_json(silent=True))
            if route.endswith("/audio") and first:
                first = False
                raise urllib.error.URLError("lost reply after remote commit")
            return reply.get_json(silent=True)
        def fixture_sound(folder, config, job, claim, dest):
            self.assertEqual(job, dict(id=sid,text=self.speech))
            dest.write_bytes(encoded_voice())
        with patch.object(mini, "post", side_effect=exchange), patch.object(mini, "generate_with_lease", side_effect=fixture_sound) as voice:
            with self.assertRaises(urllib.error.URLError):
                mini.tick(local)
            self.assertTrue((local / "inflight.m4a").exists())
            self.assertTrue(mini.tick(local))
            self.assertFalse(mini.tick(local))
            self.assertEqual(voice.call_count, 1)
        self.assertFalse((local / "inflight.m4a").exists())
        self.assertEqual(self.ok(self.client.get(self.url))["simulation"]["audio_status"], "ready")
