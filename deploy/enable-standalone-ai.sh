#!/usr/bin/env bash
# Fresh systemd installation only. Argument is a path to a private file, never the key itself.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
source_key=${1:?请提供已在本机保管的 DeepSeek 密钥文件绝对路径}
base=/opt/kkl-pilot
config=/etc/kkl-concurrency.env
unit=/etc/systemd/system/kkl-coach.service
drop=/etc/systemd/system/kkl-pilot.service.d/90-standalone-ai.conf
test "$(id -u)" = 0
test -s "$source_key" && [[ "$source_key" = /* ]] || exit 1
test -s "$config"
test "$(systemctl show -p WorkingDirectory --value kkl-pilot)" = "$base"
systemctl is-active --quiet kkl-pilot.service
if test -e "$unit" || test -e "$drop" || test -e /etc/kkl-coach || systemctl cat kkl-coach.service >/dev/null 2>&1; then
 echo "已有点评配置或服务，未覆盖。请使用升级流程。" >&2; exit 1
fi
cmp -s lib/recognition.cjs "$base/lib/recognition.cjs"
cmp -s lib/coach-service.cjs "$base/lib/coach-service.cjs"
# Pass only non-secret model settings to the unprivileged test process.
model_env=$("$base/node" -e '
 const c=require("./lib/config.cjs").readConfigFile(process.argv[1]);
 if(c.DEEPSEEK_KEY_FILE!=="/etc/kkl-coach/deepseek.key"||c.KKL_COACH_SOCKET!=="/run/kkl-coach/review.sock")throw Error("请使用独立安装的密钥与套接字路径")
 console.log(c.ASR_PYTHON);console.log(c.ASR_MODEL_DIR);console.log(c.ASR_TIMEOUT_SECONDS)
' "$config")
mapfile -t model <<< "$model_env"
# Resolve ../lib from the same release as the running service.
install -d -m 0755 "$base/deploy"
install -m 0644 deploy/check-asr.cjs "$base/deploy/check-asr.cjs"
runuser -u kklpilot -- env ASR_PYTHON="${model[0]}" ASR_MODEL_DIR="${model[1]}" ASR_TIMEOUT_SECONDS="${model[2]}" \
 "$base/node" "$base/deploy/check-asr.cjs"
if id kklcoach >/dev/null 2>&1; then
 echo '专用账号 kklcoach 已存在，请检查已有安装。' >&2; exit 1
fi
useradd --system --no-create-home --shell /usr/sbin/nologin kklcoach
install -d -o root -g root -m 0711 /etc/kkl-coach
install -o kklcoach -m 0400 "$source_key" /etc/kkl-coach/deepseek.key
sed -e 's/^User=.*/User=kklcoach/' -e 's/^After=.*/After=network.target/' deploy/kkl-coach.service > "$unit"
chmod 0644 "$unit"
systemctl daemon-reload
systemctl enable --now kkl-coach
for i in {1..30}; do test -S /run/kkl-coach/review.sock && break; sleep 1; done
test -S /run/kkl-coach/review.sock
install -d -m 0755 "$(dirname "$drop")"
printf '[Unit]\nAfter=kkl-coach.service\nWants=kkl-coach.service\n[Service]\nEnvironment=KKL_AI=1\n' >"$drop"
chmod 0644 "$drop"
systemctl daemon-reload
systemctl restart kkl-pilot
systemctl is-active kkl-pilot kkl-coach
echo '独立 AI 服务已启动。请从管理员运行状态和测试账号确认识别、点评。'
