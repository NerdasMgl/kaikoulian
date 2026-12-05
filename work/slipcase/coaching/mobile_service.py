"""Authenticated mobile practice API. Serve with a WSGI server behind HTTPS."""

import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import threading

from evaluate import evaluate, InputError, ProviderError


def configured_secret(name):
    file_name = os.environ.get(name + '_FILE')
    if file_name:
        return Path(file_name).read_text(encoding='utf-8').strip()
    return os.environ.get(name, '').strip()


def parse_digests(value):
    hashes = value.split()
    if not hashes or any(not re.fullmatch('[0-9a-f]{64}', item) for item in hashes):
        raise ValueError('A valid device token SHA-256 digest list is required.')
    return tuple(hashes)


def create_app(api_key=None, device_hashes=None, recognizer=None, *, enable_transcription=True):
    if api_key is None:
        api_key = configured_secret('DEEPSEEK_API_KEY')
    if not api_key:
        raise ValueError('The DeepSeek API key is required on the practice server.')
    if device_hashes is None:
        device_hashes = parse_digests(configured_secret('DEVICE_TOKEN_SHA256'))
    if not device_hashes:
        raise ValueError('At least one device must be enrolled.')
    audio_errors = ()
    if enable_transcription:
        from transcribe import AUDIO_TYPES, MAX_BYTES, AudioError, Transcriber
        audio_errors = (AudioError,)
        recognizer = Transcriber() if recognizer is None else recognizer
    capabilities = {'review': True, 'transcription': 'server' if enable_transcription else 'device'}
    speech_slot = threading.BoundedSemaphore(1)
    review_slots = threading.BoundedSemaphore(2)

    def application(env, start_response):
        def reply(status, payload):
            data = json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            start_response(status, [('Content-Type', 'application/json; charset=utf-8'),
                                    ('Content-Length', str(len(data))), ('Cache-Control', 'no-store'),
                                    ('X-Content-Type-Options', 'nosniff')])
            return [data]

        def failure(status, code, message):
            return reply(status, {'code': code, 'error': message})

        path, method = env.get('PATH_INFO'), env.get('REQUEST_METHOD')
        if path == '/health' and method == 'GET':
            return reply('200 OK', {'ok': True, 'capabilities': capabilities})
        if path not in ('/api/session', '/api/transcribe', '/evaluate'):
            return failure('404 Not Found', 'not_found', '没有这个练习服务入口。')

        authorization = env.get('HTTP_AUTHORIZATION', '')
        if not re.fullmatch(r'Bearer kk1_[A-Za-z0-9_-]{40,96}', authorization):
            return failure('401 Unauthorized', 'not_configured', '请重新连接练习服务。')
        supplied = hashlib.sha256(authorization[7:].encode('ascii')).hexdigest()
        if not any(hmac.compare_digest(registered, supplied) for registered in device_hashes):
            return failure('401 Unauthorized', 'not_configured', '设备口令无效，请重新连接。')

        if path == '/api/session' and method == 'GET':
            return reply('200 OK', {'service': 'kaikoulian', 'authenticated': True, 'capabilities': capabilities})
        if method != 'POST' or path == '/api/session':
            return failure('405 Method Not Allowed', 'method_not_allowed', '请求方式不支持。')

        speech = path == '/api/transcribe'
        if speech and not enable_transcription:
            return failure('501 Not Implemented', 'device_transcription', '录音由 iPhone 在本机转写。')
        media_type = env.get('CONTENT_TYPE', '').split(';', 1)[0].strip().lower()
        if media_type not in (AUDIO_TYPES if speech else {'application/json'}):
            return failure('415 Unsupported Media Type', 'unsupported_type', '上传内容格式不支持。')
        try:
            length = int(env.get('CONTENT_LENGTH') or '')
        except ValueError:
            return failure('411 Length Required', 'missing_length', '上传内容需要包含长度。')
        if not 0 < length <= (MAX_BYTES if speech else 96000):
            return failure('413 Content Too Large', 'invalid_length', '上传内容为空或超过大小上限。')

        slot = speech_slot if speech else review_slots
        if not slot.acquire(blocking=False):
            return failure('429 Too Many Requests', 'busy', '正在处理其他作答，请稍后重试。')
        try:
            body = env['wsgi.input'].read(length)
            if len(body) != length:
                return failure('400 Bad Request', 'incomplete', '上传中断，请重试。')
            if speech:
                return reply('200 OK', recognizer.transcribe(body))
            try:
                submission = json.loads(body)
            except (ValueError, RecursionError):
                return failure('400 Bad Request', 'invalid_json', '无法读取本次作答。')
            return reply('200 OK', evaluate(submission, api_key=api_key))
        except audio_errors as exc:
            return failure('422 Unprocessable Content', 'invalid_audio', str(exc))
        except InputError as exc:
            status = '409 Conflict' if exc.code == 'stale_rubric' else '400 Bad Request'
            return failure(status, exc.code, str(exc))
        except ProviderError as exc:
            message = {
                'provider_auth': '点评服务的 DeepSeek 凭据需要更新，请联系管理员。',
                'provider_tls': '点评服务未能验证 DeepSeek 的安全连接。',
            }.get(exc.code, str(exc))
            return failure('503 Service Unavailable', exc.code, message)
        except (RuntimeError, ValueError, OSError):
            return failure('503 Service Unavailable', 'unavailable', '本次处理未完成，请稍后再试。')
        finally:
            slot.release()

    return application
