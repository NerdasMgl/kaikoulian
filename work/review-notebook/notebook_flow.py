"""Local, versioned review. The page, the scorer and the editor read the same rubric."""
import fcntl
import json
import re
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from flask import Flask
from werkzeug.exceptions import BadRequest, Conflict, NotFound

from notebook_data import PRIVATE, clauses, digest, load_questions
from notebook_model import COACHING_FORMAT, grade, revise


def packed(value):
    return json.dumps(value, ensure_ascii=False)


class NotebookFlow:
    def __init__(self, path=PRIVATE / "workflow.sqlite3", app=None):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.locks = self.path.parent / (self.path.name + ".locks")
        self.locks.mkdir(mode=0o700, exist_ok=True)
        self.app = app or Flask(__name__)
        self.questions = {q["id"]: q for q in load_questions()}
        with self.db() as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS versions(q TEXT, v INTEGER, rubric TEXT NOT NULL, hash TEXT NOT NULL,
                    model TEXT NOT NULL, changes TEXT NOT NULL, PRIMARY KEY(q,v));
                CREATE TABLE IF NOT EXISTS reports(q TEXT, v INTEGER, answer TEXT, rubric_hash TEXT NOT NULL,
                    report TEXT NOT NULL, PRIMARY KEY(q,v,answer), FOREIGN KEY(q,v) REFERENCES versions(q,v));
                CREATE TABLE IF NOT EXISTS report_editions(q TEXT, v INTEGER, answer TEXT, format INTEGER,
                    report TEXT NOT NULL, PRIMARY KEY(q,v,answer,format),
                    FOREIGN KEY(q,v,answer) REFERENCES reports(q,v,answer));
                CREATE TABLE IF NOT EXISTS opinions(q TEXT, token TEXT, v INTEGER NOT NULL, answer TEXT NOT NULL,
                    scope INTEGER, note TEXT NOT NULL, PRIMARY KEY(q,token), FOREIGN KEY(q,v) REFERENCES versions(q,v));
                CREATE TABLE IF NOT EXISTS approvals(q TEXT, v INTEGER, answer TEXT, PRIMARY KEY(q,v,answer),
                    FOREIGN KEY(q,v,answer) REFERENCES reports(q,v,answer));
            """)
            for q in self.questions.values():
                b = q["baseline"]
                db.execute("INSERT OR IGNORE INTO versions VALUES(?,0,?,?,?,'[]')",
                           (q["reviewKey"], b["rubric"], b["hash"], b["model"]))
        self.path.chmod(0o600)

    @contextmanager
    def db(self):
        with closing(sqlite3.connect(self.path, timeout=20)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            with db:
                yield db

    @contextmanager
    def locked(self, *parts):
        with (self.locks / digest(packed(parts))).open("a") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            yield

    def versions(self, q):
        with self.db() as db:
            rows = db.execute("SELECT v,rubric,hash,model,changes FROM versions WHERE q=? ORDER BY v", (q["reviewKey"],))
            return [dict(v=r["v"], rubric=r["rubric"], hash=r["hash"], model=r["model"],
                         clauses=clauses(r["rubric"]), changes=json.loads(r["changes"])) for r in rows]

    def report(self, q, answer, version):
        key = (q["reviewKey"], version["v"], answer["hash"], version["hash"])
        with self.locked("grade", *key):
            with self.db() as db:
                row = db.execute("SELECT report FROM reports WHERE q=? AND v=? AND answer=? AND rubric_hash=?", key).fetchone()
                edition = db.execute("SELECT report FROM report_editions WHERE q=? AND v=? AND answer=? AND format<=? ORDER BY format DESC LIMIT 1",
                                     (*key[:3], COACHING_FORMAT)).fetchone() if row else None
            saved = json.loads((edition or row)[0]) if row else {}
            if saved.get("format") == COACHING_FORMAT:
                return saved
            options = {"prior": saved} if "checks" in saved else {}
            result = grade(self.app, q, answer, version["rubric"], **options)
            result.update(rubricHash=version["hash"], answerHash=answer["hash"], version=version["v"])
            with self.db() as db:
                if row:
                    db.execute("INSERT INTO report_editions VALUES(?,?,?,?,?)", (*key[:3], COACHING_FORMAT, packed(result)))
                else:
                    db.execute("INSERT INTO reports VALUES(?,?,?,?,?)", (*key, packed(result)))
            return result

    def submitted(self, q, number):
        with self.db() as db:
            rows = db.execute("SELECT token,scope,note,answer FROM opinions WHERE q=? AND v=? ORDER BY rowid",
                              (q["reviewKey"], number))
            return [dict(r) for r in rows]

    def approved(self, q, number):
        with self.db() as db:
            return [row[0] for row in db.execute("SELECT answer FROM approvals WHERE q=? AND v=? ORDER BY rowid", (q["reviewKey"], number))]

    def catalog(self):
        out = {}
        for q in self.questions.values():
            n = self.versions(q)[-1]["v"]
            out[q["id"]] = dict(version=n, approved=self.approved(q, n), noted=n > 0 or bool(self.submitted(q, n)))
        return out

    def view(self, q, a, requested=None):
        versions = self.versions(q)
        n = len(versions) - 1 if requested is None else requested
        if type(n) is not int or not 0 <= n < len(versions):
            raise BadRequest("这道题没有这个版本。")
        reports = [self.report(q, a, v) for v in versions[max(n-1, 0):n+1]]
        return dict(question=q["id"], answer=a["hash"], versions=versions, selected=n, reports=reports,
                    pending=self.submitted(q, n), approved=self.approved(q, n))

    def change(self, q, a, body):
        base, token, text, scope = (body.get(k) for k in ("version", "token", "text", "scope"))
        if not isinstance(token, str) or not re.fullmatch(r"[0-9a-f-]{36}", token) or not isinstance(text, str) or not 0 < len(text.strip()) <= 6000:
            raise BadRequest("请先填写修改意见。")
        qkey, note = q["reviewKey"], text.strip()
        with self.locked("edit", qkey):
            versions = self.versions(q)
            if type(base) is not int or not 0 <= base < len(versions):
                raise BadRequest("请重新打开本题的细则。")
            parent = versions[base]
            if scope is not None and (type(scope) is not int or not 1 <= scope <= len(parent["clauses"])):
                raise BadRequest("请选择本版已有的条款。")
            with self.db() as db:
                old = db.execute("SELECT v,answer,scope,note FROM opinions WHERE q=? AND token=?", (qkey, token)).fetchone()
                if old and tuple(old) != (base, a["hash"], scope, note):
                    raise Conflict("这次提交已使用，请刷新后重新核对。")
                if not old and base != len(versions)-1:
                    raise Conflict("另一位专家已经改了这版，请载入最新细则再核对。")
                if not db.execute("SELECT 1 FROM reports WHERE q=? AND v=? AND answer=?", (qkey, base, a["hash"])).fetchone():
                    raise Conflict("请先用这份细则查看当前作答的点评。")
                if not old:
                    db.execute("INSERT INTO opinions VALUES(?,?,?,?,?,?)", (qkey, token, base, a["hash"], scope, note))
            if base == len(versions)-1:
                notes = self.submitted(q, base)
                answers = {x["hash"]: x for x in q["answers"]}
                evidence = []
                for i, entry in enumerate(notes, 1):
                    answer = answers.get(entry["answer"])
                    if answer is None:
                        raise Conflict("参与改稿的作答已更新，请核对原始记录。")
                    report = self.report(q, answer, parent)
                    evidence.append({"意见序号": i, "意见": entry["note"], "所指条款": entry["scope"] or "整份点评",
                                     "作答": [s["text"] for s in answer["segments"]], "练习估分": report["score"],
                                     "点评": [{"类别": f["kind"], "判断": f["text"], "细则条号": f["clauses"],
                                              "原话": [r["quote"] for r in f["refs"]],
                                              "改写": [{"原话": e["source"]["quote"], "操作": e["mode"], "建议说法": e["text"]}
                                                     for e in f.get("edits", [])]} for f in report["findings"]]})
                model, rubric, targets = revise(self.app, q, parent["rubric"], evidence)
                changes = [dict(entry, targets=target) for entry, target in zip(notes, targets, strict=True)]
                with self.db() as db:
                    db.execute("INSERT INTO versions VALUES(?,?,?,?,?,?)", (qkey, base+1, rubric, digest(rubric), model, packed(changes)))
        return self.view(q, a, base + 1)

    def dispatch(self, body):
        if not isinstance(body, dict):
            raise BadRequest("请求无效。")
        op = body.get("op")
        if op == "catalog":
            return self.catalog()
        q = self.questions.get(body.get("question")) if isinstance(body.get("question"), str) else None
        if q is None:
            raise NotFound("找不到这道题。")
        a = next((a for a in q["answers"] if a["candidate"] == body.get("candidate")), None)
        if a is None or body.get("answerHash") != a["hash"] or body.get("baselineHash") != q["baseline"]["hash"]:
            raise Conflict("题目或作答已更新，请刷新页面。")
        if op == "view":
            return self.view(q, a, body.get("version"))
        if op == "change":
            return self.change(q, a, body)
        if op == "approve":
            n = body.get("version")
            with self.locked("edit", q["reviewKey"]), self.db() as db:
                if type(n) is not int or self.versions(q)[-1]["v"] != n:
                    raise Conflict("请核对最新版点评。")
                key = (q["reviewKey"], n, a["hash"])
                if not db.execute("SELECT 1 FROM reports WHERE q=? AND v=? AND answer=?", key).fetchone():
                    raise Conflict("请先查看这份作答的点评。")
                db.execute("INSERT OR IGNORE INTO approvals VALUES(?,?,?)", key)
            return self.view(q, a, n)
        raise BadRequest("这个操作不可用。")


if __name__ == "__main__":
    from concurrent.futures import ThreadPoolExecutor, as_completed
    flow = NotebookFlow()
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = {pool.submit(flow.view, q, a, 0): (q["number"], a["candidate"]) for q in flow.questions.values() for a in q["answers"]}
        failed = []
        for job in as_completed(jobs):
            try:
                result = job.result()
                print(*jobs[job], result["reports"][0]["score"], flush=True)
            except Exception as exc:
                failed.append(jobs[job])
                print("Failed", *jobs[job], type(exc).__name__, flush=True)
        if failed:
            raise SystemExit(1)
