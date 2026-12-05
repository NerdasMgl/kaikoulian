"""Build recoverable GitHub release attachments from a verified local release."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from check_github import file_digest, web_digest


ROOT = Path(__file__).resolve().parents[2]
ENCRYPTION = ["enc", "-aes-256-cbc", "-md", "sha256", "-pbkdf2", "-iter", "600000"]


def encrypt_package(package, encrypted, key, expected):
    key_argument = ["-pass", f"file:{key}"]
    subprocess.run(
        ["openssl", *ENCRYPTION, "-salt", *key_argument, "-in", str(package), "-out", str(encrypted)],
        check=True,
    )
    # Verify restoration without leaving a second copy of the original installer on disk.
    restored = hashlib.sha256()
    with subprocess.Popen(
        ["openssl", *ENCRYPTION, "-d", *key_argument, "-in", str(encrypted)],
        stdout=subprocess.PIPE,
    ) as decrypt:
        for block in iter(lambda: decrypt.stdout.read(1024 * 1024), b""):
            restored.update(block)
        if decrypt.wait() != 0 or restored.hexdigest() != expected:
            raise ValueError(f"{package.name} 未能从加密附件还原")


def archive_web(source, archive, expected):
    # Fixed entry dates make identical web builds produce identical ZIP files.
    with ZipFile(archive, "w") as bundle:
        for path in sorted(source.rglob("*")):
            if path.is_file():
                entry = ZipInfo(path.relative_to(source).as_posix())
                entry.compress_type = ZIP_DEFLATED
                entry.external_attr = 0o100644 << 16
                with path.open("rb") as original, bundle.open(entry, "w") as packed:
                    shutil.copyfileobj(original, packed)
    with tempfile.TemporaryDirectory() as temporary, ZipFile(archive) as bundle:
        bundle.extractall(temporary)
        if web_digest(Path(temporary)) != expected:
            raise ValueError("网页压缩包解压后与发布清单不一致")


def prepare(args):
    manifest = json.loads((ROOT / "releases" / f"{args.version}.json").read_text())
    if manifest["version"] != args.version or manifest["build"] != args.build:
        raise ValueError("版本或构建号与发布清单不一致")
    packages = {"android": args.android, "ios": args.ios}
    for platform, package in packages.items():
        if file_digest(package) != manifest["sha256"][platform]:
            raise ValueError(f"{platform} 安装包与发布清单不一致")
    if web_digest(args.web_dir) != manifest["webTreeSha256"]:
        raise ValueError("网页目录与发布清单不一致")
    key = args.key_file.expanduser().resolve(strict=True)
    if not key.is_file() or key.stat().st_size == 0:
        raise ValueError("需要已有的恢复密钥")
    prefix = f"kaikoulian-{args.version}-build.{args.build}"
    destination = Path(tempfile.mkdtemp(prefix=prefix + "-", dir=args.output_parent))
    try:
        assets = []
        for platform, extension in (("android", "apk"), ("ios", "ipa")):
            asset = destination / f"{prefix}.{extension}.enc"
            encrypt_package(packages[platform], asset, key, manifest["sha256"][platform])
            assets.append(asset)
        web = destination / "web.zip"
        archive_web(args.web_dir, web, manifest["webTreeSha256"])
        assets.append(web)
        (destination / "SHA256SUMS.txt").write_text(
            "".join(f"{file_digest(asset)}  {asset.name}\n" for asset in assets), encoding="utf-8"
        )
    except BaseException:
        shutil.rmtree(destination)
        raise
    return destination


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--build", required=True, type=int)
    parser.add_argument("--android", required=True, type=Path)
    parser.add_argument("--ios", required=True, type=Path)
    parser.add_argument("--web-dir", required=True, type=Path)
    parser.add_argument("--key-file", required=True, type=Path, help="已有 OpenSSL 恢复密钥文件的路径")
    parser.add_argument("--output-parent", type=Path, help="在此目录下创建独立的交付目录，默认使用系统临时目录")
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", args.version) or args.build < 1:
        parser.error("需要三段版本号和正整数构建号")
    try:
        print(prepare(args))
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"未生成发布附件：{error}\n")


if __name__ == "__main__":
    main()
