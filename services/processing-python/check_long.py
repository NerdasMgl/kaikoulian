"""Regression for an answer whose speech crosses ten minutes and continues near its end."""
import hashlib
import json
import tempfile
import wave
from pathlib import Path

import imageio_ffmpeg
import numpy as np

from consume import RATE, decode, recognize

samples = Path(__file__).resolve().parents[2]/"work/review-notebook/samples"
with tempfile.TemporaryDirectory() as work:
    root=Path(work)
    clips=[]
    starts=[]
    baseline=[]
    for i,(clip,start) in enumerate([("phone-a",1),("garden-a",594),("phone-b",622)]):
        audio=decode(samples/(clip+".m4a"),root/("s%d.pcm"%i))
        end=start*RATE+len(audio)
        clips.append((start*RATE, audio))
        starts.append({"clip":clip,"startSec":start,"endSec":end/RATE})
        baseline.append(recognize(audio,[{"itemId":"one","startMs":0,"endMs":int(len(audio)/16)}])[0]["text"])
    length=max(start+len(audio) for start,audio in clips)+RATE
    pcm=np.zeros(length,dtype="<i2")
    previous=0
    for start,audio in clips:
        assert start>=previous, "Synthetic speech clips must not overlap"
        pcm[start:start+len(audio)]=audio
        previous=start+len(audio)
    src=root/"long.wav"
    with wave.open(str(src),"wb") as wav:
        wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(RATE);wav.writeframes(pcm.tobytes())
    audio=decode(src,root/"long.pcm")
    output=recognize(audio,[{"itemId":"one","startMs":0,"endMs":len(audio)//16}])[0]
    def plain(t):
        import unicodedata
        return "".join(c for c in t if unicodedata.category(c)[0] not in "PZ")
    # Report exact recognition differences instead of silently dropping the tail.
    import difflib
    ratio=difflib.SequenceMatcher(None,plain("".join(baseline)),plain(output["text"]),autojunk=False).ratio()
    result={"input":"合成测试。三份已标注合成的原音按时间嵌入单声道 WAV；非真实考生。","fixture":starts,"sourceSha256":hashlib.sha256(src.read_bytes()).hexdigest(),"durationMs":len(audio)//16,"voiceReferences":baseline,"recognition":output,"comparedToSeparateRecognition":ratio,"engine":"SenseVoice INT8／sherpa-onnx，持续 VAD","nearEndRecovered": any(s['endMs']>len(audio)//16-3500 for s in output["segments"]),"tenMinuteCrossingRecovered":any(s['startMs']<600000<s['endMs'] for s in output["segments"]),"identicalNormalizedText":plain("".join(baseline))==plain(output["text"])}
    print(json.dumps(result,ensure_ascii=False,indent=2))
    assert result["nearEndRecovered"] and result["tenMinuteCrossingRecovered"] and ratio>.93
