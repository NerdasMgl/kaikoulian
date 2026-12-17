"""Create a private, synthetic RG-028 WebM fixture. Never reads the practice database."""
import os
import subprocess
import sys
from pathlib import Path

VITS = Path(os.environ.get('KKL_FIXTURE_TTS_DIR', '/opt/kkl-phone-try-1126/models/tts-aishell3-v1'))
LINES = (
    '大家先别在群里争了，咱们先听听各组最担心的是什么。',
    '我去跟领导确认调整的重点，尽量保留已经订好的场地。',
    '需要追加费用的部分，我会先请示。',
    '今天下午四点前，我把修改后的分工表发到群里，请大家核对。',
)
stage = 'IMPORT'


def main():
    global stage
    os.umask(0o077)
    os.environ.update(OPENBLAS_NUM_THREADS='1', MKL_NUM_THREADS='1', OMP_NUM_THREADS='1')
    import imageio_ffmpeg
    import numpy as np
    import sherpa_onnx as sherpa

    stage = 'VITS'
    vits = sherpa.OfflineTtsVitsModelConfig(model=str(VITS / 'model.onnx'),
                                         tokens=str(VITS / 'tokens.txt'),
                                         lexicon=str(VITS / 'lexicon.txt'))
    cfg = sherpa.OfflineTtsConfig(model=sherpa.OfflineTtsModelConfig(vits=vits, num_threads=1))
    if not cfg.validate():
        raise ValueError()
    engine = sherpa.OfflineTts(cfg)
    stage = 'SYNTH'
    pieces = []
    rate = None
    for sentence in LINES:
        if hasattr(sherpa, 'GenerationConfig'):
            generation = sherpa.GenerationConfig()
            generation.sid = 0
            generation.speed = 1.0
            speech = engine.generate(sentence, generation)
        else:
            speech = engine.generate(sentence, sid=0, speed=1.0)
        if not rate:
            rate = speech.sample_rate
            pieces.append(np.zeros(round(rate * .25), dtype='<f4'))
        wave = np.asarray(speech.samples, dtype='<f4')
        if speech.sample_rate != rate or not wave.size or np.max(np.abs(wave)) < .001:
            raise ValueError()
        pieces += [wave, np.zeros(round(rate * .8), dtype='<f4')]
    data = np.concatenate(pieces)
    stage = 'ENCODE'
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-v', 'error', '-threads', '1',
           '-f', 'f32le', '-ac', '1', '-ar', str(rate), '-i', 'pipe:0', '-ar', '48000',
           '-c:a', 'libopus', '-b:a', '32k', '-f', 'webm', 'pipe:1']
    encoded = subprocess.run(cmd, input=data.tobytes(), capture_output=True,
                             check=True, timeout=30).stdout
    if not encoded.startswith(b'\x1aE\xdf\xa3'):
        raise ValueError()
    stage = 'WRITE'
    with open(sys.argv[1], 'xb') as target:
        target.write(encoded)
    return f'{len(data) / rate:.6f}'


if __name__ == '__main__':
    with os.fdopen(os.dup(1), 'w') as out, os.fdopen(os.dup(2), 'w') as err:
        with open(os.devnull, 'w') as sink:
            os.dup2(sink.fileno(), 1)
            os.dup2(sink.fileno(), 2)
        try:
            print(main(), file=out)
        except Exception:
            print('FIXTURE_' + stage, file=err)
            sys.exit(1)
