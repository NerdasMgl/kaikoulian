"""Local-only DeepSeek adapter for the slipcase preview; the key stays on this machine."""
import html
import json
import os
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

PORT = 45471
HOST = f'127.0.0.1:{PORT}'
LOCAL = 'http://' + HOST
APP_ORIGINS = {'http://127.0.0.1:45389', 'http://localhost:45389'}
FORM_TOKEN = secrets.token_urlsafe(32)
SAMPLE = '我会先约各村联络员试走。周末村口有集市，跑过那里会和赶集的人撞在一起，所以把起点移到学校操场。沿途岔路由本村志愿者值守，赛前由联络员走一遍，缺人的点位由机动组补上。'
STYLE = """body{font:16px/1.6 system-ui,sans-serif;background:#f4f0e5;color:#253e32;margin:0}
main{max-width:35rem;margin:9vh auto;padding:26px}h1{font-size:1.7rem}h2{font-size:1.2rem}
p{color:#526555}input,button{font:inherit;box-sizing:border-box;border-radius:7px;padding:9px 13px}
input{display:block;width:100%;border:1px solid #959f8e;margin:.35em 0 1em}button{border:0;background:#2e513e;color:white;cursor:pointer}
details{margin-top:1.5em}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}small{color:#5c6c5d}"""
key_lock = threading.Lock()
provider_key = os.environ.get('DEEPSEEK_API_KEY', '').strip()


def page(title, body):
    return ('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" '
            'content="width=device-width,initial-scale=1"><title>' + html.escape(title) +
            '</title><style>' + STYLE + '</style><main><h1>' + html.escape(title) +
            '</h1>' + body + '</main></html>').encode()


def get_key():
    with key_lock:
        return provider_key


def form_token():
    return f'<input type="hidden" name="token" value="{FORM_TOKEN}">'


def sample_button(label):
    return '<form method="post" action="/sample">' + form_token() + '<button>' + html.escape(label) + '</button></form>'


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(20)

    def send_payload(self, status, body, content_type='application/json; charset=utf-8', location=None):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'same-origin')
        self.send_header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
        origin = self.headers.get('Origin')
        if self.path in ('/evaluate', '/health') and origin in APP_ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        if location:
            self.send_header('Location', location)
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, value):
        self.send_payload(status, json.dumps(value, ensure_ascii=False).encode())

    def valid_host(self):
        if self.headers.get('Host') == HOST:
            return True
        self.send_json(403, {'error':'本服务仅供本机原型使用。'})
        return False

    def form_source_allowed(self, origin):
        # Some embedded browsers omit Origin or send "null" on a form navigation.
        # Every setup/sample submission also needs the token in the local page.
        if self.headers.get('Sec-Fetch-Site') == 'cross-site':
            return False
        return origin in (LOCAL, 'null', None)

    def setup_message(self, status, message):
        body = '<p>' + html.escape(message) + '</p><p><a href="/setup">重新打开本机设置</a></p>'
        self.send_payload(status, page('开口练 · 点评设置', body), 'text/html; charset=utf-8')

    def evaluation_error(self, status, code, message):
        if self.path != '/sample':
            return self.send_json(status, {'code':code, 'error':message})
        body = '<p>' + html.escape(message) + '</p>'
        if get_key():
            body += '<p>本机仍保留着刚才载入的密钥。</p>'
            if code not in ('provider_auth', 'provider_balance'):
                body += sample_button('重新试评这份回答')
        body += '<p><a href="/setup">返回点评设置</a></p>'
        self.send_payload(status, page('村跑示例暂未评完', body), 'text/html; charset=utf-8')

    def do_OPTIONS(self):
        if not self.valid_host():
            return
        if self.path not in ('/evaluate','/health') or self.headers.get('Origin') not in APP_ORIGINS:
            return self.send_json(403, {'error':'来源不受支持。'})
        self.send_payload(204, b'')

    def do_GET(self):
        if not self.valid_host():
            return
        if self.path == '/health':
            return self.send_json(200, {'service':'slipcase-deepseek','configured':bool(get_key())})
        if self.path != '/setup':
            return self.send_json(404, {'error':'未找到。'})
        key_form = ('<form method="post" action="/setup">' + form_token() +
                    '<label>DeepSeek API Key<input type="password" name="key" required '
                    'autocomplete="off" spellcheck="false" maxlength="512"></label><button>载入密钥</button></form>')
        if get_key():
            body = ('<p>密钥已载入。你可以用下面的自拟回答验证 DeepSeek 点评。</p><blockquote>' +
                    html.escape(SAMPLE) + '</blockquote>' + sample_button('用这份示例试评一次') +
                    '<details><summary>更换密钥</summary>' + key_form + '</details>')
        else:
            body = '<p>密钥只保存在这次本机服务的内存中，服务关闭后需要重新填写。</p>' + key_form
        self.send_payload(200, page('开口练 · 点评设置', body), 'text/html; charset=utf-8')

    def do_POST(self):
        if not self.valid_host():
            return
        if self.path not in ('/setup','/sample','/evaluate'):
            return self.send_json(404, {'error':'未找到。'})
        form = self.path != '/evaluate'
        origin = self.headers.get('Origin')
        allowed = self.form_source_allowed(origin) if form else origin in APP_ORIGINS
        if not allowed:
            if form:
                return self.setup_message(403, '请通过本机设置页提交。')
            return self.send_json(403, {'error':'来源不受支持。'})
        required_type = 'application/x-www-form-urlencoded' if form else 'application/json'
        if self.headers.get_content_type() != required_type:
            return self.send_json(415, {'error':'请求格式错误。'})
        try:
            n = int(self.headers.get('Content-Length','0'))
            if not 1 <= n <= (2048 if form else 96000):
                return self.send_json(413, {'error':'请求长度不支持。'})
            body = self.rfile.read(n).decode('utf-8')
            data = parse_qs(body, max_num_fields=3) if form else json.loads(body)
        except (ValueError, UnicodeError):
            return self.send_json(400, {'error':'内容无法读取。'})
        if form:
            if not secrets.compare_digest(data.get('token',[''])[0].encode(), FORM_TOKEN.encode()):
                return self.setup_message(403, '这个设置页已过期，请重新打开后提交。')
            if self.path == '/setup':
                key = data.get('key',[''])[0].strip()
                if not (8 <= len(key) <= 512 and key.isascii() and key.isprintable() and not any(c.isspace() for c in key)):
                    return self.setup_message(400, '密钥格式无法识别，请重新粘贴完整密钥。')
                global provider_key
                with key_lock:
                    provider_key = key
                return self.send_payload(303, b'', location='/setup')
        key = get_key()
        if not key:
            return self.evaluation_error(503, 'not_configured', '请先在本机载入 DeepSeek 密钥。')
        from evaluate import evaluate, InputError, ProviderError, load_rubric
        try:
            rubric = load_rubric() if form else None
            if form:
                data = {'questionId':'village-run','transcript':SAMPLE,'transcriptStatus':'typed','rubricVersion':rubric['version']}
            result = evaluate(data, api_key=key, model=os.environ.get('DEEPSEEK_MODEL') or None, rubric=rubric)
        except InputError as exc:
            if exc.code == 'stale_rubric':
                return self.evaluation_error(409, 'changed_rubric', str(exc))
            return self.evaluation_error(400, exc.code, str(exc))
        except ProviderError as exc:
            return self.evaluation_error(503, exc.code, str(exc))
        if form:
            by_id = {c['id']:c['label'] for c in rubric['criteria']}
            rows = ['<p>' + html.escape(result['summary']) + '</p>']
            for point in result['criteria']:
                label = html.escape(by_id[point['id']])
                level = '依据不足' if point['level'] is None else f"{point['level']} 档"
                rows.append(f'<h2>{label} · {level}</h2><p>' + html.escape(point['reason']) + '</p>')
                if point['quote']:
                    rows.append('<blockquote>' + html.escape(point['quote']) + '</blockquote>')
            rows.append('<h2>下一遍整题作答</h2><p>' + html.escape(result['nextPracticeGoal']) + '</p>')
            return self.send_payload(200, page('村跑 · 示例试评', ''.join(rows)), 'text/html; charset=utf-8')
        self.send_json(200, result)


if __name__ == '__main__':
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
