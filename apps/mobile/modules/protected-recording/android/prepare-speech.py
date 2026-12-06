#!/usr/bin/env python3
"""Stage the verified Android runtime and Chinese speech models for Gradle."""

from hashlib import sha256
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
OUTPUT = HERE / "speech-runtime"
TOOLS = "https://github.com/k2-fsa/sherpa-onnx/releases/download/"
RUNTIME = "sherpa-onnx-static-link-onnxruntime-2.0.2.aar"
RUNTIME_SHA = "cb73564809268c8b96bf98f1a32b0b3b611e01d028d22f10beb57ef55418c0cb"
SENSEVOICE = ("https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"
              "/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/")
MODELS = {
    "model.int8.onnx": (SENSEVOICE, "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"),
    "tokens.txt": (SENSEVOICE, "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"),
    "silero_vad.onnx": (TOOLS + "asr-models/", "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"),
}
LIBRARIES = [
    "jni/arm64-v8a/libsherpa-onnx-jni.so",
    "jni/armeabi-v7a/libsherpa-onnx-jni.so",
    "jni/x86_64/libsherpa-onnx-jni.so",
    "jni/x86/libsherpa-onnx-jni.so",
    "jni/x86/libonnxruntime.so",
]


def verified(path, expected):
    if not path.is_file():
        return False
    digest = sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest() == expected


def fetch(target, url, expected, work, source=None):
    if verified(target, expected):
        return
    temporary = work / target.name
    if source is not None and verified(source, expected):
        shutil.copyfile(source, temporary)
    else:
        subprocess.run(["curl", "-fLsS", "--retry", "2", "--max-time", "900",
                        "-o", str(temporary), url], check=True)
    if not verified(temporary, expected):
        raise RuntimeError(f"SHA-256 mismatch for {target.name}")
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary.replace(target)


def prepare():
    local_models = Path(os.environ.get(
        "SLIPCASE_ASR_MODELS", Path.home() / "Library/Application Support/Kaikoulian/asr/models",
    ))
    local_aar = os.environ.get("SHERPA_ANDROID_AAR")
    marker = OUTPUT / "prepared-2.0.2"
    marker.unlink(missing_ok=True)
    with TemporaryDirectory(dir=HERE, prefix=".prepare-") as temporary:
        work = Path(temporary)
        runtime = OUTPUT / RUNTIME
        fetch(runtime, TOOLS + "v2.0.2/" + RUNTIME, RUNTIME_SHA, work,
              Path(local_aar) if local_aar else None)
        with ZipFile(runtime) as aar:
            for name in LIBRARIES:
                extracted = Path(aar.extract(name, work))
                target = OUTPUT / name
                target.parent.mkdir(parents=True, exist_ok=True)
                extracted.replace(target)
            jar = Path(aar.extract("classes.jar", work))
            jar.replace(OUTPUT / "sherpa-onnx.jar")
        assets = OUTPUT / "assets" / "meeting-speech"
        for name, (url, expected) in MODELS.items():
            fetch(assets / name, url + name, expected, work, local_models / name)
        shutil.copytree(ROOT / "ios/SpeechRuntime/SpeechModels/Notices", assets / "Notices", dirs_exist_ok=True)
        marker.touch()
    print("Verified Android offline speech resources are ready.")


if __name__ == "__main__":
    prepare()
