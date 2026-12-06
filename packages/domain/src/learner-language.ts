/** Rating labels are excluded from learner-facing feedback. Verbatim source material is kept separately. */
export function containsRating(text: string): boolean {
  const s = text.normalize('NFKC');
  if (/[★☆⭐]/u.test(s)) return true;
  if (/(?:评分|估分|得分|打分|总分|满分|分数|档位|星级|评级|等级|评为)\s*[:：]?\s*(?:为|是|约|达到|属于)?\s*(?:[\d零一二三四五六七八九十百两]|[A-F](?:[+-]|\b)|优秀|良好|中等|合格|不合格|较差)/iu.test(s)) return true;
  if (/(?:\b(?:score|rating|grade|stars?)\b\s*[:=]?\s*(?:[a-f](?:[+-]|\b)|\d)|[a-f][+-]?\s*[档级]|(?:优秀|良好|合格|中等|不合格)(?:档|级|水平)|[一二三四五1-5]\s*(?:颗星|星评价|星评级|星[级档]?\s*$)|^\s*[a-f][+-]?\s*$)/iu.test(s)) return true;
  if (/(?:得|给|打)(?:了|你)?\s*[零一二三四五六七八九十百两]+\s*分(?=$|[，。！？、,.!?；;：:]|左右|上下|以上|以下|满分|的评价|是因为)/u.test(s)) return true;
  if (/\b\d+(?:\.\d+)?\s*\/\s*(?:5|10|100)\b/u.test(s)) return true;
  // Keep wall-clock times and durations in scheduling answers, and ordinary phrases such as 十分清楚.
  const withoutTimes = s.replace(/(?:\d{1,2}|[零一二两三四五六七八九十]{1,3})\s*[点时:]\s*(?:\d{1,2}|[零一二三四五六七八九十]{1,3})\s*分/gu,'');
  return /(?:\d{1,3}(?:\.\d+)?|[二三四五六七八九]十[零一二三四五六七八九]?|一百)\s*分(?!钟|之|贝|钱|配|组|工|析|开|别|享|散|担|辨|寸|批|段)/u.test(withoutTimes);
}
