# 开口练手机练习服务

这个服务支持用 SenseVoice 生成带时间位置的中文转写，也能直接接收手机上的作答文字。点评时按题号选取原题与评分标准，调用 DeepSeek 并核对引用。四类练习题使用 `practice-bank.json` 中的题型标准，构建镜像前先在项目根目录运行 `python3 work/slipcase/assemble.py` 生成与 App 同版的题库。服务进程不持久保存录音、转写或点评。手机保存练习记录。

## 连接一部手机

1. 在自己电脑上运行 `python3 mobile/new_device.py ~/kaikoulian-device`，生成个人设备口令和对应的 SHA-256 摘要。口令保留在自己的电脑和手机中。只将 `device_token_sha256` 放上服务器。可在服务器的这个文件中逐行加入其他设备的摘要，删掉一行即可撤销相应设备。变更后重启服务。
2. 在服务器准备一个仅管理员可访问的目录。将 DeepSeek 服务密钥保存为其中的 `deepseek_api_key` 文件，将一个或多个设备摘要保存为 `device_token_sha256` 文件。应通过已认证的远程连接或服务器机密管理工具写入。目录应仅允许管理员进入，挂载的两个文件须能被容器内 UID 65532 读取。例如将目录权限设为 0700、这两个文件的属主设为 65532，文件权限设为 0400。构建目录与密钥目录分开。
3. 对安装了 Docker Compose 的服务器，从 `coaching` 目录执行 `KAIKOULIAN_SECRET_DIR=/实际密钥目录 docker compose -f mobile/compose.yaml up --build -d`。构建需要下载 Linux Python 轮子和已固定校验和的识别模型，模型约 240 MB。若服务器访问模型下载源不便，可先将这台 Mac 的 `~/Library/Application Support/Kaikoulian/asr/models/` 下的三个文件复制到服务器构建目录 `mobile/model-seed/`。构建会校验这三个文件；校验通过时直接使用。服务仅发布到服务器本机的 48580 端口。
4. 在现有 HTTPS 反向代理上，将专用域名（或路径前缀）转发至 `127.0.0.1:48580`，保留 Authorization 请求头。使用路径前缀时，在传给后端之前移除前缀。允许至少 32 MiB 请求体，响应等待时间至少 300 秒。公开的健康检查为 `GET /health`。鉴权校验为 `GET /api/session`，与 `POST /evaluate` 和 `POST /api/transcribe` 一样要求设备口令。
5. iPhone 的「练习服务」中填 HTTPS 地址和本机生成的 `device_token`，点「验证并保存」。通过验证后，地址和口令保存在该设备钥匙串。首次答完村跑后，打开「录音与逐字稿」可按时间回听，绿、红区域分别呈现本次答对和需要改进的部分。

## 通过已配对的 Mac 设置开发版 iPhone

在上一步签发新设备口令时追加 `--service https://你的服务域名`，电脑的私有目录会多出 `kaikoulian-device.json`。同一部手机只需签发一次。将对应的摘要加入服务器的设备名单。安装 iPhone 开发版后，解锁手机并用数据线连接已经信任的 Mac。在 App 关闭时执行以下命令，将连接信息交给这一部设备。

```sh
xcrun devicectl device copy to --device <设备标识> \
  --domain-type appDataContainer --domain-identifier com.brason.kaikoulian \
  --source ~/kaikoulian-device/kaikoulian-device.json \
  --destination tmp/kaikoulian-device.json
```

打开 App 后，连接信息会写入仅本机解锁时可读的钥匙串，并移除容器内的临时文件。这条路径使用已配对开发设备的私有容器，App 没有开启「文件共享」或注册外部导入入口。

## 配对测试设备的工作台云存档

取得该测试考生同意后，可将工作台的 HTTPS 地址作为 `--service`，在新建该设备配置时加上 `--sync-practice`。服务器读取同一设备的摘要名单 `DEVICE_TOKEN_SHA256_FILE`。用上面的配对步骤装入配置，重新打开 App。旧配置及在「服务设置」手工连接的新账户使用原来的本机记录模式。

明确加入云存档的设备会获取正式发布的题单，将有对应书架位置的题放进现有分类。离线可打开上次缓存的题单，或者练习手机内置题。此模式下新完成的作答先保存在手机，联网后再把录音（如有）、转写和当次练习上传工作台。App 在运行中重试，重新打开也会继续。旧练习不会补传，手机上的原件会保留。发布新版本后，之前的点评仍绑定原版本。功能和点评反馈可通过同一设备凭证提交到 `POST /api/app/feedback`。
