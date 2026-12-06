# 考生端验证

2026 年 12 月 6 日，会议环境。浏览器运行截图用独立会议数据库里已经完成点评的模拟材料。录音验收使用合成中文 WAV，未采集个人环境声音。

| 验证 | 入口与证据 | 结果 |
|---|---|---|
| 手机尺寸及桌面网页 | [页面索引](页面/screens.json)，390 × 844 与 1280 × 860 | 用模拟账号实际登录 Next。题架显示 8 题。已交付样本有 3 条做得好、6 条欠缺，打开整份修改稿和修改对照时可见 8 处删除、10 处插入。|
| 单题提交、录音与受理 | [浏览器操作](单题录音.json)、[后续数据库回执](浏览器材料核对.json) | Chromium 取得录音就绪事件后开始回答。真实录音经 PUT 和 confirm 得到受理回执。这个约 5.6 秒的样本被转写，处理结果是作答材料不足，预留额度已释放。|
| 断网、刷新、结束后补传 | [三个独立场次](中断与恢复.json) | 录制中刷新和确认断网均保存为中断、消费 0、预留释放。另一场正常结束后故意中止上传，浏览器保留 finished 清单。刷新后同份原音成功进入处理，原截止时间相同。|
| 断网时开场 | [公网网页、数据库和余额](断网开场.json) | 已登录页面断网后开场失败。全新浏览器首次离线访问也无法建场。两项均核对后台，没有新增场次、扣次或预留。|
| 逐题思考模考 | [同一场次的原音、三份报告、总结和账本](逐题思考三题模考.json) | 两次切题后先思考 5.236 秒、5.465 秒，再开答。两句只在思考时播放的测试口令，单独回听均被识别。三份作答转写均排除了口令；整场交付后只消费一笔 3 次。|
| 整场连续录音、切题及长音频转写 | [浏览器与数据库同场回执](长录音与切题.json) | 集中思考 2 分钟后开麦，真实浏览器录制 10 分 47.710 秒，解码音轨 647.580 秒。三题共用同一原音，第一题连续回答超过 611 秒。三段转写均包含合成口令的最后几个词，逐题报告和整场总结已落库。|
| iOS 模拟器 | [实际登录页](页面/10-iOS模拟器-登录.png) | iPhone 17 Pro 模拟器，iOS 26.3，development build 和 Metro 已加载 RN 登录页。|
| 总计时、切题、刚开麦时中断 | [受控时钟测试](录音状态机.tap) | 3 个测试通过。包括第七分钟切题还有八分钟、逐题思考被排除在回答区间外，以及开麦确认前中断时只停录一次。|
| 安卓手机 | [产物和验收回执](端与安装包.json) | 完成 arm64 签名 APK 和 development build。当前 ADB 未列出连接的手机。|
| iPhone | [产物和验收回执](端与安装包.json) | 在已配对的 iPhone 18 Pro Max、iOS 27.2 上安装开发包及内嵌代码的独立包，设备回读版本 0.2.0（1）。Xcode 26.3 的开发磁盘映像无法提供这款手机的调试进程服务。安装走 Apple 系统安装服务。真机开麦、15 分钟、来电和断网尚无实际回执。|

工作台截图、ASR、模型调用、逐题报告及模考总结的运行材料分别在相邻的 `staff` 和 `processing` 目录。

## 复查入口

- Web：在仓库根目录运行 `pnpm --dir apps/web dev`。默认从本机 4721 访问，API 使用本机 4720。部署到子路径时，构建设置 `NEXT_PUBLIC_MEETING_BASE_PATH`；独立构建目录由 `MEETING_WEB_DIST` 指定。
- 手机：独立 APK 与 IPA 已包含 RN 代码，在登录页可查看或修改会议服务地址。开发包配合 `pnpm --dir apps/mobile start` 提供的 Metro 使用。
- 设备工程：运行 `pnpm --dir apps/mobile exec expo prebuild --no-install` 生成 iOS 和 Android 工程。iOS 使用 CocoaPods 和 Xcode 的 `app` scheme。安卓使用 JDK 17 和 Gradle Wrapper，本次独立包为 `:app:assembleRelease -PreactNativeArchitectures=arm64-v8a`。
- 状态机测试：`pnpm exec tsx --test apps/web/test/recorder.test.ts`。浏览器脚本在 `apps/web/test/`；需要 Chrome、Playwright 和独立测试服务。每个录音脚本的声源都应单独指定为已授权的合成 WAV。
- 代码入口：`apps/web/components/Learner.tsx`、`apps/web/components/Report.tsx`、`apps/mobile/App.tsx`、`apps/mobile/Report.tsx`；平台录音分别在 `apps/web/lib/browser-recording.ts`、`apps/mobile/native-capture.ts` 和 `apps/mobile/modules/protected-recording`。两端共用 `packages/domain/src/recorder.ts`、`packages/contracts/src/client.ts`。
