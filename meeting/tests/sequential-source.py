"""Compose the synthetic Chrome microphone track for the three questions the UI selected."""
import hashlib
import json
import subprocess
import sys
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "work" / "review-notebook"
sys.path.insert(0, str(SOURCE))
from content import questions

RATE = 44100
directory = Path(sys.argv[1])
titles = sys.argv[2:]
assert len(titles) == 3
question_by_title = {q["title"]: q for q in questions}
markers = ["蓝色鲸鱼正在海里游泳。", "红色苹果放在口袋里面。"]
audio = bytearray()
pieces = []


def append_silence(seconds):
    audio.extend(b"\x00\x00" * int(RATE * seconds))


def position():
    return round(len(audio) / 2 / RATE * 1000)


def append_clip(path, name, kind):
    wav = directory / (name + ".wav")
    subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@44100", "-c", "1", str(path), str(wav)], check=True)
    with wave.open(str(wav), "rb") as f:
        assert f.getnchannels() == 1 and f.getframerate() == RATE and f.getsampwidth() == 2
        entry = {"kind": kind, "name": name, "startMs": position()}
        audio.extend(f.readframes(f.getnframes()))
    entry.update(endMs=position(), sourceSha256=hashlib.sha256(path.read_bytes()).hexdigest())
    pieces.append(entry)
    return entry


append_silence(5)
for i, title in enumerate(titles):
    question = question_by_title[title]
    answer = question["answers"][1]
    clip = answer["clip"]
    piece = append_clip(SOURCE / "samples" / (clip + ".m4a"), clip, "answer")
    piece.update(questionId=question["id"], title=title, expected="".join(answer["lines"]))
    append_silence(2)
    if i < 2:
        marker = directory / ("marker" + str(i + 1) + ".aiff")
        subprocess.run(["say", "-v", "Tingting", "-r", "175", "-o", str(marker), markers[i]], check=True)
        piece = append_clip(marker, "marker" + str(i + 1), "thinking")
        piece["expected"] = markers[i]
        append_silence(3)
with wave.open(str(directory / "input.wav"), "wb") as output:
    output.setnchannels(1)
    output.setsampwidth(2)
    output.setframerate(RATE)
    output.writeframes(audio)
print(json.dumps(pieces, ensure_ascii=False))
