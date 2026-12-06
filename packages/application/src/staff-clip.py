"""Return only the authorized class or App answer intervals as WAV."""
import json
import os
from pathlib import Path
import sys
import tempfile
import wave

sys.path.insert(0, str(Path(os.environ.get("MEETING_ASR_SCRIPT", "services/processing-python/consume.py")).resolve().parent))
from consume import RATE, decode

with tempfile.TemporaryDirectory(prefix="kkl-study-") as folder:
    pcm = decode(Path(sys.argv[1]), Path(folder) / "part.pcm")
    intervals = json.load(sys.stdin)
    ranges = [(int(p["startMs"]) * 16, min(int(p["endMs"]) * 16, len(pcm))) for p in intervals]
    if not ranges or any(not 0 <= a < b for a, b in ranges):
        raise ValueError("回答边界无效")
    with wave.open(str(Path(folder) / "clip.wav"), "wb") as audio:
        audio.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        for start, end in ranges:
            audio.writeframes(pcm[start:end].tobytes())
    with open(Path(folder) / "clip.wav", "rb") as src:
        while chunk := src.read(65536):
            sys.stdout.buffer.write(chunk)
