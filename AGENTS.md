# 开口练协作约定

跟用户讲的时候像给五岁的小孩讲，先讲清结果，需要时再深入。

## 源码和发布

- 这个工作目录直接跟踪私有仓库 NerdasMgl/kaikoulian。日常改动完成并验证后，提交项目源码，推送当前开发分支；在 main 上通过 `git rev-parse HEAD` 与 `git ls-remote origin refs/heads/main` 核对同步结果。编写中的内容可以留在工作区。
- 正式发布绑定一个不可移动的标签和对应 GitHub Release。同一版本号再次发新构建时使用 vX.Y.Z-build.N。main 可以有未上线的后续改动。
- 将本次题库和发布清单放在 releases，登记安卓、iOS 和网页产物的校验值。在发布脚本向线上写入前调用 tools/release/check_github.py，并向它提供待发的产物。签名包在 GitHub 的归档沿用本机恢复密钥加密。
- 只提交代码、可分发资源和已确认的公开题库。原始考生材料、设备邀请码、数据库、恢复密钥和签名凭据存放在业务或签名环境。GitHub 同步不会改写云端数据。
