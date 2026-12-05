"""Server-side Mandarin transcription shared by candidate answers and spoken reviews."""
import sys
import threading
from pathlib import Path


COACHING_DIR = Path(__file__).resolve().parents[1] / "slipcase" / "coaching"
_lock = threading.Lock()
_recognizer = None


def transcribe_segments(path):
    """Return editable text, or a message the desk can show next to the original audio."""
    global _recognizer
    # SenseVoice and FFmpeg are the same implementation used for local practice.
    if str(COACHING_DIR) not in sys.path:
        sys.path.insert(0, str(COACHING_DIR))
    try:
        from transcribe import AudioError, MAX_BYTES, MODEL_DIR, Transcriber
    except ImportError as exc:
        raise ValueError("转写组件未安装，请联系管理员检查服务。") from exc

    path = Path(path)
    if path.stat().st_size > MAX_BYTES:
        raise ValueError("录音超过 32 MB，请压缩后再上传。")
    with _lock:
        if _recognizer is None:
            if not all((MODEL_DIR / name).is_file() for name in (
                "model.int8.onnx", "tokens.txt", "silero_vad.onnx",
            )):
                raise ValueError("中文转写模型未就绪，请联系管理员检查服务。")
            _recognizer = Transcriber()
        try:
            result = _recognizer.transcribe(path.read_bytes())
        except AudioError as exc:
            raise ValueError(str(exc)) from exc
    text = result["text"].strip()
    if not text:
        raise ValueError("没有识别到清晰的人声，请试听原声后再试。")
    return result


def transcribe_file(path):
    return transcribe_segments(path)["text"].strip()
