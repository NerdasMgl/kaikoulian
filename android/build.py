"""Build and sign the privately distributed Android practice app with the Android SDK."""
from pathlib import Path
import os
import secrets
import shutil
import subprocess
import tempfile
import zipfile

ROOT=Path(__file__).resolve().parents[1]
ANDROID=ROOT/'android'
SDK=Path(os.environ.get('ANDROID_HOME','/opt/homebrew/share/android-commandlinetools'))
TOOLS=SDK/'build-tools/34.0.0'
PLATFORM=SDK/'platforms/android-34/android.jar'
JAVA=Path(os.environ.get('KKL_JAVA_HOME','/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home'))
SIGNING=Path.home()/'Library/Application Support/Kaikoulian/android-signing'
SIGNING.mkdir(parents=True,exist_ok=True,mode=0o700)
passfile=SIGNING/'release-password'
keystore=SIGNING/'release.p12'
if not passfile.is_file():
    if keystore.exists(): raise SystemExit('现有发布签名的密码缺失。')
    with open(passfile,'x',opener=lambda path,flags:os.open(path,flags,0o600)) as f: f.write(secrets.token_urlsafe(40))
env={**os.environ,'JAVA_HOME':str(JAVA),'PATH':str(JAVA/'bin')+':'+os.environ['PATH'],'KKL_KEY_PASSWORD':passfile.read_text()}
def run(*args): subprocess.run(list(map(str,args)),env=env,check=True)
if not keystore.exists():
    old=os.umask(0o077)
    try:
        run(JAVA/'bin/keytool','-genkeypair','-keystore',keystore,'-storetype','PKCS12','-storepass:env','KKL_KEY_PASSWORD',
            '-alias','kaikoulian','-keyalg','RSA','-keysize','3072','-sigalg','SHA256withRSA','-validity','10000','-dname','CN=Kaikoulian Android')
    finally: os.umask(old)
output=ROOT/'outputs/开口练-1.12.0-安卓.apk'
with tempfile.TemporaryDirectory(prefix='kkl-android-') as temp:
    d=Path(temp); assets=d/'assets'; classes=d/'classes'; classes.mkdir(); assets.mkdir()
    shutil.copytree(ROOT/'outputs/mobile-release/slipcase',assets/'slipcase')
    shutil.copyfile(ROOT/'outputs/mobile-release/test-build.json',assets/'test-build.json')
    shutil.copyfile(ANDROID/'runtime.js',assets/'android-runtime.js')
    res=d/'res/drawable-nodpi';res.mkdir(parents=True)
    run('sips','-Z',192,ROOT/'ios/Kaikoulian/Assets.xcassets/AppIcon.appiconset/AppIcon.png','--out',res/'launcher.png')
    run(TOOLS/'aapt2','compile','--dir',d/'res','-o',d/'resources.zip')
    run(TOOLS/'aapt2','link','-I',PLATFORM,'--manifest',ANDROID/'AndroidManifest.xml','-A',assets,'-o',d/'unsigned.apk',d/'resources.zip')
    run(JAVA/'bin/javac','--release','8','-encoding','UTF-8','-classpath',PLATFORM,'-d',classes,*sorted((ANDROID/'src').rglob('*.java')))
    run(JAVA/'bin/jar','cf',d/'classes.jar','-C',classes,'.')
    run(TOOLS/'d8','--release','--min-api','26','--lib',PLATFORM,'--output',d/'dex.zip',d/'classes.jar')
    with zipfile.ZipFile(d/'dex.zip') as packed, zipfile.ZipFile(d/'unsigned.apk','a') as apk:
        apk.writestr('classes.dex',packed.read('classes.dex'))
    run(TOOLS/'zipalign','-f','4',d/'unsigned.apk',d/'aligned.apk')
    run(TOOLS/'apksigner','sign','--ks',keystore,'--ks-key-alias','kaikoulian','--ks-pass','env:KKL_KEY_PASSWORD',
        '--v4-signing-enabled','false','--out',d/'signed.apk',d/'aligned.apk')
    run(TOOLS/'apksigner','verify','--verbose',d/'signed.apk')
    shutil.copyfile(d/'signed.apk',output)
