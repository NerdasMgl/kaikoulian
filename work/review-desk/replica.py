"""Synchronous, versioned recovery points for a single active review desk."""
import argparse
import base64
import fcntl
import gzip
import hashlib
import os
import re
import shutil
import sqlite3
import tempfile
import uuid
from contextlib import closing, contextmanager
from functools import lru_cache
from pathlib import Path


class ReplicaUnavailable(OSError):
    pass


POINT = re.compile(r"points/([0-9]{20})-([a-f0-9]{32})-([a-f0-9]{64})\.sqlite\.gz")
def audio_reference_query(db):
    # A restored recovery point can predate the addition of drafts and original reviews.
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")}
    return " UNION ".join("SELECT audio FROM "+table+" WHERE audio IS NOT NULL AND audio!=''"
                          for table in ("answers", "reviews", "review_drafts", "original_reviews", "app_attempts", "editorial_trials", "editorial_opinions", "editorial_simulations") if table in tables)


class OssStore:
    def __init__(self, region, bucket, prefix, public_endpoint):
        import alibabacloud_oss_v2 as oss
        from alibabacloud_credentials.client import Client
        from alibabacloud_credentials.models import Config

        self.oss = oss
        self.bucket = bucket
        self.prefix = prefix.strip("/") + "/"
        if not re.fullmatch(r"[a-z0-9-]+", region) or not re.fullmatch(r"[a-z0-9-]+", bucket):
            raise ValueError("无效的 OSS 地域或 Bucket。")
        if not re.fullmatch(r"(?:[a-zA-Z0-9_-]+/)+", self.prefix):
            raise ValueError("请为工作台指定独立的 OSS 前缀。")
        self.identity = f"oss://{bucket}/{self.prefix}"
        config = oss.config.load_default()
        config.region = region
        config.use_internal_endpoint = not public_endpoint
        config.connect_timeout = 5
        config.retry_max_attempts = 2
        if os.environ.get("OSS_SESSION_TOKEN"):
            config.credentials_provider = oss.credentials.EnvironmentVariableCredentialsProvider()
        else:
            role = Client(Config(type="ecs_ram_role", disable_imds_v1=True))

            def credentials():
                sts = role.get_credential()
                return oss.Credentials(sts.access_key_id, sts.access_key_secret, sts.security_token)

            config.credentials_provider = oss.credentials.CredentialsProviderFunc(credentials)
        self.client = oss.Client(config)
        acl = self.client.get_bucket_acl(oss.GetBucketAclRequest(bucket=bucket)).acl
        versioning = self.client.get_bucket_versioning(oss.GetBucketVersioningRequest(bucket=bucket))
        if acl != "private" or versioning.version_status != "Enabled":
            raise ReplicaUnavailable("OSS 必须为私有并启用版本控制。")

    def objects(self, prefix):
        marker = None
        while True:
            result = self.client.list_objects_v2(self.oss.ListObjectsV2Request(
                bucket=self.bucket, prefix=self.prefix + prefix, continuation_token=marker))
            for item in result.contents or []:
                yield item.key[len(self.prefix):], item.last_modified
            if not result.is_truncated:
                break
            marker = result.next_continuation_token

    def keys(self, prefix):
        return (key for key, _ in self.objects(prefix))

    def put(self, key, path):
        with path.open("rb") as stream:
            md5 = hashlib.file_digest(stream, "md5").digest()
            stream.seek(0)
            response = self.client.put_object(self.oss.PutObjectRequest(
                bucket=self.bucket, key=self.prefix + key, body=stream,
                content_md5=base64.b64encode(md5).decode(),
                server_side_encryption="AES256", content_length=path.stat().st_size))
        if not response.version_id or response.version_id == "null":
            raise ReplicaUnavailable("OSS 未返回持久化版本号。")
        return response.version_id

    def get(self, key, destination, version=None):
        result = self.client.get_object(self.oss.GetObjectRequest(
            bucket=self.bucket, key=self.prefix + key, version_id=version))
        with closing(result.body) as stream, destination.open("xb") as output:
            for chunk in stream.iter_bytes():
                output.write(chunk)


@lru_cache(maxsize=4)
def _store(region, bucket, prefix, public_endpoint):
    return OssStore(region, bucket, prefix, public_endpoint)


def configured_store():
    bucket = os.environ.get("REVIEW_OSS_BUCKET")
    if not bucket:
        return None
    try:
        return _store(os.environ["REVIEW_OSS_REGION"], bucket, os.environ["REVIEW_OSS_PREFIX"],
                      os.environ.get("REVIEW_OSS_PUBLIC_ENDPOINT") == "1")
    except Exception as error:
        raise ReplicaUnavailable("无法验证 OSS 独立副本配置。") from error


def _row(db):
    if db.execute("SELECT 1 FROM sqlite_schema WHERE name='replica_state'").fetchone():
        return db.execute("SELECT target,sequence,token,pending FROM replica_state WHERE id=1").fetchone()


def pending(db):
    row = _row(db)
    return bool(row and row[3])


def _digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _recording(folder, name):
    if not isinstance(name, str) or name in ("", ".", "..") or Path(name).name != name:
        raise ValueError("无效的录音文件名。")
    path = folder / name
    if path.is_symlink():
        raise ValueError("无效的录音文件。")
    return path


def _publish(db, folder, store, row):
    _, sequence, token, _ = row
    prefix = f"points/{sequence:020d}-"
    matches = list(store.keys(prefix))
    if matches:
        if len(matches) != 1 or not POINT.fullmatch(matches[0]) or not matches[0].startswith(prefix + token + "-"):
            raise ReplicaUnavailable("相同恢复序号已属于另一个写入端。")
        # A previous PUT completed and its reply, or the local receipt, was lost.
        return
    catalog = list(db.execute(f"SELECT audio FROM ({audio_reference_query(db)}) "
                              "EXCEPT SELECT name FROM replica_media"))
    for (name,) in catalog:
        path = _recording(folder / "media", name)
        digest = _digest(path)
        if re.fullmatch(r"[a-f0-9]{64}", name.split(".")[0]) and name.split(".")[0] != digest:
            raise ReplicaUnavailable("录音哈希校验失败。")
        version = store.put("audio/" + digest, path)
        with db:
            db.execute("INSERT INTO replica_media VALUES (?,?,?)", (name, digest, version))
    # Audio is stored once. Each small database snapshot holds the exact OSS
    # versions of its recordings, including any legacy audio file names.
    with tempfile.TemporaryDirectory(dir=folder / "temp") as temporary:
        raw = Path(temporary) / "snapshot.sqlite"
        with closing(sqlite3.connect(raw)) as snapshot:
            db.backup(snapshot)
        compressed = raw.with_suffix(".gz")
        with raw.open("rb") as source, gzip.open(compressed, "wb", compresslevel=3) as output:
            shutil.copyfileobj(source, output)
        store.put(f"{prefix}{token}-{_digest(compressed)}.sqlite.gz", compressed)


def _flush(db, folder, store, row):
    try:
        _publish(db, folder, store, row)
        with db:
            db.execute("UPDATE replica_state SET pending=0 WHERE id=1")
    except Exception as error:
        raise ReplicaUnavailable("云端副本尚未确认，请保留内容并重试。") from error


@contextmanager
def transaction(db, folder):
    """Guard every writable connection including ASR and reference collection."""
    store = configured_store()
    if store is None:
        if _row(db) or (folder / "replica.lock").exists():
            raise ReplicaUnavailable("此题库已启用独立副本，请恢复云端配置。")
        with db:
            yield
        return
    with (folder / "replica.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        row = _row(db)
        if row:
            if row[0] != store.identity:
                raise ReplicaUnavailable("题库已绑定其他云端副本。")
            if row[3]:
                _flush(db, folder, store, row)
        else:
            try:
                occupied = next(iter(store.keys("points/")), None)
            except Exception as error:
                raise ReplicaUnavailable("无法检查恢复点。") from error
            if occupied:
                raise ReplicaUnavailable("云端已存在数据，请先恢复至新目录。")
        before = db.total_changes
        with db:
            yield
            if row and db.total_changes == before:
                return
            if not row:
                db.execute("CREATE TABLE replica_state(id INTEGER PRIMARY KEY, target TEXT NOT NULL,"
                           "sequence INTEGER NOT NULL, token TEXT NOT NULL, pending INTEGER NOT NULL)")
                db.execute("CREATE TABLE replica_media(name TEXT PRIMARY KEY,digest TEXT NOT NULL,version TEXT NOT NULL)")
            sequence = row[1] + 1 if row else 1
            token = uuid.uuid4().hex
            db.execute("INSERT OR REPLACE INTO replica_state VALUES(1,?,?,?,1)",
                       (store.identity, sequence, token))
        _flush(db, folder, store, (store.identity, sequence, token, 1))


def restore(store, destination, sequence=None, inspection=False):
    """Build a fresh directory off to the side, then publish it after verification."""
    destination = Path(destination).absolute()
    if destination.exists():
        raise FileExistsError("恢复位置已存在。请指定一个新目录。")
    points = sorted(key for key in store.keys("points/") if POINT.fullmatch(key))
    if not points:
        raise ValueError("没有可用恢复点。")
    if sequence is None:
        sequence = int(POINT.fullmatch(points[-1])[1])
    matches = [key for key in points if key.startswith(f"points/{sequence:020d}-")]
    if len(matches) != 1:
        raise ValueError("此恢复序号缺失或有多个写入端，请核对恢复记录。")
    key = matches[0]
    if not inspection and key != points[-1]:
        raise ValueError("旧版本请用 --inspection-copy 恢复到独立目录。")
    match = POINT.fullmatch(key)
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".desk-restore-") as temporary:
        stage = Path(temporary) / "restored"
        media = stage / "media"
        media.mkdir(parents=True, mode=0o700)
        (stage / "temp").mkdir(mode=0o700)
        packed = Path(temporary) / "snapshot.gz"
        store.get(key, packed)
        if _digest(packed) != match[3]:
            raise ValueError("云端数据库校验失败。")
        database = stage / "desk.sqlite3"
        with gzip.open(packed, "rb") as source, database.open("xb") as output:
            shutil.copyfileobj(source, output)
        with closing(sqlite3.connect(database)) as db:
            if db.execute("PRAGMA quick_check").fetchone()[0] != "ok" or db.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("恢复数据库完整性检查失败。")
            if _row(db) != (store.identity, sequence, match[2], 1):
                raise ValueError("恢复数据库序号或来源不一致。")
            for name, digest, version in db.execute(f"SELECT audio,digest,version FROM ({audio_reference_query(db)}) "
                                                     "LEFT JOIN replica_media ON name=audio"):
                if not digest or not re.fullmatch(r"[a-f0-9]{64}", digest) or not version:
                    raise ValueError("恢复点缺少录音索引。")
                path = _recording(media, name)
                store.get("audio/" + digest, path, version)
                if _digest(path) != digest:
                    raise ValueError("恢复录音哈希校验失败。")
            with db:
                if inspection:
                    db.execute("DROP TABLE replica_state")
                    db.execute("DROP TABLE replica_media")
                else:
                    db.execute("UPDATE replica_state SET pending=0 WHERE id=1")
        stage.chmod(0o700)
        # mkdir excludes another restore targeting the same directory. Never
        # merge an archive into an existing or live desk.
        destination.mkdir(mode=0o700)
        try:
            os.replace(stage, destination)
        except BaseException:
            destination.rmdir()
            raise
    return sequence


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="查看独立云端副本或验证并恢复到新目录")
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("list")
    recovery = commands.add_parser("restore")
    recovery.add_argument("destination", type=Path)
    recovery.add_argument("--sequence", type=int)
    recovery.add_argument("--inspection-copy", action="store_true")
    args = parser.parse_args()
    store = configured_store()
    if not store:
        parser.error("请指定 REVIEW_OSS_BUCKET、REVIEW_OSS_REGION、REVIEW_OSS_PREFIX。")
    if args.action == "list":
        for key, modified in store.objects("points/"):
            if match := POINT.fullmatch(key):
                print(int(match[1]), modified)
    else:
        print("已验证并恢复版本", restore(store, args.destination, args.sequence, args.inspection_copy))
