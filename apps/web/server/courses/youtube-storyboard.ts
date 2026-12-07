import { execFile } from 'node:child_process';

import type { CourseFrame, VideoMetadata } from '@focusreels/core';

import type { AnalysisWindow } from './outline';
import { sourceVideoUrl } from './sources';
import { parseCourseVisualInput } from './visual-context';

type Video = Pick<VideoMetadata, 'videoId' | 'durationSec'>;
type SampleStoryboard = (window: AnalysisWindow, limit: number) => Promise<CourseFrame[]>;
export type LoadCourseStoryboard = (video: Video) => Promise<SampleStoryboard | undefined>;

type RunCommand = (command: string, args: string[], signal: AbortSignal, input?: Buffer) => Promise<Buffer>;

interface StoryboardMetadata {
  id: string;
  duration: number;
  width: number;
  height: number;
  rows: number;
  columns: number;
  fps: number;
  protocol: string;
  fragments: Array<{ url?: string }>;
}

const MAX_SHEET_BYTES = 1024 * 1024;
const METADATA_TIMEOUT_MS = 20_000;
const FRAMES_TIMEOUT_MS = 12_000;

const runCommand: RunCommand = (command, args, signal, input) => new Promise((resolve, reject) => {
  const child = execFile(command, args, {
    signal, encoding: 'buffer', maxBuffer: MAX_SHEET_BYTES, killSignal: 'SIGKILL'
  }, (error, stdout) => error ? reject(error) : resolve(stdout));
  // The child can exit before it reads the input.
  child.stdin?.on('error', () => undefined);
  child.stdin?.end(input);
});

async function loadSheet(rawUrl: string | undefined, videoId: string, fetchImpl: typeof fetch, signal: AbortSignal) {
  if (!rawUrl) return undefined;
  const url = new URL(rawUrl);
  if (url.origin !== 'https://i.ytimg.com' || url.username || url.password ||
      !url.pathname.startsWith(`/sb/${videoId}/`)) return undefined;
  const response = await fetchImpl(url.href, { redirect: 'error', signal });
  if (!response.ok || !response.body) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SHEET_BYTES) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks, size);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return { bytes, format: 'jpeg' };
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return { bytes, format: 'webp' };
  }
}

export async function loadYouTubeStoryboard(
  video: Video,
  { fetchImpl = fetch, run = runCommand }: { fetchImpl?: typeof fetch; run?: RunCommand } = {}
): Promise<SampleStoryboard | undefined> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(video.videoId)) return undefined;

  try {
    const json = await run('yt-dlp', [
      '--ignore-config', '--no-plugin-dirs', '--no-playlist', '--no-cache-dir', '--no-update',
      '--socket-timeout', '5', '--retries', '0', '--extractor-retries', '0', '--js-runtimes', 'node',
      '--format', 'sb0', '--print', '%(.{id,duration,width,height,rows,columns,fps,fragments,protocol})j',
      sourceVideoUrl(video.videoId)
    ], AbortSignal.timeout(METADATA_TIMEOUT_MS));
    const metadata = JSON.parse(json.toString()) as StoryboardMetadata;
    const { id, duration, fps, width, height, rows, columns, fragments, protocol } = metadata;
    if (id !== video.videoId || protocol !== 'mhtml' || !Number.isFinite(duration) ||
        Math.abs(duration - video.durationSec) > 2 || !Number.isFinite(fps) || fps <= 0 || fps > 1 ||
        ![width, height, rows, columns].every(value => Number.isInteger(value) && value > 0) ||
        width * columns > 2048 || height * rows > 2048 || !Array.isArray(fragments)) return undefined;

    return async (window, limit) => {
      const signal = AbortSignal.timeout(FRAMES_TIMEOUT_MS);
      const first = Math.ceil(window.startSec * fps);
      const last = Math.min(Math.ceil(window.endSec * fps), Math.round(duration * fps)) - 1;
      if (first > last || limit < 1) return [];
      const indexes = new Set(Array.from({ length: limit }, (_, index) => {
        const target = window.startSec + (window.endSec - window.startSec) * (index + 0.5) / limit;
        return Math.min(last, Math.max(first, Math.round(target * fps)));
      }));
      const sheets = new Map<number, Awaited<ReturnType<typeof loadSheet>>>();
      const frames: CourseFrame[] = [];
      for (const index of indexes) {
        if (signal.aborted) break;
        try {
          const sheetIndex = Math.floor(index / (rows * columns));
          if (!sheets.has(sheetIndex)) {
            sheets.set(sheetIndex, await loadSheet(fragments[sheetIndex]?.url, id, fetchImpl, signal));
          }
          const sheet = sheets.get(sheetIndex);
          if (!sheet) continue;
          const tile = index % (rows * columns);
          const crop = `${width}x${height}+${tile % columns * width}+${Math.floor(tile / columns) * height}`;
          const jpeg = await run('magick', [
            '-limit', 'memory', '64MiB', '-limit', 'disk', '0', '-limit', 'thread', '1',
            '-limit', 'width', '2048', '-limit', 'height', '2048', `${sheet.format}:-`,
            '-crop', crop, '+repage', '-quality', '82', 'jpeg:-'
          ], signal, sheet.bytes);
          const timeSec = Math.round(index / fps * 100) / 100;
          if (timeSec >= window.startSec && timeSec < window.endSec) {
            frames.push({ timeSec, imageDataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` });
          }
        } catch {
          // A missing or unreadable preview tile can leave other samples usable.
        }
      }
      return parseCourseVisualInput({ durationSec: video.durationSec, frames })?.frames ?? [];
    };
  } catch {
    return undefined;
  }
}
