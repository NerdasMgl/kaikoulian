"""Exercise real MP4 tracks and publication retries with local voice providers."""
import fcntl
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import patch

import imageio_ffmpeg

from editorial_video import ReadingVideoError, generate_reading_video, narration, speech_segments


class ReadingVideo(unittest.TestCase):
    def test_segments_keep_latin_and_bound_unpunctuated_input(self):
        source = "假设社区在2026年使用AI工具，" + "请安排" * 80 + "。"
        segments = list(speech_segments(source))
        self.assertIn(("en", "AI"), segments)
        self.assertEqual("".join(text for _, text in segments), source)
        self.assertLessEqual(max(len(text) for _, text in segments), 48)

    def test_missing_and_busy_models_preserve_previous_movie(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            movie = root/"reading.mp4"
            movie.write_bytes(b"previous release")
            with patch.dict(os.environ, KKL_MANDARIN_TTS_MODEL=folder, KKL_EXAMINER_VIDEO_RENDERER=""):
                with self.assertRaisesRegex(ReadingVideoError, "模型"):
                    generate_reading_video("请做一道题。", movie)
                with (root/"model.onnx").open("wb") as locked:
                    fcntl.flock(locked, fcntl.LOCK_EX)
                    with self.assertRaisesRegex(ReadingVideoError, "另一道题"):
                        generate_reading_video("请做一道题。", movie)
            self.assertEqual(movie.read_bytes(), b"previous release")

    def test_automatic_narration_waits_its_turn(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, KKL_MANDARIN_TTS_MODEL=folder):
            root = Path(folder)
            reached_model = Event()
            real_lock = fcntl.flock
            def observed_lock(file, mode):
                reached_model.set()
                return real_lock(file, mode)
            with (root/"model.onnx").open("wb") as held, ThreadPoolExecutor(max_workers=1) as pool:
                real_lock(held, fcntl.LOCK_EX)
                with patch("editorial_video.fcntl.flock", observed_lock), patch("editorial_video.subprocess.run") as speak:
                    scheduled = pool.submit(narration, "请做一道题。", root, wait_for_model=True)
                    try:
                        self.assertTrue(reached_model.wait(3))
                        self.assertFalse(scheduled.done())
                        speak.assert_not_called()
                    finally:
                        real_lock(held, fcntl.LOCK_UN)
                    self.assertEqual(scheduled.result(3), root/"speech.wav")
                    speak.assert_called_once()

    def check_real_movie(self, model):
        with tempfile.TemporaryDirectory() as folder, patch.dict(
                os.environ, KKL_MANDARIN_TTS_MODEL=model, KKL_EXAMINER_VIDEO_RENDERER=""):
            movie = generate_reading_video("如果由你组织读书活动，你会怎么做？", Path(folder)/"read.mp4")
            ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
            with self.subTest(track="audio"):
                audio = subprocess.check_output([ffmpeg, "-v", "error", "-i", str(movie),
                        "-map", "0:a:0", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], timeout=15)
                self.assertGreater(len(audio), 16000)
                self.assertGreater(max(memoryview(audio).cast("h")), 256)
            with self.subTest(track="picture"):
                frame = subprocess.check_output([ffmpeg, "-v", "error", "-i", str(movie),
                        "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=32:32",
                        "-pix_fmt", "gray", "-f", "rawvideo", "-"], timeout=15)
                self.assertEqual(len(frame), 1024)
                self.assertGreater(max(frame)-min(frame), 50)

    @unittest.skipUnless(sys.platform.startswith("linux") and shutil.which("espeak-ng"), "requires Linux espeak-ng")
    def test_system_mandarin_and_room(self):
        self.check_real_movie("")

    @unittest.skipUnless(os.environ.get("KKL_TEST_TTS_MODEL"), "requires the optional Mandarin voice model")
    def test_neural_mandarin_and_room(self):
        self.check_real_movie(os.environ["KKL_TEST_TTS_MODEL"])
