"""Prepare local demo media and timecoded evidence once. No network calls."""
import array
import difflib
import json
import math
import os
import re
import subprocess
import tempfile
import wave
from pathlib import Path

from content import questions

base = Path(__file__).resolve().parent
media = base / 'samples'
output = media / 'times.json'
ffmpeg = next((Path.home()/'Library/Application Support/Kaikoulian/review-runtime/lib').glob('python*/site-packages/imageio_ffmpeg/binaries/ffmpeg-*'))
fixed_starts = {'garden-a': [0, 4.95, 10.94, 17.31], 'garden-b': [0, 5.834, 13.525]}
source_times = json.loads((media/'sunday-words.json').read_text())


def normalized(ch):
    if ch.isalnum():
        return {'她': '他', '订': '定'}.get(ch, ch).lower()
    return ''


def aligned_words(lines):
    spoken = [(ch, t) for token, t in source_times for ch in token if normalized(ch)]
    expected = [(i, j, ch) for i, line in enumerate(lines) for j, ch in enumerate(line) if normalized(ch)]
    raw = ''.join(normalized(ch) for ch, _ in spoken)
    aligned = ''.join(normalized(ch) for _, _, ch in expected)
    assert raw == aligned, difflib.SequenceMatcher(None, raw, aligned, autojunk=False).get_opcodes()
    return {(i,j): spoken[k][1] for k, (i,j,ch) in enumerate(expected)}


def record_segments(sample, target):
    rate = 24000
    voice = 'Tingting' if sample['clip'].endswith('-a') else 'Eddy (中文（中国大陆）)'
    speed = 188 if sample['clip'].endswith('-a') else 177
    starts = []
    with tempfile.TemporaryDirectory(prefix='kkl-demo-voice-') as tmp:
        d = Path(tmp)
        pcm = bytearray()
        for i, text in enumerate(sample['lines']):
            aiff = d/f'{i}.aiff'
            wav = d/f'{i}.wav'
            subprocess.run(['say','-v',voice,'-r',str(speed),'-o',str(aiff),text], check=True)
            subprocess.run(['afconvert','-f','WAVE','-d',f'LEI16@{rate}','-c','1',str(aiff),str(wav)],check=True)
            starts.append(round(len(pcm)/2/rate,3))
            with wave.open(str(wav)) as f:
                pcm.extend(f.readframes(f.getnframes()))
            if i+1<len(sample['lines']):
                pcm.extend(bytes(int(.22*rate)*2))
        encoded = d/'take.m4a'
        subprocess.run([str(ffmpeg),'-v','error','-y','-f','s16le','-ar',str(rate),'-ac','1','-i','pipe:0','-c:a','aac','-b:a','52k','-movflags','+faststart',str(encoded)],input=pcm,check=True)
        target.write_bytes(encoded.read_bytes())
    return starts


def profile(path):
    pcm = array.array('h')
    pcm.frombytes(subprocess.check_output([str(ffmpeg),'-v','error','-i',str(path),'-f','s16le','-ar','12000','-ac','1','pipe:1']))
    vals=[]
    for i in range(80):
        mid = round(i/79*(len(pcm)-1))
        seg=pcm[max(0,mid-350):min(mid+351,len(pcm))]
        vals.append(math.sqrt(sum(x*x for x in seg)/len(seg)))
    peak=sorted(vals)[75] or 1
    return round(len(pcm)/12000,3), [max(4,min(100,round(100*(v/peak)**.83))) for v in vals]


def main():
    saved=json.loads(output.read_text()) if output.exists() else {}
    for q in questions:
        for a in q['answers']:
            clip=a['clip']
            target=media/(clip+'.m4a')
            if clip in saved and target.exists() and saved[clip]['text']==a['lines']:
                continue
            timings={}
            if clip=='sunday-a':
                timings=aligned_words(a['lines'])
                starts=[min(t for (line,_),t in timings.items() if line==i) for i in range(len(a['lines']))]
                starts=[0]+[round(max(0,t-.055),3) for t in starts[1:]]
            elif clip in fixed_starts:
                starts=fixed_starts[clip]
            else:
                starts=record_segments(a,target)
            duration,bars=profile(target)
            refs={}
            for version in a['versions']:
                for note in version['findings']:
                    for ref in note['refs']:
                        i=ref['line']; quote=ref['quote']; line=a['lines'][i]
                        left=line.index(quote); right=left+len(quote)
                        start,end=starts[i],(starts+[duration])[i+1]
                        if line!=quote:
                            assert timings,(clip,'partial quote without measured timings')
                            start=max(start, min(t for (n,c),t in timings.items() if n==i and left<=c<right)-.045)
                            following=[t for (n,c),t in timings.items() if n==i and c>=right]
                            if following: end=min(end,min(following)-.025)
                        refs[f'{i}:{quote}']=[round(start,3),round(end,3),left,right]
            saved[clip]=dict(text=a['lines'], starts=starts, duration=duration, bars=bars, refs=refs)
            scratch=output.with_suffix('.new')
            scratch.write_text(json.dumps(saved,ensure_ascii=False,separators=(',',':')))
            os.replace(scratch,output)
            print(clip,duration,len(refs),flush=True)

if __name__=='__main__':
    main()
