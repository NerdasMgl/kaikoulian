"""Produce a private reading of the approved question before publishing its release."""
import fcntl
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import imageio_ffmpeg


class ReadingVideoError(ValueError):
    pass


def validate_reading_video(path):
    """Decode both tracks before accepting a generated or uploaded MP4."""
    path = Path(path)
    if not path.is_file() or not 0 < path.stat().st_size <= 32 * 1024 * 1024:
        raise ReadingVideoError("念题视频为空或超过 32 MB。")
    with path.open("rb") as source:
        if source.read(12)[4:8] != b"ftyp":
            raise ReadingVideoError("请使用带声音的 MP4 念题视频。")
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    try:
        decoded = subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-xerror", "-i", str(path),
                                  "-map", "0:v:0", "-map", "0:a:0", "-f", "framehash", "-"],
                                 capture_output=True, check=True, timeout=90)
        tracks = {line.split(b",", 1)[0].strip() for line in decoded.stdout.splitlines()
                  if line and not line.startswith(b"#")}
        if not {b"0", b"1"} <= tracks:
            raise ReadingVideoError("视频中需要有画面和念题声音。")
    except (OSError, subprocess.SubprocessError) as error:
        raise ReadingVideoError("视频的画面或音轨无法播放。") from error


def speech_segments(text, conversational=False):
    """Split at natural pauses and bound a single inference even for unpunctuated text."""
    for part in re.findall(r"[A-Za-z]+(?:['’][A-Za-z]+)*|[^A-Za-z]+", text):
        if part[0].isascii() and part[0].isalpha():
            yield "en", part
            continue
        # A candidate speaks through commas. Give the voice the whole thought
        # so it can carry its intonation across a list or a self-correction.
        pattern = r"[^。！？!?；;\n]+[。！？!?；;]*" if conversational else r"[^。！？!?；;，,、\n]+[。！？!?；;，,、]*"
        limit = 90 if conversational else 48
        for sentence in re.findall(pattern, part):
            # Share a long clause across similar-sized chunks; keep the final punctuation with its words.
            chunks = (len(sentence) + limit - 1) // limit
            width = (len(sentence) + chunks - 1) // chunks
            for position in range(0, len(sentence), width):
                phrase = sentence[position:position + width].strip()
                if any(char.isalnum() for char in phrase):
                    yield "cmn", phrase


def neural_narration(model_dir, text, destination, conversational=False):
    # Run in a child process so ONNX releases its memory before ffmpeg starts.
    import numpy as np
    import sherpa_onnx as sherpa

    folder = Path(model_dir)
    vits = sherpa.OfflineTtsVitsModelConfig(model=str(folder/"model.onnx"),
            lexicon=str(folder/"lexicon.txt"), tokens=str(folder/"tokens.txt"))
    model = sherpa.OfflineTtsModelConfig(vits=vits, num_threads=1, provider="cpu")
    rules = ",".join(str(folder/name) for name in ["phone.fst", "date.fst", "number.fst"])
    config = sherpa.OfflineTtsConfig(model=model, rule_fsts=rules, max_num_sentences=1)
    if not config.validate():
        raise ReadingVideoError("普通话语音模型文件不完整。")
    engine = sherpa.OfflineTts(config)
    rate = engine.sample_rate
    with wave.open(str(destination), "wb") as output:
        output.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        for language, sentence in speech_segments(text, conversational):
            if language == "en":
                # The Mandarin lexicon has no Latin words. Read acronyms and names aloud.
                english = subprocess.run(["espeak-ng", "-v", "en-us", "-s", "155", "--stdout", "--stdin"],
                        input=sentence.encode("utf-8"), capture_output=True, check=True, timeout=20)
                with wave.open(io.BytesIO(english.stdout), "rb") as source:
                    native = source.getframerate()
                    samples = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2")
                    if native != rate:
                        samples = np.interp(np.arange(0, len(samples), native/rate), np.arange(len(samples)), samples)
                    pcm = samples.astype("<i2", copy=False)
            else:
                spoken = engine.generate(sentence, sid=41, speed=1.04 if conversational else 1.0)
                pcm = (np.clip(np.asarray(spoken.samples) * 1.6, -1.0, 1.0) * 32767).astype("<i2")
            if not pcm.size:
                raise ReadingVideoError("有一段题干未能读出，请核对原文或上传配好的念题视频。")
            output.writeframesraw(pcm.tobytes())
        if not output.tell():
            raise ReadingVideoError("题干中没有可以朗读的文字。")


def narration(body, folder, *, conversational=False, wait_for_model=False):
    speech = folder/"speech.wav"
    configured = os.environ.get("KKL_MANDARIN_TTS_MODEL", "").strip()
    if configured:
        model = Path(configured)
        if not model.is_absolute() or not (model/"model.onnx").is_file():
            raise ReadingVideoError("请检查普通话语音模型的安装目录。")
        # Bound memory across simultaneous publication requests on the same machine.
        with (model/"model.onnx").open("rb") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX if wait_for_model else fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as error:
                raise ReadingVideoError("正在为另一道题念题，请稍后再试。") from error
            mode = "--speak-answer" if conversational else "--narrate"
            subprocess.run([sys.executable, str(Path(__file__).resolve()), mode, str(model), str(speech)],
                           input=body.encode("utf-8"), capture_output=True, check=True, timeout=300,
                           env={**os.environ, "OPENBLAS_NUM_THREADS":"1", "OMP_NUM_THREADS":"1"})
    elif sys.platform == "darwin" and shutil.which("say"):
        speech = folder/"speech.aiff"
        question = folder/"question.txt"
        question.write_text(body, encoding="utf-8")
        subprocess.run(["/usr/bin/say", "-v", "Tingting", "-r", "185", "-o", str(speech),
                        "-f", str(question)], capture_output=True, check=True, timeout=180)
    elif sys.platform.startswith("linux") and shutil.which("espeak-ng"):
        subprocess.run(["espeak-ng", "-b", "1", "-v", "cmn", "-s", "155", "-w", str(speech), "--stdin"],
                       input=body.encode("utf-8"), capture_output=True, check=True, timeout=180)
    else:
        raise ReadingVideoError("请先连接念题视频服务，或上传已录好的念题视频。")
    return speech


def generate_reading_video(body, destination, *, wait_for_model=False):
    """Generate Mandarin narration locally, or delegate to a configured local renderer."""
    if not isinstance(body, str) or not body.strip() or len(body) > 20000:
        raise ReadingVideoError("请先核对要朗读的题干和材料。")
    destination = Path(destination)
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix="reading-") as temp:
        folder = Path(temp)
        movie = folder / "reading.mp4"
        renderer = os.environ.get("KKL_EXAMINER_VIDEO_RENDERER", "").strip()
        try:
            if renderer:
                if not Path(renderer).is_absolute() or not os.access(renderer, os.X_OK):
                    raise ReadingVideoError("请检查念题视频服务的配置。")
                subprocess.run([renderer, str(movie)], input=body.encode("utf-8"),
                               capture_output=True, check=True, timeout=300)
            else:
                speech = narration(body, folder, wait_for_model=wait_for_model)
                image = Path(__file__).resolve().parents[1] / "slipcase/art/room-seated.webp"
                subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error", "-loop", "1",
                                "-framerate", "2", "-threads", "1", "-i", str(image), "-i", str(speech),
                                "-map", "0:v:0", "-map", "1:a:0", "-filter_threads", "1",
                                "-vf", "scale=768:-2", "-pix_fmt", "yuv420p", "-c:v", "libx264",
                                "-threads", "1", "-tune", "stillimage", "-preset", "veryfast", "-c:a", "aac",
                                "-b:a", "64k", "-shortest", "-movflags", "+faststart", str(movie)],
                               capture_output=True, check=True, timeout=240)
        except (OSError, subprocess.SubprocessError) as error:
            raise ReadingVideoError("念题视频生成失败，请重试或上传录好的视频。") from error
        validate_reading_video(movie)
        os.replace(movie, destination)
    return destination

if __name__ == "__main__" and len(sys.argv) == 4 and sys.argv[1] in ("--narrate","--speak-answer"):
    neural_narration(sys.argv[2], sys.stdin.buffer.read().decode("utf-8"), sys.argv[3], sys.argv[1]=="--speak-answer")
