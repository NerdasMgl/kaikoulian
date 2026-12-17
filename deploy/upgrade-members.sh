#!/usr/bin/env bash
# Upgrade only the web app. The same SQLite database and local coaching worker remain in use.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(id -u)" = 0
node=/opt/kkl-pilot/node
release=/opt/kkl-pilot/members-v1
units=/etc/systemd/system
main="$units/kkl-pilot.service.d/95-members.conf"
purge="$units/kkl-purge.service.d/95-members.conf"
test ! -e "$main" && test ! -e "$purge" || exit 1
test ! -e "$release"
test -s /var/lib/kkl-pilot/kkl.db
test -s "$units/kkl-pilot.service.d/90-enable-ai.conf"
test -s "$units/kkl-purge.service.d/90-release.conf"
for unit in kkl-pilot kkl-coach kkl-purge.timer;do systemctl is-active --quiet "$unit";done
"$node" --no-warnings - <<'JS'
const db=new (require('node:sqlite').DatabaseSync)('/var/lib/kkl-pilot/kkl.db',{readOnly:true});
const busy=db.prepare("SELECT count(*) AS n FROM ai_tasks WHERE status IN ('queued','transcribing','reviewing')").get().n;
db.close();
if(busy){console.error('AI in progress. Retry when idle.');process.exit(1)}
JS
install -d -m 0755 "$release"
cp -R server.cjs public lib deploy tests data package.json "$release/"
chown -R root:root "$release"
chmod -R a+rX,go-w "$release"
rollback(){
 trap - ERR
 [ ! -e "$main" ] || mv "$main" "$release/disabled-main.conf"
 [ ! -e "$purge" ] || mv "$purge" "$release/disabled-purge.conf"
 systemctl daemon-reload
 systemctl restart kkl-pilot.service
 echo "Rolled back web service" >&2
 exit 1
}
trap rollback ERR
for file in "$main" "$purge";do
 printf '[Service]\nWorkingDirectory=%s\n' "$release" > "$file"
 chmod 0644 "$file"
done
systemctl daemon-reload
systemctl restart kkl-pilot.service
curl -sSf --retry 8 --retry-delay 1 --retry-connrefused -H 'Host: 106.15.138.54' http://127.0.0.1:4298/api/health > /dev/null
"$node" --no-warnings "$release/deploy/verify-live.cjs" --check-ai --check-members
for name in common.js studio.js student.js privacy.html;do
 curl -fsS --connect-to 106.15.138.54:443:127.0.0.1:443 "https://106.15.138.54/kkl-pilot/$name" | cmp -s - "$release/public/$name"
done
for unit in kkl-pilot kkl-coach kkl-purge.timer;do systemctl is-active "$unit";done
trap - ERR
echo 'Members live. Web assets and HTTPS verified.'
