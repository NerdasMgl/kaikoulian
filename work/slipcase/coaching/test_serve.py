"""Exercise form navigation against an isolated local instance with a dummy value."""
import http.client
import json
import re
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from urllib.parse import urlencode

import serve
import evaluate


class SetupFormTest(unittest.TestCase):
    def setUp(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), serve.Handler)
        self.port = server.server_port
        self.host = f'127.0.0.1:{self.port}'
        self.origin = 'http://' + self.host
        self.enterContext(patch.multiple(serve, HOST=self.host, LOCAL=self.origin, provider_key=''))
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval':0.01}, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        status, headers, body = self.request('GET', '/setup')
        self.assertEqual(status, 200)
        self.assertEqual(headers['Referrer-Policy'], 'same-origin')
        self.token = re.search(r'name="token" value="([^"]+)"', body)[1]

    def request(self, method, path, headers=None, body=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=2)
        try:
            conn.request(method, path, body, headers or {})
            response = conn.getresponse()
            return response.status, dict(response.getheaders()), response.read().decode()
        finally:
            conn.close()

    def submit(self, headers, token, path='/setup'):
        return self.request('POST', path, {'Content-Type':'application/x-www-form-urlencoded', **headers},
                            urlencode({'key':'test-only-value', 'token':token}))

    def test_same_origin_and_origin_redaction(self):
        for headers in ({'Origin':self.origin}, {'Origin':'null','Sec-Fetch-Site':'same-origin'}, {}):
            with self.subTest(headers=headers), patch.object(serve, 'provider_key', ''):
                status, _, _ = self.submit(headers, self.token)
                self.assertEqual(status, 303)
                self.assertEqual(serve.get_key(), 'test-only-value')
                self.assertIn('密钥已载入', self.request('GET', '/setup')[2])

    def test_source_and_token_checks(self):
        for path in ('/setup','/sample'):
            for headers, token in (({'Origin':'https://example.org'}, self.token),
                                   ({'Origin':'null','Sec-Fetch-Site':'cross-site'}, self.token),
                                   ({'Origin':'null'}, 'wrong'), ({}, '')):
                with self.subTest(path=path, headers=headers):
                    status, _, body = self.submit(headers, token, path)
                    self.assertEqual(status, 403)
                    self.assertIn('重新打开本机设置', body)
                    self.assertEqual(serve.get_key(), '')

    def test_evaluation_still_requires_app_origin(self):
        for origin in ('null', self.origin, 'https://example.org'):
            status, _, _ = self.request('POST', '/evaluate', {'Origin':origin, 'Content-Type':'application/json'}, '{}')
            self.assertEqual(status, 403)

    def test_sample_failure_preserves_key_and_renders_retry_while_api_returns_json(self):
        self.submit({}, self.token)
        error = evaluate.ProviderError('provider_unavailable', '暂时无法连接 DeepSeek，请稍后再试。')
        with patch('evaluate.evaluate', side_effect=error):
            status, headers, body = self.submit({}, self.token, '/sample')
            self.assertEqual(status, 503)
            self.assertIn('text/html', headers['Content-Type'])
            for text in ('暂时无法连接', '重新试评这份回答', '返回点评设置'):
                self.assertIn(text, body)
            self.assertNotIn('test-only-value', body)
            self.assertEqual(serve.get_key(), 'test-only-value')
            status, headers, body = self.request('POST', '/evaluate',
                {'Origin':next(iter(serve.APP_ORIGINS)), 'Content-Type':'application/json'}, '{}')
            self.assertEqual(status, 503)
            self.assertIn('application/json', headers['Content-Type'])
            self.assertEqual(json.loads(body), {'code':error.code, 'error':str(error)})

    def test_sample_shows_grade_and_missing_evidence(self):
        self.submit({}, self.token)
        rubric = evaluate.load_rubric()
        result = {
            'summary':'试评成功', 'nextPracticeGoal':'说明群众如何参加。',
            'criteria':[{'id':criterion['id'], 'level':level, 'reason':'判定理由', 'quote':''}
                        for criterion, level in zip(rubric['criteria'], (3, None, 0, 2))]
        }
        with patch('evaluate.evaluate', return_value=result):
            status, headers, body = self.submit({}, self.token, '/sample')
        self.assertEqual(status, 200)
        self.assertIn('text/html', headers['Content-Type'])
        for criterion, level in zip(rubric['criteria'], ('3 档', '依据不足', '0 档', '2 档')):
            self.assertIn(criterion['label'] + ' · ' + level, body)
