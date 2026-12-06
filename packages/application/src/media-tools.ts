import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export interface Interval {
  itemId: string;
  startMs: number;
  endMs: number;
}
export interface TranscriptSegment {
  text: string;
  startMs: number;
  endMs: number;
}
export interface Recognition {
  durationMs: number;
  items: {
    itemId: string;
    text: string;
    segments: TranscriptSegment[];
    unrecognizedSpeech?: { startMs: number; endMs: number }[];
  }[];
  engine: Record<string, unknown>;
}
async function run(mode: 'media' | 'asr', bytes: Buffer, intervals: Interval[]) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'kkl-media-'));
  try {
    const source = path.join(temp, 'source');
    await fs.writeFile(source, bytes, { mode: 0o600 });
    const script =
      process.env.MEETING_ASR_SCRIPT || path.resolve('services/processing-python/consume.py');
    const py = process.env.MEETING_PYTHON || 'python3';
    return await new Promise<Recognition>((resolve, reject) => {
      const p = spawn(py, [script, mode, source], { stdio: ['pipe', 'pipe', 'pipe'], timeout: 360000 });
      let stdout = '',
        stderr = '';
      p.stdout.setEncoding('utf8').on('data', (s) => {
        stdout += s;
        if (stdout.length > 4000000) p.kill();
      });
      p.stderr.setEncoding('utf8').on('data', (s) => {
        stderr = (stderr + s).slice(-1000);
      });
      p.once('error', reject);
      p.once('close', (code) => {
        if (code !== 0) {
          reject(
            Error(
              stderr.includes('范围')
                ? '答题边界不落在录音内'
                : stderr.includes('解码')
                  ? '原音解码失败'
                  : '语音处理未成功，请核对 Python 环境、模型及原音',
            ),
          );
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(Error('语音处理结果格式不正确'));
        }
      });
      p.stdin.on('error', () => {});
      p.stdin.end(JSON.stringify(intervals));
    });
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}
export async function probeBytes(bytes: Buffer) {
  return (await run('media', bytes, [])).durationMs;
}
export async function transcribeBytes(bytes: Buffer, intervals: Interval[]) {
  return run('asr', bytes, intervals);
}

// Called only after FFmpeg has decoded the whole audio stream. Native devices
// can supply application/octet-stream even for a recognizable MP4 container.
export function playbackContentType(bytes: Buffer, declared: string) {
  const four = (i: number) => bytes.toString('ascii', i, i + 4);
  if (four(0) === 'RIFF' && four(8) === 'WAVE') return 'audio/wav';
  if (four(4) === 'ftyp') return 'audio/mp4';
  if (four(0) === 'OggS') return 'audio/ogg';
  if (four(0) === 'fLaC') return 'audio/flac';
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x1a45dfa3) return 'audio/webm';
  if (bytes.length >= 2 && bytes[0] === 255 && (bytes[1] & 0xf6) === 0xf0) return 'audio/aac';
  if (
    bytes.toString('ascii', 0, 3) === 'ID3' ||
    (bytes.length >= 2 && bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0)
  )
    return 'audio/mpeg';
  return declared;
}

export function normalizeTranscriptPunctuation(segments: TranscriptSegment[]) {
  // Repair only machine punctuation inside a timed segment. Keep heard words,
  // numbers, negation, repetitions, segment boundaries and the unedited ASR version.
  const corrected = segments.map((part) => ({
    ...part,
    text: part.text.replace(/，+(?=[。！？])/gu, '').replace(/，{2,}/gu, '，'),
  }));
  if (corrected.every((part, i) => part.text === segments[i].text)) return null;
  return { text: corrected.map((row) => row.text).join(''), segments: corrected };
}

export async function clipRecording(bytes: Buffer, interval: Interval) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'kkl-staff-clip-'));
  try {
    const source = path.join(temp, 'source');
    const output = path.join(temp, 'answer.mp3');
    const script = path.resolve('services/processing-python/staff_clip.py');
    await fs.writeFile(source, bytes, { mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      const args = [script, source, output, String(interval.startMs), String(interval.endMs)];
      const child = spawn(process.env.MEETING_PYTHON || 'python3', args, { stdio: 'ignore', timeout: 45000 });
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(Error('未能准备这道题的录音片段')));
    });
    return await fs.readFile(output);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}
