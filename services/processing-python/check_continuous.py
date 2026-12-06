"""Ten minutes of moving speech (plus pauses). Compare a seam with an independently decoded excerpt."""
import datetime
import difflib
import hashlib
import json
import tempfile
import unicodedata
from pathlib import Path

import numpy as np

from consume import RATE, decode, recognize
samples=Path(__file__).resolve().parents[2]/"work/review-notebook/samples"

def normalized(text):
    return "".join(c for c in text if unicodedata.category(c)[0] not in "PZ")

with tempfile.TemporaryDirectory() as temp:
    root=Path(temp)
    names=("phone-a","garden-b","reading-a","colleague-a","phone-b","garden-a")
    voices={name:decode(samples/(name+".m4a"),root/(name+".pcm")) for name in names}
    parts=[];starts=[];size=0;index=0
    def append(name):
        global size
        # Align each source to a Silero hop on the full continuous timeline.
        pad=RATE+(-(size+RATE)%512)
        parts.extend((np.zeros(pad,dtype="<i2"),voices[name]))
        start=size+pad; size=start+len(voices[name]);starts.append((name,start,size))
    while size/RATE<576:
        append(names[index%len(names)]);index+=1
    # Push the distinct garden sample across exactly 600s, regardless of fill lengths.
    if size>598*RATE: raise AssertionError("change fill stop to leave space for crossing sample")
    target=int(596*RATE)//512*512
    if size<target-RATE:
        parts.append(np.zeros(target-size-RATE,dtype="<i2"));size=target-RATE
    append("garden-a")
    seam_start=starts[-1][1]
    assert seam_start<600*RATE<starts[-1][2]
    append("phone-b")
    parts.append(np.zeros(2*RATE,dtype="<i2"))
    pcm=np.concatenate(parts)
    last=len(pcm)//16
    def run(audio):
        return recognize(audio,[{"itemId":"mock-one-long-answer","startMs":0,"endMs":len(audio)//16}])[0]
    entire=run(pcm)
    # Independent oracle starts at a silent boundary and keeps identical surrounding audio.
    first=seam_start-((RATE//512)*512)
    excerpt=run(pcm[first:])
    left=int(first/16)
    tail=[s for s in entire["segments"] if s["startMs"]>=left]
    a=normalized(excerpt['text']);b=normalized("".join(s["text"] for s in tail))
    ratio=difflib.SequenceMatcher(None,a,b,autojunk=False).ratio()
    intervals=[s for s in entire["segments"] if s["startMs"]<600000<s["endMs"]]
    assert intervals and tail[-1]['endMs']>last-4500 and ratio>.95
    assert sum('树枝可能不结实' in normalized(s['text']) for s in intervals)==1
    assert '还有哪个步骤困难' in b
    result={"checkedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"source":"六段项目原有合成作答，轮换拼入一条连续录音，声源之间保留间隔。不是六百秒真人回答。",
      "timing":"整条材料仅一个 item、区间 [0,durationMs)，一次真实 SenseVoice 转写。另从十分钟之前的静音独立转写，用同样音频核验接缝和尾句。",
      "sha256Of16kPCM":hashlib.sha256(pcm).hexdigest(),"durationMs":last,"embeddedSourceCount":len(starts),
      "embeddedClipDurationMs":round(sum(b-a for _,a,b in starts)/16),
      "recognizedSegments":len(entire["segments"]),"recognizedCharacters":len(normalized(entire["text"])),
      "crossingSegments":intervals,"tail":tail,"independentReference":excerpt["segments"],
      "comparisonSimilarity":ratio,"exactSpeechAtSeamAppearsOnce":True,"finalSpeechRecovered":True}
    print(json.dumps(result,ensure_ascii=False,indent=2))
