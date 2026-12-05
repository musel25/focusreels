export interface YouTubeUrlInfo {
  videoId: string;
  normalizedUrl: string;
  startSec?: number;
}

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;
const WATCH_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com'
]);
const PATH_ID_PREFIXES = new Set(['shorts', 'embed', 'live']);
const TIME_PATTERN = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/;

/**
 * Reads a YouTube video ID, and an optional start time, from a URL or a bare ID.
 * Returns `null` when the input is not a YouTube video reference.
 */
export function parseYouTubeUrl(input: string): YouTubeUrlInfo | null {
  if (typeof input !== 'string') {
    return null;
  }

  const trimmed = input.trim();
  if (VIDEO_ID_PATTERN.test(trimmed)) {
    return { videoId: trimmed, normalizedUrl: buildWatchUrl(trimmed) };
  }

  const url = toHttpUrl(trimmed);
  if (!url) {
    return null;
  }

  const videoId = extractVideoId(url);
  if (!videoId) {
    return null;
  }

  const startSec = readStartParam(url);
  if (startSec === undefined) {
    return { videoId, normalizedUrl: buildWatchUrl(videoId) };
  }
  return { videoId, normalizedUrl: buildWatchUrl(videoId, startSec), startSec };
}

/** Returns the default YouTube thumbnail URL for a valid 11-character video ID. */
export function buildThumbnailUrl(videoId: string): string {
  if (!VIDEO_ID_PATTERN.test(videoId)) {
    throw new RangeError(`Invalid YouTube video ID: ${videoId}`);
  }
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function buildWatchUrl(videoId: string, startSec?: number): string {
  const base = `https://www.youtube.com/watch?v=${videoId}`;
  if (startSec === undefined || startSec <= 0) {
    return base;
  }
  return `${base}&t=${Math.floor(startSec)}`;
}

function toHttpUrl(raw: string): URL | null {
  if (raw.length === 0) {
    return null;
  }
  const candidate = SCHEME_PATTERN.test(raw) ? raw : `https://${raw}`;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
}

function extractVideoId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);
  const first = segments[0] ?? '';

  let candidate: string | null | undefined;
  if (host === 'youtu.be') {
    candidate = segments[0];
  } else if (WATCH_HOSTS.has(host)) {
    if (first === 'watch') {
      candidate = url.searchParams.get('v');
    } else if (PATH_ID_PREFIXES.has(first)) {
      candidate = segments[1];
    }
  }

  return candidate && VIDEO_ID_PATTERN.test(candidate) ? candidate : null;
}

/** Reads `t` first, then `start`. The first value that parses wins. */
function readStartParam(url: URL): number | undefined {
  for (const key of ['t', 'start']) {
    const raw = url.searchParams.get(key);
    if (raw === null) {
      continue;
    }
    const parsed = parseTimeValue(raw);
    if (parsed !== undefined) {
      return parsed;
    }
  }
  return undefined;
}

/** Parses `95`, `4m20s`, `1h2m3s` or `30s` into seconds. */
function parseTimeValue(raw: string): number | undefined {
  const value = raw.trim().toLowerCase();
  if (value.length === 0) {
    return undefined;
  }
  if (/^\d+$/.test(value)) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  const match = TIME_PATTERN.exec(value);
  if (!match) {
    return undefined;
  }
  const [, hours, minutes, seconds] = match;
  const total = Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
  return Number.isFinite(total) ? total : undefined;
}
