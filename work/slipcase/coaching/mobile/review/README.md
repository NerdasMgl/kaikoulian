# 开口练 · 上海点评服务

iPhone 在本地生成逐字稿。服务按题号选取题干和评分标准，把作答文字提交给 DeepSeek 并核对引用。原有题目的逐题标准保存在 `village-run.json` 和 `question-rubrics.json`。四类练习题使用 `practice-bank.json` 中的题干、材料和对应题型标准。此文件由 `work/slipcase/assemble.py` 与 App 题库同步生成。更新时请一并替换服务程序和这份题库，重启服务以载入新版本。Python 3.11 标准库即可运行。程序仅监听 127.0.0.1:48580，交由已有 HTTPS 反向代理接入。

将包解压到 `/opt/kaikoulian-review`。创建无登录 shell 的专用系统用户和组 `kaikoulian-review`。将凭据放在 `/etc/kaikoulian-review`，目录权限为 root:kaikoulian-review 0750，两个文件均为 root:kaikoulian-review 0640。

- `deepseek_api_key` 是服务端 DeepSeek API 密钥。
- `device_token_sha256` 是获准手机的口令 SHA-256 摘要，每行一个。管理员可在自己的电脑上执行 `python3 new_device.py ~/kaikoulian-device --service https://实际服务地址` 生成私有口令文件和对应摘要。手机口令保存在手机钥匙串，服务器只需摘要。轮换后重启进程。

将包内 `kaikoulian-review.service` 安装到 `/etc/systemd/system/`，再通过 `systemctl daemon-reload`、`systemctl enable --now kaikoulian-review` 加载。服务允许最多两个并发点评，有 128 MiB 内存和半个 CPU 的硬限制。

`GET /health` 可无凭据检查运行状态，返回 `capabilities.review=true` 和 `capabilities.transcription="device"`。带设备 Bearer 口令的 `GET /api/session` 用于校验配对。手机将文字 JSON 提交到 `POST /evaluate`。反向代理需透传 Authorization 并保留至少 65 秒的上游响应超时。更新服务时请保留现有 Nginx 配置和 /etc 下的两个凭据。

## 已部署的上海测试环境

手机配置的服务地址为 `https://106.15.138.54/kaikoulian-ios`。通过 `GET /kaikoulian-ios/health` 检查联网状态。手机须持有已登记的设备口令才能提交点评。

服务器使用已有的 `cosmos-nginx.service` 转发这个专用路径，配置位于 `/etc/cosmos-nginx/nginx.conf`，证书由 `cosmos-acme-renew.timer` 自动续期。独立的 `kaikoulian-review.service` 负责本版 iOS 点评，旧版沿用 `/kaikoulian/`。
