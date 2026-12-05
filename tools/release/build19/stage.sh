set -eu
release="${KKL_RELEASE_DIR:-$HOME/Library/Application Support/Kaikoulian/release-1.12.0}"
host=${KKL_SSH_HOST:?Set the staging SSH alias}
python3 tools/release/check_github.py --version 1.12.0 --build 19 --web-dir "$release/learner-site"
set -- review-desk/server.py review-desk/notebook_routes.py review-desk/app_api.py \
    review-desk/learner_queue.py review-desk/direct_review.py review-desk/learner_web.py \
    review-desk/static/learner-web.js review-notebook/mobile_report.py review-notebook/notebook_model.py
for source in "$@"; do
    git ls-files --error-unmatch -- "work/$source" > /dev/null
done
COPYFILE_DISABLE=1 tar -C work -cf - "$@" | ssh "$host" 'tar -xf - -C "$HOME/kkl-mobile19-stage"'
COPYFILE_DISABLE=1 tar -C "$release" -cf - learner-site | ssh "$host" 'tar -xf - -C "$HOME/kkl-mobile19-stage"'
ssh "$host" 'sudo /opt/kaikoulian-desk/current/venv/bin/python - "$HOME/kkl-mobile19-stage"' <<'PY'
import pathlib, shutil, os, sys
releases=pathlib.Path('/opt/kkl-phone-try-1126/releases')
src=pathlib.Path(sys.argv[1])
dst=releases/'learner-20261204-19'
if not dst.exists():
 shutil.copytree(releases/'notebook-20261130-17',dst,symlinks=True)
for folder in ('review-desk','review-notebook','learner-site'):
 for f in (src/folder).rglob('*'):
  if not f.is_file(): continue
  assert not f.is_symlink()
  if f.suffix=='.py': compile(f.read_bytes(),str(f),'exec')
  target=dst/'work'/f.relative_to(src)
  target.parent.mkdir(exist_ok=True,parents=True)
  tmp=str(target)+'.incoming'
  shutil.copyfile(f,tmp); os.chmod(tmp,0o644); os.replace(tmp,target)
print('Staged release 19')
PY
