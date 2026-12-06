"""Keep this single meeting environment available when the signed-in Mac is up."""
from pathlib import Path
import os, plistlib, shlex, shutil, subprocess, sys
root=Path(__file__).resolve().parents[1]
state=root/'.meeting';label='com.kaikoulian.meeting-20261206'
target=Path.home()/'Library/LaunchAgents'/f'{label}.plist'
node=shutil.which('node') or '/usr/local/bin/node'
def run(args,**kwargs):return subprocess.run(args,cwd=root,**kwargs)
if len(sys.argv)>1 and sys.argv[1]=='install':
    target.parent.mkdir(exist_ok=True)
    with target.open('wb') as f:
        plistlib.dump({'Label':label,'WorkingDirectory':str(root),'ProgramArguments':[sys.executable,str(Path(__file__).resolve())],
          'EnvironmentVariables':{'PATH':os.environ.get('PATH','/usr/local/bin:/usr/bin:/bin'),'MEETING_NODE':node},
          'RunAtLoad':True,'StartInterval':75,'StandardErrorPath':str(state/'supervision-errors.log')},f)
    target.chmod(0o600)
    domain='gui/'+str(os.getuid())
    if run(['launchctl','print',domain+'/'+label],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode:
        run(['launchctl','bootstrap',domain,str(target)],check=True)
    print('User login job installed:',label)
else:
    configured=os.environ.get('MEETING_PG_CTL') or state/'pg-tools/package/native/bin/pg_ctl'
    binary=str(configured)
    if run([binary,'-D',str(state/'pg-data'),'status'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode:
        options=shlex.join(['-h','127.0.0.1','-p','54721','-k',str(state/'socket')])
        run([binary,'-D',str(state/'pg-data'),'-l',str(state/'postgres.log'),'-o',options,'start'],check=True)
    run([sys.executable,'infra/local-process.py','start','api','worker','edge-web','tunnel'],check=True,stdout=subprocess.DEVNULL)
