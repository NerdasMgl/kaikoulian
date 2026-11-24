"""Small, loopback-only WSGI application server behind the existing Nginx."""
import os
from socketserver import ThreadingMixIn
import threading
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

from mobile_service import create_app


class PrivateRequestHandler(WSGIRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(12)

    def log_message(self, format, *args):
        # Transcripts and the device credential should never enter access logs.
        pass


class LimitedServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True
    request_queue_size = 8

    def __init__(self, *args, **kwargs):
        self.slots = threading.BoundedSemaphore(4)
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            try:
                request.settimeout(1)
                request.sendall(b'HTTP/1.0 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n')
            except OSError:
                pass
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


if __name__ == '__main__':
    port = int(os.getenv('KAIKOULIAN_PORT', '48580'))
    app = create_app(enable_transcription=False)
    with make_server('127.0.0.1', port, app, LimitedServer, PrivateRequestHandler) as server:
        server.serve_forever()
