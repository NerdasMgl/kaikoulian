import test from 'node:test';
import assert from 'node:assert/strict';
import { containsRating } from '../../packages/domain/src/learner-language';
import { explanation } from '../../packages/domain/src/coaching';

test('B15 新旧点评都能识别数字、档位和星级',()=>{
  for (const text of ['得分为 76','这次给六分。','本次八十二分。','你这次的评分是良好','整体 B档','评分：A','rating B','87/100','给你三颗星','☆','A+','这次五星']) {
    assert.equal(containsRating(text),true,text);
    assert.throws(()=>explanation(text,'判断'),undefined,text);
  }
});
test('B15 保留答题原有的时刻、时长、分工与定性说明',()=>{
  for(const text of ['13点30分提前到岗','下午两点十五分到岗','计划让大家分组，五分钟后集合','助教的分工说得十分清楚','3分钟内完成核对','社区设立100个服务点','提前核对餐食和路线','我打了三个电话确认时间']) {
    assert.equal(containsRating(text),false,text);
    assert.equal(explanation(text,'判断'),text);
  }
});
