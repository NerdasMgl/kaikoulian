"""Recognize a photographed question locally. The image is used only for OCR."""
import platform
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

_MAX_PHOTO = 12 * 1024 * 1024
_READERS = threading.BoundedSemaphore(2)


def recognize_upload(upload):
    if upload is None:
        raise ValueError("请先拍一张题目照片。")
    contents = upload.stream.read(_MAX_PHOTO + 1)
    if not contents or len(contents) > _MAX_PHOTO:
        raise ValueError("照片为空或大于 12 MB，请重新拍摄。")
    apple = platform.system() == "Darwin"
    jpeg_png = contents.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n"))
    heic = len(contents) >= 16 and contents[4:8] == b"ftyp" and any(
        kind in contents[8:32] for kind in (b"heic", b"heix", b"hevc", b"mif1", b"avif"))
    if heic and not apple:
        raise ValueError("这张手机照片未能转换为 JPG。请选用 JPG 或 PNG 照片，再试一次。")
    if not (jpeg_png or heic):
        raise ValueError("请选择 JPG、PNG 或受支持的手机照片。")
    if not _READERS.acquire(blocking=False):
        raise ValueError("正在处理其他照片，请稍后重试。")
    try:
        with tempfile.TemporaryDirectory(prefix="desk-question-photo-") as temporary:
            image = Path(temporary) / "photo"
            image.write_bytes(contents)
            if apple and shutil.which("swift"):
                command = ["swift", str(Path(__file__).with_name("question_photo.swift")), str(image)]
            elif shutil.which("tesseract"):
                command = ["tesseract", str(image), "stdout", "-l", "chi_sim+eng", "--psm", "6"]
            else:
                raise ValueError("这台服务器尚未安装中文文字识别工具。可以先输入或粘贴题目正文。")
            try:
                result = subprocess.run(command, capture_output=True, timeout=75)
            except subprocess.TimeoutExpired:
                raise ValueError("照片识别超时，请裁小照片或重拍。") from None
            if result.returncode:
                raise ValueError("照片识别失败，请确认中文识别工具可用，或换一张清晰的照片。")
            text = result.stdout.decode("utf-8", errors="replace").strip()
            if not text:
                raise ValueError("没有识别到题干，请拍清楚文字后再试。")
            if len(text) > 50000:
                raise ValueError("识别出的题干过长，请分题拍摄。")
            return text
    finally:
        _READERS.release()
