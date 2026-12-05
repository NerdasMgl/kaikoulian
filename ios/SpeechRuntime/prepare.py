#!/usr/bin/env python3
"""Prepare the pinned iOS offline speech frameworks and three model resources."""

from hashlib import sha256
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
DESKTOP_MODELS = Path.home() / "Library/Application Support/Kaikoulian/asr/models"
SENSEVOICE = ("https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"
              "/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/")
MODELS = (
    ("model.int8.onnx", SENSEVOICE + "model.int8.onnx", "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"),
    ("tokens.txt", SENSEVOICE + "tokens.txt", "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"),
    ("silero_vad.onnx", "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx",
     "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"),
)
FRAMEWORKS = (
    ("sherpa-onnx", "SherpaOnnxC",
     "https://github.com/k2-fsa/sherpa-onnx/releases/download/xcframework/sherpa-onnx-v2.0.2-ios-static.xcframework.zip",
     "2f02c8255ae152da859753a7ec9570d140bbab01c38f3f8829531278f57b3d60"),
    ("onnxruntime", "onnxruntime",
     "https://github.com/csukuangfj/onnxruntime-libs/releases/download/v1.28.2/onnxruntime-ios-static-xcframework-1.28.2.xcframework.zip",
     "2c2299acbb461d26d4bac4bc85985d40e7c7177ed6072703ae0846d88b0b4599"),
)


def digest(path):
    hashed = sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            hashed.update(block)
    return hashed.hexdigest()


def download(url, destination, expected):
    subprocess.run(["/usr/bin/curl", "-fL", "--retry", "2", "--max-time", "900",
                    "-o", str(destination), url], check=True)
    if digest(destination) != expected:
        raise RuntimeError(f"Downloaded file failed SHA-256 verification: {destination.name}")


def prepare():
    frameworks = ROOT / "Frameworks"
    models = ROOT / "SpeechModels"
    frameworks.mkdir(exist_ok=True)
    models.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT, prefix=".prepare-") as folder:
        temp = Path(folder)
        for name, binary, url, checksum in FRAMEWORKS:
            bundle = frameworks / f"{name}.xcframework"
            architectures = ["ios-arm64", "ios-arm64_x86_64-simulator"]
            if all((bundle / arch / f"{binary}.framework" / binary).is_file() for arch in architectures):
                continue
            archive = temp / f"{name}.zip"
            download(url, archive, checksum)
            subprocess.run(["/usr/bin/ditto", "-x", "-k", str(archive), str(temp)], check=True)
            (temp / bundle.name).rename(bundle)
        for name, url, checksum in MODELS:
            target = models / name
            if target.is_file() and digest(target) == checksum:
                continue
            source = DESKTOP_MODELS / name
            staging = temp / name
            if source.is_file() and digest(source) == checksum:
                shutil.copyfile(source, staging)
            else:
                download(url, staging, checksum)
            staging.replace(target)
    print("Chinese transcription model and simulator/device frameworks are ready.")


if __name__ == "__main__":
    prepare()
