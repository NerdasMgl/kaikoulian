"""Install the local macOS speech runtime with Python 3.12.

Run python3 install_transcription.py, then start the printed command.
The local model and its environment stay outside the prototype's public files.
"""
import hashlib
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import venv

RUNTIME = Path.home() / 'Library/Application Support/Kaikoulian/asr'
MODEL_URL = ('https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17'
             '/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/')
ASSETS = (
    ('model.int8.onnx', MODEL_URL + 'model.int8.onnx',
     'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51'),
    ('tokens.txt', MODEL_URL + 'tokens.txt',
     'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc'),
    ('silero_vad.onnx', 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx',
     '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6'),
)


def checksum(file):
    with file.open('rb') as contents:
        return hashlib.file_digest(contents, 'sha256').hexdigest()


def install_models(models):
    models.mkdir(parents=True, exist_ok=True)
    for name, url, sha in ASSETS:
        target = models / name
        if target.is_file() and checksum(target) == sha:
            continue
        with tempfile.TemporaryDirectory(dir=models) as folder:
            incoming = Path(folder) / name
            with urllib.request.urlopen(url, timeout=120) as source, incoming.open('wb') as output:
                shutil.copyfileobj(source, output)
            if checksum(incoming) != sha:
                raise ValueError(f'{name} 下载校验失败，请重试。')
            incoming.replace(target)


def install():
    models = RUNTIME / 'models'
    python = RUNTIME / 'venv/bin/python'
    if not python.exists():
        venv.create(RUNTIME / 'venv', with_pip=True)
    subprocess.run([str(python), '-m', 'pip', 'install', 'sherpa-onnx==2.0.2',
                    'imageio-ffmpeg==0.8.1', 'numpy==2.5.5'], check=True)
    install_models(models)
    print(shlex.join([str(python), '-B', str(Path(__file__).resolve().with_name('transcribe.py'))]))


if __name__ == '__main__':
    if sys.version_info[:2] != (3, 12):
        sys.exit('请使用 Python 3.12 安装本机转写。')
    install()
