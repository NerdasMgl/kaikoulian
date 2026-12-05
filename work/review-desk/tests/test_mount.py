import os
import tempfile
import unittest
from html.parser import HTMLParser
from urllib.parse import urljoin
from unittest.mock import patch

from server import create_app, entry_links
from test_blind_review import wav


class Assets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "link" and attrs.get("rel") == "stylesheet":
            self.urls.append(attrs["href"])
        if tag == "script" and "src" in attrs:
            self.urls.append(attrs["src"])


class MountedDesk(unittest.TestCase):
    def test_existing_iphone_address_serves_the_catalog_and_private_practice_only(self):
        base = "https://desk.example.test"
        settings = {"REVIEW_BASE_URL": base + "/work", "REVIEW_APP_MOUNT": "/iphone"}
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, settings):
            client = create_app(folder, start_worker=False).test_client()
            for mount in ("work", "iphone"):
                self.assertEqual(client.get(f"{base}/{mount}/api/app/catalog").json, {"questions": []})
                self.assertEqual(client.post(f"{base}/{mount}/api/app/practices").status_code, 401)
            self.assertEqual(client.get(base + "/iphone/admin").status_code, 404)
            self.assertEqual(client.get(base + "/iphone/api/collection").status_code, 404)

    def test_links_pages_role_cookies_and_audio_under_shared_origin(self):
        origin = "https://desk.example.test"
        mount = "/tools/kaikoulian-desk"
        base = origin + mount
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"REVIEW_BASE_URL": base}):
            app = create_app(folder, start_worker=False)
            client = app.test_client()
            for role, url in entry_links(app).items():
                self.assertTrue(url.startswith(base + "/enter/"))
                response = client.get(url)
                self.assertEqual(response.status_code, 303)
                self.assertEqual(response.location, mount + "/" + role)
                for cookie in response.headers.getlist("Set-Cookie"):
                    self.assertIn("Path=" + mount + ";", cookie + ";")
                    self.assertIn("Secure", cookie)
                page_url = urljoin(base, response.location)
                with client.get(page_url) as page:
                    parser = Assets()
                    parser.feed(page.get_data(as_text=True))
                    image_sources = next(rule for rule in page.headers["Content-Security-Policy"].split(";")
                                         if rule.strip().startswith("img-src "))
                    self.assertIn("blob:", image_sources.split())
                self.assertGreaterEqual(len(parser.urls), 2)
                for asset in parser.urls:
                    absolute = urljoin(page_url, asset)
                    self.assertTrue(absolute.startswith(base + "/static/"))
                    with client.get(absolute) as response:
                        self.assertEqual(response.status_code, 200)
            self.assertEqual(client.get(origin + "/api/state").status_code, 404)
            self.assertEqual(app.test_client().get(base + "/api/state").status_code, 401)
            self.assertTrue(client.get(base + "/health").json["ok"])
            for role in ("admin", "uploader", "reviewer"):
                self.assertEqual(client.get(base + "/api/state", headers={"X-Desk-Role": role}).json["role"], role)
            first = {"X-Desk-Role": "uploader", "Origin": origin}
            second = {"X-Desk-Role": "reviewer", "Origin": origin}
            result = client.post(base + "/api/questions", headers=first, json={"questions": [{"body": "示例"}]})
            question = result.json["ids"][0]
            result = client.post(f"{base}/api/questions/{question}/answers", headers=first,
                                 data={"student": "甲", "audio": (wav(), "原声.wav")})
            aid = result.json["id"]
            result = client.post(f"{base}/api/answers/{aid}/review", headers=second,
                                 data={"text": "示例", "audio": (wav(), "点评.wav")})
            self.assertEqual(result.status_code, 200)
            answer = client.get(base + "/api/state", headers=second).json["questions"][0]["answers"][0]
            for url in (answer["audio_url"], answer["reviews"][0]["audio_url"]):
                self.assertTrue(url.startswith(mount + "/media/reviewer/"))
                with client.get(urljoin(origin, url), headers={"Range": "bytes=0-7"}) as audio:
                    self.assertEqual(audio.status_code, 206)
                    self.assertEqual(audio.data, wav().getvalue()[:8])
                with app.test_client().get(urljoin(origin, url)) as forbidden:
                    self.assertEqual(forbidden.status_code, 401)
