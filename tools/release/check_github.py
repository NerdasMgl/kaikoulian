"""Verify the GitHub source and artifacts before sending an 开口练 release to the server."""

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path


REPOSITORY = "NerdasMgl/kaikoulian"
SOURCE_PATHS = (
    "android", "ios", "work/slipcase", "work/bookshelf-reader", "work/review-desk",
    "work/review-notebook", "work/kaikoulian-question-intake",
)


def run(args, root):
    return subprocess.run(args, cwd=root, check=True, capture_output=True, text=True).stdout.strip()


def file_digest(file):
    digest = hashlib.sha256()
    with file.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def web_digest(directory):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("找不到可发布的网页目录")
    digest = hashlib.sha256()
    for file in sorted(directory.rglob("*"), key=lambda p: p.relative_to(directory).as_posix()):
        if file.is_symlink():
            raise ValueError("网页目录包含符号链接")
        if file.is_dir():
            continue
        if not file.is_file():
            raise ValueError("网页目录包含特殊文件")
        relative = file.relative_to(directory).as_posix().encode("utf-8")
        digest.update(relative + b"\0" + file_digest(file).encode("ascii") + b"\n")
    return digest.hexdigest()


def verified_commit(root, version, build):
    # Resolve refs from the server. A stale local tag or origin/main cannot approve a release.
    origin = run(["git", "remote", "get-url", "origin"], root).lower()
    slug = REPOSITORY.lower()
    allowed = (f"https://github.com/{slug}", f"git@github.com:{slug}", f"ssh://git@github.com/{slug}")
    if origin.removesuffix(".git") not in allowed:
        raise ValueError("origin 没有指向开口练的 GitHub 仓库")
    main_ref = "refs/heads/main"
    version_ref = f"refs/tags/v{version}"
    build_ref = f"{version_ref}-build.{build}"
    snapshot = run(["git", "ls-remote", "--refs", "origin", main_ref, version_ref, build_ref], root)
    refs = {name: oid for oid, name in (row.split() for row in snapshot.splitlines())}
    tag_ref = build_ref if build_ref in refs else version_ref
    tag = tag_ref.removeprefix("refs/tags/")
    if main_ref not in refs or tag_ref not in refs:
        raise ValueError(f"GitHub 缺少 main 或 {tag}")
    run(["git", "fetch", "--no-tags", "--no-write-fetch-head", "origin", main_ref, tag_ref], root)
    commit = run(["git", "rev-parse", refs[tag_ref] + "^{commit}"], root)
    run(["git", "merge-base", "--is-ancestor", commit, refs[main_ref]], root)
    return tag, commit


def preflight(args):
    root = Path(run(["git", "rev-parse", "--show-toplevel"], Path.cwd()))
    manifest_path = f"releases/{args.version}.json"
    tag, commit = verified_commit(root, args.version, args.build)
    manifest = json.loads(run(["git", "show", f"{commit}:{manifest_path}"], root))
    catalog_path = Path(manifest["catalog"])
    if catalog_path.is_absolute() or ".." in catalog_path.parts or catalog_path.parts[:2] != ("releases", "catalogs"):
        raise ValueError("发布清单里的题库文件需要位于 releases/catalogs")
    run(["git", "cat-file", "-e", f"{commit}:{catalog_path.as_posix()}"], root)
    paths = (*SOURCE_PATHS, manifest_path, catalog_path.as_posix())
    if run(["git", "status", "--porcelain", "--untracked-files=all", "--", *paths], root):
        raise ValueError("有尚未提交的产品源码或发布清单")
    changes = run(["git", "diff", "--name-only", commit, "HEAD", "--", *paths], root)
    if changes:
        raise ValueError(f"当前源码与 GitHub {tag} 不同，请从该版本发布或先发布新版本")
    if manifest["version"] != args.version or str(manifest["build"]) != str(args.build):
        raise ValueError("GitHub 标签内的版本或构建号不匹配")
    release = json.loads(run(["gh", "api", f"repos/{REPOSITORY}/releases/tags/{tag}"], root))
    if release["tag_name"] != tag or release["draft"] or not release["published_at"]:
        raise ValueError("这个版本还没有在 GitHub Releases 正式发布")
    for target, file in (("android", args.android), ("ios", args.ios)):
        if file is not None and file_digest(file) != manifest["sha256"][target]:
            raise ValueError(f"{target} 安装包与 GitHub 发布清单不一致")
    if args.web_dir is not None and web_digest(args.web_dir) != manifest["webTreeSha256"]:
        raise ValueError("网页内容与 GitHub 发布清单不一致")
    print(f"GitHub 已核对：{tag}，构建 {args.build}，提交 {commit[:12]}")


def meeting_web_digest(folder):
    """Fingerprint only the built Next application, excluding regenerable caches and build diagnostics."""
    if not (folder / "BUILD_ID").is_file() or not (folder / "server").is_dir() or not (folder / "static").is_dir():
        raise ValueError("独立 Next 构建不完整")
    files = [folder / "BUILD_ID", *folder.glob("*.json"), *folder.glob("*.js")]
    for part in ("static", "server"):
        for path in (folder / part).rglob("*"):
            # Next writes response copies here on the first HTTP hit. Hash the actual
            # prerendered and executable originals under server/app and server/chunks.
            if path.relative_to(folder).parts[:2] == ("server", "route-cache"):
                continue
            if path.is_file():
                files.append(path)
    digest = hashlib.sha256()
    for filename in sorted(files, key=lambda p: p.relative_to(folder).as_posix()):
        if filename.is_symlink():
            raise ValueError("会议版网页构建包含未核验的符号链接")
        digest.update(filename.relative_to(folder).as_posix().encode() + b"\0" + file_digest(filename).encode() + b"\n")
    return digest.hexdigest()


def verify_meeting():
    parser = argparse.ArgumentParser(description="只校验隔离的会议路径，不能发布正式版")
    parser.add_argument("--meeting", action="store_true", required=True)
    parser.add_argument("--android", type=Path, help="会议版独立 APK")
    parser.add_argument("--worker", type=Path, help="会议版后台工作进程构建")
    parser.add_argument("--server", type=Path, help="会议版 API 与后台构建")
    parser.add_argument("--edge", required=True, type=Path)
    parser.add_argument("--web-dir", required=True, type=Path)
    args = parser.parse_args()
    root = Path(run(["git", "rev-parse", "--show-toplevel"], Path.cwd()))
    remote = run(["git", "remote", "get-url", "origin"], root).lower().removesuffix(".git")
    name = REPOSITORY.lower()
    if remote not in (f"https://github.com/{name}", f"git@github.com:{name}", f"ssh://git@github.com/{name}"):
        raise ValueError("独立会议版 origin 不符")
    branch = "meeting/2026-12-06"
    head = run(["git", "rev-parse", "HEAD"], root)
    ref = run(["git", "ls-remote", "--exit-code", "origin", f"refs/heads/{branch}"], root).split()[0]
    if run(["git", "branch", "--show-current"], root) != branch or ref != head:
        raise ValueError("会议分支需要与私有远端的同一提交一致")
    manifest_path = "releases/meeting/2026-12-06.json"
    sources = ("apps", "packages", "services", "infra", "tools/migration", "tools/release/check_github.py",
               "meeting/content", "pnpm-lock.yaml", "package.json", manifest_path, "releases/catalogs/meeting-2026-12-06.json")
    if run(["git", "status", "--porcelain", "--untracked-files=all", "--", *sources], root):
        raise ValueError("会议运行源码或清单尚有未提交改动")
    manifest = json.loads(run(["git", "show", f"HEAD:{manifest_path}"], root))
    if manifest["environment"] != "meeting" or manifest["publicPath"] != "/meeting-1206":
        raise ValueError("清单没有指向专用会议路径")
    if file_digest(args.edge) != manifest["edgeTemplateSha256"] or meeting_web_digest(args.web_dir) != manifest["webTreeSha256"]:
        raise ValueError("待接入的会议网页或入口配置与 GitHub 清单不一致")
    if args.android is not None:
        apk = args.android
        matches = [item for item in manifest["nativeArtifacts"] if item["name"] == apk.name]
        if (not apk.name.endswith("-android-arm64.apk") or len(matches) != 1 or
                apk.stat().st_size != matches[0]["bytes"] or file_digest(apk) != matches[0]["sha256"]):
            raise ValueError("待发 Android 包与该提交清单不符")
    for field, bundle in (("workerArtifact", args.worker), ("serverArtifact", args.server)):
        if bundle is None:
            continue
        artifact = manifest.get(field, {})
        if (bundle.name != artifact.get("name") or bundle.stat().st_size != artifact.get("bytes") or
                file_digest(bundle) != artifact.get("sha256")):
            raise ValueError("会议版后台构建与 GitHub 清单不符")
    print(f"GitHub 已核对会议分支 {head[:12]}，专用路径 /meeting-1206")


def main():
    if "--meeting" in sys.argv[1:]:
        try:
            verify_meeting()
        except (subprocess.CalledProcessError, OSError, KeyError, ValueError) as error:
            sys.exit(f"会议入口核对失败：{error}")
        return
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--build", type=int, required=True)
    parser.add_argument("--android", type=Path)
    parser.add_argument("--ios", type=Path)
    parser.add_argument("--web-dir", type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", args.version) or args.build < 1:
        parser.error("需要三段版本号和正整数构建号")
    if (args.android is None) != (args.ios is None):
        parser.error("校验安装包时请同时提供安卓和 iOS 的包")
    try:
        preflight(args)
    except subprocess.CalledProcessError as error:
        sys.exit(f"发布已停止：{error.cmd[0]} {error.cmd[1]} 校验未通过（{error.returncode}）")
    except (OSError, KeyError, ValueError) as error:
        sys.exit(f"发布已停止：{error}")


if __name__ == "__main__":
    main()
