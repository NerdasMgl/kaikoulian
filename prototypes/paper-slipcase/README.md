# 开口练 · 左右滑题匣

2026-11-20 的桌面浏览器原型。版本标签为 `prototype-slipcase-side-swipe-2026-11-20`。

## 取回并打开

在一个新目录中运行以下命令，需要 GitHub 账号具有此私有仓库的读取权限。

```sh
git clone --depth 1 --branch prototype-slipcase-side-swipe-2026-11-20 https://github.com/NerdasMgl/kaikoulian.git kaikoulian-slipcase
cd kaikoulian-slipcase/prototypes/paper-slipcase
python3 -m http.server 8000 --bind 127.0.0.1 --directory outputs
```

浏览器打开 [六格题匣](http://127.0.0.1:8000/slipcase/)。点「组织管理」再点「活动组织」。从 01 左滑到 02，从 01 右滑到 03。题卡对准红针时响一次，点当前卡片可读题干。

## 源文件与还原

`outputs/slipcase/` 是可直接打开的静态原型。`work/slipcase/` 保存题匣、纸卡、音效的源码及图片，`work/ginkgo-3d/catalog.js` 保存本版使用的题库。

在本目录运行 `python3 work/slipcase/assemble.py` 即可从源文件重新生成预览。要恢复到原型工作区，可以把该版本的 `work/` 和 `outputs/` 复制到一个新目录中使用。
