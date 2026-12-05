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


def main():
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
