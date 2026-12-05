"""Serve the local review sheet, its versioned workflow and Mandarin transcription."""
import argparse
import json
import sys
import tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from werkzeug.exceptions import HTTPException

HERE = Path(__file__).resolve().parent
from notebook_flow import NotebookFlow
sys.path.insert(0, str(HERE.parent / 'review-desk'))
from speech import transcribe_file


class Preview(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_POST(self):
        if self.path not in {'/review/transcribe', '/review/workflow'}:
            self.send_error(404)
            return
        port = self.server.server_port
        host = self.headers.get('Host', '')
        if host not in {f'127.0.0.1:{port}', f'localhost:{port}'} or self.headers.get('Origin') != f'http://{host}':
            self.send_error(403)
            return
        try:
            size = int(self.headers.get('Content-Length', '0'))
        except ValueError:
            size = 0
        if self.path == '/review/workflow':
            if not 0 < size <= 65536:
                self.reply(413, {'error': '这次提交过长或为空。'})
                return
            try:
                body = json.loads(self.rfile.read(size))
                result = self.server.flow.dispatch(body)
            except (UnicodeError, json.JSONDecodeError):
                self.reply(400, {'error': '这次提交无法读取。'})
            except HTTPException as exc:
                self.reply(exc.code, {'error': exc.description})
            except Exception:
                self.log_error('Local review request failed')
                self.reply(500, {'error': '本机工作台暂时未能完成这一步，请重试。'})
            else:
                self.reply(200, result)
            return
        if not 0 < size <= 32 * 1024 * 1024:
            self.reply(413, {'error': '录音为空或超过 32 MB。'})
            return
        self.connection.settimeout(60)
        with tempfile.TemporaryDirectory(prefix='kkl-spoken-note-') as d:
            path = Path(d) / 'opinion'
            path.write_bytes(self.rfile.read(size))
            try:
                text = transcribe_file(path)
            except ValueError as exc:
                self.reply(422, {'error': str(exc)})
                return
            self.reply(200, {'text': text})

    def reply(self, status, data):
        raw = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=60176)
    parser.add_argument('--store', type=Path)
    parser.add_argument('--directory', type=Path, default=HERE.parents[1] / 'outputs/磨题工作台-Antigravity本地交互版')
    args = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', args.port), partial(Preview, directory=args.directory)) as server:
        server.flow = NotebookFlow(args.store) if args.store else NotebookFlow()
        server.serve_forever()
