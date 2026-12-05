"""Align readings to this Mac's recordings. Never change the saved transcript."""
import json
from difflib import SequenceMatcher
from pathlib import Path
from tempfile import TemporaryDirectory

from notebook_data import PRIVATE, ROOT, SAMPLES, load_questions


def normalize(text):
    return [(i, ch.lower()) for i, ch in enumerate(text) if ch.isalnum()]


def match_times(text, tokens):
    spoken = [(c, t) for word, t in tokens for _, c in normalize(word)]
    written = normalize(text)
    times = [None] * len(text)
    matcher = SequenceMatcher(None, [c for c, _ in spoken], [c for _, c in written], autojunk=False)
    for start, left, size in matcher.get_matching_blocks():
        for i in range(size):
            times[written[left+i][0]] = round(spoken[start+i][1], 3)
    return times


def prepare():
    import sys
    sys.path.insert(0, str(ROOT.parent / "slipcase/coaching"))
    from transcribe import Transcriber, decode_audio, SAMPLE_RATE

    dest = PRIVATE / "word-times"
    dest.mkdir(mode=0o700, parents=True, exist_ok=True)
    recognizer = Transcriber().model
    for q in load_questions():
        for a in q["answers"]:
            file = dest / (a["hash"] + ".json")
            if file.exists():
                continue
            directory = PRIVATE if a.get("kind") == "recorded" else SAMPLES
            pcm = decode_audio((directory / (a["clip"]+".m4a")).read_bytes())
            result = []
            for s in a["segments"]:
                start = max(0, int((s["start"]-.15)*SAMPLE_RATE))
                stop = int((s["end"]+.10)*SAMPLE_RATE)
                stream = recognizer.create_stream()
                stream.accept_waveform(SAMPLE_RATE, pcm[start:stop])
                recognizer.decode_stream(stream)
                res = stream.result
                words = ((w, start/SAMPLE_RATE+t) for w,t in zip(res.tokens, res.timestamps))
                result.append(match_times(s["text"], words))
            with TemporaryDirectory(dir=dest) as tmp:
                out = Path(tmp) / "times"
                out.write_text(json.dumps(result, separators=(",", ":")))
                out.chmod(0o600)
                out.replace(file)
            print(q["number"], a["candidate"], flush=True)


if __name__ == "__main__":
    prepare()
