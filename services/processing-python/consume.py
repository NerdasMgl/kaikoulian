"""Read a private file, decode once and recognize only measured answer intervals."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

import imageio_ffmpeg
import numpy as np

RATE = 16000
MAX_SECONDS = 3600


def decode(source, target):
    args = [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error", "-y",
            "-protocol_whitelist", "file", "-format_whitelist", "matroska,mov,wav,ogg,mp3,flac,aac",
            "-i", str(source), "-map", "0:a:0", "-vn", "-sn", "-t", str(MAX_SECONDS + 1),
            "-ar", str(RATE), "-ac", "1", "-f", "s16le", str(target)]
    try:
        subprocess.run(args, check=True, capture_output=True, timeout=120)
    except (subprocess.SubprocessError, OSError) as exc:
        raise ValueError("录音无法完整解码为单声道音频。") from exc
    count = target.stat().st_size // 2
    if not 0 < count <= RATE * MAX_SECONDS:
        raise ValueError("录音为空或超过单个材料文件一小时的读取上限。")
    return np.memmap(target, dtype="<i2", mode="r", shape=(count,))


def recognize(pcm, intervals):
    import sherpa_onnx as sh
    models = Path(os.environ.get("SLIPCASE_ASR_MODELS", Path.home() / "Library/Application Support/Kaikoulian/asr/models"))
    engine = sh.OfflineRecognizer.from_sense_voice(
        model=str(models / "model.int8.onnx"), tokens=str(models / "tokens.txt"),
        num_threads=int(os.environ.get("MEETING_ASR_THREADS", "2")), language="zh", use_itn=True)
    cfg = sh.VadModelConfig()
    cfg.silero_vad.model = str(models / "silero_vad.onnx")
    cfg.silero_vad.min_silence_duration = .55
    cfg.silero_vad.min_speech_duration = .16
    cfg.silero_vad.max_speech_duration = 24
    items = {}
    unread = {}
    for interval in intervals:
        start, stop = int(interval["startMs"]) * 16, min(len(pcm), int(interval["endMs"]) * 16)
        if not 0 <= start < stop:
            raise ValueError("答题时间范围与录音长度不符。")
        vad = sh.VoiceActivityDetector(cfg, buffer_size_in_seconds=64)
        bounds = []

        def collect():
            while not vad.empty():
                segment = vad.front
                left = max(start, start + segment.start)
                right = min(stop, left + len(segment.samples))
                if right > left:
                    bounds.append((left, right))
                vad.pop()

        # Feed one persistent VAD per answer interval. Read blocks do not reset model
        # state, so 10 minutes (or any I/O boundary) cannot lose/double a syllable.
        step = cfg.silero_vad.window_size * 16
        for p in range(start, stop, step):
            vad.accept_waveform(pcm[p:min(p + step, stop)].astype(np.float32) / 32768)
            collect()
        vad.accept_waveform(np.zeros(RATE, dtype=np.float32))
        vad.flush()
        collect()
        result = items.setdefault(interval["itemId"], [])
        missing = unread.setdefault(interval["itemId"], [])
        for i, (left, right) in enumerate(bounds):
            floor = (bounds[i-1][1] + left) // 2 if i else start
            ceiling = (right + bounds[i+1][0]) // 2 if i+1 < len(bounds) else stop
            begin = max(floor, left - int(RATE * .55))
            end = min(ceiling, right + int(RATE * .15))
            stream = engine.create_stream()
            stream.accept_waveform(RATE, pcm[begin:end].astype(np.float32) / 32768)
            engine.decode_stream(stream)
            text = stream.result.text.strip()
            if text:
                result.append({"text": text, "startMs": round(left / 16), "endMs": round(right / 16)})
            else:
                missing.append({"startMs": round(left / 16), "endMs": round(right / 16)})
    return [{"itemId": k, "text": "".join(s["text"] for s in v), "segments": v,
             "unrecognizedSpeech": unread[k]} for k, v in items.items()]


def main():
    with tempfile.TemporaryDirectory(prefix="kkl-pcm-") as directory:
        pcm = decode(Path(sys.argv[2]), Path(directory) / "audio.pcm")
        output = {"durationMs": round(len(pcm) / 16)}
        if sys.argv[1] == "asr":
            output.update(items=recognize(pcm, json.load(sys.stdin)), engine={
                "provider": "sherpa-onnx", "model": "SenseVoice INT8", "language": "zh",
                "vad": "Silero", "sampleRate": RATE, "confidence": None})
        print(json.dumps(output, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
