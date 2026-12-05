#!/bin/bash
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
archive=/var/lib/kaikoulian-desk-backup
install -d -m 711 "$archive"
install -d -m 700 "$archive/days" "$archive/receipts"
install -d -m 755 /usr/local/lib/kaikoulian-backup
install -m 644 "$here/daily.py" /usr/local/lib/kaikoulian-backup/daily.py
install -m 644 "$here/kaikoulian-backup.service" "$here/kaikoulian-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now kaikoulian-backup.timer
systemctl start kaikoulian-backup.service
systemctl is-active kaikoulian-backup.timer
systemctl list-timers --all --no-pager kaikoulian-backup.timer
cat "$archive/status.json"
