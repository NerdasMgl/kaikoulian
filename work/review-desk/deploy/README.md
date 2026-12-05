# 磨题工作台的 Linux 部署

## 现行阿里云工作台

老师原有的专属入口由阿里云 HTTPS 接入，当前工作台沿用 `kkl-phone-try-1126.service` 及其持久目录 `/var/lib/kkl-phone-try-1126`。题目、细则、来题原稿和发布记录保存在该目录的 SQLite 数据库，录音在 `media/`。工作台的程序版本独立存放在 `/opt/kkl-phone-try-1126/releases/`。服务的工作目录指向当前版本，每日搜题和反馈整理随服务自动启动。

同一域名下，工作台入口沿用 `/kaikoulian-try-1126/`，两位老师的早期专属二维码仍转到各自角色。考生 App 的 `/kaikoulian-ios/api/app/` 从这套服务读取正式题库、提交练习和反馈。新来题先进入「Agent 收题」让老师核对，管理员发布的版本才会出现在考生题库里。

更新前先为正在运行的服务制作数据库和原声的一致快照，校验文件并在副本上试迁移。切换时只更新程序的工作目录。独立的 `kkl-studio-daily-backup.timer` 每天北京时间 02:40 备份现行服务。早期站的独立备份继续留在原目录。

## 新机基础安装

以下使用回环端口 45482、独立的系统用户和独立的数据目录。运营者需要已有有效证书的 HTTPS 地址。浏览器的麦克风功能在该地址上测试。

## 本机打包

在项目根目录运行以下命令。归档包含工作台程序、测试、三个经过 SHA-256 校验的转写模型和 Linux 部署文件。构建器按文件名单取材，角色密钥和业务数据留在各自的环境中。

```sh
desk_python="$HOME/Library/Application Support/Kaikoulian/review-runtime/bin/python"
desk_models="$HOME/Library/Application Support/Kaikoulian/asr/models"
"$desk_python" -B work/review-desk/deploy/build.py ~/Downloads/kaikoulian-desk.tar.gz --models "$desk_models"
shasum -a 256 ~/Downloads/kaikoulian-desk.tar.gz
```

将这个包通过已核对主机身份的管理连接上传至目标主机。用上一步的 SHA-256 核对收到的包。

## 准备 Linux 版本

服务器需要 Python 3.12、venv、GNU coreutils 和 systemd。先检查系统架构、可用内存、磁盘空间和监听端口。转写采用服务器 CPU。若与 iOS 点评服务共用机器，记录它当前的健康响应和代理启动命令，保留现有服务的资源余量。

```sh
install -d -m 0700 /root/desk-stage
bundle_dir=$(mktemp -d /root/desk-stage/bundle.XXXXXXXX)
tar -xzf /root/kaikoulian-desk.tar.gz -C "$bundle_dir"
bash "$bundle_dir/deploy/stage.sh"
```

脚本在 `/opt/kaikoulian-desk/releases` 为每版创建独立的 Linux 虚拟环境，验证依赖、运行测试、用合成音频检查解码与语音模型，再输出就绪目录。Python 使用自定义路径时可通过 `DESK_PYTHON` 指定。此步骤可以在已有版本运行时完成。更新正在收数的环境前，可在本机生成一份备份并核对恢复结果。脚本安装 `requirements.txt` 中的工作台和语音依赖。只针对可选 OSS SDK 的协议测试会标记为跳过。

## 启动工作台

在主机上用 root 创建仅 root 可读的 `/etc/kaikoulian-desk.env`。设置 `REVIEW_BASE_URL` 为完整的公开地址，例如 `https://实际域名/kaikoulian-desk`。正式数据直接写入现有服务器硬盘。环境文件只需设置上述公开地址，`REVIEW_OSS_*` 各项留空。数据库、原声和点评均由本机的持久目录保存。

```sh
# desk_release 填入 stage.sh 打印的就绪目录
test -f "$desk_release/.ready" || exit 1
install -m 0644 "$desk_release/deploy/kaikoulian-desk.service" /etc/systemd/system/kaikoulian-desk.service
# 原子切换目录项。临时链接与 current 必须在同一文件系统。
next_link=$(mktemp -d /opt/kaikoulian-desk/.switch.XXXXXXXX)
ln -s "$desk_release" "$next_link/current"
mv -Tf "$next_link/current" /opt/kaikoulian-desk/current
rmdir "$next_link"
systemctl daemon-reload
systemctl enable kaikoulian-desk
systemctl restart kaikoulian-desk
curl --fail --retry 5 --retry-connrefused http://127.0.0.1:45482/kaikoulian-desk/health
```

首次启动时，工作台在 `/var/lib/kaikoulian-desk` 生成新的角色入口、数据库和录音目录。该目录独立于应用版本。需要撤回一次应用升级时，在确认数据库结构相容后将 `current` 指回上一就绪版本，重启此服务，再次核验健康端点。

## 接入 HTTPS 与公网验收

1. 备份当前 HTTPS 代理配置。将本版 `nginx-location.conf` 的两个 `location` 引入现有 HTTPS 的 `server` 块，可复制为独立片段然后用绝对路径 `include`。注意片段位于 `server` 内。使用与运行中代理相同的 Nginx 二进制、配置及参数执行 `-t`。测试通过后平滑重载该代理。上海旧 iOS 部署使用 `cosmos-nginx.service`，配置路径为 `/etc/cosmos-nginx/nginx.conf`。先用 `systemctl cat cosmos-nginx.service` 检查当前值及重载方式。
2. 公网访问工作台的 `/kaikoulian-desk/health` 应返回 `ok: true`，并与修改前的 `/kaikoulian-ios/health` 响应对照。在私有管理员终端使用与主服务相同的环境生成三个专属链接。将角色入口保存在管理员掌控的私有位置，避免在云助手任务记录或代理日志中留下链接。

```sh
release=/opt/kaikoulian-desk/current
systemd-run --quiet --wait --pipe --collect -p User=kaikoulian-desk \
  -p EnvironmentFile=/etc/kaikoulian-desk.env --setenv=REVIEW_DATA_DIR=/var/lib/kaikoulian-desk \
  "$release/venv/bin/python" -B "$release/work/review-desk/server.py" links
```

3. 用合成题、匿名作答及合成录音，从三个独立浏览器会话完成上传、播放、转写校订和两份文字与语音点评，并在手机实际打开麦克风。两位专家各自只应看到自己的点评，管理员能核对两份。检查上传错题、撤回点评、重复提交时的呈现。
4. 重启工作台服务后，再次核对本次题目、转写和两份点评，回放两段录音。以管理员身份在同一台服务器上生成备份，恢复到新目录核对录音文件哈希和记录数量。硬盘模式下健康接口中的 `replica` 返回 `local_only`。

## 服务器硬盘上的备份与恢复

工作台运行时，管理员可在同一块硬盘制作含数据库和原声的完整备份。备份含角色入口，将备份与恢复目录设为仅 root 可访问。同盘备份适用于恢复到备份时的状态。整块硬盘损坏或被释放时，备份会一并受影响。

```sh
umask 077
archive_dir=/var/backups/kaikoulian-desk
install -d -m 0700 "$archive_dir"
desk_release=/opt/kaikoulian-desk/current
stage_dir=$(mktemp -d /var/tmp/desk-backup.XXXXXXXX)
chown kaikoulian-desk:kaikoulian-desk "$stage_dir"
runuser -u kaikoulian-desk -- env REVIEW_DATA_DIR=/var/lib/kaikoulian-desk \
  "$desk_release/venv/bin/python" -B "$desk_release/work/review-desk/backup.py" "$stage_dir/desk.zip"
save_dir=$(mktemp -d "$archive_dir/desk-$(date +%Y%m%d-%H%M%S).XXXXXXXX")
desk_archive="$save_dir/desk.zip"
mv "$stage_dir/desk.zip" "$desk_archive"
rmdir "$stage_dir"
unzip -t "$desk_archive"
restore_dir=$(mktemp -d "$archive_dir/restore.XXXXXXXX")
unzip -q "$desk_archive" -d "$restore_dir"
```
