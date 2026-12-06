"""Install the private staging path alongside existing paths. Requires verified input sent over SSH."""
import datetime, os, shutil, subprocess, sys, tempfile
from pathlib import Path
root=Path('/etc/cosmos-nginx')
main=root/'nginx.conf'
include=root/'kkl-meeting-1206-location.conf'
marker='include /etc/cosmos-nginx/kaikoulian-desk-location.conf;'
line='include /etc/cosmos-nginx/kkl-meeting-1206-location.conf;'
nginx=['/usr/sbin/nginx','-p','/var/lib/cosmos-nginx/','-e','/var/log/cosmos-nginx/error.log']
if os.geteuid()!=0:sys.exit('This isolated edge config requires nginx administrative access')
body=sys.stdin.buffer.read(32768)
known_origins = ((b'127.0.0.1:44720', b'127.0.0.1:44721'), (b'127.0.0.1:4720', b'127.0.0.1:4722'))
if (b'__ANDROID_SHA__' in body or b'__ENROLMENT__' in body or
    b'/meeting-1206/api/' not in body or
    not any(api in body and web in body for api,web in known_origins)):
    sys.exit('Incomplete staging edge material')
def unlink_if_present(file):
    try:
        file.unlink()
    except FileNotFoundError:
        pass

def install(file,data,mode):
    fd,name=tempfile.mkstemp(dir=root,prefix='.meeting-stage-')
    try:
        with os.fdopen(fd,'wb') as stream: stream.write(data)
        os.chmod(name,mode);os.replace(name,file)
    finally:
        unlink_if_present(Path(name))
before=main.read_bytes()
if before.decode().count(marker)!=1:sys.exit('Existing entry changed; no nginx configuration written')
previous=include.read_bytes() if include.is_file() else None
new=before if line.encode() in before else before.replace(marker.encode(),(line+'\n        '+marker).encode(),1)
bak=Path('/var/backups/kkl-meeting-edge')/datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
bak.mkdir(parents=True,mode=0o700)
shutil.copyfile(main,bak/'nginx.conf');(bak/'nginx.conf').chmod(0o600)
if previous is not None: (bak/'old-meeting-include').write_bytes(previous);(bak/'old-meeting-include').chmod(0o600)
try:
    install(include,body,0o600);install(main,new,0o644)
    subprocess.run(nginx+['-t','-c',str(main)],check=True)
    subprocess.run(['systemctl','reload','cosmos-nginx'],check=True)
except BaseException:
    if previous is None:unlink_if_present(include)
    else:install(include,previous,0o600)
    install(main,before,0o644)
    subprocess.run(nginx+['-t','-c',str(main)],check=True)
    subprocess.run(['systemctl','reload','cosmos-nginx'],check=True)
    raise
print('Meeting location installed. Existing configuration recovery copy:',bak)
