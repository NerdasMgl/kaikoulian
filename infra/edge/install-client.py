"""Receive one manifest-verified release APK over SSH and atomically publish its content-addressed file."""
import grp
import hashlib
import os
import re
import sys
import tempfile
from pathlib import Path

expected = sys.argv[1]
if os.geteuid() != 0 or not re.fullmatch('[a-f0-9]{64}', expected):
    sys.exit('Invalid installer context or artifact digest')
folder = Path('/var/lib/cosmos-nginx/kkl-meeting-downloads')
group = grp.getgrnam('nginx').gr_gid
folder.mkdir(mode=0o750, exist_ok=True)
os.chown(str(folder), 0, group)
folder.chmod(0o750)
fd, tempname = tempfile.mkstemp(dir=str(folder), prefix='.receiving-')
try:
    digest = hashlib.sha256()
    with os.fdopen(fd, 'wb') as stream:
        for chunk in iter(lambda: sys.stdin.buffer.read(1024 * 1024), b''):
            stream.write(chunk)
            digest.update(chunk)
    if digest.hexdigest() != expected:
        sys.exit('Received installer checksum mismatch')
    os.chown(tempname, 0, group)
    os.chmod(tempname, 0o440)
    os.replace(tempname, str(folder / (expected + '.apk')))
finally:
    if os.path.exists(tempname):
        os.unlink(tempname)
print('Android installer checksum verified on meeting gateway')
