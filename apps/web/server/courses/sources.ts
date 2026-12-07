import {
  buildThumbnailUrl,
  parseYouTubeUrl,
  type TranscriptCue,
  type VideoMetadata
} from '@focusreels/core';

import { fetchYouTubeVideoData, parseChaptersFromDescription } from '../youtube';

export type CourseSource = { videoId: string } | { playlistId: string };

export interface PlaylistEntry {
  videoId?: string;
  title: string;
}

export interface MetadataResult {
  metadata?: VideoMetadata;
  unavailable?: string;
  cues?: TranscriptCue[];
}

interface ApiEnvelope<T> {
  items?: T[];
  nextPageToken?: string;
  error?: { errors?: Array<{ reason?: string }> };
}

interface ApiVideo {
  id: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    description?: string;
    liveBroadcastContent?: string;
    thumbnails?: Record<string, { url?: string }>;
  };
  contentDetails?: { duration?: string };
  status?: { embeddable?: boolean; privacyStatus?: string; uploadStatus?: string };
}

export class UnavailableSourceError extends Error {}
class YouTubeRequestError extends Error {
  constructor(readonly status: number) {
    super('YouTube metadata could not be loaded.');
  }
}

const YOUTUBE_HOSTS = new Set([
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'
]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID = /^[A-Za-z0-9_-]{2,100}$/;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_VIDEO_SECONDS = 7 * 24 * 60 * 60;
export const YOUTUBE_PAGE_SIZE = 50;

export function parseCourseSource(raw: string, scope?: 'video' | 'playlist'): CourseSource {
  const input = raw.trim();
  const video = parseYouTubeUrl(input);
  let url: URL | undefined;
  try {
    const candidate = new URL(input.includes('://') ? input : `https://${input}`);
    if (YOUTUBE_HOSTS.has(candidate.hostname) &&
      (candidate.protocol === 'http:' || candidate.protocol === 'https:')) {
      url = candidate;
    }
  } catch {
    // The video parser also accepts bare IDs.
  }

  const isPlaylistLink = url?.pathname.replace(/\/$/, '') === '/playlist';
  if (scope === 'playlist' || (isPlaylistLink && scope !== 'video')) {
    const playlistId = url?.searchParams.get('list');
    if (!playlistId || !PLAYLIST_ID.test(playlistId) || (!video && !isPlaylistLink)) {
      throw new Error('Enter a valid YouTube playlist link.');
    }
    if (playlistId.startsWith('RD')) {
      throw new Error('YouTube Mix links do not have a fixed playlist order. Choose one video or a playlist.');
    }
    return { playlistId };
  }
  if (video) return { videoId: video.videoId };
  throw new Error('Enter a valid YouTube video or playlist link.');
}

function validVideoId(id: unknown): id is string {
  return typeof id === 'string' && VIDEO_ID.test(id);
}

function titleOrDefault(title: string | undefined, fallback: string): string {
  return title?.trim().slice(0, 200) || fallback;
}

function isoDurationSeconds(duration: string | undefined): number {
  const parts = /^(?:P)(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(duration ?? '');
  if (!parts) return 0;
  const [, days = '0', hours = '0', minutes = '0', seconds = '0'] = parts;
  return Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

function hasUsableDuration(seconds: number): boolean {
  return Number.isFinite(seconds) && seconds > 0 && seconds <= MAX_VIDEO_SECONDS;
}

export function sourceVideoUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

function missingVideoReason(title: string): string {
  if (title.toLowerCase() === 'private video') return 'This video is private.';
  if (title.toLowerCase() === 'deleted video') return 'This video was deleted.';
  return 'YouTube no longer lists this video or access is restricted.';
}

function toMetadata(entry: PlaylistEntry, item: ApiVideo | undefined): MetadataResult {
  if (!item) return { unavailable: missingVideoReason(entry.title) };
  if (item.status?.privacyStatus === 'private') return { unavailable: 'This video is private.' };
  if (item.status?.uploadStatus === 'deleted') return { unavailable: 'This video was deleted.' };
  if (item.status?.uploadStatus && item.status.uploadStatus !== 'processed') {
    return { unavailable: 'YouTube has not made this upload available for playback.' };
  }
  if (item.status?.embeddable === false) return { unavailable: 'YouTube disabled embedding for this video.' };
  const durationSec = isoDurationSeconds(item.contentDetails?.duration);
  if (!hasUsableDuration(durationSec) ||
      (item.snippet?.liveBroadcastContent && item.snippet.liveBroadcastContent !== 'none')) {
    return { unavailable: 'YouTube did not report a supported video duration.' };
  }

  const thumbnail = item.snippet?.thumbnails;
  const videoId = item.id;
  return {
    metadata: {
      videoId,
      url: sourceVideoUrl(videoId),
      title: titleOrDefault(item.snippet?.title, entry.title),
      channelTitle: item.snippet?.channelTitle,
      durationSec,
      thumbnailUrl: thumbnail?.high?.url ?? thumbnail?.medium?.url ?? thumbnail?.default?.url ??
        buildThumbnailUrl(videoId),
      chapters: parseChaptersFromDescription(item.snippet?.description ?? '', durationSec)
    }
  };
}

export function createSourceReader(
  fetchImpl: typeof fetch,
  youtubeApiKey: string | undefined,
  allowLocalCaptions: boolean
) {
  async function request<T>(resource: string, params: Record<string, string>): Promise<ApiEnvelope<T>> {
    if (!youtubeApiKey) throw new UnavailableSourceError('Configure a YouTube Data API key to import playlists.');
    const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
    url.search = new URLSearchParams({ ...params, key: youtubeApiKey }).toString();
    const response = await fetchImpl(url.toString(), {
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!response.ok) {
      const body: ApiEnvelope<never> | undefined = await response.json().catch(() => undefined);
      const reason = body?.error?.errors?.[0]?.reason;
      if (reason === 'quotaExceeded' || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
        throw new YouTubeRequestError(429);
      }
      if (resource !== 'videos' && (response.status === 404 || reason === 'playlistItemsNotAccessible' ||
          reason === 'playlistNotFound' || reason === 'playlistForbidden')) {
        throw new UnavailableSourceError('This playlist is private, deleted, or no longer available.');
      }
      throw new YouTubeRequestError(response.status);
    }
    const result: ApiEnvelope<T> = await response.json();
    if (!Array.isArray(result.items)) throw new YouTubeRequestError(502);
    return result;
  }

  async function readLocalVideo(videoId: string) {
    let blocked = false;
    const gatedFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const isWatch = url.pathname === '/watch';
      if (!allowLocalCaptions && !isWatch && url.pathname !== '/oembed') {
        return new Response(null, { status: 404 });
      }
      const response = await fetchImpl(input, { ...init, redirect: 'error' });
      if (isWatch && response.ok) {
        const html = await response.text();
        const state = /"playabilityStatus"\s*:\s*\{\s*"status"\s*:\s*"([^"]+)"/.exec(html)?.[1];
        blocked = state === 'ERROR' || state === 'UNPLAYABLE' || state === 'LOGIN_REQUIRED' ||
          /"playabilityStatus"\s*:\s*\{[^{}]*"playableInEmbed"\s*:\s*false/.test(html);
        if (blocked) return new Response(null, { status: 404 });
        return new Response(html);
      }
      return response;
    };

    try {
      const data = await fetchYouTubeVideoData(videoId, gatedFetch);
      return blocked ? undefined : data;
    } catch {
      return undefined;
    }
  }

  return {
    async playlistTitle(playlistId: string): Promise<string> {
      const result = await request<{ snippet?: { title?: string } }>('playlists', {
        part: 'snippet', id: playlistId, fields: 'items(snippet(title))'
      });
      const item = result.items?.[0];
      if (!item) throw new UnavailableSourceError('This playlist is private, deleted, or no longer available.');
      return titleOrDefault(item.snippet?.title, 'YouTube playlist');
    },

    async playlistPage(playlistId: string, pageToken: string | undefined) {
      const result = await request<{
        snippet?: { title?: string; resourceId?: { videoId?: string } };
        contentDetails?: { videoId?: string };
      }>('playlistItems', {
        part: 'snippet,contentDetails',
        playlistId,
        maxResults: String(YOUTUBE_PAGE_SIZE),
        fields: 'nextPageToken,items(snippet(title,resourceId/videoId),contentDetails/videoId)',
        ...(pageToken ? { pageToken } : {})
      });
      const entries = (result.items ?? []).map((item): PlaylistEntry => {
        const videoId = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
        return {
          ...(validVideoId(videoId) ? { videoId } : {}),
          title: titleOrDefault(item.snippet?.title, 'Unavailable video')
        };
      });
      return { entries, nextPageToken: result.nextPageToken };
    },

    async videoMetadata(entries: PlaylistEntry[]): Promise<MetadataResult[]> {
      if (youtubeApiKey) {
        const ids = entries.flatMap(entry => entry.videoId ? [entry.videoId] : []);
        const result = ids.length ? await request<ApiVideo>('videos', {
          part: 'snippet,contentDetails,status',
          id: ids.join(','),
          fields: 'items(id,snippet(title,channelTitle,description,liveBroadcastContent,thumbnails),contentDetails/duration,status(embeddable,privacyStatus,uploadStatus))'
        }) : undefined;
        const byId = new Map(result?.items?.map(item => [item.id, item]));
        return entries.map(entry => toMetadata(entry, entry.videoId ? byId.get(entry.videoId) : undefined));
      }

      // A single video can still use the existing watch-page metadata without a Data API key.
      return Promise.all(entries.map(async entry => {
        if (!entry.videoId) return { unavailable: missingVideoReason(entry.title) };
        const data = await readLocalVideo(entry.videoId);
        if (!data) return { unavailable: missingVideoReason(entry.title) };
        if (!hasUsableDuration(data.metadata.durationSec)) {
          return { unavailable: 'YouTube did not report a supported video duration.' };
        }
        return { metadata: data.metadata, cues: data.cues };
      }));
    },

    async captions(videoId: string): Promise<TranscriptCue[]> {
      if (!allowLocalCaptions) return [];
      const data = await readLocalVideo(videoId);
      return data?.cues ?? [];
    }
  };
}
