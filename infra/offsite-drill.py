"""Round-trip a sealed meeting snapshot through an independent host, then restore a fresh PostgreSQL database."""
import datetime, hashlib, json, os, subprocess, sys, uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1]
if len(sys.argv)!=2:
    sys.exit('Usage: python3 infra/offsite-drill.py <new public verification receipt.json>')
os.umask(0o077)
stamp=datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'-'+uuid.uuid4().hex[:6]
folder=root/'.meeting'/'backups'/stamp;folder.mkdir(parents=True,mode=0o700)
original=folder/'original';returned=folder/'returned';returned.mkdir(mode=0o700)
key=Path(os.environ.get('MEETING_BACKUP_KEY',Path.home()/'Library/Application Support/Kaikoulian/meeting-recovery/aes-256.key'))
remote=os.environ.get('MEETING_BACKUP_SSH','kkl-aliyun')
if not remote or remote.startswith('-') or not all(c.isalnum() or c in '@.-_' for c in remote):sys.exit('Invalid remote profile')
remote_dir='.local/share/kaikoulian-meeting-backups'
archive=folder/'original.tar.gz';sealed=folder/'out.kkl';received=folder/'in.kkl';unsealed=folder/'received.tar.gz'
env=os.environ.copy()
if 'MEETING_PG_BIN' not in env and (root/'.meeting/pg-extra/pg_dump').is_file():env['MEETING_PG_BIN']=str(root/'.meeting/pg-extra')
node=['node','--env-file=.meeting/environment.env','--import','tsx','infra/recovery.ts']
def run(args,**kw):return subprocess.run(args,check=True,cwd=root,env=env,**kw)
def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()
original_receipt=json.loads(run(node+['backup',str(original)],capture_output=True).stdout)
run(['tar','-czf',str(archive),'-C',str(original),'manifest.json','snapshot.pgdump','bytes'])
run(['node','infra/seal-backup.mjs','seal',str(key),str(archive),str(sealed)])
ssh=['ssh','-o','BatchMode=yes','-o','ConnectTimeout=8',remote]
with sealed.open('rb') as f:
    run(ssh+[f'umask 077 && mkdir -p {remote_dir} && mkdir {remote_dir}/{stamp} && cat > {remote_dir}/{stamp}/sealed.tmp && mv {remote_dir}/{stamp}/sealed.tmp {remote_dir}/{stamp}/backup.kkl'],stdin=f)
remote_sha=run(ssh+[f'sha256sum {remote_dir}/{stamp}/backup.kkl'],capture_output=True).stdout.decode().split()[0]
with received.open('xb') as f:run(ssh+[f'cat {remote_dir}/{stamp}/backup.kkl'],stdout=f)
if sha(sealed)!=remote_sha or sha(received)!=remote_sha:raise RuntimeError('Offsite bytes do not match the encrypted original')
run(['node','infra/seal-backup.mjs','open',str(key),str(received),str(unsealed)])
if sha(archive)!=sha(unsealed):raise RuntimeError('Authenticated archive contents differ')
run(['tar','-xzf',str(unsealed),'-C',str(returned)])
env['MEETING_TRUSTED_MANIFEST_SHA256']=original_receipt['sha256']
restored=json.loads(run(node+['restore',str(returned)],capture_output=True).stdout)
evidence={'source':'独立会议库，包含模拟录音及真实模型处理结果','destination':'阿里云隔离目录，仅保存加密包',
          'method':'PostgreSQL一致快照、材料精确版本和哈希、AES-256-GCM、SSH传送、从远端重新下载、认证解密、新库逐表与逐对象核对',
          'offsiteCopy':stamp,'sealedBytes':sealed.stat().st_size,'sealedSha256':remote_sha,'snapshot':original_receipt,'restored':restored}
out=Path(sys.argv[1]);out.write_text(json.dumps(evidence,indent=2,ensure_ascii=False)+'\n');out.chmod(0o644)
print('Independent recovery verified:',restored['tableCount'],'tables and',restored['objects'],'versions')
