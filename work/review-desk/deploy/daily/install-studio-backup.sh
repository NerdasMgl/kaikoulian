#!/bin/sh
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
install -d -m 0700 /var/lib/kkl-studio-daily-backup
install -d -m 0755 /usr/local/lib/kkl-studio-daily-backup
install -m 0644 "$here/studio_snapshot.py" /usr/local/lib/kkl-studio-daily-backup/
install -m 0644 "$here/kkl-studio-daily-backup.service" "$here/kkl-studio-daily-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now kkl-studio-daily-backup.timer
systemctl start kkl-studio-daily-backup.service
systemctl is-active kkl-studio-daily-backup.timer
