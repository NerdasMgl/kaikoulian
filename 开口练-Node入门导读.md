# 开口练 · 第一次读 Node.js 项目

开口练并发改造版 · [查看交互流程图](work/node-request-paths.html)。先看一名考生从打开网页到交卷的过程，再按需翻后面的文件索引。源码更新后行号可能变化，可以按函数名或接口路径查找。

**读这个项目时，先问自己两个问题。代码在哪儿运行？什么事会让这段代码开始执行？**

- 考生点按钮，浏览器执行 `public/` 里的 JavaScript。
- 网页向服务器发出请求，服务器上的 Node.js 调用 `server.cjs` 里的处理函数。
- 题目、账号和作答记录保存在 SQLite 数据库里，新录音单独存成文件。提交后负责转写和点评的是 `lib/auto.cjs`。

## 1　先分清网页、服务器和数据库

JavaScript 是编程语言。浏览器能运行它，Node.js 也能运行它。它们各自提供的工具不同。

| 在哪里 | 这套项目里的例子 | 能做什么 |
|---|---|---|
| 手机或电脑上的浏览器 | [student.js](public/student.js#L1287) | 显示题目、接收点击、录音、交卷 |
| 服务器上的 Node.js | [server.cjs](server.cjs#L152) | 接收请求，核实账号，决定允许读取或写入哪些数据 |
| 服务器上的 SQLite | [store.cjs](lib/store.cjs#L46) | 在 `kkl.db` 中保存题目、账号、作答、录音路径和点评 |
| 服务器上的录音目录 | [audio-storage.cjs](lib/audio-storage.cjs#L10) | 每份新录音单独存入 `recordings/`，文件名由服务器生成 |
| 服务器上的 Python | [speech.py](lib/speech.py#L95) | 在本机运行 SenseVoice，把语音变成文字 |
| 外部点评模型 | [coach.cjs](lib/coach.cjs#L140) | 通过接口接收题干、评分标准和回答文字，生成逐项判断和建议 |

浏览器和服务器各有自己的内存。即使两个文件都写着 `db`，含义也可能不同。[student.js](public/student.js#L1602) 的 `db.qs` 是当前页面拿到的题目列表。[store.cjs](lib/store.cjs#L48) 的 `db` 则操作服务器磁盘上的数据库。刷新页面后，网页会重新向服务器取数据。

## 2　Node.js 从哪一行开始干活

在终端里，`node 文件名` 的意思是让 Node.js 执行那个文件。`npm` 是随 Node.js 常见安装方式提供的工具。这里用它按名字运行项目预先写好的命令。

从 [package.json](package.json#L8) 可以查到，`npm start` 对应 `node server.cjs`。启动这个项目还要提供配置，后面的练习可以先跳过启动步骤。

**为什么文件名有的以 .js 结尾，有的以 .cjs 结尾？** 两者都写 JavaScript。`.cjs` 明确采用 Node 的 CommonJS 模块写法。模块就是可以被其他文件加载的一组代码。这里的网页通过 HTML 里的 `<script>` 加载 `.js` 文件。判断一个文件在哪里运行，要看谁加载了它。

比如 [server.cjs 第 3 行](server.cjs#L3) 写着 `const { loadBank, validRubric } = require('./lib/bank.cjs')`。从右往左读更容易。

1. 右边的 `require(...)` 加载题库模块。[bank.cjs 最后一行](lib/bank.cjs#L28) 列出它愿意提供给其他文件的两个函数。
2. 左边的花括号按名字取出这两个函数。`const` 表示这两个名字在当前作用范围内不能再被重新赋值。
3. `loadBank` 指向函数本身，`loadBank()` 才调用它。在 `bank.cjs` 中搜索 `function loadBank`，就能看到调用它时具体执行哪些步骤。

### 第一次读文件，按这个顺序走

| 去哪里看 | 发生了什么 |
|---|---|
| [server.cjs 的 require](server.cjs#L2) | `require('node:http')` 加载 Node.js 自带的网络工具。`require('./lib/bank.cjs')` 加载本项目的题库工具。`./` 从当前代码文件所在目录算起。 |
| [函数声明](server.cjs#L13) | 读到 `function start(...)` 时，Node 记下这段做法，等到有人调用 `start(...)` 才执行里面的代码。 |
| [module.exports](server.cjs#L475) | `module.exports = { start }` 让其他文件能取到这个函数。`require.main === module` 判断本文件是否被直接启动。测试可以单独取出 `start`，自己提供临时数据库。 |
| [调用 start](server.cjs#L495) | 正常启动时，从 `process.env` 读取地址等配置，调用 `start(...)`，等它返回服务器对象后再调用 `listen(...)`。 |
| [进入 start](server.cjs#L42) | 加载题库，检查配置，打开数据库，清理上次意外中断的录音文件，准备上传名额和 AI 队列。启用 AI 时，会启动常驻的语音识别进程。 |
| [http.createServer](server.cjs#L460) | 创建服务器，登记“收到请求时调用谁”，最后把服务器对象返回给调用者。 |
| [server.listen](server.cjs#L498) | 开始监听，默认在服务器本机的 `127.0.0.1:4298` 等请求。监听还开着，程序就能持续服务。 |
| [route](server.cjs#L152) | 每收到一次 HTTP 请求，就调用一次 `route(req, res)`。两名考生各发一次请求，会各自得到一对 `req` 和 `res`。 |

**一个容易卡住的地方**　为什么读到文件末尾的 `start(...)` 又要回到文件前面？因为函数的定义位置和调用位置可以相隔很远。读程序要跟着函数调用走。

### 三类事情分别在什么时候发生

- **启动时**加载模块，初始化数据库，登记处理请求的函数，开始监听。
- **收到请求时**判断用户要什么，检查权限，读取或保存数据，回复这次请求。
- **后台有任务时**继续做转写和点评。已有结果写入数据库，用户以后还可以查看。

## 3　跟一遍真实功能，考生怎么拿到题目

下面假定试用已开放，考生已经登录并同意当前试用说明。线上入口依照这份项目提供的部署配置说明。

1. **先拿网页。** 浏览器访问 `/kkl-pilot/`。按 [Nginx 配置](deploy/location-kkl-pilot.conf#L3)，外部 HTTPS 请求转给本机的 Node 服务，转发时去掉前缀。Node 看见 `/`，由 [files](server.cjs#L34) 返回 [index.html](public/index.html#L13)。页面再加载样式和脚本。
2. **确认身份。** [common.js](public/common.js#L377) 的 `init()` 先查 `/api/me`，决定显示登录页、授权页、考生端还是工作台。首次登录和注册共用 [登录接口](server.cjs#L194)，身份信息由服务器根据浏览器带来的登录凭证核对。
3. **要题目和历史记录。** [startStudent](public/student.js#L1785) 调用 [refresh](public/student.js#L1594)。它用 `Promise.all` 同时发出两个请求，首次打开时也检查本机是否有未确认的录音。等结果都回来再更新页面。点进某道题时，经常已经有题面了。
4. **把请求发出去。** [common.js 的 api](public/common.js#L22) 把 `window.api('/questions')` 拼成请求地址。这里没有传第二个参数，就用 GET 读取数据，浏览器通过 `fetch` 发出请求。
5. **服务端处理。** [route](server.cjs#L152) 读出地址和请求方法。它核对登录、批次和授权，然后走到 [题库接口](server.cjs#L261)。[sendCatalog](server.cjs#L129) 在内存里分别保留两份题目列表。考生版只含已上线题目，老师和管理员使用的版本也含下线题。首次取某一版时查询 SQLite，下一位同类用户通过身份核对后可以直接复用结果。
6. **返回并显示。** [res.end(entry.bytes)](server.cjs#L139) 把这份已转成 JSON 的题目列表发回。网页用 [r.json()](public/common.js#L29) 把文本读成 JavaScript 数据，再由 [render](public/student.js#L1572) 画出页面。

题目[上下线](server.cjs#L276)或[发布新版评分细则](server.cjs#L289)时，两份缓存都会清空。其他连接修改数据库后，服务也会检查版本并重新读取。个人作答和历史版本不进入这两份缓存。

### 拆开读一段真实代码

从 [server.cjs 的健康检查接口](server.cjs#L180) 入手，按原意排版如下。

```js
if (p === '/api/health' && !post) {
  return out(res, { app: 'kaikoulian', ok: true, ...round })
}
```

| 写法 | 用这段代码理解 |
|---|---|
| `req` / `res` | 前者装着收到的请求，后者用来给这次请求发送回复。 |
| `p` / `post` | [解析请求](server.cjs#L155)时取得路径，并判断请求方法是否为 POST。 |
| `if`、`===`、`&&`、`!` | 如果路径等于健康检查地址，并且这次没有使用 POST，就执行大括号里的内容。 |
| `{ app: 'kaikoulian', ok: true, ...round }` | 组成一个带字段的对象。`...round` 把当前试用批次的各个字段也放进去。 |
| `out(res, ...)` | 这是项目自己写的[辅助函数](server.cjs#L16)。其中的 `res.end(...)` 真正把内容发回并结束这次回复。 |
| `return` | 从本次函数调用返回，不再继续匹配后面的地址。服务器依旧运行。 |

按请求路径和方法分配处理代码的过程叫**路由**。这个项目大量使用 `if` 做路由。找功能时，先在 `server.cjs` 搜接口路径，往往比从头翻文件快。

## 4　交卷成功之后，为什么还要等 AI

假设考生提交了一道 RG-028，并且已经开启 AI 点评。发生了两件时间上分开的事。

**第一件事，确认录音已经保存。**

1. **先申请名额。** [student.js](public/student.js#L1287) 启动交卷时，先尝试在本机[加密暂存](public/upload-cache.js#L61)录音，再由 [common.js](public/common.js#L82) 用 `POST /api/uploads/prepare` 发送题号、版本、时长和提交编号等少量信息。
2. **排到再传。** [上传队列](lib/upload-queue.cjs#L58) 按先后顺序分配名额。看到 `queued` 时，网页显示排队位置，隔一会儿再问一次。收到 `ready` 后，网页带着一次性凭证 `X-Upload-Ticket`，通过 [POST /api/recordings](public/common.js#L34) 发送录音。停止等待时，网页可用 `POST /api/uploads/cancel` 释放排队位置或预留名额。
3. **先写文件，再记作答。** [upload.cjs](lib/upload.cjs#L50) 边收边写，确认文件写好后才调用 [commit](server.cjs#L323)。服务端再次核对账号、批次、题目和录音格式，把作答、文件路径和符合授权条件的 AI 任务一起写入数据库。成功后返回 HTTP 201 和作答编号。
4. **断线先查结果。** 网页用原来的 `clientId` 再申请一次。若服务器仍在接收，返回 `uploading`，网页继续等待。若[已经保存](server.cjs#L313)，直接返回 `saved` 和作答编号，避免再次传整份录音。网页确认成功后清除本机暂存。

页面意外关闭时，成功暂存但尚未确认的录音，在同一登录会话和批次内最多可恢复 24 小时。考生可回听后决定是否重新提交。若浏览器无法暂存，仍能交卷，确认成功前应保持页面打开。

**第二件事，后台根据录音生成报告。**

1. [auto.cjs](lib/auto.cjs#L61) 为每道题登记一个任务，安排稍后执行。一次三题模考共用一份录音，分别处理三个时间段。
2. [pump](lib/auto.cjs#L127) 查看转写和点评各有多少空位。[录音读取线程](lib/audio-reader.cjs#L22) 根据路径读取新录音，也能从 SQLite 读取旧录音。随后把[转写任务](lib/auto.cjs#L176) 分给空闲的 [Python 进程](lib/asr-pool.cjs#L105)。进程启动时，[speech.py](lib/speech.py#L193) 加载一次 SenseVoice，之后可以接连处理多道题。
3. 转写文字存入数据库后，这道题进入点评队列。[review](lib/auto.cjs#L190) 取出作答时的评分版本。独立的 [coach-service.cjs](lib/coach-service.cjs#L28) 通过 [coach.cjs](lib/coach.cjs#L140) 把本题题干、文字和评分细则发给 DeepSeek。程序检查回答格式，按七项权重算分，把[报告写回数据库](lib/auto.cjs#L230)。
4. [报告页](public/student.js#L1540) 用作答编号反复查询 [记录接口](server.cjs#L355)。每次都是新的 HTTP 请求。页面离开后只要授权仍有效，已提交的任务仍可继续。未开启 AI 时不创建这些点评任务，老师仍可[提交人工点评](server.cjs#L412)。

考生和老师[回听录音](server.cjs#L382)时也使用这组读取线程。播放器可以只请求某一段，服务器在发出录音前还要核对权限。

### Node.js 如何一边等 AI，一边回答别人

一个 `Promise` 表示以后才会有结果的操作。带 `async` 的函数返回 Promise。`await` 表示当前函数后续的步骤需要等这个结果。

考生甲已经交卷，后台正在等 DeepSeek 返回。考生乙此时请求题库，Node 可以先执行乙的 `route`。等网络结果到了，再接着执行甲那段函数剩余的代码。这种安排“现在哪段代码可以继续执行”的机制叫**事件循环**。

分清下面三件事，就容易理解服务如何同时为多人工作。

- **同时发出请求。** 网页用 [Promise.all](public/student.js#L1600) 同时请求题库和记录。服务器为每次请求分别调用 `route`。
- **每种任务有自己的名额。** 甲等点评时，乙已经可以转写。管理员可在工作台[服务运行状态](public/studio.js#L232)查看正在处理和等待的数量。数据来自 [GET /api/runtime](server.cjs#L201)。
- **给函数加上 async 并不会让所有工作自动并行。** [store.cjs](lib/store.cjs#L48) 用同步 SQLite。主线程执行耗时的数据库操作时，其他请求在主线程上的处理会等待。把录音读取分给工作线程，可以减少这种等待。

下表列出各环节的并发数和上传等候位。[代码默认值](lib/config.cjs#L6)在对应参数未设置时生效，显式配置优先。[扩容后起测模板](deploy/concurrency.env.example)适合资源增加后试跑，实际承载量要靠压测确认。

| 环节 | 配置项 | 代码默认值 | 扩容后起测模板 |
|---|---|---:|---:|
| 注册、登录共用的密码计算 | `AUTH_CONCURRENCY` | 2 | 4 |
| 上传名额，含已预留和正在上传的录音 | `UPLOAD_CONCURRENCY` | 8 | 20 |
| 额外等候位，填 0 可关闭排队 | `UPLOAD_QUEUE_MAX` | 300 | 300 |
| 上传结束后确认文件已写入磁盘 | `UPLOAD_PREPARE_CONCURRENCY` | 1 | 2 |
| 回听和转写共用的录音读取 | `AUDIO_READ_CONCURRENCY` | 2 | 2 |
| SenseVoice 转写 | `ASR_WORKERS` | 2 | 2 |
| DeepSeek 点评 | `DEEPSEEK_CONCURRENCY` | 2 | 4 |

**假设 300 人同时交卷，初始没有其他上传。** 用扩容模板时，前 20 人先传录音，另外 280 人在网页上等待。每空出一个名额，就轮到下一人。未加载配置时，前 8 人先传，另外 292 人等待。排队时只交换少量信息，整份录音还留在考生设备上。

默认最多排队 180 秒，拿到名额后需在 30 秒内开始上传，开始后另有 240 秒接收时限。关闭排队后仍能上传，名额用完时返回 HTTP 429，提示稍后重试。旧客户端直接上传时也占用同一批名额，满额时直接返回 429。

转写队列已满时，系统仍会保存录音，提示老师稍后重试。已经存下转写的题目，重试点评时会复用文字。并发上限可根据服务器资源调整，详见[并发配置说明](deploy/CONCURRENCY.md)。

## 5　按文件名查功能

下列链接指向这份工程里的文件。只阅读源码时，部署和生成脚本都无需运行。

### 根目录 · 入口和说明

| 文件 | 用途 |
|---|---|
| [package.json](package.json) | 项目名称、版本、Node 版本要求、启动和测试命令。这里没有列出第三方 npm 依赖。 |
| [server.cjs](server.cjs) | 主入口，创建 HTTP 服务、分发请求、检查身份、读写数据、返回结果。 |
| [README.md](README.md) | 产品功能、试用方法、版本背景和验证说明。这份 Node 目录没有附带文中提及的原生 iOS 和 Android 工程。 |
| [API.md](API.md) | 网页和服务端约定怎样传数据，包括路径、方法、参数和返回内容。 |
| [.gitignore](.gitignore) | 告诉 Git 哪些本地文件默认不纳入版本管理，例如数据库、环境配置和签名文件。 |

### lib/ · 16 个服务端模块

| 文件 | 用途 |
|---|---|
| [config.cjs](lib/config.cjs) | 读取并检查各项并发数、排队上限、超时和重试参数。 |
| [runtime.cjs](lib/runtime.cjs) | 汇总系统资源使用情况，连接本机转写进程和点评服务。 |
| [gate.cjs](lib/gate.cjs) | 管理并发名额，先排队的先进入。供密码计算、录音写入确认和读取使用。 |
| [upload-queue.cjs](lib/upload-queue.cjs) | 分配上传名额、报告排队位置、校验一次性凭证，释放过期或取消的名额。 |
| [upload.cjs](lib/upload.cjs) | 分块写入临时文件，确认整份录音已存好，处理超时、中断和保存失败。 |
| [audio-storage.cjs](lib/audio-storage.cjs) | 根据作答编号生成文件名、核对录音路径，按需读取文件片段。 |
| [audio-reader.cjs](lib/audio-reader.cjs) | 启动读取线程，从文件或旧数据库取出整条或部分录音，供回听和转写使用。 |
| [bank.cjs](lib/bank.cjs) | 读取本地题库，检查 300 个题号、每题 7 项评分依据以及总分 100 分。 |
| [store.cjs](lib/store.cjs) | 创建数据库、导入初始题目、管理批次、记录待清理的录音文件、核验清理结果。 |
| [accounts.cjs](lib/accounts.cjs) | 注册、密码校验、登录码绑定、老师申请审核、限制过多登录尝试。 |
| [auto.cjs](lib/auto.cjs) | 保存 AI 授权，登记任务，分别调度转写和点评，处理取消与重试。 |
| [recognition.cjs](lib/recognition.cjs) | Node 与 Python 的连接处。传入音频和时间段，收回转写结果。 |
| [asr-pool.cjs](lib/asr-pool.cjs) | 管理常驻的 Python 进程，分配转写任务，处理进程退出及重启。 |
| [speech.py](lib/speech.py) | 解码音频、找出有人说话的片段、用 SenseVoice 转成带时间的文字。 |
| [coach-service.cjs](lib/coach-service.cjs) | 提供本机点评服务，单独运行时读取模型凭据。主程序通过它提供的函数提交点评请求。 |
| [coach.cjs](lib/coach.cjs) | 准备模型输入、给出点评要求、请求模型、核验证据、计算分数、整理改写建议。 |

### public/ · 21 个网页文件

HTML 提供页面结构，CSS 管样式，JS 处理交互，WebP 是图片。同一个页面可以同时加载多个 CSS 和 JS 文件。

| 文件 | 用途 |
|---|---|
| [index.html](public/index.html) | 考生端入口，加载考生脚本和样式。 |
| [studio.html](public/studio.html) | 教研老师和管理员的入口，加载工作台脚本和样式。 |
| [privacy.html](public/privacy.html) | 独立的隐私说明页。 |
| [common.js](public/common.js) | 两端共用的请求、登录、同意说明、登录状态检查和录音上传。 |
| [upload-cache.js](public/upload-cache.js) | 加密暂存未确认的录音，恢复时核对登录会话和批次，清除已确认或过期的暂存。 |
| [student.js](public/student.js) | 考生端的题库、入门课、计时、录音、模考、回放与报告。 |
| [studio.js](public/studio.js) | 工作台的统计、管理员运行状态面板、账号和试用管理、评分细则修改、回听和人工点评。 |
| [icons.js](public/icons.js) | 共用图标和品牌标志。 |
| [base.css](public/base.css) | 基础颜色、文字、按钮和输入框。 |
| [common.css](public/common.css) | 登录、注册和授权说明等共用界面。 |
| [refine.css](public/refine.css) | 对两端已有布局和样式做补充调整。 |
| [learn.css](public/learn.css) | 考生练习界面的基础布局、手机适配。 |
| [courses.css](public/courses.css) | 入门课程和课程练习的样式。 |
| [student.css](public/student.css) | 考生端的录音状态、播放器、报告等具体样式。 |
| [desk.css](public/desk.css) | 教研工作台框架和导航。 |
| [rg028.css](public/rg028.css) | 评分细则、试评、质检界面的样式，也用于其他题目。 |
| [studio.css](public/studio.css) | 工作台的成员管理、图表、点评等具体样式。 |
| [book.webp](public/book.webp) | 入门课程配图。 |
| [mic.webp](public/mic.webp) | 单题练习配图。 |
| [timer.webp](public/timer.webp) | 模考配图。 |
| [notes.webp](public/notes.webp) | 笔记插图资源，当前页面脚本中未找到明确引用。 |

### data/ · 6 份初始题库材料

| 文件 | 用途 |
|---|---|
| [bank.json](data/bank.json) | 300 道题的题号、题型、标题、题干与来源信息。 |
| [ZH.json](data/ZH.json) | 75 道综合分析题的初始评分细则。 |
| [ZZ.json](data/ZZ.json) | 75 道组织管理题的初始评分细则。 |
| [RG.json](data/RG.json) | 75 道人际沟通题的初始评分细则。 |
| [YJ.json](data/YJ.json) | 75 道应急应变题的初始评分细则。 |
| [prototype.json](data/prototype.json) | RG-028 的完整示例，供生成和核对使用，已包含在 300 道题中。 |

**为什么改了 JSON，已有服务可能没变化？** [seed](lib/store.cjs#L143) 仅在题目表为空时导入初始内容。之后页面查询数据库，老师发版也写入数据库。重启时仍会核验本地题库，但不会把新改的 JSON 自动覆盖到已有题目上。

### 运行后的数据目录

默认使用启动目录下的 `private/`。部署示例通过 `KKL_DATA` 指向 `/var/lib/kkl-pilot/`。**迁移或备份时要一起保留 `kkl.db` 和 `recordings/`。**

- **新录音**放在 `recordings/作答编号.audio`。数据库中的 `records` 记录作答人、题号、时长等，`audio_files` 记录文件路径。
- **旧录音**继续保存在数据库的 `audio` 表，音频本身以二进制数据（BLOB）保存。升级后仍可回听和转写，无需先搬动旧录音。
- **撤回试用或结束批次**时，服务端[停止相关上传](server.cjs#L62)，清理相应的数据库记录和录音文件。文件操作中断时，`audio_pending` 会保留待处理编号，主服务[重启时清理](lib/store.cjs#L113)。正常重启会保留已提交的作答和录音。

### generate/ · 4 个准备材料的工具

| 文件 | 用途 |
|---|---|
| [zhzz.cjs](generate/zhzz.cjs) | 重新生成并写入 ZH、ZZ 两份细则文件。 |
| [rgyj.cjs](generate/rgyj.cjs) | 重新生成并写入 RG、YJ 两份细则文件，保留 RG-028 示例。 |
| [offline.cjs](generate/offline.cjs) | 用本地题库生成考生离线练习页和老师评分细则页。 |
| [reader.html](generate/reader.html) | 上述两份离线页面共用的模板。 |

### tests/ · 自动化测试和本地压测

| 文件 | 核对内容 |
|---|---|
| [config.test.cjs](tests/config.test.cjs) | 核对配置、非法输入和独立点评服务的并发上限。 |
| [upload-queue.test.cjs](tests/upload-queue.test.cjs) | 申请和释放名额、排队顺序、重复申请、零等候位、排队与凭证超时。 |
| [web-upload.test.cjs](tests/web-upload.test.cjs) | 网页申请名额、断线重试、加密暂存、恢复和清理。 |
| [upload.test.cjs](tests/upload.test.cjs) | 分块接收、文件写入、超时、断线和上传失败清理。 |
| [audio-cleanup.test.cjs](tests/audio-cleanup.test.cjs) | 新旧录音清理、异常中断后的恢复、只读核验。 |
| [audio-reader.test.cjs](tests/audio-reader.test.cjs) | 整条和分段读取、取消、超时、队列上限、关闭及恢复。 |
| [asr-pool.test.cjs](tests/asr-pool.test.cjs) | 用模拟进程核对任务隔离、常驻复用、超时和崩溃恢复。 |
| [pipeline.test.cjs](tests/pipeline.test.cjs) | 用模拟模型核对转写与点评的并发、队列满时的处理、重试和授权撤回。 |
| [load-local.cjs](tests/load-local.cjs) | 通过 `npm run test:load` 在本机模拟多人注册、登录、查询和交卷。使用临时数据库和模拟 AI。 |
| [system.test.cjs](tests/system.test.cjs) | 用临时数据库串起登录、授权、录音、点评、批次清理等 HTTP 流程。 |
| [accounts.test.cjs](tests/accounts.test.cjs) | 账号注册、密码、审核、旧账号绑定和权限。 |
| [login.test.cjs](tests/login.test.cjs) | 登录与注册页面的按钮、提示和跳转。 |
| [consent.test.cjs](tests/consent.test.cjs) | 试用授权、AI 单独选择和撤回。 |
| [tabs.test.cjs](tests/tabs.test.cjs) | 同一浏览器开两个入口时，登录和退出是否互相影响。 |
| [visibility.test.cjs](tests/visibility.test.cjs) | 页面切到后台再返回、断网重连、会话发生变化。 |
| [student.test.cjs](tests/student.test.cjs) | 考生选题、麦克风、录音、交卷和回听。 |
| [course-inplace.test.cjs](tests/course-inplace.test.cjs) | 入门课在原位置作答、查看解析及滚动行为。 |
| [studio.test.cjs](tests/studio.test.cjs) | 教研工作台、评分细则、成员管理和试用管理。 |
| [auto.test.cjs](tests/auto.test.cjs) | 用模拟转写和点评验证任务排队、取消、重试和恢复。 |
| [coach.test.cjs](tests/coach.test.cjs) | 用模拟模型回复验证计分、引用原句、改写以及异常处理。 |

### deploy/ · 18 个服务器部署与检查文件

这些是 Linux 服务器的运维材料。理解本地网页和 Node 逻辑时，可以先跳过此目录。

| 文件 | 用途 |
|---|---|
| [README.md](deploy/README.md) | 部署环境、升级流程、核验步骤和数据清理说明。 |
| [CONCURRENCY.md](deploy/CONCURRENCY.md) | 并发参数含义、压测和扩容时的调整方法。 |
| [concurrency.env.example](deploy/concurrency.env.example) | 服务器扩容后可用的并发压测起始值。 |
| [upgrade-concurrency.sh](deploy/upgrade-concurrency.sh) | 将已有的账号版服务升级到支持并发配置的版本。 |
| [enable-standalone-ai.sh](deploy/enable-standalone-ai.sh) | 为新安装的服务配置独立的语音识别和点评环境。 |
| [check-asr.cjs](deploy/check-asr.cjs) | 在 Linux 上用合成静音检查本机转写环境。 |
| [install.sh](deploy/install.sh) | 在新服务器安装主服务，创建配置和目录，启用服务和定时器。 |
| [attach.sh](deploy/attach.sh) | 针对已有站点调整 Nginx 配置，接入试用路径。 |
| [location-kkl-pilot.conf](deploy/location-kkl-pilot.conf) | 将外部试用地址转给本机的 Node 进程，设置上传和连接限制。 |
| [kkl-pilot.service](deploy/kkl-pilot.service) | 让 Linux 的服务管理器启动并维护主程序。 |
| [kkl-coach.service](deploy/kkl-coach.service) | 单独启动本机的点评服务。 |
| [kkl-purge.service](deploy/kkl-purge.service) | 单次运行清理检查，处理过期会话和已到期的旧批次。 |
| [kkl-purge.timer](deploy/kkl-purge.timer) | 每分钟触发一次清理检查。新版试用批次由管理员明确结束。 |
| [upgrade-ai.sh](deploy/upgrade-ai.sh) | 旧版升级脚本，在已有部署环境中准备、检查、启用 AI 功能。 |
| [upgrade-members.sh](deploy/upgrade-members.sh) | 旧版升级脚本，使用原数据库升级账号管理功能。 |
| [voice-fixture.py](deploy/voice-fixture.py) | 生成测试用的合成录音。 |
| [probe-ai.cjs](deploy/probe-ai.cjs) | 用临时数据库和合成语音验证真实 AI 流程，会消耗模型额度。 |
| [verify-live.cjs](deploy/verify-live.cjs) | 检查已部署站点、登录和题库。传入特定参数还可以开启首轮试用。 |

## 6　三个可以直接试的只读练习

在项目根目录的终端里执行。它们只读取本地文件，不启动网络服务，不登录线上账号，也不调用 AI。命令中的 `-p` 会显示表达式的结果，`-e` 会执行后面引号里的 JavaScript。

**练习一　找出 npm start 究竟执行什么**

```sh
node -p 'require("./package.json").scripts.start'
```

结果是 `node server.cjs`。这说明启动文件是由项目命令指定的，文件名可以由开发者决定。

**练习二　看看别的文件能从 server.cjs 拿到什么**

```sh
node -p 'Object.keys(require("./server.cjs"))'
```

结果是 `[ 'start' ]`。这里加载了文件，但没有调用 `start()`，因此不会打开监听端口。部分 Node 版本还会显示内置 SQLite 的实验性提示。

**练习三　读取题库里的 RG-028**

```sh
node -e 'const { loadBank } = require("./lib/bank.cjs")
const items = loadBank()
console.log(items.length)
console.log(items.find(q => q.id === "RG-028").title)'
```

第一行拿到函数，第二行执行它。后两行分别显示题目总数 `300` 和题名“领导临时调整工作要求｜团队成员已经产生情绪”。`q => q.id === "RG-028"` 的意思是逐个看题号，找到第一个匹配项。

### 准备真正启动时

[package.json](package.json#L6) 声明 Node.js 至少为 22.22.0。正常启动会读取 `KKL_ORIGIN`、`KKL_OPERATOR`、`KKL_CONTACT` 和 `KKL_ADMIN`，还会打开或创建数据库。要在本机练习，应使用单独的测试配置和空数据目录。AI 功能另需本地语音模型、Python 环境和独立点评服务。读懂上述三条只读命令，无需配置这些服务。
