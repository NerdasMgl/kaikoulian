from pathlib import Path
import argparse, json, plistlib, os, subprocess, zipfile
root=Path.cwd()
parser=argparse.ArgumentParser(description="Package the signed 1.12.0 build 19 device app")
parser.add_argument("--app", required=True, type=Path, help="Signed Release-iphoneos/Kaikoulian.app")
parser.add_argument("--device-json", required=True, type=Path, help="Local devicectl details for the intended test iPhone")
args=parser.parse_args()
app=args.app
plist=plistlib.loads((app/'Info.plist').read_bytes())
assert (plist['CFBundleIdentifier'],plist['CFBundleShortVersionString'],plist['CFBundleVersion'])==('com.brason.kaikoulian','1.12.0','19')
subprocess.run(['codesign','--verify','--deep','--strict',str(app)],check=True)
profile=plistlib.loads(subprocess.check_output(['security','cms','-D','-i',str(app/'embedded.mobileprovision')],stderr=subprocess.DEVNULL))
device=json.loads(args.device_json.read_text())['result']['hardwareProperties']
assert device['productType']=='iPhone19,7' and device['udid'].lower() in [i.lower() for i in profile['ProvisionedDevices']]
ipa=root/'outputs/开口练-1.12.0-iPhone.ipa'; tmp=ipa.with_suffix('.packaging')
with zipfile.ZipFile(tmp,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
 for f in sorted(app.rglob('*')):
  assert not f.is_symlink()
  if f.is_file(): z.write(f,'Payload/Kaikoulian.app/'+str(f.relative_to(app)))
with zipfile.ZipFile(tmp) as z:
 assert z.testzip() is None
 for name in ['learner-feedback.js','learner-feedback.css','direct-review.js','learner-home.js','village-coaching.js','exam-room.js','catalog.js','index.html']:
  assert z.read('Payload/Kaikoulian.app/slipcase/'+name)==(root/'outputs/mobile-release/slipcase'/name).read_bytes()
os.replace(tmp,ipa)
print('Signed IPA matches release assets, provisioned for target iPhone, bytes',ipa.stat().st_size)
