# 开口练入库底稿说明

这组文件把 998 道题转成开口练可直接读取的 `catalog` 结构，并给出 rubric 模板和样例。题库底稿仍在上一级 `question-bank.json`。

## 一、文件

| 文件 | 用途 |
|---|---|
| `catalog-bank.json` | 998 条 catalog 数据：`id/title/categories/paragraphs/source/tags/meta` |
| `catalog-bank.js` | 同上，挂到 `window.ginkgoBankCatalog`、`window.ginkgoBankQuestions`、`window.ginkgoBankData`，可直接用 `<script>` 引入 |
| `rubric-templates.json` | 综合分析/计划组织/人际关系/应急应变四套通用 rubric 模板 |
| `rubric-samples/` | 每类 2 道、共 8 道按模板实例化的 rubric 样例 |
| `question-bank.json` | 题库底稿（上一级目录），保留完整题干、来源、备注 |

## 二、catalog 字段

```json
{
  "id": "xj0001",
  "title": "综合分析001",
  "suggestedTitle": "驻村干部·政绩观",
  "titleAuto": true,
  "categories": ["analysis"],
  "paragraphs": ["题干第一段", "题干第二段（如有）"],
  "source": {"label": "来源", "note": "整理说明"},
  "tags": ["社会现象", "新疆专项"],
  "meta": {"typeLabel": "综合分析", "subtype": "社会现象", "bankId": "xj0001", "notes": ""}
}
```

- `title` 目前用“类型+序号”做中性标题，避免 998 道自动起名出现误导。
- `suggestedTitle` 是自动提取的候选短标题，只作改名参考；人工确认后再替换 `title`。
- `paragraphs` 多数为 1 段，长题干在中间句号处拆成 2 段。
- `categories` 只放一个主类，映射：综合分析 `analysis`、计划组织 `org`、人际关系 `people`、应急应变 `urgent`。
- `tags` 里保留子类；“组合题”和“新疆专项”也在这里。
- `source` 没有写 URL，避免把未经核验的链接带进 App；需要时可在 `source.url` 补。

## 三、怎么接进现有 catalog

现有 `catalog.js` 用 `window.ginkgoCatalog` 和 `window.ginkgoQuestions`。这组文件没有覆盖它们，而是挂在 `window.ginkgoBank*` 下，方便先预览、再合并。

合并时二选一：

1. **并行加载**：在现有 `catalog.js` 之后引入 `catalog-bank.js`，页面同时拿到老题库和银行题库。
2. **合并成一个题库**：把 `catalog-bank.json` 的 `questions` 追加到现有 `questions`，把 `groups` 的每个主题数组追加到现有 `groups`，再按现有 `catalog.js` 末尾的方式重建 `catalog`。

注意：现有题库有 `work`、`career` 两类，本次没有；合并时保留原有两类即可。

## 四、rubric 现状

`rubric-templates.json` 是四类通用模板，每类 4 个维度、每维度 0—3 级。`rubric-samples/` 里挑了 8 道题做实例化，用来验证 App 是否能正常读取。

目前**没有**批量生成 998 份逐题 rubric。原因是现有 rubric 是“每题一套可观测动作 + 正则命中”的精评结构，通用模板只能做兜底，不能替代逐题精写。建议：

- 先用模板让 998 道题都能“跑起来”；
- 再按新疆真题、兵团题、计划组织高频题优先，逐题精写 rubric；
- 精写时保留现有 `practice-rubrics.js` 的 `point(...)` 规则格式，模板版只作为默认评分。

## 五、统计

- 总题量：998
- 综合分析 436、计划组织 219、人际关系 177、应急应变 166
- 组合题 29 道：计划组织 16、应急应变 13
- 无图题删除 9 道
