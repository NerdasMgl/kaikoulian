#!/usr/bin/env bash
# Staged upgrade of the already-installed Shanghai pilot. Run prepare, probe, activate in order.
set -euo pipefail
cd "$(dirname "$0")/.."
release=/opt/kkl-pilot/ai-v1
node=/opt/kkl-pilot/node
user=kklpilot
drop=/etc/systemd/system/kkl-pilot.service.d
purge=/etc/systemd/system/kkl-purge.service.d
test "$(id -u)" = 0
case "${1:-}" in
prepare)
 test ! -e "$release"
 test ! -e /etc/systemd/system/kkl-coach.service
 test ! -e "$drop/90-enable-ai.conf"
 test ! -e "$purge/90-release.conf"
 test -s /run/kkl-phone-try-1126-model/deepseek.key
 test -s /opt/kaikoulian-desk/current/models/model.int8.onnx
 test -r /var/lib/kkl-pilot/kkl.db
 systemctl is-active --quiet kkl-pilot
 install -d -m 0755 "$release"
 cp -R server.cjs public lib deploy tests data "$release/"
 chown -R root:root "$release"
 chmod -R a+rX,go-w "$release"
 sed "s|^WorkingDirectory=.*|WorkingDirectory=$release|" deploy/kkl-coach.service > /etc/systemd/system/kkl-coach.service
 chmod 0644 /etc/systemd/system/kkl-coach.service
 systemctl daemon-reload
 systemctl start kkl-coach.service
 systemctl is-active kkl-coach.service
 ;;
probe)
 cd "$release"
 systemctl is-active --quiet kkl-coach
 runuser -u "$user" -- "$node" --no-warnings deploy/probe-ai.cjs
 echo 'Probe passed' > "$release/.verified"
 ;;
activate)
 test -f "$release/.verified"
 systemctl is-active --quiet kkl-coach
 test ! -e "$drop/90-enable-ai.conf"
 test ! -e "$purge/90-release.conf"
 install -d -m 0755 "$drop" "$purge"
 rollback() {
  mv "$drop/90-enable-ai.conf" "$release/disabled-ai.conf"
  mv "$purge/90-release.conf" "$release/disabled-purge.conf"
  systemctl daemon-reload
  systemctl restart kkl-pilot.service
 }
 printf '[Unit]\nAfter=kkl-coach.service\nWants=kkl-coach.service\n[Service]\nWorkingDirectory=%s\nEnvironment=KKL_AI=1\n' "$release" > "$drop/90-enable-ai.conf"
 printf '[Service]\nWorkingDirectory=%s\n' "$release" > "$purge/90-release.conf"
 trap rollback ERR
 systemctl daemon-reload
 systemctl restart kkl-pilot.service
 curl -sSf --retry 8 --retry-delay 1 --retry-connrefused -H 'Host: 106.15.138.54' http://127.0.0.1:4298/api/health > /dev/null
 "$node" --no-warnings "$release/deploy/verify-live.cjs" --check-ai
 trap - ERR
 systemctl is-active kkl-pilot kkl-coach kkl-purge.timer
 ;;
*) echo 'prepare | probe | activate';exit 2;;
esac
