"""Question sheets and timed answers shared by the local page and its reviewer."""
import hashlib
import json
import re
from copy import deepcopy

from baselines import CACHE, ROOT, load_baselines
from content import questions as examples

PRIVATE = CACHE.parent
SAMPLES = ROOT / "samples"


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def clauses(rubric):
    parts = re.split(r"(?m)^\s*\d+[.、．]\s+", rubric.strip())
    if len(parts) < 2 or parts[0].strip():
        raise ValueError("细则缺少可引用的编号条款。")
    return [part.strip() for part in parts[1:]]


def archive(questions):
    case_file = PRIVATE / "sunday-case.json"
    if not case_file.exists():
        return
    case = json.loads(case_file.read_text())
    q = next(q for q in questions if q["id"] == case["questionId"])
    assert digest(q["stem"]) == case["stemSha256"]
    a = case["answer"]
    assert a["kind"] == "recorded" and all(other["candidate"] != a["candidate"] for other in q["answers"])
    assert re.fullmatch(r"[a-z0-9-]+", a["clip"])
    a["audioSha256"] = case["audioSha256"]
    a["timedQuotes"] = [r for v in a.pop("versions", []) for f in v["findings"] for r in f["refs"]]
    peer_file = PRIVATE / "sunday-original-review.json"
    if peer_file.is_file():
        peer = json.loads(peer_file.read_text())
        assert (peer["questionId"], peer["candidate"], peer["answerSha256"]) == (q["id"], a["candidate"], a["audioSha256"])
        a["peerReview"] = {k: peer[k] for k in ("author", "text", "duration", "automatic", "audioSha256")}
        a["peerReview"]["clip"] = "sunday-original-review"
    q["answers"].insert(0, a)


def load_questions():
    questions = deepcopy(examples)
    baselines = load_baselines(questions)
    timings = json.loads((SAMPLES / "times.json").read_text())
    for q in questions:
        q.pop("rubrics", None)
        q["baseline"] = baselines[q["id"]]
        q["baseline"]["hash"] = digest(q["baseline"]["rubric"])
        q["reviewKey"] = digest(q["id"] + "\n" + q["stem"] + "\n" + q["baseline"]["hash"])
        for a in q["answers"]:
            a.pop("versions", None)
            t = timings[a["clip"]]
            assert t["text"] == a.pop("lines")
            a["duration"], a["bars"] = t["duration"], t["bars"]
            a["segments"] = [dict(text=text, start=start, end=end)
                             for text, start, end in zip(t["text"], t["starts"], t["starts"][1:] + [t["duration"]], strict=True)]
            a["timedQuotes"] = []
            for key, (start, end, left, right) in t["refs"].items():
                line, quote = key.split(":", 1)
                a["timedQuotes"].append(dict(line=int(line), quote=quote, left=left, right=right, start=start, end=end))
    archive(questions)
    for q in questions:
        for a in q["answers"]:
            for s in a["segments"]:
                assert 0 <= s["start"] < s["end"] <= a["duration"] and s["text"]
            for ref in a["timedQuotes"]:
                s = a["segments"][ref["line"]]
                assert s["text"][ref["left"]:ref["right"]] == ref["quote"]
                assert s["start"] <= ref["start"] < ref["end"] <= s["end"] + .001
            a["hash"] = digest(json.dumps([a["candidate"], a["clip"], a.get("audioSha256"), a["segments"]], ensure_ascii=False))
            timing_file = PRIVATE / "word-times" / (a["hash"] + ".json")
            if timing_file.is_file():
                a["wordTimes"] = json.loads(timing_file.read_text())
    return questions
