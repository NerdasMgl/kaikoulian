"""Render the village-run scoring table into the teacher worksheet."""
import json
from pathlib import Path


def render(source, output):
    rubric = json.loads(source.read_text(encoding='utf-8'))
    lines = [
        '# 村跑单题评阅工作稿', '', '版本 ' + rubric['version'], '',
        '## 题目', '', rubric['question'], '',
        '## 评分标准', '',
        '| 评分维度 | 考查什么 | 0 档 | 1 档 | 2 档 | 3 档 |',
        '| --- | --- | --- | --- | --- | --- |',
    ]
    for row in [rubric['unifiedRules'], *rubric['criteria']]:
        cells = [row['label'], row['description'], *[row['levels'][str(n)] for n in range(4)]]
        lines.append('| ' + ' | '.join(cell.replace('|', r'\|') for cell in cells) + ' |')

    lines.extend([
        '', '## 两位老师共同评阅', '',
        '两位老师各自听完同一份匿名作答，按四项分别记下档位、原话位置和理由，再对照判断。', '',
        '| 作答编号 | 维度 | 老师各自判档 | 考生原话与时间 | 分歧理由及修订 |',
        '| --- | --- | --- | --- | --- |', '|　|　|　|　|　|', '',
    ])
    output.write_text('\n'.join(lines), encoding='utf-8')


if __name__ == '__main__':
    root = Path(__file__).resolve().parent
    render(root / 'village-run.json', root.parents[2] / 'outputs' / '村跑-单题评分工作稿.md')
