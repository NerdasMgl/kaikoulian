#!/usr/bin/env bash
# Only for the confirmed SSL server using the existing Cosmos nginx systemd service.
set -euo pipefail
cd "$(dirname "$0")"
test "$(id -u)" = 0
conf=/etc/cosmos-nginx/nginx.conf
test -f "$conf"
test ! -L "$conf"
systemctl is-active --quiet cosmos-nginx.service
systemctl is-active --quiet kkl-pilot.service
if test -e /etc/cosmos-nginx/kkl-pilot-location.conf || grep -q kkl-pilot "$conf"; then
 echo '试用路径已存在，未重复写入'; exit 1
fi
check() { /usr/sbin/nginx -t -p /var/lib/cosmos-nginx/ -e /var/log/cosmos-nginx/error.log -c "$conf"; }
check
backup=$(mktemp /etc/cosmos-nginx/nginx.saved-kkl.XXXXXX)
cp -p "$conf" "$backup"
install -m 0644 location-kkl-pilot.conf /etc/cosmos-nginx/kkl-pilot-location.conf
restore_previous_nginx() {
 cp -p "$backup" "$conf"
 check && /usr/sbin/nginx -p /var/lib/cosmos-nginx/ -e /var/log/cosmos-nginx/error.log -c "$conf" -s reload
}
trap restore_previous_nginx ERR
python3 - "$conf" <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1])
a=p.read_text()
line='include /etc/cosmos-nginx/kkl-phone-try-1126-location.conf;'
assert a.count(line)==1
p.write_text(a.replace(line,line+'\n        include /etc/cosmos-nginx/kkl-pilot-location.conf;'))
PY
check
/usr/sbin/nginx -p /var/lib/cosmos-nginx/ -e /var/log/cosmos-nginx/error.log -c "$conf" -s reload
sleep 1
curl --silent --show-error --fail --retry 5 --retry-delay 1 --resolve 106.15.138.54:443:127.0.0.1 https://106.15.138.54/kkl-pilot/api/health | python3 -c 'import json,sys; assert json.load(sys.stdin).get("app")=="kaikoulian"'
trap - ERR
echo 'HTTPS route ready. nginx rollback copy:' "$backup"
