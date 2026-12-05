#!/bin/bash
set -euo pipefail
umask 077
machine=$(/usr/sbin/system_profiler SPHardwareDataType -json | /usr/bin/plutil -extract SPHardwareDataType.0.machine_name raw -o - -)
if [[ "$machine" != 'Mac mini' || $(/usr/bin/uname -m) != arm64 ]]; then
    echo '请在已经试听过 VoxCPM2 的 Apple 芯片 Mac mini 上运行。'
    exit 1
fi
source_dir=$(cd "$(dirname "$0")" && pwd)
vox_dir="$HOME/Library/Application Support/Kaikoulian/VoxCPM2"
config_file="$source_dir/配音配置.json"
pairing_file="$source_dir/配对.json"
preview=0
while (( $# )); do
    case "$1" in
        --preview) preview=1; shift ;;
        --config) config_file=$2; shift 2 ;;
        --pair) pairing_file=$2; shift 2 ;;
        *) echo '用法：安装配音.command [--preview] [--config 配音配置.json] [--pair 配对.json]'; exit 1 ;;
    esac
done
if [[ ! -f "$config_file" ]]; then
    if [[ "$config_file" == "$source_dir/配音配置.json" && -f "$vox_dir/voice.json" ]]; then
        config_file="$vox_dir/voice.json"
    else
        echo '请将「配音配置示例.json」另存为「配音配置.json」，填入原试听用的 Python、8-bit 模型目录和原参数。'
        exit 1
    fi
fi
if (( !preview )) && [[ ! -f "$pairing_file" && ! -f "$vox_dir/device.json" ]]; then
    echo '请把私有「配对.json」放在安装程序旁。也可以先用 --preview 在本机试听。'
    exit 1
fi
vox_python=$(/usr/bin/plutil -extract python raw -o - "$config_file")
case "$vox_python" in '~/'*) vox_python="$HOME/${vox_python:2}" ;; esac
if [[ ! -x "$vox_python" ]]; then echo '配音配置里的原 Python 解释器没有找到。'; exit 1; fi
mkdir -p "$vox_dir"
chmod 700 "$vox_dir"
export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1
# A preview uses the selected original environment and does not change the live configuration.
if (( preview )); then
    "$vox_python" -I "$source_dir/worker.py" check --config "$config_file"
    echo "试听文件在 $vox_dir/本机试听.m4a"
    exit 0
fi
"$vox_python" -I "$source_dir/worker.py" check --config "$config_file"
"$vox_python" -I "$source_dir/worker.py" configure "$config_file"
/usr/bin/install -m 600 "$source_dir/worker.py" "$vox_dir/worker.py"
if [[ -f "$pairing_file" ]]; then "$vox_python" -I "$vox_dir/worker.py" pair "$pairing_file"; fi
"$vox_python" -I "$vox_dir/worker.py" probe
label=cn.kaikoulian.voxcpm2
stage=$(mktemp -d "$vox_dir/.install.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
task="$stage/voice.plist"
/usr/bin/plutil -create xml1 "$task"
/usr/bin/plutil -insert Label -string "$label" "$task"
/usr/bin/plutil -insert ProgramArguments -array "$task"
/usr/bin/plutil -insert ProgramArguments.0 -string "$vox_python" "$task"
/usr/bin/plutil -insert ProgramArguments.1 -string '-I' "$task"
/usr/bin/plutil -insert ProgramArguments.2 -string "$vox_dir/worker.py" "$task"
/usr/bin/plutil -insert ProgramArguments.3 -string work "$task"
/usr/bin/plutil -insert RunAtLoad -bool YES "$task"
/usr/bin/plutil -insert StartInterval -integer 60 "$task"
/usr/bin/plutil -insert StandardOutPath -string /dev/null "$task"
/usr/bin/plutil -insert StandardErrorPath -string "$vox_dir/配音运行.log" "$task"
/usr/bin/plutil -lint "$task"
mkdir -p "$HOME/Library/LaunchAgents"
plist="$HOME/Library/LaunchAgents/$label.plist"
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
/usr/bin/install -m 600 "$task" "$plist"
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "Mac mini 的私有试音已由云端核验，回执在 $vox_dir/云端试音回执.json"
echo '登录这台 Mac mini 后，程序会自动领取、合成并交回模拟作答。'
