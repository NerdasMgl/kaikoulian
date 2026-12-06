#!/usr/bin/env python3
"""Make the existing pinned iOS speech runtime available to the local Expo pod."""

import argparse
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile


POD = Path(__file__).resolve().parent
IOS = POD.parents[4] / "ios"
PREPARE = IOS / "SpeechRuntime" / "prepare.py"


def link_or_copy(source, destination):
    try:
        os.link(source, destination)
    except OSError:
        shutil.copy2(source, destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--speech-runtime", type=Path,
                        help="Reuse a previously prepared ios/SpeechRuntime directory.")
    options = parser.parse_args()
    source = options.speech_runtime
    if source is None:
        subprocess.run([sys.executable, str(PREPARE)], check=True)
        source = PREPARE.parent
    source = source.expanduser().resolve()

    manifest = runpy.run_path(str(PREPARE))
    for name, _, checksum in manifest["MODELS"]:
        model = source / "SpeechModels" / name
        if not model.is_file() or manifest["digest"](model) != checksum:
            raise SystemExit(f"Missing or invalid model: {model}")
    for name, binary, _, _ in manifest["FRAMEWORKS"]:
        for slice_name in ("ios-arm64", "ios-arm64_x86_64-simulator"):
            framework = source / "Frameworks" / f"{name}.xcframework" / slice_name / f"{binary}.framework" / binary
            if not framework.is_file():
                raise SystemExit(f"Missing framework slice: {framework}")

    runtime = POD / "Runtime"
    runtime.mkdir(exist_ok=True)
    # CocoaPods skips symlinked directories when building its list of package files.
    with tempfile.TemporaryDirectory(dir=runtime) as staging:
        staged = Path(staging)
        frameworks = staged / "Frameworks"
        models = staged / "SpeechModels"
        frameworks.mkdir()
        models.mkdir()
        for name, binary, _, _ in manifest["FRAMEWORKS"]:
            # CocoaPods derives the framework linker name from the xcframework filename.
            shutil.copytree(source / "Frameworks" / f"{name}.xcframework", frameworks / f"{binary}.xcframework",
                            symlinks=True, copy_function=link_or_copy)
        for name, _, _ in manifest["MODELS"]:
            link_or_copy(source / "SpeechModels" / name, models / name)
        shutil.copytree(PREPARE.parent / "SpeechModels" / "Notices", models / "Notices")
        (staged / "OnDeviceSpeechBridge.h").symlink_to(IOS / "Kaikoulian" / "OnDeviceSpeechBridge.h")
        for artifact in staged.iterdir():
            target = runtime / artifact.name
            if target.is_symlink():
                target.unlink()
            elif target.is_dir():
                shutil.rmtree(target)
            artifact.replace(target)
    print("Expo iOS speech runtime is ready. Run CocoaPods installation before building.")


if __name__ == "__main__":
    main()
