# 开口练 · 有声摇一摇题匣

2026-11-20 的桌面浏览器原型。归档标签为 `prototype-slipcase-shake-foley-2026-11-20`。上一个左右滑题匣版本保存在 `prototype-slipcase-side-swipe-2026-11-20`。

## 取回并打开

用有权读取此私有仓库的 GitHub 账号运行以下命令。

```sh
git clone --depth 1 --branch prototype-slipcase-shake-foley-2026-11-20 https://github.com/NerdasMgl/kaikoulian.git kaikoulian-slipcase
cd kaikoulian-slipcase/prototypes/paper-slipcase
python3 -m http.server 8000 --bind 127.0.0.1 --directory outputs
```

在浏览器打开[六格题匣](http://127.0.0.1:8000/slipcase/)。点首页「摇一摇」，整匣带着文件夹回摆，一张题卡从所属文件夹滑脱，落到匣前。点落下的卡片可读题，向下拖动可收回。首页扬声器按钮可开关音效。

也可以点「组织管理」→「活动组织」，左右滑动浏览题卡。题卡对准红针时响一下，点击或向上拖动当前卡片可展开题干。

## 源文件和复原

`outputs/slipcase/` 保存可运行的预览。`work/slipcase/` 保存源码、音效合成和图片，`tests/` 保存浏览器交互检查，`work/ginkgo-3d/catalog.js` 保存本版题库。在本目录执行 `python3 work/slipcase/assemble.py` 可重新生成预览。
