#!/usr/bin/env bash
# Existing Shanghai members-v1 installation only. Keeps previous code and database in place.
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")/.."
test "$(id -u)" = 0
root=/opt/kkl-pilot
node="$root/node"
release="$root/concurrency-v1"
config=/etc/kkl-concurrency.env
units=/etc/systemd/system
name=99-concurrency.conf
services=(kkl-coach kkl-purge kkl-pilot)
test -s /var/lib/kkl-pilot/kkl.db
test -s "$units/kkl-pilot.service.d/95-members.conf"
test -s "$units/kkl-pilot.service.d/90-enable-ai.conf"

check_idle(){
 "$node" --no-warnings - "${1:-activate}" <<'JS'
const db=new (require('node:sqlite').DatabaseSync)('/var/lib/kkl-pilot/kkl.db',{readOnly:true});
const pending=db.prepare("SELECT 1 FROM ai_tasks WHERE status IN ('queued','transcribing','reviewing') LIMIT 1").get();
const hasRows=name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)
 &&db.prepare('SELECT 1 FROM '+name+' LIMIT 1').get();
const files=process.argv[2]==='rollback'&&(hasRows('audio_files')||hasRows('audio_pending'));
db.close();
if(pending){console.error('还有未完成的 AI 任务，请等队列清空再切换。');process.exit(1)}
if(files){console.error('旧版不支持独立录音文件，已阻止回退，请使用兼容的服务版本。');process.exit(1)}
JS
}
check_original(){
 test "$(systemctl show kkl-pilot.service -p WorkingDirectory --value)" = "$root/members-v1"
 for unit in "${services[@]}"; do test ! -e "$units/$unit.service.d/$name"; done
}
restore_units(){
 trap - ERR
 # Stop the writer and recheck. An upload may have committed after the
 # first preflight or while the new service was being health-checked.
 systemctl stop kkl-pilot.service
 if ! check_idle rollback; then
  systemctl start kkl-pilot.service
  return 1
 fi
 for unit in "${services[@]}"; do
  file="$units/$unit.service.d/$name"
  if test -f "$file" && grep -Fxq "WorkingDirectory=$release" "$file"; then
   mv "$file" "$release/disabled-$unit.conf"
  fi
 done
 systemctl daemon-reload
 systemctl restart kkl-coach.service kkl-pilot.service
 echo '已切回旧服务配置，未回写数据库。'
}
case ${1:-} in
stage)
 check_original
 test ! -e "$release"
 "$node" --test --test-concurrency=1 tests/*.test.cjs
 if test ! -e "$config"; then install -m 0600 deploy/concurrency.env.example "$config"; fi
 "$node" lib/config.cjs "$config"
 install -d -m 0755 "$release"
 cp -R server.cjs public lib data deploy tests package.json "$release/"
 chown -R root:root "$release"
 chmod -R a+rX,go-w "$release"
 echo '新版本已暂存，未重启服务。'
 ;;
activate)
 check_original
 test -f "$release/server.cjs"
 "$node" "$release/lib/config.cjs" "$config"
 check_idle
 for unit in kkl-pilot kkl-coach kkl-purge.timer; do systemctl is-active --quiet "$unit"; done
 # Stop HTTP before rechecking the queue so no new uploads race the switch.
 trap 'restore_units; exit 1' ERR
 systemctl stop kkl-pilot.service
 check_idle
 for unit in "${services[@]}"; do
  dir="$units/$unit.service.d"
  if ! test -d "$dir"; then install -d -m 0755 "$dir"; fi
  printf '[Service]\nWorkingDirectory=%s\nEnvironmentFile=%s\n' "$release" "$config" >"$dir/$name"
  chmod 0644 "$dir/$name"
 done
 systemctl daemon-reload
 systemctl restart kkl-coach.service
 systemctl start kkl-pilot.service
 host=$("$node" -e 'const {parseEnv}=require("node:util");console.log(new URL(parseEnv(require("node:fs").readFileSync("/etc/kkl-pilot.env","utf8")).KKL_ORIGIN).host)')
 curl -fsS --retry 8 --retry-delay 1 --retry-connrefused --max-time 5 -H "Host: $host" http://127.0.0.1:4298/api/health >/dev/null
 for unit in "${services[@]}"; do test "$(systemctl show "$unit.service" -p WorkingDirectory --value)" = "$release"; done
 systemctl is-active --quiet kkl-coach.service
 trap - ERR
 echo '已切换。请核对管理员工作概览及测试账号交卷结果。'
 ;;
rollback)
 test -f "$units/kkl-pilot.service.d/$name"
 check_idle rollback
 restore_units
 ;;
*) echo '用法：upgrade-concurrency.sh stage | activate | rollback' >&2;exit 2;;
esac
