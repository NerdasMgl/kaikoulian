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

## 后续同步

这台开发 Mac 在 main 上每次提交后会向 GitHub 推送。换开发机器时，在可信的项目副本里运行一次 `git config --local core.hooksPath .githooks` 即可使用同一流程。推送失败时，本机提交仍然保留，恢复连接后可以重试。

发布时根据随版的源码、题库快照和最终产物写入 `releases/<版本>.json`，创建对应的 GitHub 标签及 Release。在切换线上版本前运行：

```sh
python3 tools/release/check_github.py --version "$VERSION" --build "$BUILD" \
  --android "$APK" --ios "$IPA" --web-dir "$WEB_DIR"
```

GitHub Release 提供可直接展开的网页，以及使用本机恢复密钥加密的签名安装包。解密后的 APK、IPA 可与发布清单中的校验值比对。项目的原始备份分支和旧标签继续保留。

要从已经核准的构建生成 GitHub 附件，运行下列命令。工具会按清单校验、加密，并试解密一遍，最后打印附件目录。发布时将该目录的四个文件附到绑定源码标签的 GitHub Release。

```sh
python3 tools/release/prepare_assets.py --version "$VERSION" --build "$BUILD" \
  --android "$APK" --ios "$IPA" --web-dir "$WEB_DIR" \
  --key-file "$HOME/Library/Application Support/Kaikoulian/backup-recovery/drive-restore.key"
```
