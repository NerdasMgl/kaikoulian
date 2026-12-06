# 原音、转写和报告的实测记录

2026 年 12 月 6 日在独立会议环境运行。音频来自原工程明确标记的合成考生样本。单题、重答与模考调用了真实点评模型。故障和集中提交演练采用的局部替身在相应回执中标明。

| 记录 | 怎么核对 |
| --- | --- |
| [单题上传](single-delivery.json) · [单题报告](single-report.json) | 「教老人用智能手机」。模拟客户端按音频的实际时长发送开录及停止事件，上传后省略确认请求。后台找到已保存的版本，完成解码后才发受理收据。报告有 3 项优点、6 项欠缺、3 个动作和 11 处实际文字差异。账本只有一条扣 1 次的记录。 |
| [重答上传](repeat-delivery.json) · [重答报告](repeat-report.json) · [前后两次原话和账本](repeat-comparison.json) · [模型耗时](repeat-model-traces.json) | 同一模拟考生再次作答智能手机题，明确关联最初的单题。初次为 phone-a，重答为 17.518 秒的 phone-b，后者也是模考第三题使用过的合成素材。题架练习次数从 2 变为 3，可用额度从 6 变为 5。前后两份原话使用同版细则。重答的两次 deepseek-flash 调用分别使用冻结的 coaching.v2.2/assess 和 coaching.v2.2/review，报告包含 3 项优点、5 项欠缺、3 个调整动作、15 处实际文字差异。 |
| [手机比例网页实拍](repeat-compare-mobile.png) | 390 × 844 的 Chrome 浏览器打开上述重答，点击「与上一次真实作答对照」，显示两份完整转写以及「使用同一版细则」。实际加载的原声长 17.51775 秒。 |
| [三题整段上传](mock-delivery.json) · [模考报告](mock-report.json) | 一份 51.345 秒的录音，对应赏花节、社区读书会和智能手机培训三题。三份报告就绪后再生成独立总结。3 项跨题判断均引用多个实际作答。其余 3 项判断各自绑定一道题。账本只有一条扣 3 次的记录。 |
| [模型调用和各阶段耗时](model-and-stage-traces.json) | 记录本次单题的两次真实调用、模考的七次真实调用。每行有模型返回名、原始用量、HTTP 状态、起止时间、请求和响应的私有材料版本。这些实际调用的提示词登记为 coaching.v2.1 或 mock.v2.1，全部返回 HTTP 200。随后对不可靠转写的提示增加局部判断约束，后续新请求登记为 coaching.v2.2，已交付报告保留当时版本。单题在写定稿时同时校验。模考三份报告均有独立的 validating 任务记录。 |
| [长静音前后转写](long-asr.json) | 640.517 秒的单题录音，开头、600 秒附近和结尾各插入一个完整语音样本。对照逐段独立识别，跨越十分钟的原话和末句都在。识别文本保留了实际用字差异。 |
| [密集长录音](continuous-asr.json) | 639.517 秒的单题录音，36 段合成语音累计长 592.005 秒。整条转写与单独截取接缝及其后的转写逐字比较，忽略空格及标点后的相似度为 99.42%。跨 600 秒的关键句只出现一次，末句可定位。此相似度仅描述这两次识别结果之间的差异。 |
| [十人集中提交与进程内存](burst.json) | 在本机 M1、8 GiB 上启动独立 PostgreSQL、API 和双并发 Worker。首轮 10 个账号用时 1.32 毫秒发起上传，10 份音频全部校验受理并转写。登记到客户端确认的中位数为 35.42 毫秒，登记到客户端查到受理收据的中位数为 551.04 毫秒。按队列时间戳计算的等待峰值为 10 个任务。从首个材料任务入队到全部转写用了 7.52 秒。三个服务的进程树同时采样的 RSS 合计最高为 1,189.48 MiB，其中包括语音子进程。两种合成语音分别长 11.721 秒和 17.518 秒，每种各提交五次。点评和改写使用本机固定响应，未计入 DeepSeek 耗时。 |
| [原话和修改规则](contracts.tap) | 使用指定输入验证重复中文、emoji、片段级时标、文本时标缺失、版本变更、不可靠转写、整篇遗漏依据、纯增／纯删／替换、改稿不变和无分数输出。另有真实开录晚于开场两分钟的音频截止计算，以及 OSS 签名和多版本的本地协议夹具。 |
| [事务、中断和供应商异常](transaction-checks.json) | 独立临时 PostgreSQL 17 和 pg-boss 12.41.0。包含对象成功后数据库确认失败、两种事务回滚、旧业务代次、错误领取代次、两次真实杀掉子进程并重新领取、实际额度和报告计数、各阶段故障释放、可靠短答与转写不足分别收尾，以及模型等待期间的数据库锁。供应商无 usage、返回坏 JSON 或断开连接的记录来自本机故障夹具。 |

语音基线为 SenseVoice INT8、Silero VAD、sherpa-onnx 2.0.2。原始置信度未知。时间定位细到已识别语段。原始 ASR 逐字保留下来。若连续机器逗号需要整理，系统另存一版只改标点的技术修订，保留父版本和时间范围。完整交付绑定固定的转写版本和题目快照。用对应模拟考生登录后，可在练习记录中打开上述三场作答。凭据保存在本机受控目录。

会议演练使用带版本和私有访问控制的本地材料目录。阿里云适配器使用独立会议前缀、私有且开启版本控制的桶、限定请求大小的 V4 签名和精确版本读取。相同签名重复上传时，从服务端版本列表取首次到达的材料。其后校验和回放均固定版本。此项已有 SDK 协议夹具验证，尚无真实独立 OSS 桶回执。[OSS 版本列表说明](https://www.alibabacloud.com/help/en/oss/developer-reference/listobjectversions) · [OSS 签名说明](https://www.alibabacloud.com/help/en/oss/developer-reference/add-signatures-to-urls)

本组测试的输入限于项目原有合成录音。真人口音、现场噪声、真机麦克风、老师判断和供应商实际账单仍待对应的样本或记录。

## 复跑

在仓库根目录运行。准备好 PostgreSQL 的独立会议库、私有材料目录、Python 环境及 ASR 权重。完整报告另需可用的模型配置。测试输入只读取工程中的模拟素材。

~~~sh
set -a
source .meeting/environment.env
set +a
./node_modules/.bin/tsx --test meeting/tests/processing/contracts.test.ts
node meeting/tests/processing/isolated.cjs
"$MEETING_PYTHON" services/processing-python/check_long.py
"$MEETING_PYTHON" services/processing-python/check_continuous.py
"$MEETING_PYTHON" services/processing-python/exercise_pipeline.py
node meeting/tests/processing/export-traces.cjs
"$MEETING_PYTHON" services/processing-python/exercise_pipeline.py --repeat
node meeting/tests/processing/export-traces.cjs --repeat
node meeting/tests/processing/burst.cjs /tmp/kaikoulian-burst.json
~~~

运行 HTTP 回放需要会议 API 和 Worker 均在线。回放优先读取相应受理收据，可重复导出已有结果。重答实测以本机保存的同一模拟账号和首次作答收据为前提。事务故障脚本仅允许访问本机，使用新建的一次性数据库并自动回收。原始模型请求和响应可通过模型轨迹中的 UUID 和版本在已授权的私有环境内核对。

集中提交脚本自行新建 PostgreSQL 数据目录、API、Worker 和私有材料目录，完成后回收。复跑前先执行 `pnpm run build:server`，将 `MEETING_PYTHON` 指向已装语音依赖的解释器。脚本默认使用本机会议工具目录的 PostgreSQL 17，也可用 `MEETING_PG_BIN` 指向含 `initdb`、`postgres` 的目录。从入队、领取、完成时间可核对各阶段的排队与处理耗时。客户端每 100 毫秒查询一次受理收据。每批样本为十个，回执中的最近秩 P95 等于该批最大值。内存按进程 RSS 求和，会包含共享页。生产公网、OSS、真实模型延迟及连续长时间提交另需实测。

同日用全新的临时实例复测了一轮。第二轮的十份录音也全部受理，队列等待峰值仍为十个任务，全部转写用了 9.76 秒，两轮实测的整批速率分别为 79.74 和 61.48 份短答每分钟。第二轮的进程树 RSS 同时采样合计峰值为 1,113.90 MiB。回执的 `repeatMeasurement.perSubmission` 保存了第二轮每个任务相对首个入队时间的排队、领取和完成毫秒数。

## 会议版构建 4 的本机转写

iOS、iPadOS 和 Android 应用内置 SenseVoice INT8 与 Silero。入场时预加载模型，交卷后在设备上识别有效作答区间，同时上传原音。服务端先核对原音 SHA-256 和答题时间范围，并保留转写来源供复查。设备转写超时、失败或无法通过校验的题仍由服务端转写。网页继续使用服务端转写。云端接收协议的演练使用已知转写和模拟录音，和实际设备运行分开记录。[接收回执](../edge/cloud-device-transcript.json)

在仓库根目录分别执行 `python3 apps/mobile/modules/protected-recording/ios/prepare_speech.py` 和 `python3 apps/mobile/modules/protected-recording/android/prepare-speech.py`，校验并准备本机模型和原生运行库。iOS 准备后需重新运行 CocoaPods。准备脚本读取各自的固定来源，模型、二进制依赖和签名材料留在构建机及相应安装包内。
