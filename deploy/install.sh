#!/usr/bin/env bash
# Usage: sudo ./deploy/install.sh https://name.example /absolute/path/to/node
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo '请通过 sudo 启动'; exit 1; }
ORIGIN=${1:?请提供已核实的 HTTPS 根地址，不带最后的斜杠}
NODE=${2:-$(command -v node || true)}
[[ "$ORIGIN" =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?$ ]] || exit 1
[[ "$NODE" = /* && -x "$NODE" && "$NODE" != *" "* ]] || { echo '请指定有执行权限的 Node 22.22 或以上的路径'; exit 1; }
"$NODE" -e 'let u=new URL(process.argv[1]),[major,minor]=process.versions.node.split(".").map(Number);if(u.origin!==process.argv[1]||major<22||(major===22&&minor<22))process.exit(1);require("node:sqlite")' "$ORIGIN"
"$NODE" --test tests/*.test.cjs
if test -e /etc/kkl-pilot.env || test -e /etc/kkl-concurrency.env || test -d /var/lib/kkl-pilot || test -d /opt/kkl-pilot; then
 echo '该试用服务已存在。未修改账号、数据或当前批次。'; exit 1
fi
"$NODE" -e 'const p=require("node:net").createServer().listen(4298,"127.0.0.1",()=>p.close())'
if ! id kklpilot >/dev/null 2>&1; then useradd --system --no-create-home --shell /usr/sbin/nologin kklpilot; fi
install -d -m 0755 /opt/kkl-pilot
install -d -m 0700 -o kklpilot -g "$(id -gn kklpilot)" /var/lib/kkl-pilot
cp -R server.cjs lib public data /opt/kkl-pilot/
chmod -R a+rX,go-w /opt/kkl-pilot/
install -m 0755 "$NODE" /opt/kkl-pilot/node
cat >/etc/kkl-pilot.env <<ENV
KKL_ORIGIN=$ORIGIN
KKL_PATH=/kkl-pilot
KKL_OPERATOR=Brason
KKL_CONTACT=3114762709@qq.com
KKL_ADMIN=$(openssl rand -hex 20)
KKL_DATA=/var/lib/kkl-pilot
KKL_PROXY=1
PORT=4298
ENV
chmod 600 /etc/kkl-pilot.env
# Use self-contained paths on fresh installations. Existing hosts keep their own paths.
sed -E 's/^# (ASR_PYTHON|ASR_MODEL_DIR|DEEPSEEK_KEY_FILE)=/\1=/' deploy/concurrency.env.example >/etc/kkl-concurrency.env
chmod 600 /etc/kkl-concurrency.env
for file in kkl-pilot.service kkl-purge.service kkl-purge.timer; do
 install -m 0644 "deploy/$file" "/etc/systemd/system/$file"
done
systemctl daemon-reload
systemctl enable --now kkl-purge.timer
systemctl enable --now kkl-pilot.service
curl --retry 5 --retry-connrefused --retry-delay 1 -fsS -H "Host: ${ORIGIN#https://}" http://127.0.0.1:4298/api/health
printf '\n内网健康检查完成。请按 deploy/README.md 配置独立 HTTPS 入口。管理员码仅由服务器所有者读取。\n'
