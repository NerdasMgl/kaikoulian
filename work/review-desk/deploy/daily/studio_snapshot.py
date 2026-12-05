"""Save and verify complete database + original audio snapshots of the active studio."""
import argparse
from contextlib import closing
from datetime import datetime, timedelta, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile
from zipfile import ZipFile

DEST = Path("/var/lib/kkl-studio-daily-backup")
UNIT = "kkl-phone-try-1126.service"
DATA = "/var/lib/kkl-phone-try-1126"
LIVE_USER = "kkl-phone-try"
PYTHON = "/opt/kaikoulian-desk/current/venv/bin/python"
CHUNK = 1024 * 1024
HEX = re.compile("[a-f0-9]{64}\\Z")
MEDIA = re.compile(r"media/[A-Za-z0-9][A-Za-z0-9._-]{0,185}\Z")
BEIJING = timezone(timedelta(hours=8))
# Run the live version's own SQLite snapshot method as its service identity.
LIVE_COPY = """import sys,shutil,tempfile
from pathlib import Path
sys.path.insert(0,sys.argv[1])
from backup import create_backup
with tempfile.TemporaryDirectory() as tmp:
    z=Path(tmp)/'studio.zip'
    create_backup(Path(sys.argv[2]),z)
    with z.open('rb') as source:
        shutil.copyfileobj(source,sys.stdout.buffer,length=1024*1024)
"""


def fsync_dir(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def store_bytes(path, data):
    if path.exists():
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent) as fp:
        fp.write(data)
        fp.flush()
        os.fsync(fp.fileno())
        try:
            os.link(fp.name, path)
        except FileExistsError:
            pass
    fsync_dir(path.parent)


def object_path(root, digest):
    if not isinstance(digest, str) or not HEX.fullmatch(digest):
        raise ValueError("invalid object name")
    return root / "objects" / digest[:2] / digest


def check_name(name):
    notebook = re.fullmatch(r"notebook/(workflow\.sqlite3|studio\.(js|html)|phone-build-grant|sunday-[A-Za-z0-9-]+\.(json|m4a)|(?:word-times|baselines)/[a-f0-9]{64}\.json)", name)
    if name != "desk.sqlite3" and not MEDIA.fullmatch(name) and not notebook:
        raise ValueError("unexpected snapshot member")


def index_zip(root, archive):
    entries = {}
    with ZipFile(archive) as zipfile:
        for info in zipfile.infolist():
            check_name(info.filename)
            if info.filename in entries:
                raise ValueError("duplicate archive entry")
            whole = hashlib.sha256()
            blocks = []
            with zipfile.open(info) as src:
                while data := src.read(CHUNK):
                    digest = hashlib.sha256(data).hexdigest()
                    whole.update(data)
                    store_bytes(object_path(root,digest),data)
                    blocks.append(digest)
            entries[info.filename] = dict(sha256=whole.hexdigest(),bytes=info.file_size,blocks=blocks)
    if "desk.sqlite3" not in entries:
        raise ValueError("database missing")
    return entries


def check_restored(dest):
    database = dest / "desk.sqlite3"
    expected = set()
    with closing(sqlite3.connect(database.as_uri()+"?mode=ro&immutable=1",uri=True)) as db:
        if list(db.execute("PRAGMA integrity_check")) != [("ok",)] or db.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("restored SQLite failed integrity checks")
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not {"questions","answers","reviews","secrets"} <= tables:
            raise ValueError("restored studio database is incomplete")
        # Old and new code name primary audio references 'audio'; the GC queue is not a recording owner.
        for table in tables - {"media_gc"}:
            quoted = '"' + table.replace('"','""') + '"'
            columns = {r[1]:r[2].upper() for r in db.execute("PRAGMA table_info("+quoted+")")}
            if columns.get("audio") == "TEXT":
                expected.update(r[0] for r in db.execute("SELECT DISTINCT audio FROM "+quoted+" WHERE audio IS NOT NULL AND audio!=''"))
        counts = {t:db.execute("SELECT count(*) FROM "+t).fetchone()[0] for t in
                  ("questions","answers","reviews","editorial_revisions","editorial_trials","editorial_opinions","editorial_simulations",
                   "candidate_feedback","collection_runs","question_releases","app_attempts","editorial_videos") if t in tables}
        if "editorial_videos" in tables:
            for key, content in db.execute("SELECT key,content FROM editorial_videos"):
                if hashlib.sha256(content).hexdigest()!=key:
                    raise ValueError("restored packaged video checksum mismatch")
    media = {p.name for p in (dest/"media").iterdir()}
    if media != expected:
        raise ValueError("recording references differ from files in the snapshot")
    notebook = dest / "notebook/workflow.sqlite3"
    if notebook.is_file():
        with closing(sqlite3.connect(notebook.as_uri()+"?mode=ro&immutable=1",uri=True)) as db:
            if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or db.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("restored notebook database failed verification")
            counts["notebook_reports"] = db.execute("SELECT count(*) FROM reports").fetchone()[0]
    return dict(rows=counts,media=len(media))


def unpack(root, files, dest):
    # Always restore into a new folder, never over the live workbench.
    if "desk.sqlite3" not in files:
        raise ValueError("database missing")
    dest.mkdir(mode=0o700)
    (dest/"media").mkdir()
    (dest/"temp").mkdir()
    for name, entry in files.items():
        check_name(name)
        total = hashlib.sha256()
        size = 0
        (dest/name).parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with (dest/name).open("xb") as out:
            for digest in entry["blocks"]:
                data=object_path(root,digest).read_bytes()
                if hashlib.sha256(data).hexdigest()!=digest:
                    raise ValueError("backup block failed verification")
                out.write(data)
                total.update(data)
                size+=len(data)
        if size!=entry["bytes"] or total.hexdigest()!=entry["sha256"]:
            raise ValueError("restored file checksum mismatch")
        stem=Path(name).stem
        if name.startswith("media/") and HEX.fullmatch(stem) and stem!=total.hexdigest():
            raise ValueError("recording differs from original upload")
    return check_restored(dest)


def signature(files):
    payload=json.dumps(files,sort_keys=True,separators=(",",":")).encode()
    return hashlib.sha256(payload).hexdigest()


def read_manifest(path):
    with path.open() as fp:
        manifest=json.load(fp)
    if manifest.get("format") != 1 or signature(manifest["files"]) != path.stem:
        raise ValueError("snapshot manifest checksum mismatch")
    return manifest


def take(root):
    root.mkdir(mode=0o700,parents=True,exist_ok=True)
    with (root/".lock").open("a") as lock, tempfile.TemporaryDirectory(prefix=".verify-",dir=root) as staging:
        fcntl.flock(lock,fcntl.LOCK_EX)
        stage=Path(staging)
        pid=subprocess.check_output(["systemctl","show","-p","MainPID","--value",UNIT],text=True).strip()
        if not pid.isdigit() or int(pid)<=1:
            raise RuntimeError("active studio service is unavailable")
        code=Path("/proc",pid,"cwd").resolve(strict=True)
        archive=stage/"original.zip"
        with archive.open("xb") as output:
            subprocess.run(["nsenter","-t",pid,"-m","--","sudo","-n","-u",LIVE_USER,
                            PYTHON,"-IB","-c",LIVE_COPY,str(code),DATA],stdout=output,check=True)
        files=index_zip(root,archive)
        archive.unlink()
        stats=unpack(root,files,stage/"restored")
        now=datetime.now(BEIJING)
        target=root/"days"/now.date().isoformat()/(signature(files)+".json")
        manifest=dict(format=1,created_at=now.isoformat(),unit=UNIT,program_directory=str(code),
                      data_directory=DATA,files=files,verified=stats)
        if target.exists():
            read_manifest(target)
        else:
            store_bytes(target,(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n").encode())
        print(json.dumps(dict(manifest=str(target),**stats),ensure_ascii=False))


def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(required=True,dest="mode")
    sub.add_parser("take")
    for action in ("restore","verify"):
        p=sub.add_parser(action)
        p.add_argument("manifest",type=Path)
        if action=="restore":
            p.add_argument("new_folder",type=Path)
    args=parser.parse_args()
    if args.mode=="take":
        take(DEST)
        return
    path=args.manifest.resolve(strict=True)
    objects_root=path.parents[2]
    files=read_manifest(path)["files"]
    if args.mode=="verify":
        with tempfile.TemporaryDirectory(dir=objects_root) as tmp:
            print(json.dumps(unpack(objects_root,files,Path(tmp)/"restored"),ensure_ascii=False))
    else:
        target=args.new_folder.absolute()
        if target.exists() or target.is_symlink():
            parser.error("请选择一个全新的还原目录。")
        with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
            stage=Path(tmp)/"restored"
            counts=unpack(objects_root,files,stage)
            if target.exists() or target.is_symlink():
                raise FileExistsError(target)
            stage.rename(target)
            print(json.dumps(dict(restored=str(target),**counts),ensure_ascii=False))


if __name__=="__main__":
    main()
