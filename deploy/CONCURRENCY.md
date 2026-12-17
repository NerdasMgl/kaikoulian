# 开口练并发与扩容

用一套 Node 服务协调 SQLite 任务。每个常驻 SenseVoice 进程同时处理一道题，每个点评名额允许一个在途请求。两段可以同时处理不同的题。加 CPU 和内存后可逐步增加名额，**不要直接启动多份主服务共用这个库**。多机部署前需要先把任务领取、租约和限流改成跨机器协调，并提供共享的录音存储。

## 在哪里调

下表是扩容后的起测模板。如果没有设置对应的环境变量，默认同时计算 2 份密码、上传 8 份录音、保存 1 份文件、读取 2 份录音、转写 2 道题、点评 2 道题，另可等待上传 300 份。已有配置中的值优先。

主服务和独立点评服务共同读取 [配置模板](concurrency.env.example) 对应的 `/etc/kkl-concurrency.env`。只改这一份文件，校验通过后重启受影响的服务。此文件不放密码和密钥。管理员凭据仍只在 `/etc/kkl-pilot.env`，只有独立点评服务可以读取 DeepSeek 密钥文件。

| 环节 | 扩容起测配置 | 作用 |
|---|---|---|
| 注册和密码登录 | `AUTH_CONCURRENCY=4`、`AUTH_QUEUE_MAX=300` | 共用 4 个密码计算名额，另有 300 个等候位。断开连接会退出等待 |
| 登录保护 | `AUTH_QUEUE_TIMEOUT_SECONDS=120`、`AUTH_SIGNUPS_PER_IP_MINUTE=320` | 同一出口的注册上限由 100 调至 320，原有登录失败限制不变。按实际共用网络人数调整 |
| 线程池 | `UV_THREADPOOL_SIZE=8` | 密码和文件操作共用，建议至少比密码并发多 2。由 Node 在启动时读取 |
| 上传 | `UPLOAD_CONCURRENCY=20`、`UPLOAD_QUEUE_MAX=300` | 同时上传 1 至 256 份，含已经获准准备发送的名额。额外等候位可设 0 至 10000，0 表示不排队 |
| 排队 | `UPLOAD_QUEUE_TIMEOUT_SECONDS=180`、`UPLOAD_POLL_INTERVAL_MS=1000` | 最长等 180 秒。网页约每秒查询一次位置。停止查询会自动让位 |
| 预留 | `UPLOAD_TICKET_TTL_SECONDS=30` | 获得名额后 30 秒内开始上传即可。过期可用原提交编号重新申请 |
| 文件保存 | `UPLOAD_PREPARE_CONCURRENCY=2` | 最多 2 份同时做文件和目录同步，实际不超过上传并发。SQLite 只提交记录和路径 |
| 录音读取 | `AUDIO_READ_CONCURRENCY=2`、`AUDIO_READ_QUEUE_MAX=300`、`AUDIO_READ_TIMEOUT_SECONDS=30` | 回放和转写共用只读线程池。并发转写同份录音时共享在途读取，结束后释放 |
| 上传超时 | `UPLOAD_TIMEOUT_SECONDS=240` | 从开始接收文件起单独计时，含文件保存。网页多等 60 秒，调整时也要检查代理超时 |
| 本地转写 | `ASR_WORKERS=2`、`ASR_TIMEOUT_SECONDS=200` | 单进程一次转写一题。FFmpeg 单次解码另有 45 秒限制 |
| 远程点评 | `DEEPSEEK_CONCURRENCY=4`、`DEEPSEEK_TIMEOUT_SECONDS=150` | 调度器和本机点评服务共用同一上限 |
| 任务容量 | `ASR_QUEUE_MAX=1000`、`DEEPSEEK_QUEUE_MAX=1000` | 各自的等待容量，另加执行名额。三题模考产生 3 项任务 |
| 临时失败 | `AI_RETRY_MAX=2`、`AI_RETRY_DELAY_MS=2000` | 各阶段最多自动重试 2 次，默认等 2 秒、4 秒，再多按倍数增加，单次最长等 5 分钟。0 次可关闭自动重试 |

校验命令在项目根目录执行。下方重启命令仅用于已部署新版的服务器。

```sh
node lib/config.cjs deploy/concurrency.env.example
sudo /opt/kkl-pilot/node lib/config.cjs /etc/kkl-concurrency.env
sudo systemctl restart kkl-coach.service kkl-pilot.service
```

只启用基础服务时只重启 `kkl-pilot.service`。在维护时间操作，避开正在上传的录音和正在点评的任务。重启只恢复已经保存的任务。外部 API 已接收但本机尚未保存的结果可能重新调用并计费。服务不会重做已完成的报告。

## 交卷和录音保存

按模板，300 人同时点击交卷时，最多 20 份获准上传，其余 280 份只用小请求排队，暂不发送音频。队伍满或等待超时会提示手动重试。排队与预留状态在内存里，服务重启后网页可重新申请。原来直接发送音频的客户端有空位时仍能提交，满员返回 HTTP 429。要享受排队功能，客户端需使用[新接口](../API.md)。

网页可在本次登录中加密暂存未确认的交卷，最长可恢复 24 小时。浏览器不支持或空间不足时会提示留在当前页面。上传收据丢失后，网页用原提交编号核对。已经成功的交卷会直接返回作答编号。

新录音存放在 `$KKL_DATA/recordings/` 私有目录内。文件分块写入、同步并确认保存后，才提交数据库中的作答、音频相对路径和符合条件的 AI 任务。旧版存在 SQLite 里的音频仍能直接回听，无需批量转换。录音目录不能作为静态网站目录公开，文件系统需支持同目录硬链接和目录同步。**备份或迁移要一起保留 kkl.db 和 recordings 目录**，在停写后做一致性备份。

写入和删除都有数据库记录。启动主服务时清理上次中断留下的已登记文件。独立清理任务只重试已撤销的文件，避免误删正在上传的录音。结束批次时，若录音或待清理项仍有残留，核验不会通过。保留现场检查文件权限、磁盘空间和日志，排除故障后再核验。同一数据目录只运行一个主服务。

## 怎么判断扩容效果

1. 管理员进「工作概览」查看服务运行状态，点击顶部「刷新」更新。CPU 每 5 秒采样，平均耗时不含排队。主服务内存只算 Node 进程，判断整机余量还要看系统可用内存、交换分区和磁盘。
2. 若转写排队持续增长，在隔离环境把 `ASR_WORKERS` 从 2 调到 4，对比每分钟完成量、登录响应和内存峰值。进程数增加会加载更多模型副本，CPU 被占满时继续增加反而可能变慢。
3. 若点评积压，先核对提供方配额与实际限流，再把 `DEEPSEEK_CONCURRENCY` 从 4 调到 8。遇到限流或重试增多应降低并发。点评队列满时会暂缓领取新的转写任务。
4. 登录持续排队时同时检查密码计算名额和线程池余量。若回听和语音识别都在等数据，检查录音读取队列和磁盘延迟，磁盘有余量时逐步增加读取线程。每次只调一项。增加等候位只能减少拒绝，无法提高处理速度。
5. 每份录音上限为 45 MiB。若“录音保存”持续排队，请检查磁盘写入延迟和可用空间。若名额都在上传、保存队列很短，先检查实际上传带宽。SQLite 的小笔写入仍逐笔提交。

## 离线验证

使用 Node 22.22 或 24。在开发机或隔离环境执行。使用临时 SQLite、随机测试账号及合成静音，模型由模拟函数代替，只监听本机。不会读取线上数据库、连接模型供应商或消耗 API 额度。

```sh
npm test
npm run test:load -- 300
node --env-file=deploy/concurrency.env.example tests/load-local.cjs 300 30
node --env-file=deploy/concurrency.env.example tests/load-local.cjs 300 315
ASR_WORKERS=4 DEEPSEEK_CONCURRENCY=8 node --env-file=deploy/concurrency.env.example tests/load-local.cjs 100 30
```

负载脚本按阶段发起注册、密码登录、授权、查题、交卷、回听、重复交卷和混合请求，最后结束测试批次并检查文件已清空。参数依次为人数和录音秒数。默认每份 WAV 约 48 KB，315 秒约 5 MB，300 份需约 1.51 GB 临时空间。所有人同时申请交卷，按服务端名额传音频。大文件回听单独限制测试客户端的缓冲用量，实际并发上限随结果打印。结果只用于验证本机逻辑。上线前仍应在同规格机器用实际大小的非个人音频测量耗时和内存，单独核实外部 API 容量。

## 现有上海站升级

适用于使用 `members-v1` 和 `ai-v1` 的原站点，沿用原服务用户、模型路径、密钥来源和 `/var/lib/kkl-pilot/kkl.db`。不要重跑首次安装。先按试用授权范围确认有可恢复、受保护的备份和合适的维护时段。新版本补充任务字段和索引，新增 `audio_files` 与 `audio_pending` 表，保留旧录音与题库。

- 从新版本源码根目录执行 `sudo bash deploy/upgrade-concurrency.sh stage`。先运行隔离测试，再暂存至 `/opt/kkl-pilot/concurrency-v1`，保留已有配置，未切换服务。
- 检查 `/etc/kkl-concurrency.env`。旧站保留模板末尾三条路径的注释。确认没有上传或未完成的 AI 任务后，在维护时段执行 `sudo bash deploy/upgrade-concurrency.sh activate`。脚本会短暂停服并检查本机健康接口。
- 登录管理员工作台检查就绪进程数，核对原有题库、教研账号和录音回放。用已授权的测试账号确认提交和点评。健康接口成功只表示 HTTP 服务正常。
- 若尚未写入新版录音，等待任务完成后可执行 `sudo bash deploy/upgrade-concurrency.sh rollback`。旧版无法读取独立音频，已有新版文件记录或待处理项时脚本会阻止回退，请使用兼容版本修复。切勿为回退而删除用户作答。

## 新机器独立部署

1. 先按 [基础安装说明](README.md) 配置 Linux、Node、HTTPS、Nginx 并执行 `deploy/install.sh`。基础安装默认关闭 AI。新机器默认使用下列独立路径。模型、Python 环境、证书和密钥需另行提供，源码包不包含这些文件。
2. 在 `/opt/kkl-asr/venv` 准备 Python 3.9+ 环境及兼容的 `numpy`、`sherpa-onnx`、`imageio-ffmpeg`。将 SenseVoice 的 `model.int8.onnx`、`tokens.txt` 和 `silero_vad.onnx` 放在 `/opt/kkl-asr/models`，允许 `kklpilot` 读取，模型目录只由管理员维护。两个路径可以通过 `ASR_PYTHON` 和 `ASR_MODEL_DIR` 修改。
3. 在本机私密目录准备只含 DeepSeek 密钥的文件。以文件路径作为参数执行 `sudo bash deploy/enable-standalone-ai.sh /root/保密文件名`。这会先在低权限账号下启动一个真实进程，连续解码两次合成静音，不联网。随后创建独立的 `kklcoach` 服务账号，安装受限密钥文件，启动点评服务并重启主服务。妥善管理密钥原件，勿写入源码和共享环境文件。
4. 静音自检只覆盖模型加载、解码和语音检测。真实有声转写及 DeepSeek 联测会调用外部 API，应使用有授权的非个人测试材料，核对额度和结果。

重装系统会清除系统盘。若要保留已有账号、录音与修订，务必在重置前验证备份可恢复，并在恢复数据及原管理员凭据后才对外开放。独立安装脚本不会迁移旧站数据。
