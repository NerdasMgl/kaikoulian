# 开口练

开口练包含考生端和教研磨题工作台。iPhone、iPad、安卓和浏览器共用考生界面和云端题库。工作台从 V0 开始打磨每道题的评分细则。

在 [GitHub Releases](https://github.com/NerdasMgl/kaikoulian/releases) 找已发布版本和随版文件。每个发布标签固定当时的源码，主分支保存后续开发。1.12.0（构建 19）的 [发布清单](releases/1.12.0.json) 记录了网页和两个正式测试包的 SHA-256。原签名安装包由受邀分发渠道提供，内置的设备注册配置由发布人管理。

| 目录 | 用途 |
| --- | --- |
| `work/slipcase`、`work/bookshelf-reader` | 考生网页、录音交互、记录和点评，也是两端 App 的界面源文件 |
| `ios`、`android` | App 原生工程和语音功能 |
| `work/review-desk`、`work/review-notebook` | 云端 API、教研工作台、逐题细则和试评 |
| `work/kaikoulian-question-intake` | Agent 搜题说明和投递工具 |
| `releases` | 发布清单和各版打包时的考生题库快照 |
| `InterviewPractice`、`backend` | 项目早期原型 |

## 还原 1.12.0 的考生界面

在项目根目录运行。下面两条命令分别生成云端静态界面和手机打包资源，两者使用同一份随版题库。

```sh
python3 work/slipcase/build_mobile.py work/learner-site --catalog releases/catalogs/1.12.0.json
python3 work/slipcase/build_mobile.py --catalog releases/catalogs/1.12.0.json
```

iOS 的模型和框架可用 `python3 ios/SpeechRuntime/prepare.py` 下载并校验。测试分发所需的注册配置放在 `outputs/mobile-release/test-build.json`。证书、密钥、设备注册配置、考生提交、原始录音及业务数据库由部署环境单独保管。旧版项目与历史资料可从原有提交和备份分支查阅。
