from pathlib import Path
import hashlib, os, subprocess, sys, time
host=os.environ['KKL_SSH_HOST']
rem='kkl-mobile19-stage'
target='/opt/kkl-phone-try-1126/packages/19'
subprocess.run([
    sys.executable, 'tools/release/check_github.py', '--version', '1.12.0', '--build', '19',
    '--android', 'outputs/开口练-1.12.0-安卓.apk', '--ios', 'outputs/开口练-1.12.0-iPhone.ipa',
], check=True)
subprocess.run(['ssh',host,'sudo install -d -m 755 '+target],check=True)
for ext,label in (('apk','安卓'),('ipa','iPhone')):
 src=Path('outputs')/('开口练-1.12.0-'+label+'.'+ext)
 digest=hashlib.sha256(src.read_bytes()).hexdigest()
 name='kaikoulian-1.12.0.'+ext
 dest=rem+'/'+name+'.verified.part'
 for attempt in range(5):
  offset=int(subprocess.check_output(['ssh',host,'touch '+dest+' && stat -c %s '+dest]))
  if offset==src.stat().st_size:
   remote=subprocess.check_output(['ssh',host,'sha256sum '+dest],text=True).split()[0]
   if remote==digest: break
   subprocess.run(['ssh',host,'truncate -s 0 '+dest],check=True)
  srcname=str(src.resolve()).replace('\\','\\\\').replace('"','\\"')
  batch='reput "'+srcname+'" "'+dest+'"\n'
  status=subprocess.run(['sftp','-q','-o','BatchMode=yes','-o','ServerAliveInterval=12','-b','-',host],input=batch,text=True,stdout=subprocess.DEVNULL).returncode
  if status: time.sleep(1)
 else:
  assert subprocess.check_output(['ssh',host,'sha256sum '+dest],text=True).split()[0]==digest
 cmd='sudo install -m 644 '+dest+' '+target+'/'+name+'.new && sudo mv -f '+target+'/'+name+'.new '+target+'/'+name
 subprocess.run(['ssh',host,cmd],check=True)
 assert subprocess.check_output(['ssh',host,'sha256sum '+target+'/'+name],text=True).split()[0]==digest
 print('Published and verified',ext,src.stat().st_size,flush=True)
