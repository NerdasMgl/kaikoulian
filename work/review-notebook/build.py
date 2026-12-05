import argparse
import base64
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from notebook_data import PRIVATE as local_data, ROOT as root, SAMPLES, load_questions

output = root.parents[1] / 'outputs/磨题工作台-本地预览'
parser = argparse.ArgumentParser()
parser.add_argument('--server-output', type=Path)
server_output = parser.parse_args().server_output
questions = load_questions()
audio = {}
has_recording = False


def add_audio(item, directory):
    clip = item['clip']
    raw = (directory / (clip + '.m4a')).read_bytes()
    if item.get('audioSha256'):
        assert hashlib.sha256(raw).hexdigest() == item['audioSha256']
    audio[clip] = 'data:audio/mp4;base64,' + base64.b64encode(raw).decode('ascii')


for q in questions:
    for a in q['answers']:
        recorded = a.get('kind') == 'recorded'
        add_audio(a, local_data if recorded else SAMPLES)
        has_recording |= recorded
        if a.get('peerReview'):
            add_audio(a['peerReview'], local_data)
        a.pop('timedQuotes')
        a.pop('wordTimes', None)

other = {} if server_output else json.loads((root / 'secondary-data.json').read_text())
fixture = dict(questions=questions, other=other, audio=audio, online=bool(server_output))
page = (root / 'shell.html').read_text()
page = page.replace('/* STYLES */', '\n'.join((root / name).read_text() for name in ['notebook.css', 'review-sheet.css']))
page = page.replace('FIXTURES', json.dumps(fixture, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c'))
code = ( '\n'.join((root / name).read_text() for name in ['notebook.js', 'review-coaching.js', 'review-flow.js', 'review-opinions.js', 'review-voice.js', 'secondary.js']) + '\nboot();')
if server_output:
    server_output.mkdir(mode=0o700, parents=True, exist_ok=True)
    (server_output / 'studio.js').write_text(code)
    page = page.replace('<script>\n\'use strict\';\n/* CODE */\n</script>', '<script src="studio.js"></script>')
    assert '/* CODE */' not in page
    page = page.replace("script-src 'unsafe-inline'", "script-src 'self'")
    page = page.replace('本地预览</span>', '云端工作台</span>').replace('id="reset-open"', 'hidden id="reset-open"')
    (server_output / 'studio.html').write_text(page)
    raise SystemExit
page = page.replace('/* CODE */', code)
output.mkdir(parents=True, exist_ok=True)
index = output / 'index.html'
# Keep the recording and the self-contained preview carrying it in this Mac's private app data.
target = local_data / 'preview.html' if has_recording else index
with TemporaryDirectory(dir=target.parent) as temp:
    draft = Path(temp) / 'page'
    draft.write_text(page)
    if has_recording:
        draft.chmod(0o600)
    draft.replace(target)
if has_recording:
    with TemporaryDirectory(dir=output) as temp:
        link = Path(temp) / 'index.html'
        link.symlink_to(target)
        link.replace(index)
