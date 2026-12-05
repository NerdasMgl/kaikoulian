"""Exercise the dated snapshots, delayed delivery and the native macOS receiver."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

DAILY = Path(__file__).resolve().parents[1] / "deploy" / "daily"
spec = importlib.util.spec_from_file_location("desk_daily", DAILY / "daily.py")
daily = importlib.util.module_from_spec(spec)
spec.loader.exec_module(daily)


class DailyBackupTests(unittest.TestCase):
    def setUp(self):
        # Use the fixture's own uid and data directory, including when Linux CI runs as root.
        self.root_check = patch.object(daily.os, "geteuid", return_value=65534)
        self.root_check.start()
        self.addCleanup(self.root_check.stop)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        daily.STATE = self.root / "snapshots"
        daily.DATA = self.root / "source"
        for directory in (daily.STATE / "days", daily.STATE / "receipts", daily.DATA / "media"):
            directory.mkdir(parents=True)
        sample = b"fake recording"
        self.key = hashlib.sha256(sample).hexdigest() + ".wav"
        (daily.DATA / "media" / self.key).write_bytes(sample)
        with sqlite3.connect(daily.DATA / "desk.sqlite3") as db:
            db.executescript("CREATE TABLE questions(id PRIMARY KEY); CREATE TABLE answers(audio); CREATE TABLE reviews(audio);")
            db.execute("INSERT INTO answers VALUES (?)", (self.key,))

    def test_daily_copies_are_independent_and_retry_safely(self):
        daily.create("2026-11-25")
        daily.create("2026-11-25")
        with sqlite3.connect(daily.DATA / "desk.sqlite3") as db:
            db.execute("DELETE FROM answers")
        (daily.DATA / "media" / self.key).unlink()
        daily.create("2026-11-26")
        self.assertEqual(daily.dates(), ["2026-11-25", "2026-11-26"])
        self.assertEqual((daily.STATE / "days" / "2026-11-25" / "media" / self.key).read_bytes(), b"fake recording")
        self.assertEqual(json.loads((daily.STATE / "status.json").read_text())["pending_dates"], daily.dates())

    def receiver(self):
        runner = self.root / "local-transport"
        runner.write_text("import importlib.util,sys\nfrom pathlib import Path\n"
                          f"s=importlib.util.spec_from_file_location('daily',{str(DAILY / 'daily.py')!r})\n"
                          f"m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.STATE=Path({str(daily.STATE)!r});m.serve()\n")
        script = (DAILY / "pull.sh").read_text()
        start = script.index('/usr/bin/ssh')
        end = script.index('\n}', start)
        script = script[:start] + '"$TEST_PYTHON" "$TEST_GATEWAY"' + script[end:]
        receiver = self.root / "receive.sh"
        receiver.write_text(script)
        env = dict(os.environ, HOME=str(self.root), TEST_PYTHON=sys.executable, TEST_GATEWAY=str(runner))
        return lambda: subprocess.run(["/bin/bash", str(receiver)], env=env, capture_output=True)

    @unittest.skipUnless(sys.platform == "darwin", "macOS native receiver")
    def test_mac_receiver_catches_up_and_verifies_before_acknowledging(self):
        daily.create("2026-11-25")
        daily.create("2026-11-26")
        receive = self.receiver()
        fail_media = daily.STATE / "days" / "2026-11-26" / "desk.sqlite3"
        good = fail_media.read_bytes()
        fail_media.write_bytes(b"corrupt transport")
        failed = receive()
        self.assertNotEqual(failed.returncode, 0)
        self.assertEqual(json.loads((daily.STATE / "status.json").read_text())["pending_dates"], ["2026-11-26"])
        fail_media.write_bytes(good)
        done = receive()
        self.assertEqual(done.returncode, 0, done.stderr)
        info = json.loads((daily.STATE / "status.json").read_text())
        self.assertEqual(info["pending_dates"], [])
        self.assertEqual(info["last_verified_date"], "2026-11-26")
        dest = self.root / "开口练工作台备份"
        self.assertTrue(os.path.samefile(dest / "2026-11-25" / "media" / self.key, dest / "2026-11-26" / "media" / self.key))

    def test_invalid_or_missing_old_reference_never_publishes_a_date(self):
        for key in ("../secret.wav", "/outside.wav", "media/old.wav", "bad\nname.wav", "old.txt", "bad\\name.wav"):
            with self.subTest(name=repr(key)), self.assertRaises(RuntimeError):
                daily.media_suffix(key)
        outside=self.root/"outside.wav"
        outside.write_bytes(b"do not copy")
        legacy=daily.DATA/"media"/"old.wav"
        legacy.symlink_to(outside)
        with sqlite3.connect(daily.DATA/"desk.sqlite3") as db:
            db.execute("INSERT INTO answers VALUES ('old.wav')")
        with self.assertRaises(RuntimeError):
            daily.create("2026-11-27")
        self.assertNotIn("2026-11-27",daily.dates())
        legacy.unlink()
        with self.assertRaises(RuntimeError):
            daily.create("2026-11-27")
        self.assertNotIn("2026-11-27",daily.dates())

    def test_legacy_basename_maps_to_digest_in_portable_copy_only(self):
        name = "老师的录音 (1).WAV"
        (daily.DATA / "media" / self.key).rename(daily.DATA / "media" / name)
        with sqlite3.connect(daily.DATA / "desk.sqlite3") as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("UPDATE answers SET audio=?", (name,))
        daily.create("2026-11-26")
        day = daily.STATE / "days/2026-11-26"
        with sqlite3.connect(day / "desk.sqlite3") as db:
            self.assertEqual(db.execute("PRAGMA journal_mode").fetchone(), ("delete",))
            self.assertEqual(db.execute("SELECT audio FROM answers").fetchone(), (self.key,))
        with sqlite3.connect(daily.DATA / "desk.sqlite3") as db:
            self.assertEqual(db.execute("PRAGMA journal_mode").fetchone(), ("wal",))
            self.assertEqual(db.execute("SELECT audio FROM answers").fetchone(), (name,))
        self.assertEqual({path.name for path in day.iterdir()}, {"desk.sqlite3", "manifest", "media"})
        self.assertEqual((day / "media" / self.key).read_bytes(), b"fake recording")

    def test_corrupt_content_addressed_source_never_publishes(self):
        (daily.DATA / "media" / self.key).write_bytes(b"tampered")
        with self.assertRaisesRegex(RuntimeError, "校验失败"):
            daily.create("2026-11-27")
        self.assertNotIn("2026-11-27", daily.dates())

    @unittest.skipUnless(sys.platform=="darwin","macOS native receiver")
    def test_historical_names_restore_with_the_original_database_and_unchanged_receipts(self):
        from server import create_app
        from test_blind_review import reviewer_clients
        from test_review_integrity import recording
        daily.DATA = self.root/"real-desk"
        u = reviewer_clients(create_app(daily.DATA,start_worker=False))["uploader"]
        q = u.post("/api/questions",json={"questions":[{"body":"测试旧文件名备份"}]}).json["ids"][0]
        a = [u.post(f"/api/questions/{q}/answers",data={"student":"同一名学生","audio":(recording(n),"a.wav")}).json["id"] for n in (1,2)]
        u.post(f"/api/answers/{a[0]}/review",data={"audio":(recording(3),"r.wav")})
        u.put(f"/api/answers/{a[1]}/draft",data={"audio":(recording(4),"d.wav"),"version":""})
        daily.create("2026-11-25")
        old_manifest=(daily.STATE/"days/2026-11-25/manifest").read_bytes()
        self.assertNotIn(b"legacy/",old_manifest)
        first,second="学生 原声 01.wav","学生 原声 02.wav"
        changes=[("answers",a[0],first,1),("answers",a[1],second,1),("reviews",a[0],"评审一 旧点评.wav",3),
                 ("original_reviews",a[0],"第一版.wav",3),("review_drafts",a[1],"草稿.wav",8)]
        with sqlite3.connect(daily.DATA/"desk.sqlite3") as db:
            for table,aid,name,n in changes:
                (daily.DATA/"media"/name).write_bytes(recording(n).getvalue())
                id_col="id" if table=="answers" else "answer_id"
                db.execute("UPDATE "+table+" SET audio=? WHERE "+id_col+"=?",(name,aid))
            version = db.execute("SELECT id FROM rubric_versions LIMIT 1").fetchone()[0]
            db.execute("""INSERT INTO model_runs(answer_id,question,student,transcript,old_id,new_id,
                          model,old_output,new_output,originals) VALUES(?,?,?,?,?,?,?,?,?,?)""",
                       (a[0], "题目", "学生", "核对后的作答", version, version, "test", "旧", "新",
                        json.dumps([{"audio":"第一版.wav","text":"独立点评"}])))
        daily.create("2026-11-26")
        day=daily.STATE/"days/2026-11-26"
        self.assertEqual((daily.STATE/"days/2026-11-25/manifest").read_bytes(),old_manifest)
        def canonical(n):
            return hashlib.sha256(recording(n).getvalue()).hexdigest() + ".wav"

        self.assertEqual({line.split("  ")[1] for line in (day/"manifest").read_text().splitlines()},
                         {"desk.sqlite3", *("media/" + canonical(n) for n in (1, 3, 8))})
        with sqlite3.connect(daily.DATA/"desk.sqlite3") as live, sqlite3.connect(day/"desk.sqlite3") as snapshot:
            self.assertNotIn("backup_take",[row[1] for row in live.execute("PRAGMA table_info(answers)")])
            for table,aid,name,n in changes:
                selector = "id" if table=="answers" else "answer_id"
                sql = f"SELECT audio FROM {table} WHERE {selector}=?"
                self.assertEqual(live.execute(sql,(aid,)).fetchone()[0],name)
                self.assertEqual(snapshot.execute(sql,(aid,)).fetchone()[0],canonical(n))
                self.assertEqual((daily.DATA/"media"/name).read_bytes(),recording(n).getvalue())
            self.assertEqual(snapshot.execute("SELECT id FROM answers ORDER BY id").fetchall(),[(aid,) for aid in a])
            self.assertEqual(snapshot.execute("SELECT delete_version FROM questions").fetchall(),
                             live.execute("SELECT delete_version FROM questions").fetchall())
            self.assertEqual(json.loads(snapshot.execute("SELECT originals FROM model_runs").fetchone()[0]),
                             [{"audio":canonical(3),"text":"独立点评"}])
            self.assertEqual(snapshot.execute("PRAGMA foreign_key_check").fetchall(),[])
            self.assertEqual(snapshot.execute("PRAGMA integrity_check").fetchall(),[("ok",)])
        # Corrupt one newly converted draft during transport. The previous date still arrives.
        member=day/"media"/canonical(8)
        good=member.read_bytes()
        member.unlink()
        member.write_bytes(good[:-1])
        receive=self.receiver()
        self.assertNotEqual(receive().returncode,0)
        self.assertEqual(json.loads((daily.STATE/"status.json").read_text())["pending_dates"],["2026-11-26"])
        member.write_bytes(good)
        result=receive()
        self.assertEqual(result.returncode,0,result.stderr)
        installed=self.root/"开口练工作台备份/2026-11-26"
        self.assertEqual((installed/"desk.sqlite3").read_bytes(),(day/"desk.sqlite3").read_bytes())
        for table,aid,name,n in changes:
            self.assertEqual((installed/"media"/canonical(n)).read_bytes(),recording(n).getvalue())
        # Open a separate restoration so verification never changes a backup in place.
        import shutil
        restored=self.root/"reopened"
        shutil.copytree(installed,restored)
        clients=reviewer_clients(create_app(restored,start_worker=False))
        teacher=clients["uploader"]
        answers=teacher.get("/api/state").json["questions"][0]["answers"]
        for url,n in [(answers[0]["audio_url"],1),(answers[1]["audio_url"],1),
                      (answers[0]["originals"][0]["audio_url"],3),(answers[0]["reviews"][0]["audio_url"],3),
                      (answers[1]["draft"]["audio_url"],8)]:
            with teacher.get(url) as reply:
                self.assertEqual(reply.status_code,200)
                self.assertEqual(reply.data,recording(n).getvalue())
        repeated=teacher.post(f"/api/questions/{q}/answers",data={"student":"同一名学生","audio":(recording(1),"a.wav")})
        self.assertFalse(repeated.json["created"])
        fresh=teacher.post(f"/api/questions/{q}/answers",data={"student":"同一名学生","audio":(recording(9),"a.wav")})
        self.assertTrue(fresh.json["created"])
        self.assertEqual(len(teacher.get("/api/state").json["questions"][0]["answers"]),3)
        self.assertEqual(json.loads((daily.STATE/"status.json").read_text())["pending_dates"],[])
