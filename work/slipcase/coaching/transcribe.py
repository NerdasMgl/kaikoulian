"""Turn a saved interview recording into timestamped Mandarin text, entirely on this machine.

Run with the Python environment installed by install_transcription.py.
"""
import json
import os
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import sherpa_onnx

from serve import APP_ORIGINS

PORT = 45472
SAMPLE_RATE = 16000
MAX_BYTES = 32 * 1024 * 1024
MAX_SECONDS = 600
MODEL_DIR = Path(os.environ.get('SLIPCASE_ASR_MODELS',
                Path.home() / 'Library/Application Support/Kaikoulian/asr/models'))
AUDIO_TYPES = {'audio/webm', 'video/webm', 'audio/mp4', 'video/mp4', 'audio/m4a', 'audio/x-m4a',
               'audio/wav', 'audio/wave', 'audio/x-wav', 'audio/ogg', 'application/ogg',
               'audio/mpeg', 'audio/flac', 'audio/aac', 'application/octet-stream'}


class AudioError(Exception):
    pass


def decode_audio(recording):
    # A seekable private file handles both fragmented browser MP4 and MP4 with a trailing index.
    with tempfile.TemporaryDirectory(prefix='slipcase-speech-') as folder:
        source = Path(folder) / 'recording'
        source.write_bytes(recording)
        command = [imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-v', 'error',
                   '-protocol_whitelist', 'file', '-format_whitelist', 'matroska,mov,wav,ogg,mp3,flac,aac',
                   '-i', str(source), '-map', '0:a:0', '-vn', '-sn', '-t', str(MAX_SECONDS + 1),
                   '-ar', str(SAMPLE_RATE), '-ac', '1', '-f', 'f32le', 'pipe:1']
        try:
            pcm = subprocess.run(command, capture_output=True, check=True, timeout=30).stdout
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
            raise AudioError('无法解码这段录音，请先检查原声是否能播放。') from exc
    samples = np.frombuffer(pcm, dtype='<f4')
    if not samples.size:
        raise AudioError('这份录音没有可读取的音频。')
    if samples.size > SAMPLE_RATE * MAX_SECONDS:
        raise AudioError('这份录音超过单次可识别的十分钟。')
    return samples


class Transcriber:
    def __init__(self):
        self.model = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(MODEL_DIR / 'model.int8.onnx'), tokens=str(MODEL_DIR / 'tokens.txt'),
            num_threads=2, language='zh', use_itn=True)
        self.vad_config = sherpa_onnx.VadModelConfig()
        cfg = self.vad_config.silero_vad
        cfg.model = str(MODEL_DIR / 'silero_vad.onnx')
        cfg.min_silence_duration = 0.55
        cfg.min_speech_duration = 0.16
        cfg.max_speech_duration = 24

    def transcribe(self, recording):
        samples = decode_audio(recording)
        vad = sherpa_onnx.VoiceActivityDetector(self.vad_config, buffer_size_in_seconds=32)
        bounds = []

        def collect_ready():
            while not vad.empty():
                speech = vad.front
                left = max(0, speech.start)
                right = min(len(samples), left + len(speech.samples))
                if right > left:
                    bounds.append((left, right))
                vad.pop()

        block = self.vad_config.silero_vad.window_size * 16
        for index in range(0, len(samples), block):
            vad.accept_waveform(samples[index:index + block])
            collect_ready()
        vad.accept_waveform(np.zeros(SAMPLE_RATE, dtype=np.float32))
        vad.flush()
        collect_ready()

        segments = []
        for index, (left, right) in enumerate(bounds):
            # The detector may wake after quiet opening syllables. Recover the lead-in
            # from the original recording and split shared silence between neighbours.
            floor = (bounds[index - 1][1] + left) // 2 if index else 0
            ceiling = (right + bounds[index + 1][0]) // 2 if index + 1 < len(bounds) else len(samples)
            begin = max(floor, left - int(SAMPLE_RATE * .55))
            end = min(ceiling, right + int(SAMPLE_RATE * .15))
            stream = self.model.create_stream()
            stream.accept_waveform(SAMPLE_RATE, samples[begin:end])
            self.model.decode_stream(stream)
            result = stream.result
            text = result.text.strip()
            if text:
                start = begin / SAMPLE_RATE + result.timestamps[0] if result.timestamps else left / SAMPLE_RATE
                segments.append({'start':round(min(start, left / SAMPLE_RATE), 3),
                                 'end':round(right / SAMPLE_RATE, 3), 'text':text})
        return {'text':''.join(segment['text'] for segment in segments), 'segments':segments}


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(30)

    def log_message(self, *args):
        pass

    def reply(self, status, data=None):
        payload = b'' if data is None else json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        origin = self.headers.get('Origin')
        if origin in APP_ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def allowed(self):
        if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}' or self.headers.get('Origin') not in APP_ORIGINS:
            self.reply(403, {'code':'origin', 'error':'请从本机练习原型打开录音。'})
            return False
        if self.path != '/api/transcribe':
            self.reply(404, {'code':'not_found', 'error':'没有这个转写入口。'})
            return False
        return True

    def do_OPTIONS(self):
        if self.allowed():
            self.reply(204)

    def do_POST(self):
        if not self.allowed():
            return
        if self.headers.get_content_type() not in AUDIO_TYPES:
            return self.reply(415, {'code':'unsupported_audio', 'error':'暂时无法读取这种录音格式。'})
        try:
            size = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            size = 0
        if not 0 < size <= MAX_BYTES:
            return self.reply(413, {'code':'audio_size', 'error':'这份录音为空或超过 32 MB。'})
        if not self.server.slot.acquire(blocking=False):
            return self.reply(429, {'code':'busy', 'error':'另一段录音正在转写，请稍后重试。'})
        try:
            audio = self.rfile.read(size)
            if len(audio) != size:
                raise AudioError('没有收到完整录音，请重试。')
            result = self.server.recognizer.transcribe(audio)
        except AudioError as exc:
            return self.reply(422, {'code':'invalid_audio', 'error':str(exc)})
        except TimeoutError:
            return self.reply(408, {'code':'timeout', 'error':'接收录音超时，请重试。'})
        except (OSError, RuntimeError, ValueError):
            return self.reply(503, {'code':'transcriber_unavailable', 'error':'这次录音转写未完成，可以重试。'})
        finally:
            self.server.slot.release()
        self.reply(200, result)


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', PORT), Handler) as server:
        server.recognizer = Transcriber()
        server.slot = threading.Lock()
        server.serve_forever()
