export interface RecordingInterval {
  itemId: string;
  startMs: number;
  endMs: number;
}

export interface RecordingBoundary {
  kind: string;
  itemId?: string | null;
  positionMs: number;
}

export function answerIntervals(boundaries: RecordingBoundary[], limit: number): RecordingInterval[] {
  const intervals: RecordingInterval[] = [];
  let open: { itemId: string; startMs: number } | undefined;
  const close = (positionMs: number) => {
    if (!open) return;
    const endMs = Math.min(positionMs, limit);
    if (endMs > open.startMs) intervals.push({ ...open, endMs });
    open = undefined;
  };
  for (const mark of boundaries) {
    if (mark.kind === 'answer_start' && mark.itemId) {
      close(mark.positionMs);
      open = { itemId: mark.itemId, startMs: Math.min(limit, mark.positionMs) };
    } else if (mark.kind === 'cutoff' || (mark.kind === 'answer_end' && mark.itemId === open?.itemId)) {
      close(mark.positionMs);
    }
  }
  close(limit);
  return intervals;
}

export function recordingLimit(duration: number, recordingAt: number, stoppedAt: number, deadlineAt: number) {
  return Math.min(duration, Math.max(0, Math.min(stoppedAt, deadlineAt) - recordingAt));
}
