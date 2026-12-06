import type { RecordingInterval } from '../../domain/src/recording-intervals';
import type { Recognition } from './media-tools';

export function deviceTranscriptPayload(value: unknown): Recognition | null {
  if (value == null || typeof value !== 'object' || Buffer.byteLength(JSON.stringify(value)) > 75000) return null;
  const v = value as Recognition;
  if (!Number.isInteger(v.durationMs) || v.durationMs <= 0 || !Array.isArray(v.items) || v.items.length > 3)
    return null;
  const seen = new Set<string>();
  for (const item of v.items) {
    if (!item || typeof item.itemId !== 'string' || item.itemId.length !== 36 || seen.has(item.itemId) ||
        !Array.isArray(item.segments) || item.segments.length > 500 ||
        (item.unrecognizedSpeech != null && (!Array.isArray(item.unrecognizedSpeech) || item.unrecognizedSpeech.length > 500)))
      return null;
    seen.add(item.itemId);
    const validTime = (part: { startMs: number; endMs: number }) => part && Number.isInteger(part.startMs) &&
      Number.isInteger(part.endMs) && part.startMs >= 0 && part.endMs > part.startMs && part.endMs <= v.durationMs + 80;
    if (!item.segments.every(s => validTime(s) && typeof s.text === 'string' && !!s.text.trim()) ||
        !(item.unrecognizedSpeech ?? []).every(validTime)) return null;
    if (item.segments.map(s => s.text).join('') !== item.text) return null;
  }
  return {
    durationMs: v.durationMs,
    items: v.items.map(item => ({
      itemId: item.itemId,
      text: item.text,
      segments: item.segments.map(({text,startMs,endMs}) => ({text,startMs,endMs})),
      unrecognizedSpeech: item.unrecognizedSpeech?.map(({startMs,endMs}) => ({startMs,endMs})),
    })),
    engine: {provider: 'device', model: 'SenseVoice INT8'},
  };
}

export function matchDeviceTranscript(rec: Recognition | null, duration: number, itemId: string, windows: RecordingInterval[]) {
  if (!rec || Math.abs(rec.durationMs - duration) > 250) return;
  const item = rec.items.find(entry => entry.itemId === itemId);
  if (!item?.text || !item.segments.length) return;
  const times = [...item.segments, ...(item.unrecognizedSpeech ?? [])];
  let last = -1;
  for (const segment of item.segments) {
    if (segment.startMs < last) return;
    last = segment.endMs;
  }
  if (!times.every(s => s.endMs <= duration &&
      windows.some(w => s.startMs >= w.startMs && s.endMs <= w.endMs))) return;
  return item;
}
