"""Record byte hashes for locally built meeting artifacts. The signed binaries stay in controlled distribution."""
import argparse, importlib.util, json
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('bundle_folder',type=Path);args=p.parse_args()
root=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('release',root/'tools/release/check_github.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
edge=root/'infra/edge/meeting-location.conf.in';web=root/'apps/web/.next-meeting'
files=sorted(f for f in args.bundle_folder.iterdir() if f.is_file() and f.suffix in ('.ipa','.apk','.zip'))
if not any(f.name.endswith('iPhone.ipa') for f in files) or not any(f.name.endswith('arm64.apk') for f in files):raise ValueError('缺少 Android 或 iPhone 实际安装包')
cat='releases/catalogs/meeting-2026-12-06.json'
data={'environment':'meeting','appVersion':'0.2.0','nativeBuild':1,'publicPath':'/meeting-1206','branch':'meeting/2026-12-06','catalog':cat,
  'catalogSha256':mod.file_digest(root/cat),'edgeTemplateSha256':mod.file_digest(edge),'webBuildId':(web/'BUILD_ID').read_text().strip(),
  'webTreeSha256':mod.meeting_web_digest(web),'nativeArtifacts':[{'name':f.name,'bytes':f.stat().st_size,'sha256':mod.file_digest(f)} for f in files]}
(root/'releases/meeting/2026-12-06.json').write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n')
