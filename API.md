# 开口练浏览器接口

部署在同一 HTTPS 站点。下文的 `/api/…` 在外网需加上站点前缀 `/kkl-pilot`。标识符为字符串，时间戳为 Unix 毫秒，录音时长和切题位置用秒。错误返回 `{error}`，界面可直接显示中文提示。

## 会话与请求

- 考生请求带 `X-KKL-Surface: student`，工作台带 `X-KKL-Surface: studio`。两个入口各用一个 HttpOnly、Secure、SameSite=Strict Cookie，可以在同一浏览器分别登录和退出。正常会话有效 30 天，旧限时批次遵循原截止时间。服务端按会话核验角色，入口标识没有授权作用。
- POST 带同源 `Origin`、`X-KKL: 1` 和 `Content-Type: application/json`，录音上传改用音频类型。已登录请求带 `X-Account`，值为当前 `user.id`。绑定和所有业务写入都校验该值。首次登录和注册不用带。退出时建议带上，防止旧页面误退另一账号。
- `GET /api/me` 返回批次状态、`user`、`notice`、`aiEnabled` 和 `aiNotice`。未登录时 `user=null`。已登录用户含 `id,username,name,role,acceptedAt,acceptedHash`，考生另含 `aiAccepted`。未绑定的 `username=null`，展示用 `name`。角色为 `student`、`teacher` 或 `admin`。退出当前入口用 `POST /api/logout {}`。
- 浏览器由 `common.js` 调用 `window.startStudent(user)` 或 `window.startStudio(user)`。用 `window.api('/questions')` 发 GET，`window.api('/feedback', data)` 发 POST。失败时抛出含中文提示的 Error。用 `window.logout()` 退出，`window.policy()` 查看同意说明。禁止将凭证、密钥或明文录音写入本地存储或日志。

## 注册、登录与绑定

统一用 `POST /api/login`。考生传 `studio:false`，工作台传 `studio:true`，与请求头一致。注册、密码登录和绑定另传 `username,password`。成功登录返回 `{ok:true}` 后重新读取 `/api/me`。

| action | 行为 |
| --- | --- |
| `register` | 本轮试用开放时考生可注册并自动登录，确认试用说明后才能练习。老师注册返回 `{pending:true}`，不签发工作台会话。 |
| `password` | 正确密码且入口匹配后登录。老师尚在审核中仍返回 `{pending:true}`，通过后需要再次登录。 |
| `code` 或省略 | 传 `code,studio`，兼容原登录码。仅管理员原码在绑定后仍然有效。 |
| `bind` | 在未设置用户名的原账号会话内提交，必须带匹配的 `X-Account`。保留编号、作答、同意和 AI 选择，撤销该账号旧会话并建立新会话。不能用它覆盖已有密码。 |

用户名做 NFKC 归一化、去首尾空白后为 2 至 24 个字符，可用中文等字母、数字、下划线、间隔号和短横线，至少含一个字母或数字。所有角色共用用户名空间，忽略字母大小写，部分管理名称保留。密码 8 至 128 个字符，不能全为空白、包含控制字符或与用户名相同。服务端用独立随机盐和异步 scrypt 保存密码校验值。凭证或入口错误返回 401，用户冲突、账号切换或申请已处理返回 409，考生批次未开放或已结束返回 410，频率或容量超限返回 429。密码与登录码不得出现在 URL 或日志中。

## 工作台与成员管理

- 管理员用 `GET /api/accounts` 取得数组，每项含 `id,username,name,role,lastLoginAt,createdAt`。待审核角色为 `pending`。最近登录记录的是成功登录时间，未登录或旧账号无相应时间时为 null。注册时间记录注册或首次绑定的时间。
- 管理员核实申请人身份后用 `POST /api/accounts/approve {id}` 通过，或用 `POST /api/accounts/reject {id}` 删除待审申请。两者仅处理 pending，成功返回 `{ok:true}`。公开注册无法取得管理员权限。
- 老师和管理员用 `GET /api/events` 查最近 200 条 `{at,by,action,target}`，包括登录、调阅录音、点评和细则修订。操作人采用操作时的显示名。`GET /api/summary` 返回批次状态、`students,consents,records,minutes,reviewed,feedback,operator,contact,days` 等。students 按有作答的考生去重，days 是近 9 个北京时间自然日的统计。仅管理员额外收到 `pendingTeachers` 和 `runtime`。
- 新成员可直接使用 `/kkl-pilot/#register` 或 `/kkl-pilot/studio#register`。为兼容旧客户端保留 `POST /api/invite {role,count}`，每次 1 至 100 份，返回 `{codes}`。老师和管理员在试用开启后可生成考生码，仅管理员可为已核实的老师生成直接访问工作台的老师码。登录码仅限本人使用。

## 试用、同意和清理

- `GET /api/health`、`GET /api/me` 与 `GET /api/summary` 含 `active,ended,cycleId,startAt,endAt,endedAt,serverNow`。未开放时 `/api/me` 的 `notice=null`。管理员用 `POST /api/cycle/start {}` 开启新批次。新批次 `endAt=null`，无 9 天自动结束规则。
- 考生用 `POST /api/consent {agree:true,audio:true,version,hash}` 确认当前说明。相同账号原有同意仍有效。管理员用 `GET /api/consents` 查看有效同意记录，包括考生编号、显示名、说明原文、版本、摘要、时间和 AI 选择。
- 考生用 `POST /api/withdraw {confirm:true}` 撤回并删除本人账号和相关数据，尚未同意试用也可删除。管理员用 `POST /api/revoke {studentId,confirm:true}` 清除指定考生。
- 管理员用 `POST /api/cycle/end {cycleId,confirm:true}` 结束本轮并清理考生数据。核对 `removed,remaining,verified`，包括考生登录资料 `accountCredentials`、AI 选择及任务。教研账号、题库与细则保留。另需检查外部副本。

## 题库、作答与反馈

- `GET /api/questions` 返回数组，每项含 `id,title,topic,challenge,body,cat,version,live,source,refTitle,sourceUrl,updatedAt`。考生只能列出在线题目。用 `GET /api/questions/ID?version=N` 回看本人作答对应的历史题目。老师另可见 `rubric` 与 `history`，历史条目含 `version,at,by,note`。
- 老师或管理员用 `POST /api/questions/ID {version,rubric,note,recordId?}` 基于当前版本发布，必填修改说明，返回新版本号。用 `POST /api/questions/ID/live {version,live}` 上下线。通用细则不得写入考生个人信息。
- 考生用 `window.uploadRecording(blob,{mode,duration,qs,versions,marks,clientId},progress,stage)` 交卷。网页自动补充 `studentId`。单题 single 有 1 个题号，模考 mock 有 3 个，versions 逐题对应，marks 为切题起点数组。每次新作答生成唯一的 `clientId`，允许 8 至 90 位字母、数字、下划线或短横线。重试保留原编号。
- `GET /api/records` 按时间倒序返回数组，考生仅看本人。每项含 `id,studentId,name,createdAt,mode,duration,qs,versions,marks,reviews,ai,mime,size`。查询单份作答用 `GET /api/records?id=ID`。浏览器音频标签通过 Cookie 回听，考生使用 `/api/audio/ID?studio=0`，工作台使用 `/api/audio/ID?studio=1`，支持 Range。工作台参数仅选择对应会话。
- 老师用 `POST /api/records/ID/review {qid,text,score?,expectedAt?}` 按作答时的细则版本提交点评。可选分数为 0 至 100 或 null。expectedAt 与已有点评时间不一致时返回 409。
- `GET /api/feedback` 返回数组，每项含 `id,studentId,name,kind,recordId,text,at`。考生用 `POST /api/feedback {kind,recordId?,text}` 提交功能建议 feature 或点评意见 review，点评意见需指定本人的作答编号，正文上限 2000 字。

## 上传排队与重试

`GET /api/me` 返回 `uploadTickets:true` 表示支持排队。`uploadTimeoutSeconds` 是开始接收录音后的服务端时限。网页另留 60 秒等待确认。所有申请、轮询、取消请求都要带当前会话和已登录用户请求头。

1. 调用 `POST /api/uploads/prepare`，JSON 包含 `{studentId,clientId,mode,duration,qs,versions,marks}`。等待时只传这些字段。
2. 根据返回的状态继续操作。

| status | 返回的其他字段 | 客户端操作 |
|---|---|---|
| queued | position, retryAfterMs | 显示从 1 开始的排位，等待指定毫秒数后用原参数再申请 |
| ready | ticket, expiresAt | 在截止时间前开始发送录音 |
| uploading | retryAfterMs | 之前的上传尚在处理，等候并再次查询 |
| saved | id | 已经保存，直接打开作答，清除暂存 |

3. 获得名额后调用 `POST /api/recordings`。头部 `X-Upload-Ticket` 带一次性票据，`X-Recording` 带前面同一份 JSON 经 `encodeURIComponent` 编码的结果。请求体直接发送音频，最大 45 MiB，支持 WebM、MP4、M4A、Ogg 和 WAV。成功返回 HTTP 201 和 `{id}`，同一人重复提交已保存的编号返回 200。旧客户端无票时仅在有空位且无人等候时接收新录音。
4. 断网、响应丢失或票据失效时，先用原编号重新申请。取消等待或预留用 `POST /api/uploads/cancel {studentId,clientId}`，不会删除已提交作答。队列满或等待超时返回 429。旧服务没有 `uploadTickets` 时，网页沿用原来的直接上传流程。

仅已同意当前批次说明的考生在 `/api/me` 收到本次会话的 `uploadCacheKey`，只在内存中使用。网页将未获确认的交卷及元数据加密暂存在 IndexedDB，限同设备、原登录、原批次，最长 24 小时可恢复。恢复后需手动确认重试。收到回执、丢弃或退出时清除。关闭页面后过期的密文在下次进入时清理。浏览器不支持或空间不足时仅在本页保留。

## 可选 AI 点评

`GET /api/me` 的 aiEnabled、aiNotice 和 user.aiAccepted 分别表示系统能力、AI 说明与该用户的选择。null 表示尚未选，只有 true 表示明确同意。首次 `POST /api/consent` 可附 aiAccepted 和 aiHash，已同意录音后可用 `POST /api/consent?choice=1` 提交相同两个字段。说明过期请求会被拒绝。只为同意之后的新录音创建任务，关闭 AI 中断尚未完成的处理，已有报告仍可回看。

作答的 ai 数组按 qid 区分问题。任务的 status 通常依次为 queued、transcribing、queued、reviewing、ready。queued 时已有 segments 表示在等待点评，临时故障自动重试时也会返回 queued。静音或未开始的题显示 empty，出错返回 failed。segments 是该题绝对录音时间轴上的转写片段，report 是经过校验的报告。每条证据只引用当前题的片段 id。老师的 reviews 独立保存。老师可用 `POST /api/records/ID/ai-retry {qid}` 重试允许重试的失败任务，初次处理和人工重试共计最多四轮。每轮遇到临时故障时按配置自动重试，复用已经存好的转写。转写队列满时原录音仍保存，老师可稍后重试。撤回、管理员删除学员或结束试用时清除授权、转写及报告。没有把历史录音批量送评的接口。


## 并发和运行状态

- 仅管理员可调用 `GET /api/runtime`。建议使用 `X-KKL-Surface: studio`。未登录返回 401，考生或普通老师返回 403。管理员的 `GET /api/summary` 也会返回相同的 `runtime` 对象。
- `auth,upload,audioRead,asr,deepseek` 各有 `running,queued,limit`，表示已占用名额、等待、并发上限。上传的 `running` 等于正在上传的 `active` 加已获准待上传的 `reserved`，`queueMax` 为额外等候上限，`writes` 统计文件保存。回听和转写共用 `audioRead` 读取线程池。模型阶段还有 `queueMax,completed,averageMs,retried,failed`。平均耗时仅含本次服务启动以来成功完成的处理时间，不含等候时间。转写静音也算一次完成。
- `aiEnabled` 表示已开启自动处理。真实模型进程池的 `workers` 对象含进程总数、就绪数、忙碌数、启动中数量、重启次数。未创建进程池时为 null。就绪数为零时转写任务留在数据库等待。
- `system` 含 CPU 使用率 `cpuPercent`（首次采样前为 null）、整机内存 `totalMemoryBytes,freeMemoryBytes`、Node 内存 `nodeRssBytes` 与运行秒数 `uptimeSeconds`。接口不暴露录音、题目内容、用户信息、路径或凭据。
- 密码计算或录音接收名额耗尽且等候区已满，或排队超时，返回 429。上传过程超时返回 408，超过 45 MiB 返回 413，临时目录空间不足返回 507。保留本地录音，重试同一份作答请沿用原 `clientId`。
