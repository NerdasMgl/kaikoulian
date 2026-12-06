"""Start an independent HTTPS gateway. This does not activate a release or touch a production database."""
import argparse, json, os, re, secrets, subprocess, sys, time
from urllib.request import urlopen
from pathlib import Path
root=Path(__file__).resolve().parents[2]
private=root/'.meeting'
portal='https://106.15.138.54/meeting-1206'
edge=root/'infra/edge'
template=edge/'meeting-location.conf.in'
script=edge/'install-meeting.py'
manifest=json.loads((root/'releases/meeting/2026-12-06.json').read_text())
dist=manifest.get('webDistDir','.next-meeting')
if not re.fullmatch(r'\.next-meeting(?:-[a-z0-9-]+)?',dist):sys.exit('会议网页目录名无效')
public=root/'apps/web'/dist
parser=argparse.ArgumentParser()
parser.add_argument('--android',required=True,type=Path,help='path to the signed meeting APK')
parser.add_argument('--cloud',action='store_true',help='serve from the cloud host instead of the Mac tunnel')
args=parser.parse_args()
apk=args.android.resolve()
subprocess.run([sys.executable,'tools/release/check_github.py','--meeting','--edge',str(template),'--web-dir',str(public),'--android',str(apk)],cwd=root,check=True)
secret=private/'edge-invitation.json'
if not secret.exists():
    key=secrets.token_urlsafe(42)
    with os.fdopen(os.open(secret,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'w') as f:
        json.dump({'registration':portal+'/join-'+key},f)
registration=json.loads(secret.read_text())['registration']
key=registration.split('/join-',1)[1]
if not key.isascii() or len(key)<40 or not all(c.isalnum() or c in '_-' for c in key):sys.exit('Invalid enrollment secret')
sha=next(item['sha256'] for item in manifest['nativeArtifacts'] if item['name']==apk.name)
ssh=['ssh','-o','BatchMode=yes','kkl-aliyun']
if not re.fullmatch(r'[0-9a-f]{64}',sha):
    sys.exit('Invalid installer checksum')
remote_artifact=f'/var/lib/cosmos-nginx/kkl-meeting-downloads/{sha}.apk'
checksum=f'{sha}  {remote_artifact}'
existing=subprocess.run(ssh+[f"echo '{checksum}' | sudo -n sha256sum --check --status"],capture_output=True)
if existing.returncode:
    upload_code=(edge/'install-client.py').read_bytes().hex()
    remote_install='sudo -n python3 -c '+repr('exec(bytes.fromhex("'+upload_code+'"))')+' '+sha
    with apk.open('rb') as binary:
        result=subprocess.run(ssh+[remote_install],stdin=binary)
    if result.returncode:sys.exit('服务器未能校验 Android 安装包，原入口仍可用')
api_port,web_port=(4720,4722) if args.cloud else (44720,44721)
if args.cloud:
    subprocess.run(ssh+[f'curl -fsS --max-time 8 http://127.0.0.1:{api_port}/api/health >/dev/null && '
                        f'curl -fsS --max-time 8 http://127.0.0.1:{web_port}/meeting-1206/staff >/dev/null'],check=True)
payload=(template.read_text().replace('__ENROLMENT__',key).replace('__ANDROID_SHA__',sha)
         .replace('__MEETING_API_PORT__',str(api_port)).replace('__MEETING_WEB_PORT__',str(web_port)))
# Only the installer source travels in argv. The private invitation travels on encrypted stdin.
code=script.read_bytes().hex()
result=subprocess.run(['ssh','-o','BatchMode=yes','kkl-aliyun','sudo -n python3 -c '+repr('exec(bytes.fromhex("'+code+'"))')],input=payload.encode())
if result.returncode:sys.exit('服务器没有完成会议入口配置，退出码 '+str(result.returncode))

pointer=private/'web-dist'
previous=pointer.read_text().strip() if pointer.is_file() else '.next-meeting'
def activate(value):
    temp=private/'web-dist.next'
    temp.write_text(value+'\n');temp.replace(pointer)
    subprocess.run([sys.executable,'infra/local-process.py','restart','edge-web'],cwd=root,check=True)
    for _ in range(30):
        try:
            with urlopen('http://127.0.0.1:4722/meeting-1206',timeout=2) as page:
                if page.status==200 and b'<!DOCTYPE html>' in page.read(1024):return
        except OSError:
            time.sleep(0.4)
    raise RuntimeError('网页没有如期启动')
if not args.cloud and dist!=previous:
    try:activate(dist)
    except BaseException:
        activate(previous)
        raise
