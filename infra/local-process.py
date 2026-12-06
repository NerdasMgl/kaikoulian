"""Manage just the dedicated meeting processes on the development Mac."""
from pathlib import Path
import argparse, os, re, signal, subprocess, sys, time
root=Path(__file__).resolve().parents[1]
state=root/'.meeting'
state.mkdir(mode=0o700,exist_ok=True)
p=argparse.ArgumentParser()
p.add_argument('action',choices=['start','stop','restart','status'])
p.add_argument('services',nargs='*',default=['api','worker','web'])
args=p.parse_args()
env_file=state/'environment.env'
node=os.environ.get('MEETING_NODE','node')
targets={
    'edge-web':['--env-file='+str(env_file),str(root/'apps/web/node_modules/next/dist/bin/next'),'start',str(root/'apps/web'),'-H','127.0.0.1','-p','4722'],
    'tunnel':[str(root/'infra/edge/forward.py')],
    'api':['--env-file='+str(env_file),str(root/'dist/apps/api/src/main.js')],
    'worker':['--env-file='+str(env_file),str(root/'dist/apps/worker/src/main.js')],
    'web':['--env-file='+str(env_file),str(root/'apps/web/node_modules/next/dist/bin/next'),'start',str(root/'apps/web'),'-H',os.environ.get('MEETING_WEB_HOST','127.0.0.1'),'-p','4721']
}
for name in args.services:
    if name not in targets: p.error('unknown service '+name)
    ref=state/(name+'.pid')
    pid=int(ref.read_text()) if ref.is_file() else None
    running=False
    if pid:
        cmd=subprocess.run(['ps','-p',str(pid),'-o','command='],capture_output=True,text=True).stdout.strip()
        # Next may replace its process title. Confirm ownership via the original working directory in that case.
        if cmd and (str(root) in cmd or 'dist/apps/'+name+'/src/main.js' in cmd or (name in ('web','edge-web') and 'next-server' in cmd)):
            cwd=subprocess.run(['lsof','-a','-p',str(pid),'-d','cwd','-Fn'],capture_output=True,text=True).stdout
            running=('n'+str(root)+'\n') in cwd or ('n'+str(root/'apps/web')+'\n') in cwd
    if args.action in ('stop','restart') and running:
        if name=='tunnel':os.killpg(pid,signal.SIGTERM)
        else:os.kill(pid,signal.SIGTERM)
        for i in range(80):
            if not subprocess.run(['ps','-p',str(pid)],capture_output=True).returncode:time.sleep(0.1)
            else:break
        else:sys.exit(name+' 仍在处理，请稍后重试')
        running=False
    if args.action in ('start','restart') and not running:
        with (state/(name+'.log')).open('ab') as log:
            env=os.environ.copy()
            if name=='edge-web':
                pointer=state/'web-dist'
                distribution=pointer.read_text().strip() if pointer.is_file() else '.next-meeting'
                if not re.fullmatch(r'\.next-meeting(?:-[a-z0-9-]+)?', distribution):
                    sys.exit('会议网页目录名无效')
                env.update(NODE_ENV='production',NEXT_PUBLIC_MEETING_BASE_PATH='/meeting-1206',MEETING_WEB_DIST=distribution,MEETING_WEB_TSCONFIG='tsconfig.meeting.json')
            proc=subprocess.Popen([sys.executable if name=='tunnel' else node,*targets[name]],cwd=root,env=env,stdin=subprocess.DEVNULL,stdout=log,stderr=log,start_new_session=True)
        ref.write_text(str(proc.pid));running=True
    print(name,'running' if running else 'stopped')
