"""Record byte hashes for locally built meeting artifacts. The signed binaries stay in controlled distribution."""
import argparse, importlib.util, json, re, subprocess
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('bundle_folder',type=Path);p.add_argument('--web-dist',default='.next-meeting');p.add_argument('--native-build',type=int,default=1);args=p.parse_args()
if not re.fullmatch(r'\.next-meeting(?:-[a-z0-9-]+)?',args.web_dist):p.error('需独立会议构建目录')
root=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('release',root/'tools/release/check_github.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
edge=root/'infra/edge/meeting-location.conf.in';web=root/'apps/web'/args.web_dist
files=sorted(f for f in args.bundle_folder.iterdir() if f.is_file() and f.suffix in ('.ipa','.apk','.zip'))
if not any(f.name.endswith('iPhone.ipa') for f in files) or not any(f.name.endswith('arm64.apk') for f in files):raise ValueError('缺少 Android 或 iPhone 实际安装包')
cat='releases/catalogs/meeting-2026-12-06.json'
data={'environment':'meeting','appVersion':'0.2.0','nativeBuild':args.native_build,'publicPath':'/meeting-1206','branch':'meeting/2026-12-06','catalog':cat,
  'webDistDir':args.web_dist,
  'nativeSourceCommit':subprocess.check_output(['git','log','-1','--format=%H','--','apps/mobile','packages/contracts/src/client.ts','packages/domain/src/recorder.ts'],cwd=root,text=True).strip(),
  'webSourceCommit':subprocess.check_output(['git','log','-1','--format=%H','--','apps/web','packages/contracts/src/client.ts','packages/domain/src/recorder.ts'],cwd=root,text=True).strip(),
  'catalogSha256':mod.file_digest(root/cat),'edgeTemplateSha256':mod.file_digest(edge),'webBuildId':(web/'BUILD_ID').read_text().strip(),
  'webTreeSha256':mod.meeting_web_digest(web),'nativeArtifacts':[{'name':f.name,'bytes':f.stat().st_size,'sha256':mod.file_digest(f)} for f in files]}
(root/'releases/meeting/2026-12-06.json').write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n')
