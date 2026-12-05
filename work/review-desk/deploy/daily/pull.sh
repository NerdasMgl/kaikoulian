#!/bin/bash
# This receiver uses only tools included with macOS.
set -euo pipefail
umask 077
export LC_ALL=C
config="$HOME/Library/Application Support/Kaikoulian/每日备份连接"
archive="$HOME/开口练工作台备份"
mkdir -p "$archive/.audio" "$config"
chmod 700 "$archive" "$config" "$archive/.audio"
work=$(mktemp -d "$archive/.receive.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
remote() {
    printf '%s\n' "$1" | /usr/bin/ssh -F /dev/null -T -o BatchMode=yes -o IdentitiesOnly=yes \
        -o PreferredAuthentications=publickey -o StrictHostKeyChecking=yes -o ConnectTimeout=12 \
        -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o UpdateHostKeys=no \
        -o IdentityAgent=none -o GlobalKnownHostsFile=/dev/null \
        -o "UserKnownHostsFile=\"$config/known_hosts\"" -i "$config/receiver_key" admin@106.15.138.54
}
if [[ "${1:-}" == --check-connection ]]; then
    remote list >/dev/null
    exit
fi
hash() { /usr/bin/shasum -a 256 < "$1" | /usr/bin/awk '{print $1}'; }
remote list > "$work/dates"
while IFS= read -r day <&3; do
    [[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || exit 1
    destination="$archive/$day"
    if [[ -f "$destination/.ack" && -s "$destination/desk.sqlite3" && -f "$destination/manifest" ]]; then continue; fi
    stage="$work/$day"
    if [[ ! -d "$destination" ]]; then
        mkdir -p "$stage/media"
        remote "manifest $day" > "$stage/manifest"
        while read -r checksum member extra <&4; do
            [[ "$checksum" =~ ^[a-f0-9]{64}$ && -z "$extra" ]] || exit 1
            if [[ "$member" == desk.sqlite3 ]]; then
                remote "file $day $member" > "$stage/desk.sqlite3"
            else
                [[ "$member" =~ ^media/([a-f0-9]{64})\.(m4a|wav|mp3|aac|ogg|webm|flac)$ && "${BASH_REMATCH[1]}" == "$checksum" ]] || exit 1
                object="$archive/.audio/${member#media/}"
                if [[ ! -f "$object" ]]; then
                    remote "file $day $member" > "$work/audio"
                    [[ "$(hash "$work/audio")" == "$checksum" ]] || exit 1
                    /bin/mv "$work/audio" "$object"
                fi
                /bin/ln "$object" "$stage/$member"
            fi
        done 4< "$stage/manifest"
    else
        stage="$destination"
    fi
    ( cd "$stage" && /usr/bin/shasum -a 256 -c manifest > /dev/null )
    [[ "$(/usr/bin/sqlite3 -readonly "$stage/desk.sqlite3" 'PRAGMA integrity_check; PRAGMA foreign_key_check;')" == ok ]] || exit 1
    : > "$work/references"
    for t in answers reviews original_reviews review_drafts app_attempts editorial_trials editorial_opinions editorial_simulations; do
        if [[ "$(/usr/bin/sqlite3 -readonly "$stage/desk.sqlite3" "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='$t'")" == 1 ]]; then
            /usr/bin/sqlite3 -readonly "$stage/desk.sqlite3" "SELECT 'media/' || audio FROM $t WHERE audio IS NOT NULL AND audio <> ''" >> "$work/references"
        fi
    done
    /usr/bin/sort -u "$work/references" > "$work/expected"
    /usr/bin/awk '$2 ~ /^media\// {print $2}' "$stage/manifest" | /usr/bin/sort > "$work/actual"
    /usr/bin/cmp -s "$work/expected" "$work/actual" || exit 1
    if [[ "$stage" != "$destination" ]]; then /bin/mv "$stage" "$destination"; fi
    /bin/sync
    [[ "$(remote "ack $day $(hash "$destination/manifest")")" == OK ]] || exit 1
    /bin/date '+%F %T %z' > "$destination/.ack"
    printf '已接收并校验 %s\n' "$day"
done 3< "$work/dates"
