(() => {
  'use strict';

  function comparablePoint(point,source) {
    if (!point || !Number.isInteger(point.level) || point.level < 0 || point.level > 3) return false;
    if (point.level === 0) {
      return point.quote === '' && source?.transcriptComplete === true &&
        ['typed','local'].includes(source.transcriptStatus);
    }
    if (typeof point.quote !== 'string' || !point.quote.trim()) return false;
    // Current reports have already passed validation; stored reports must still match the original.
    return !source || (typeof source.transcript === 'string' && source.transcript.includes(point.quote));
  }

  window.compareQuestionReviews = function (previousAttempt,currentReport,rubric,currentSource) {
    if (!previousAttempt) {
      return {kind:'first',title:'第一次答这道题',detail:'下次再答，可以在这里对照两次表现。',rows:[]};
    }
    const unavailable = {kind:'unavailable',title:'暂时无法对比上次',
      detail:'两次作答需要有同一份评分标准下、可核对的点评。',rows:[]};
    if (previousAttempt.questionId !== rubric.questionId || currentReport.questionId !== rubric.questionId ||
        currentReport.rubricVersion !== rubric.version || !Array.isArray(previousAttempt.coachingReviews)) return unavailable;
    const previous = previousAttempt.coachingReviews.findLast(entry =>
      entry?.rubricVersion === rubric.version && entry.questionId === rubric.questionId &&
      entry.attemptId === previousAttempt.id && entry.transcript === previousAttempt.transcript &&
      entry.result?.provider === currentReport.provider && entry.result.questionId === rubric.questionId &&
      entry.result.rubricVersion === rubric.version && Array.isArray(entry.result.criteria));
    if (!previous) return unavailable;

    const comparable = [];
    for (const {id,label} of rubric.criteria) {
      const before = previous.result.criteria.find(point => point.id === id);
      const after = currentReport.criteria.find(point => point.id === id);
      if (!comparablePoint(before,previous) || !comparablePoint(after,currentSource)) continue;
      comparable.push({label,before:before.level,after:after.level,previousQuote:before.quote,
        currentQuote:after.quote,previousReason:before.reason,currentReason:after.reason});
    }
    if (!comparable.length) return {...unavailable,detail:'两次点评还没有能逐项比较的作答依据。'};
    const improved = comparable.filter(row => row.after > row.before)
      .sort((a,b) => (b.after-b.before)-(a.after-a.before));
    const lower = comparable.filter(row => row.after < row.before)
      .sort((a,b) => (a.after-a.before)-(b.after-b.before));
    if (!improved.length && !lower.length) {
      return {kind:'stable',title:'与上次持平',detail:'两次可对照的 '+comparable.length+' 项要点档位相同。',rows:comparable};
    }
    if (improved.length && lower.length) {
      return {kind:'mixed',title:improved.length+' 项进步，'+lower.length+' 项回落',
        detail:'「'+improved[0].label+'」有所提升，「'+lower[0].label+'」这次档位较低。',rows:[...improved,...lower]};
    }
    const rising = improved.length > 0;
    const rows = rising ? improved : lower;
    const lead = rows[0];
    return {kind:rising ? 'improved' : 'lower',title:rows.length+' 项'+(rising ? '有进步' : '有回落'),
      detail:'「'+lead.label+'」从 '+lead.before+' 档到 '+lead.after+' 档。',rows};
  };
})();
