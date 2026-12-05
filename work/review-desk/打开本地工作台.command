#!/usr/bin/env python3
"""Start the local desk if needed, then open its administrator entry."""
import argparse
import fcntl
import json
import os
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

parser = argparse.ArgumentParser(description="打开本地磨题工作台")
parser.add_argument("--no-open", action="store_true")
parser.add_argument("--port", type=int, default=45480)
args = parser.parse_args()
if not 1 <= args.port <= 65535:
    parser.error("端口须介于 1 和 65535 之间。")

here = Path(__file__).resolve().parent
support = Path.home() / "Library/Application Support/Kaikoulian"
runtime = support / "review-runtime/bin/python"
data = Path(os.environ.get("REVIEW_DATA_DIR", support / "review-desk")).expanduser()
base = f"http://127.0.0.1:{args.port}"
local = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def running():
    try:
        response = local.open(base + "/health", timeout=2)
    except urllib.error.HTTPError as exc:
        response = exc
    except OSError:
        return False
    with response:
        try:
            info = json.loads(response.read(8192))
        except (UnicodeError, ValueError):
            info = None
        if not isinstance(info, dict) or info.get("service") != "kaikoulian-review-desk":
            raise SystemExit(f"本机 {args.port} 端口已有其他服务，请选择其他端口。")
        if response.status != 200 or info.get("ok") is not True:
            raise SystemExit(f"工作台已在运行，但暂时无法使用。请查看 {data / 'service.log'}")
        return True

if not runtime.is_file():
    raise SystemExit("缺少本地运行环境，请参照同目录 README.md 安装。")

data.mkdir(mode=0o700, parents=True, exist_ok=True)
with (data / "launcher.lock").open("a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    if not running():
        with (data / "service.log").open("ab") as log:
            process = subprocess.Popen(
                [str(runtime), "-B", str(here / "server.py"), "serve", "--port", str(args.port)],
                cwd=here, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True,
            )
        for _ in range(60):
            if process.poll() is not None:
                raise SystemExit(f"启动失败，请查看 {data / 'service.log'}")
            if running():
                break
            time.sleep(0.15)
        else:
            raise SystemExit(f"服务未就绪，请查看 {data / 'service.log'}")

links = subprocess.check_output(
    [str(runtime), "-B", str(here / "server.py"), "links", "--base-url", base], text=True,
)
entries = dict(line.split() for line in links.splitlines() if line.strip())
try:
    with local.open(entries["admin"], timeout=4) as response:
        if response.geturl() != base + "/admin":
            raise SystemExit("当前端口运行着另一份工作台，请使用对应数据目录或其他端口。")
except urllib.error.HTTPError as exc:
    exc.close()
    raise SystemExit("当前端口的工作台与数据目录不匹配，请使用对应数据目录或其他端口。") from None
if not args.no_open:
    subprocess.run(["open", entries["admin"]], check=True)
for role, name in (("admin", "管理员"), ("uploader", "录题与盲评专家"), ("reviewer", "独立盲评专家")):
    print(f"{name}　{entries[role]}")
