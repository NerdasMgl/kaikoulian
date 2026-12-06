#!/usr/bin/env bash
set -euo pipefail

root=/var/lib/kaikoulian-meeting-cloud
account="$(stat -c %U "$root")"
[[ "$account" != root && "$account" =~ ^[a-z_][a-z0-9_-]*$ ]]
test -f "$root/private/application.env"
test -f "$root/current/dist/apps/api/src/main.js"
test -x "$root/asr/bin/python"

unit() {
  local service=$1 label=$2 start=$3 soft=$4 maximum=$5
  {
    cat <<UNIT
[Unit]
Description=Kaikoulian meeting $label
After=network-online.target docker.service
Wants=network-online.target
Requires=docker.service

[Service]
User=$account
WorkingDirectory=$root/current
ExecStart=$start
Restart=on-failure
RestartSec=3
TimeoutStopSec=175
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
MemoryHigh=$soft
MemoryMax=$maximum
CPUWeight=65
TasksMax=100

[Install]
WantedBy=multi-user.target
UNIT
  } | sudo tee "/etc/systemd/system/kkl-meeting-cloud-$service.service" >/dev/null
}
node=/usr/bin/node
env="$root/private/application.env"
unit api API "$node --env-file=$env dist/apps/api/src/main.js" 190M 390M
unit worker worker "$node --env-file=$env dist/apps/worker/src/main.js" 600M 1050M
unit web website "$node --env-file=$env apps/web/node_modules/next/dist/bin/next start apps/web -H 127.0.0.1 -p 4722" 180M 350M
swap="$root/meeting.swap"
test -f "$swap"
swap_unit="$(systemd-escape --path --suffix=swap "$swap")"
cat <<UNIT | sudo tee "/etc/systemd/system/$swap_unit" >/dev/null
[Unit]
Description=Kaikoulian meeting disk-backed swap

[Swap]
What=$swap

[Install]
WantedBy=swap.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable "$swap_unit"
