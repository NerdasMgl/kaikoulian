"""Issue a device credential into a private directory. Nothing secret is printed."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
from urllib.parse import urlsplit

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('new_directory', type=Path)
    parser.add_argument('--service', help='HTTPS base URL for wired, single-device setup')
    parser.add_argument('--sync-practice', action='store_true',
                        help='With participant consent, archive future practice audio, transcripts and reviews on the paired workbench')
    args = parser.parse_args()
    if args.sync_practice and not args.service:
        parser.error('--sync-practice requires a paired --service address')
    if args.service:
        address = urlsplit(args.service)
        if (address.scheme != 'https' or not address.hostname or address.username is not None
                or address.password is not None or address.query or address.fragment):
            parser.error('The service must be an HTTPS base URL.')
    directory = args.new_directory.expanduser()
    os.umask(0o077)
    directory.mkdir(mode=0o700, parents=False, exist_ok=False)
    token = 'kk1_' + secrets.token_urlsafe(32)
    (directory / 'device_token').write_text(token + '\n', encoding='ascii')
    (directory / 'device_token_sha256').write_text(hashlib.sha256(token.encode()).hexdigest() + '\n', encoding='ascii')
    if args.service:
        (directory / 'kaikoulian-device.json').write_text(
            json.dumps({'baseURL': args.service, 'token': token, **({'syncPractice': True} if args.sync_practice else {})}), encoding='utf-8')
    print('设备口令已写入新目录的 device_token。服务端仅需 device_token_sha256。')
