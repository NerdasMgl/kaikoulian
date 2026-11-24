"""Use the paired Shanghai profile for the local browser preview."""
import argparse
import json
from pathlib import Path
import re
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

from serve import APP_ORIGINS, Handler

PORT = 45473


class DirectRequests(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class DesktopHandler(Handler):
    def valid_host(self):
        if self.headers.get('Host') == f'127.0.0.1:{PORT}':
            return True
        self.send_json(403, {'error': '本机预览入口无效。'})
        return False

    def do_GET(self):
        if not self.valid_host():
            return
        if self.path != '/health':
            return self.send_json(404, {'error': '未找到。'})
        self.send_json(200, {'service': 'slipcase-shanghai', 'configured': True})

    def do_POST(self):
        if not self.valid_host():
            return
        if self.path != '/evaluate':
            return self.send_json(404, {'error': '未找到。'})
        if self.headers.get('Origin') not in APP_ORIGINS:
            return self.send_json(403, {'error': '来源不受支持。'})
        if self.headers.get_content_type() != 'application/json':
            return self.send_json(415, {'error': '请求格式错误。'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            length = 0
        if not 0 < length <= 96000:
            return self.send_json(413, {'error': '请求长度不支持。'})
        body = self.rfile.read(length)
        if len(body) != length:
            return self.send_json(400, {'error': '上传中断，请重试。'})
        account = self.server.device_profile
        try:
            profile = json.loads(account.read_bytes())
            target = urlsplit(profile['baseURL'])
            token = profile['token']
            if (target.scheme != 'https' or not target.hostname or target.username or target.password
                    or target.query or target.fragment or not re.fullmatch(r'kk1_[A-Za-z0-9_-]{40,96}', token)):
                raise ValueError
        except (OSError, ValueError, KeyError, TypeError):
            return self.send_json(503, {'code': 'device_configuration', 'error': '未能读取这台电脑的上海练习服务配置。'})
        request = Request(profile['baseURL'].rstrip('/') + '/evaluate', data=body, headers={
            'Content-Type': 'application/json', 'Accept': 'application/json', 'Authorization': 'Bearer ' + token
        })
        try:
            try:
                response = build_opener(DirectRequests()).open(request, timeout=80)
            except HTTPError as error:
                response = error
            with response:
                if response.headers.get_content_type() != 'application/json' or 300 <= response.status < 400:
                    raise ValueError
                raw = response.read(512 * 1024 + 1)
                if len(raw) > 512 * 1024:
                    raise ValueError
                payload = json.loads(raw)
                if not isinstance(payload, dict):
                    raise ValueError
                self.send_json(response.status, payload)
        except (URLError, OSError, ValueError):
            self.send_json(503, {'code': 'provider_unavailable', 'error': '暂时无法连接上海练习服务，请稍后重试。'})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('profile', type=Path)
    profile = parser.parse_args().profile
    if not profile.is_file():
        parser.error('未找到设备配置。')
    with ThreadingHTTPServer(('127.0.0.1', PORT), DesktopHandler) as server:
        server.device_profile = profile
        server.serve_forever()
