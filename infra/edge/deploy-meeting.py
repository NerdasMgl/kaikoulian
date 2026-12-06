"""Start an independent HTTPS gateway. This does not activate a release or touch a production database."""
import json, os, secrets, subprocess, sys
from pathlib import Path
root=Path(__file__).resolve().parents[2]
private=root/'.meeting'
portal='https://106.15.138.54/meeting-1206'
edge=root/'infra/edge'
template=edge/'meeting-location.conf.in'
script=edge/'install-meeting.py'
public=root/'apps/web/.next-meeting'
subprocess.run([sys.executable,'tools/release/check_github.py','--meeting','--edge',str(template),'--web-dir',str(public)],cwd=root,check=True)
secret=private/'edge-invitation.json'
if not secret.exists():
    key=secrets.token_urlsafe(42)
    with os.fdopen(os.open(secret,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'w') as f:
        json.dump({'registration':portal+'/join-'+key},f)
registration=json.loads(secret.read_text())['registration']
key=registration.split('/join-',1)[1]
if not key.isascii() or len(key)<40 or not all(c.isalnum() or c in '_-' for c in key):sys.exit('Invalid enrollment secret')
payload=template.read_text().replace('__ENROLMENT__',key)
# Only the installer source travels in argv. The private invitation travels on encrypted stdin.
code=script.read_bytes().hex()
result=subprocess.run(['ssh','-o','BatchMode=yes','kkl-aliyun','sudo -n python3 -c '+repr('exec(bytes.fromhex("'+code+'"))')],input=payload.encode())
if result.returncode:sys.exit('服务器没有完成会议入口配置，退出码 '+str(result.returncode))
