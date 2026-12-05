set -eu
unit=kkl-phone-try-1126.service
override=/etc/systemd/system/$unit.d/95-learner-build19.conf
svcroot=/opt/kkl-phone-try-1126/releases/learner-20261204-19/work/review-desk
address=http://127.0.0.1:45536/kaikoulian-try-1126
curl -fsS "$address/api/app/catalog" -o /dev/null
sudo /opt/kaikoulian-desk/current/venv/bin/python - <<'PY'
import sqlite3, time
db=sqlite3.connect('file:/var/lib/kkl-phone-try-1126/desk.sqlite3?mode=ro',uri=True)
count=db.execute('select count(*) from app_attempts where review_claim is not null and claim_time>?',(time.time()-900,)).fetchone()[0]
if count: raise SystemExit('Current reviews are still running. Retry after completion.')
PY
printf '[Service]\nWorkingDirectory=%s\n' "$svcroot" | sudo tee "$override" >/dev/null
sudo systemctl daemon-reload
healthy=false
if sudo systemctl restart "$unit"; then
 for i in $(seq 1 20); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$address/learn/" || :)
  if [ "$code" = 401 ] && curl -fsS "$address/api/app/catalog" -o /dev/null; then healthy=true;break;fi
  sleep 1
 done
fi
if "$healthy"; then systemctl is-active "$unit"; else
 sudo rm -f "$override";sudo systemctl daemon-reload;sudo systemctl restart "$unit";echo 'Restored previous service release';exit 1
fi
