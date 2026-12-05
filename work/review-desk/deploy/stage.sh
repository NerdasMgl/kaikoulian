#!/usr/bin/env bash
# Run from a verified, extracted release on a Linux host.
set -euo pipefail
umask 022
if [[ "$(id -u)" != 0 || "$(uname -s)" != Linux ]]; then
    echo "请在目标 Linux 服务器上用 root 运行。" >&2
    exit 1
fi

bundle=$(cd "$(dirname "$0")/.." && pwd)
cd "$bundle"
sha256sum --quiet --check SHA256SUMS
desk_python=${DESK_PYTHON:-python3.12}
"$desk_python" -c 'import sys; assert sys.version_info[:2] == (3, 12), "请指定 Python 3.12"'
release_id=$(sha256sum SHA256SUMS | cut -c1-20)
release=/opt/kaikoulian-desk/releases/$release_id
active=/opt/kaikoulian-desk/current
if [[ -e "$release/.ready" ]]; then
    (cd "$release" && sha256sum --quiet --check SHA256SUMS)
    echo "版本已就绪：$release"
    exit 0
fi
if [[ -e "$active" && "$(readlink -f "$active")" == "$release" ]]; then
    echo "目标目录正在提供服务。请检查当前版本后使用新版本目录。" >&2
    exit 1
fi

getent group kaikoulian-desk >/dev/null || groupadd --system kaikoulian-desk
id kaikoulian-desk >/dev/null 2>&1 || useradd --system --gid kaikoulian-desk \
    --no-create-home --home-dir /var/lib/kaikoulian-desk --shell "$(command -v nologin)" kaikoulian-desk
install -d -m 0755 "$release"
cp -R work models deploy SHA256SUMS "$release/"
cd "$release"
sha256sum --quiet --check SHA256SUMS
"$desk_python" -m venv "$release/venv"
venv_python="$release/venv/bin/python"
"$venv_python" -m pip install -r work/review-desk/requirements.txt
"$venv_python" -m pip check
(
    cd work/review-desk
    env -u REVIEW_BASE_URL -u REVIEW_OSS_BUCKET -u REVIEW_OSS_PREFIX -u REVIEW_OSS_REGION \
        "$venv_python" -m unittest discover -s tests -q
)
# Exercise the actual interpreter, FFmpeg and both models as the service user.
systemd-run --quiet --wait --pipe --collect -p User=kaikoulian-desk \
    -p ProtectHome=yes -p ProtectSystem=strict -p PrivateTmp=yes -p NoNewPrivileges=yes \
    --setenv="SLIPCASE_ASR_MODELS=$release/models" --setenv="PYTHONPATH=$release/work/slipcase/coaching" \
    "$venv_python" -B - <<'PY'
import io
import wave
from transcribe import Transcriber

audio = io.BytesIO()
with wave.open(audio, "wb") as sample:
    sample.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
    sample.writeframes(bytes(32000))
result = Transcriber().transcribe(audio.getvalue())
assert result["text"].strip() == ""
PY
touch "$release/.ready"
echo "版本已就绪：$release"
