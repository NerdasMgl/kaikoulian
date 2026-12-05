"""Run the real optional OSS SDK against a loopback fixture. No Alibaba account is used."""
import base64
import hashlib
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import replica

try:
    import alibabacloud_oss_v2 as oss
    from alibabacloud_credentials.client import Client
except ImportError:
    oss = None


@unittest.skipUnless(oss, "仅云端依赖套件运行 OSS 协议测试")
class OssProtocol(unittest.TestCase):
    def test_private_versioned_upload_and_download_through_sdk(self):
        objects = {}

        class Fixture(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def reply(self, data, headers=None):
                self.send_response(200)
                for name, value in (headers or {}).items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                url = urlsplit(self.path)
                query = parse_qs(url.query, keep_blank_values=True)
                if "acl" in query:
                    self.reply(b"<AccessControlPolicy><AccessControlList><Grant>private</Grant>"
                               b"</AccessControlList></AccessControlPolicy>")
                elif "versioning" in query:
                    self.reply(b"<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>")
                elif "list-type" in query:
                    self.reply(b"<ListBucketResult><IsTruncated>false</IsTruncated><Contents>"
                               b"<Key>desk/audio/object</Key></Contents></ListBucketResult>")
                elif query.get("versionId") == ["fixture-v1"] and url.path in objects:
                    self.reply(objects[url.path])
                else:
                    self.send_error(400)

            def do_PUT(self):
                data = self.rfile.read(int(self.headers["Content-Length"]))
                expected = base64.b64encode(hashlib.md5(data).digest()).decode()
                if self.headers.get("Content-MD5") != expected or self.headers.get("x-oss-server-side-encryption") != "AES256":
                    self.send_error(400)
                    return
                objects[urlsplit(self.path).path] = data
                self.reply(b"", {"x-oss-version-id":"fixture-v1"})

        server = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        client_type = oss.Client

        def local_client(config):
            config.use_internal_endpoint = False
            config.use_path_style = True
            config.endpoint = f"http://127.0.0.1:{server.server_port}"
            return client_type(config)

        with patch.object(oss, "Client", side_effect=local_client), patch.dict(os.environ, {
                "OSS_ACCESS_KEY_ID":"fixture", "OSS_ACCESS_KEY_SECRET":"fixture", "OSS_SESSION_TOKEN":"fixture"}):
            store = replica.OssStore("cn-shanghai", "synthetic", "desk", False)
            with tempfile.TemporaryDirectory() as temporary:
                source, output = Path(temporary) / "input", Path(temporary) / "output"
                source.write_bytes(b"synthetic original audio" * 80000)
                version = store.put("audio/object", source)
                self.assertEqual(version, "fixture-v1")
                self.assertEqual(list(store.keys("audio/")), ["audio/object"])
                store.get("audio/object", output, version)
                self.assertEqual(source.read_bytes(), output.read_bytes())
