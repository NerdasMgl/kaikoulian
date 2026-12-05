#!/bin/bash
set -euo pipefail
umask 077
if [[ "$(scutil --get LocalHostName)" != BrasondeMac-mini ]]; then
    echo '请在「Brason的Mac mini」上打开此安装程序。'
    exit 1
fi
here=$(cd "$(dirname "$0")" && pwd)
conf="$HOME/Library/Application Support/Kaikoulian/每日备份连接"
logs="$HOME/Library/Logs/Kaikoulian"
label=cn.kaikoulian.review-backup
agents="$HOME/Library/LaunchAgents"
mkdir -p "$conf" "$agents" "$logs"
chmod 700 "$conf"
if [[ ! -f "$conf/receiver_key" ]]; then
    /usr/bin/ssh-keygen -q -t ed25519 -N '' -f "$conf/receiver_key" -C "Kaikoulian-Mac-mini-backup"
fi
for name in known_hosts pull.sh; do
    /usr/bin/install -m 600 "$here/$name" "$conf/$name"
done
plist="$agents/$label.plist"
stage=$(mktemp -d "$conf/.install.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
p="$stage/task.plist"
/usr/bin/plutil -create xml1 "$p"
/usr/bin/plutil -insert Label -string "$label" "$p"
/usr/bin/plutil -insert ProgramArguments -array "$p"
/usr/bin/plutil -insert ProgramArguments.0 -string /bin/bash "$p"
/usr/bin/plutil -insert ProgramArguments.1 -string "$conf/pull.sh" "$p"
/usr/bin/plutil -insert StartInterval -integer 900 "$p"
/usr/bin/plutil -insert RunAtLoad -bool YES "$p"
/usr/bin/plutil -insert StandardOutPath -string "$logs/review-backup.log" "$p"
/usr/bin/plutil -insert StandardErrorPath -string "$logs/review-backup-errors.log" "$p"
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
/usr/bin/install -m 600 "$p" "$plist"
launchctl bootstrap "gui/$(id -u)" "$plist"
if /bin/bash "$conf/pull.sh" --check-connection 2>/dev/null; then
    launchctl kickstart "gui/$(id -u)/$label"
elif /usr/bin/curl --silent --show-error --fail --connect-timeout 5 --max-time 12 --noproxy '*' --cacert "$here/pairing-cert.pem" \
    --data-binary "@$conf/receiver_key.pub" "$(cat "$here/pairing-url")" > /dev/null; then
    echo '已发送本机备份公钥，正在连接服务器。'
    for attempt in 1 2 3 4 5; do
        if /bin/bash "$conf/pull.sh" --check-connection 2>/dev/null; then
            launchctl kickstart "gui/$(id -u)/$label"
            break
        fi
        sleep 2
    done
else
    echo '配对连接暂时不可用，请把下面显示的「备份公钥.pub」隔空投送到 MacBook Air。'
    /bin/cp "$conf/receiver_key.pub" "$here/备份公钥.pub"
    /usr/bin/open -R "$here/备份公钥.pub"
fi
echo '每日备份接收程序已安装。首次接收和校验完成后，会在下面的文件夹里出现当天日期。'
mkdir -p "$HOME/开口练工作台备份"
/usr/bin/open "$HOME/开口练工作台备份"
