# 开口练 1.9.3

2026 年 11 月 24 日的 iPhone 测试版，构建号 16。书架按四大题型陈列 25 本专题题本，共 1,051 道不同题目，1,052 个归类位置。题本沿横向书脊上下翻页，手拖和右侧滑轨共用双面纸张动效。银杏书签记录上次阅读位置。摇一摇会随机抽题，接入原有面试练习和复盘流程。

[下载本版安装包、网页、离线语音组件和翻页实录](https://github.com/NerdasMgl/kaikoulian/releases/tag/v1.9.3)

## 打开网页和 Demo

下载 Release 的 `kaikoulian-1.9.3-web.zip` 并解压。在解压目录运行以下命令，再打开 [完整题架](http://127.0.0.1:45389/slipcase/)。浏览器使用该地址保存本地练习进度。

```sh
python3 -m http.server 45389 --bind 127.0.0.1 --directory outputs
```

只看书架和翻页时，可以直接双击 `outputs/开口练-书架翻题外观预览.html`。完整练习页面保存在 `outputs/slipcase/`，与本版安装包中的 271 个网页资源文件一致。

## 恢复 iOS 工程

检出此标签，从同一 Release 下载 `kaikoulian-1.9.3-speech-runtime.tar.gz`，在仓库根目录解压。它包含设备与模拟器用的两个 XCFramework、中文转写模型、词表、语音活动检测模型和随附许可证。然后用 Xcode 打开工程。签名安装包适用于已登记、符合原签名条件的设备。自行构建时可在 Xcode 选择自己的签名团队。

```sh
tar -xzf kaikoulian-1.9.3-speech-runtime.tar.gz
open ios/Kaikoulian.xcodeproj
```

修改网页或题库后，可在仓库根目录重新生成资源，并检查题库和配套音视频。需要 Python 3 和 Node.js。Xcode 工程和 XcodeGen 配置均已保存。

```sh
python3 work/slipcase/assemble.py --release
node work/bookshelf-reader/build.cjs
```

## 归档内容

| 路径 | 内容 |
| --- | --- |
| `ios/` | 当前 iOS 工程、原生代码、图标、端侧转写桥接和运行库安装脚本 |
| `work/bookshelf-reader/` | 书页排版、纸张卷曲、双面绘制、触摸与滑轨交互 |
| `work/slipcase/` | 题架、取书和落书动效、练习与复盘、音视频素材、测试、资源生成与点评服务源码 |
| `work/xinjiang-bank/`、`work/ginkgo-3d/catalog.js` | 题库、题源、校正、评分模板和基础目录 |
| `materials/原始题本/`、`outputs/题库梳理-四类/` | 20 份导入原件、四类梳理清单和入库底稿 |
| `design/bookshelf/` | 已确认的书架原图、竖翻设计、纸张研究图、书面底图及排版实图 |
| `outputs/` | 发布版网页、两个 Demo 入口、手动和滑轨翻页、摇一摇、银杏续读演示 |
| `services/` | 此版继续使用的上海点评服务安装包，配置说明见 `work/slipcase/coaching/mobile/review/README.md` |
| `verification/` | 发布附件 SHA-256，WebKit 翻页与 App 集成验证源码 |

在四个发布附件的下载目录执行 `shasum -a 256 -c SHA256SUMS.txt` 可校验文件。真机验收对应 iPhone 18 Pro Max 与 iPhone 13 Pro 上的 1.9.3（16）。设备口令与在线点评密钥由原环境管理。仓库根部的 `InterviewPractice/` 及其同名工程是先前版本。此存档的项目入口为 `ios/Kaikoulian.xcodeproj`。
