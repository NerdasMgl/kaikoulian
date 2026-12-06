# 会议版云端运行

会议版部署目录为 `/var/lib/kaikoulian-meeting-cloud`，由普通部署账号持有，目录权限为 0700。正式旧站与会议版各自保有入口和数据。云端回环地址上的网页为 4722，业务接口为 4720，数据库为 54721。公网仅通过原 HTTPS 服务访问会议路径。

- 用 `pnpm 11.25.0` 和冻结锁文件安装 `kaikoulian-meeting` 及 `@kaikoulian/web`，构建服务端，再放入已经核验清单的网页构建，最终将 `current` 链接到该发布目录。
- 独立 PostgreSQL 将官方 PostgreSQL 17.10 Debian bookworm amd64 镜像标记为 `kkl-meeting-local/postgres:17.10`。用 `start-postgres.sh` 启动，库落在命名卷 `kkl-meeting-cloud-pg`。恢复时给 `MEETING_PG_BIN` 指向含有本目录 `pg_restore` 的目录。
- `private/stage.env` 使用会议环境变量模板。它的数据库连接指向此实例的 `postgres` 维护库。密钥、数据库密码和配置文件均独立保存在权限受限的私有目录。云端使用 Python 3.11 的虚拟环境 `asr`，按 `requirements.txt` 安装识别依赖。把已有的 SenseVoice 和 Silero VAD 模型放入 `models`。
- 通过 `infra/recovery.ts` 把源库恢复到新库，核验数据库逐表哈希和所有引用文件的版本及哈希。用 `select-restored.py <导入目录> <恢复回执>` 更新云端私有配置。停止会议 API 和 Worker 后再更换配置，避免连接仍指向旧库。
- 这台 ECS 的资源额度保持原状。磁盘内提供 3 GiB 的交换文件 `meeting.swap`。使用 `install-units.sh` 安装进程和交换文件的 systemd 配置，并启用和启动会议版 API、Worker、Web 三个服务。语音识别单线程运行，处理队列同时领取一个任务。

切换前停止旧会议环境入队并完成在途任务，制作最终快照，在阿里云完成恢复核验。用 `infra/edge/deploy-meeting.py --cloud --android <已核验的 APK>` 切换专用入口并检查公网。入口脚本先核对 GitHub 提交、产物哈希和云端回环健康，再测试 Nginx 配置并平滑加载。旧会议备份留作恢复点。云端开始接受请求后，回退须先暂停写入和处理，并迁回新增加的作答、账号和发布变更，不能直接接回落后副本。
