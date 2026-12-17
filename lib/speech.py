"""Resident SenseVoice worker. Only the recognizer is shared between questions."""
import json
import math
import os
import resource
import subprocess
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

MODEL = Path(os.environ.get('ASR_MODEL_DIR', '/opt/kaikoulian-desk/current/models'))
RATE = 16000
MAX_BYTES = 45 * 1024 * 1024
MAX_HEADER = 1024
MAX_REPLY = 512000
FORMATS = {'audio/webm': 'matroska', 'audio/ogg': 'ogg', 'audio/mp4': 'mov',
           'audio/x-m4a': 'mov', 'audio/m4a': 'mov', 'audio/wav': 'wav', 'audio/x-wav': 'wav'}
stage = 'INPUT'


def interval(meta):
    start, end, duration = (meta[key] for key in ('start', 'end', 'duration'))
    if not all(type(n) in (float, int) and math.isfinite(n) for n in (start, end, duration)):
        raise ValueError()
    if not 0 <= start < end <= duration <= 925:
        raise ValueError()
    return start, end, FORMATS[meta['mime']]


@contextmanager
def private_stream():
    # MP4 recordings need random access, even when the index follows the audio.
    try:
        buf = os.fdopen(os.memfd_create('kkl-audio', os.MFD_CLOEXEC), 'w+b')
    except (AttributeError, OSError):
        buf = tempfile.TemporaryFile('w+b')
    with buf:
        yield buf


def decoder_limits():
    # Runs in a new interpreter. No preexec_fn in the threaded model process.
    for limit, cap in ((resource.RLIMIT_CPU, 35), (resource.RLIMIT_AS, 512 * 1024**2),
                       (resource.RLIMIT_FSIZE, RATE * 2 * 927)):
        _, hard = resource.getrlimit(limit)
        resource.setrlimit(limit, (cap if hard < 0 else min(cap, hard), hard))


def copy_frame(src, size):
    """Read one complete binary payload, leaving the next header untouched."""
    if type(size) is not int or not 128 <= size <= MAX_BYTES:
        raise ValueError()
    remaining = size
    while remaining:
        block = sys.stdin.buffer.read(min(128 * 1024, remaining))
        if not block:
            raise EOFError()
        src.write(block)
        remaining -= len(block)
    src.seek(0)


def decode(src, start, end, fmt, ffmpeg):
    global stage
    with private_stream() as dst:
        stage = 'DECODE'
        lo, hi = round(start * RATE), round(end * RATE)
        if hi <= lo:
            return b''
        # Decode in presentation order before trimming to avoid inaccurate seeks on
        # unindexed webm. No adjacent question is passed to the recognizer.
        filters = f'aresample={RATE},atrim=start_sample={lo}:end_sample={hi},asetpts=N/SR/TB'
        args = [ffmpeg, '-nostdin', '-v', 'error', '-max_alloc', '33554432',
                '-filter_threads', '1', '-threads', '1', '-protocol_whitelist', 'file',
                '-f', fmt, '-format_whitelist', fmt]
        if fmt == 'mov':
            args.extend(['-enable_drefs', '0', '-use_absolute_path', '0'])
        args.extend(['-i', f'/proc/self/fd/{src.fileno()}', '-map', '0:a:0', '-vn', '-sn', '-dn',
                     '-af', filters, '-threads', '1', '-ar', str(RATE), '-ac', '1',
                     '-f', 's16le', 'pipe:1'])
        wrapper = [sys.executable, '-I', '-S', '-B', __file__, '--decoder']
        subprocess.run(wrapper + args, check=True, stdin=subprocess.DEVNULL, stdout=dst,
                       stderr=subprocess.DEVNULL, pass_fds=(src.fileno(),), env={'LANG': 'C'},
                       timeout=45)
        size = dst.tell()
        if size % 2 or size > (hi - lo) * 2:
            raise ValueError()
        if not size and start == 0:
            raise ValueError()
        dst.seek(0)
        return dst.read()


def load_model():
    global stage
    stage = 'FFMPEG_IMPORT'
    import imageio_ffmpeg
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    stage = 'ASR_IMPORT'
    import numpy as np
    import sherpa_onnx as sherpa
    if not (MODEL / 'silero_vad.onnx').is_file():
        raise FileNotFoundError()
    stage = 'SENSEVOICE'
    model = sherpa.OfflineRecognizer.from_sense_voice(
        model=str(MODEL / 'model.int8.onnx'), tokens=str(MODEL / 'tokens.txt'),
        num_threads=1, language='zh', use_itn=True)
    return (model, np, sherpa), ffmpeg


def recognize(pcm, start, end, engine):
    global stage
    if not pcm:
        return []
    model, np, sherpa = engine
    samples = np.frombuffer(pcm, dtype='<i2')
    if samples.size < RATE // 8:
        return []
    stage = 'VAD'
    cfg = sherpa.VadModelConfig()
    cfg.num_threads = 1
    voice = cfg.silero_vad
    voice.model = str(MODEL / 'silero_vad.onnx')
    voice.min_silence_duration = .43
    voice.min_speech_duration = .18
    voice.max_speech_duration = 16
    vad = sherpa.VoiceActivityDetector(cfg, buffer_size_in_seconds=32)
    spans = []

    def collect():
        while not vad.empty():
            v = vad.front
            a = max(0, v.start, spans[-1][1] if spans else 0)
            b = min(len(samples), v.start + len(v.samples))
            if b > a:
                spans.append((a, b))
            vad.pop()

    def floats(a, b):
        return samples[a:b].astype(np.float32) * np.float32(1 / 32768)

    block = voice.window_size * 12
    for i in range(0, len(samples), block):
        vad.accept_waveform(floats(i, i + block))
        collect()
    vad.accept_waveform(np.zeros(RATE, dtype=np.float32))
    vad.flush()
    collect()
    del vad
    if not spans:
        return []

    stage = 'RECOGNIZE'
    result = []
    for i, (a, b) in enumerate(spans):
        # Recover quiet syllables at both ends without repeating another utterance.
        left = max((spans[i - 1][1] + a) // 2 if i else 0, a - int(RATE * .4))
        right = min((b + spans[i + 1][0]) // 2 if i + 1 < len(spans) else len(samples),
                    b + int(RATE * .15))
        stream = model.create_stream()
        stream.accept_waveform(RATE, floats(left, right))
        model.decode_stream(stream)
        words = stream.result
        text = words.text.strip()
        if not text or not any(c.isalnum() for c in text):
            continue
        onset = a
        if len(words.timestamps):
            onset = min(a, max(left, left + round(words.timestamps[0] * RATE)))
        ts = max(start, round(start + onset / RATE, 3))
        te = min(end, round(start + b / RATE, 3))
        if te > ts:
            result.append({'id': len(result) + 1, 'start': ts, 'end': te, 'text': text})
    return result


def process_frame(src, meta, engine, ffmpeg):
    global stage
    stage = 'INPUT'
    start, end, fmt = interval(meta)
    pcm = decode(src, start, end, fmt, ffmpeg)
    src.close()  # Free the original recording's memfd before model inference.
    data = recognize(pcm, start, end, engine)
    stage = 'OUTPUT'
    encoded = json.dumps({'id': meta['id'], 'segments': data}, ensure_ascii=False,
                         allow_nan=False, separators=(',', ':'))
    if len(encoded.encode('utf-8')) + 1 > MAX_REPLY:
        raise ValueError()
    return encoded


def serve(out):
    global stage
    os.umask(0o077)
    for key in ('OPENBLAS_NUM_THREADS', 'OMP_NUM_THREADS', 'MKL_NUM_THREADS', 'NUMEXPR_NUM_THREADS'):
        os.environ[key] = '1'
    engine, ffmpeg = load_model()
    print('{"ready":true}', file=out, flush=True)
    while True:
        stage = 'INPUT'
        raw = sys.stdin.buffer.readline(MAX_HEADER + 1)
        if not raw:
            return
        if len(raw) > MAX_HEADER or not raw.endswith(b'\n'):
            raise ValueError()
        meta = json.loads(raw)
        if type(meta['id']) is not int or not 0 < meta['id'] <= 2**53 - 1:
            raise ValueError()
        with private_stream() as src:
            stage = 'AUDIO_SIZE'
            # An incomplete frame is fatal. Only recover after reading every byte.
            copy_frame(src, meta['bytes'])
            try:
                reply = process_frame(src, meta, engine, ffmpeg)
            except Exception:
                reply = json.dumps({'id': meta['id'], 'error': 'ASR_' + stage})
        print(reply, file=out, flush=True)
        del reply


if __name__ == '__main__':
    if sys.argv[1] == '--decoder':
        decoder_limits()
        os.execve(sys.argv[2], sys.argv[2:], {'LANG': 'C'})
    if sys.argv[1:] != ['--worker']:
        sys.exit(1)
    # Third-party native libraries must not print model diagnostics or source data.
    with os.fdopen(os.dup(1), 'w', encoding='utf-8') as out, os.fdopen(os.dup(2), 'w') as err:
        with open(os.devnull, 'w') as sink:
            os.dup2(sink.fileno(), 1)
            os.dup2(sink.fileno(), 2)
        try:
            serve(out)
        except Exception:
            print('ASR_' + stage, file=err)
            sys.exit(1)
