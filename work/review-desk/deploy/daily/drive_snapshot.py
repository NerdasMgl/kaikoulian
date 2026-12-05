"""Create a checked, encrypted daily recovery set for the two hosted workbenches."""
import argparse
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tarfile
import tempfile
from contextlib import closing
from zipfile import ZipFile
from zoneinfo import ZoneInfo

SUPPORT = Path.home() / "Library/Application Support/Kaikoulian"
OUT = SUPPORT / "review-backups/drive-daily"
KEY = SUPPORT / "backup-recovery/drive-restore.key"
SERVICES = (
    ("current", "kkl-phone-try", "kkl-phone-try-1126", "/var/lib/kkl-phone-try-1126"),
    ("original", "kaikoulian-desk", "kaikoulian-desk", "/var/lib/kaikoulian-desk"),
)
CHUNK = 60 * 1024 * 1024
# Reuse the deployed backup implementation inside its own service mount.
REMOTE = """import os,sys,subprocess as sp
user,service,data=sys.argv[1:]
pid=sp.check_output(['systemctl','show','-p','MainPID','--value',service]).decode().strip()
if not pid.isdigit() or int(pid)<=1:
    raise RuntimeError('workbench is offline')
app=os.readlink('/proc/'+pid+'/cwd')
if not os.path.isfile(os.path.join(app,'backup.py')):
    raise RuntimeError('active workbench backup module is unavailable')
code="import sys,tempfile,shutil;from pathlib import Path;sys.path.insert(0,sys.argv[1]);from backup import create_backup;p=tempfile.TemporaryDirectory();target=Path(p.name)/'snapshot.zip';create_backup(Path(sys.argv[2]),target);f=target.open('rb');shutil.copyfileobj(f,sys.stdout.buffer);f.close();p.cleanup()"
sp.run(['nsenter','-t',pid,'-m','--','sudo','-n','-u',user,'env','PYTHONDONTWRITEBYTECODE=1','/opt/kaikoulian-desk/runtime312/bin/python3','-c',code,app,data],check=True)
"""


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def verify_zip(path, folder):
    with ZipFile(path) as archive:
        if archive.testzip() is not None:
            raise ValueError("备份压缩包未通过校验")
        copied = folder / (path.stem + ".sqlite")
        with archive.open("desk.sqlite3") as source, copied.open("xb") as out:
            shutil.copyfileobj(source, out)
        with closing(sqlite3.connect(copied.as_uri() + "?mode=ro", uri=True)) as db:
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or db.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("数据库未通过校验")
            existing = {row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")}
            expected = set()
            for name in ("answers", "reviews", "review_drafts", "original_reviews", "app_attempts", "editorial_opinions", "editorial_trials", "editorial_simulations"):
                if name in existing:
                    expected.update(row[0] for row in db.execute("SELECT audio FROM " + name + " WHERE audio IS NOT NULL AND audio!=''"))
            files = {name[6:] for name in archive.namelist() if name.startswith("media/")}
            if files != expected:
                raise ValueError("数据库与录音清单不一致")
            for item in files:
                stem = Path(item).stem
                if len(stem) == 64:
                    with archive.open("media/" + item) as file:
                        if hashlib.file_digest(file, "sha256").hexdigest() != stem:
                            raise ValueError("录音文件校验失败")
        copied.unlink()


def build(day, root):
    final = root / day
    if final.is_dir():
        for file, checksum in json.loads((final / "manifest.json").read_text())["files"].items():
            if digest(final / file) != checksum:
                raise ValueError("已有本地分卷未通过校验")
        return final
    if not KEY.is_file():
        raise RuntimeError("找不到已登记的恢复密钥")
    with tempfile.TemporaryDirectory(dir=root) as work:
        folder = Path(work)
        stage = folder / "ready"
        stage.mkdir()
        archive = folder / "workbenches.tar"
        with tarfile.open(archive, "w") as tar:
            for label, user, service, data in SERVICES:
                snapshot = folder / (label + ".zip")
                with snapshot.open("xb") as output:
                    subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=12", "-o", "ServerAliveInterval=30",
                                    "kkl-aliyun", "sudo -n /usr/bin/python3 - " + " ".join((user, service, data))],
                                   input=REMOTE.encode(), stdout=output, check=True, timeout=3600)
                verify_zip(snapshot, folder)
                tar.add(snapshot, arcname=snapshot.name)
                snapshot.unlink()
        secret = folder / "encrypted"
        cmd = ["openssl", "enc", "-aes-256-cbc", "-pbkdf2", "-iter", "600000", "-pass", "file:" + str(KEY)]
        subprocess.run(cmd + ["-salt", "-in", str(archive), "-out", str(secret)], check=True)
        expected = digest(archive)
        archive.unlink()
        subprocess.run(cmd + ["-d", "-in", str(secret), "-out", str(archive)], check=True)
        if digest(archive) != expected:
            raise ValueError("解密试验未通过")
        archive.unlink()
        checks = {}
        with secret.open("rb") as encrypted:
            index = 1
            while part := encrypted.read(CHUNK):
                name = f"{day}-workbenches.tar.enc.part{index:05}"
                (stage / name).write_bytes(part)
                checks[name] = hashlib.sha256(part).hexdigest()
                index += 1
        (stage / "manifest.json").write_text(json.dumps({"day":day,"timezone":"Asia/Shanghai","files":checks,
            "plaintext_tar_sha256":expected,"format":"按分卷序号拼接后，按总备份中的恢复说明解密，内含 current.zip 和 original.zip。"},
            ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        stage.rename(final)
    return final


def record_receipt(day, manifest_hash):
    """Called only after the uploader has compared every downloaded byte to the local files."""
    folder = OUT / datetime.date.fromisoformat(day).isoformat()
    if digest(folder / "manifest.json") != manifest_hash:
        raise ValueError("云端清单与本地不匹配")
    path = OUT / "last-verified.json"
    if path.exists() and json.loads(path.read_text()).get("last_verified_date","") > day:
        return
    result = {"enabled":True, "last_verified_date":day,"latest_business_date":day,
              "last_verified_at":datetime.datetime.now(ZoneInfo("Asia/Shanghai")).isoformat(timespec="seconds"),
              "message":"已从 Google Drive 读回并校验","destination":"Google Drive"}
    with tempfile.NamedTemporaryFile("w", dir=OUT, delete=False) as f:
        json.dump(result,f,ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name,path)


if __name__ == "__main__":
    os.umask(0o077)
    OUT.mkdir(mode=0o700, parents=True, exist_ok=True)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verified", nargs=2, metavar=("DAY","MANIFEST_SHA256"))
    args = parser.parse_args()
    today = datetime.datetime.now(ZoneInfo("Asia/Shanghai")).date().isoformat()
    with (OUT / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.verified:
            record_receipt(*args.verified)
        else:
            print(build(today, OUT))
