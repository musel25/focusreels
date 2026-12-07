import { randomUUID } from 'node:crypto';
import { access, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import {
  MAX_COURSE_FRAMES, type CourseFrame, type CourseImportJob, type CourseOutline, type CourseUnavailable,
  type CourseVisualInput, type TranscriptCue, type VideoMetadata
} from '@focusreels/core';

import { claimJob, fileError } from './claims';
import {
  analyzeWindow, groupModules, normalizeCues, planWindows, type CourseAnalyzer, type WindowResult
} from './outline';
import {
  createSourceReader, sourceVideoUrl, UnavailableSourceError, YOUTUBE_PAGE_SIZE,
  type CourseSource, type PlaylistEntry
} from './sources';
import type { LoadCourseStoryboard } from './youtube-storyboard';

interface VideoWork extends PlaylistEntry {
  metadata?: VideoMetadata;
  unavailable?: string;
  retryMetadata?: boolean;
  cues?: TranscriptCue[];
  windows?: WindowResult[];
  completed?: WindowResult[];
}

export interface CourseJobRecord {
  job: Omit<CourseImportJob, 'title' | 'outline' | 'processed' | 'total'>;
  source: CourseSource;
  title?: string;
  entries: VideoWork[];
  cursor?: string;
  pageTokens: string[];
  manifestComplete: boolean;
  duplicateCount: number;
  useBasic?: boolean;
  visualFramesSupplied?: number;
}

type SourceReader = ReturnType<typeof createSourceReader>;
const JOB_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const MAX_PLAYLIST_ENTRIES = 5_000;

export function newJob(source: CourseSource): CourseJobRecord {
  return {
    job: { id: randomUUID(), status: 'queued', stage: 'metadata' },
    source,
    entries: 'videoId' in source ? [{ videoId: source.videoId, title: 'YouTube video' }] : [],
    pageTokens: [],
    manifestComplete: 'videoId' in source,
    duplicateCount: 0
  };
}

type ClaimResult<T> = { status: 'missing' | 'busy' } | { status: 'claimed'; value: T };

export function createJobStore(directory: string) {
  function jobPath(id: string) {
    return join(directory, `${id}.json`);
  }

  async function read(id: string): Promise<CourseJobRecord | undefined> {
    if (!JOB_ID.test(id)) return undefined;
    try {
      return JSON.parse(await readFile(jobPath(id), 'utf8')) as CourseJobRecord;
    } catch (error) {
      if (fileError(error, 'ENOENT')) return undefined;
      throw error;
    }
  }

  return {
    read,

    async withClaim<T>(
      id: string,
      operate: (record: CourseJobRecord) => Promise<T>
    ): Promise<ClaimResult<T>> {
      if (!JOB_ID.test(id)) return { status: 'missing' };
      try {
        await access(jobPath(id));
      } catch (error) {
        if (fileError(error, 'ENOENT')) return { status: 'missing' };
        throw error;
      }

      const release = await claimJob(directory, id);
      if (!release) return { status: 'busy' };
      try {
        const record = await read(id);
        if (!record) return { status: 'missing' };
        return { status: 'claimed', value: await operate(record) };
      } finally {
        await release();
      }
    },

    async save(record: CourseJobRecord): Promise<void> {
      await mkdir(directory, { mode: 0o700, recursive: true });
      const target = jobPath(record.job.id);
      const temporary = join(directory, `${record.job.id}.${randomUUID()}.tmp`);
      try {
        const file = await open(temporary, 'wx', 0o600);
        try {
          await file.writeFile(JSON.stringify(record), 'utf8');
          await file.sync();
        } finally {
          await file.close();
        }
        await rename(temporary, target);
        if (process.platform !== 'win32') {
          const parent = await open(directory, 'r');
          try {
            await parent.sync();
          } finally {
            await parent.close();
          }
        }
      } finally {
        await rm(temporary, { force: true });
      }
    }
  };
}

export function publicJob(record: CourseJobRecord): CourseImportJob {
  const videos: VideoMetadata[] = [];
  const results: WindowResult[] = [];
  const unavailable: CourseUnavailable[] = [];
  let processed = 0;
  for (const entry of record.entries) {
    // Keep the previous outline while a caption update is in progress.
    const playable = entry.completed ?? entry.windows;
    if (entry.metadata && playable?.length) {
      videos.push(entry.metadata);
      results.push(...playable);
      if (!entry.windows) processed += 1;
    }
    if (entry.unavailable) {
      if (!entry.retryMetadata) processed += 1;
      unavailable.push({
        title: entry.title,
        reason: entry.unavailable,
        ...(entry.videoId ? { videoId: entry.videoId, url: sourceVideoUrl(entry.videoId) } : {})
      });
    }
  }

  const title = record.title ?? videos[0]?.title ??
    record.entries.find((entry) => entry.metadata)?.metadata?.title ?? unavailable[0]?.title;
  let outline: CourseOutline | undefined;
  if (videos.length || unavailable.length) {
    const supplied = record.visualFramesSupplied ??
      results.reduce((count, result) => count + (result.storyboardFramesSupplied ?? 0), 0);
    outline = {
      title: title ?? 'YouTube course',
      videos,
      modules: groupModules(results),
      unavailable,
      duplicateCount: record.duplicateCount,
      basic: results.some(result => result.basic),
      ...(supplied > 0 && {
        visualEvidence: {
          supplied,
          used: results.reduce((count, result) => count + (result.visualFramesUsed ?? 0), 0)
        }
      })
    };
  }
  return { ...record.job, processed, total: record.entries.length, ...(title ? { title } : {}), ...(outline ? { outline } : {}) };
}

export function queueJob(record: CourseJobRecord, basic: boolean) {
  record.job = { id: record.job.id, status: 'queued', stage: 'metadata' };
  record.useBasic = basic;
}

async function loadManifest(record: CourseJobRecord, reader: SourceReader, save: () => Promise<void>) {
  if (record.manifestComplete || !('playlistId' in record.source)) return;
  const { playlistId } = record.source;
  if (!record.title) {
    record.title = await reader.playlistTitle(playlistId);
    await save();
  }
  const seen = new Set(record.entries.flatMap(entry => entry.videoId ? [entry.videoId] : []));
  while (!record.manifestComplete) {
    const { entries, nextPageToken } = await reader.playlistPage(playlistId, record.cursor);
    if (nextPageToken && record.pageTokens.includes(nextPageToken)) {
      throw new UnavailableSourceError('YouTube returned a repeated page for this playlist.');
    }
    if (record.entries.length + record.duplicateCount + entries.length > MAX_PLAYLIST_ENTRIES ||
        record.pageTokens.length >= Math.ceil(MAX_PLAYLIST_ENTRIES / YOUTUBE_PAGE_SIZE)) {
      throw new UnavailableSourceError(`Choose a playlist with up to ${MAX_PLAYLIST_ENTRIES} entries.`);
    }
    for (const entry of entries) {
      if (entry.videoId && seen.has(entry.videoId)) {
        record.duplicateCount += 1;
      } else {
        record.entries.push(entry);
        if (entry.videoId) seen.add(entry.videoId);
      }
    }
    if (nextPageToken) record.pageTokens.push(nextPageToken);
    record.cursor = nextPageToken;
    record.manifestComplete = !nextPageToken;
    await save();
  }
}

function needsMetadata(entry: VideoWork): boolean {
  return !entry.metadata && (!entry.unavailable || Boolean(entry.retryMetadata));
}

async function loadMetadata(
  entries: VideoWork[],
  reader: SourceReader,
  save: () => Promise<void>
) {
  const information = await reader.videoMetadata(entries);
  for (const [index, entry] of entries.entries()) {
    const result = information[index];
    delete entry.retryMetadata;
    if (result?.metadata) {
      entry.metadata = result.metadata;
      entry.title = result.metadata.title;
      delete entry.unavailable;
      if (result.cues) entry.cues = normalizeCues(result.cues, result.metadata.durationSec);
    } else {
      entry.unavailable = result?.unavailable ?? 'YouTube did not return video information.';
    }
  }
  await save();
}

async function studyVideo(
  entry: VideoWork,
  record: CourseJobRecord,
  reader: SourceReader,
  analyze: CourseAnalyzer | undefined,
  save: () => Promise<void>,
  frames?: readonly CourseFrame[],
  loadStoryboard?: LoadCourseStoryboard
) {
  const video = entry.metadata;
  if (!video || (entry.completed && !entry.windows)) return;
  if (!entry.cues) {
    record.job.stage = 'captions';
    await save();
    entry.cues = normalizeCues(await reader.captions(video.videoId), video.durationSec);
  }
  record.job.stage = 'analysis';
  const results = entry.windows ??= [];
  const windows = planWindows(video, entry.cues).slice(results.length);
  await save();
  let previewBudget = MAX_COURSE_FRAMES -
    results.reduce((count, result) => count + (result.storyboardFramesSupplied ?? 0), 0);
  const sample = previewBudget > 0 && windows.length > 0 ? await loadStoryboard?.(video) : undefined;
  for (const [index, window] of windows.entries()) {
    const limit = Math.min(8, Math.ceil(previewBudget / (windows.length - index)));
    const stills = sample && limit > 0 ? await sample(window, limit) : [];
    const result = await analyzeWindow(video, window, entry.cues, record.useBasic ? undefined : analyze,
      frames ?? stills);
    if (stills.length > 0) {
      result.storyboardFramesSupplied = stills.length;
      previewBudget -= stills.length;
    }
    results.push(result);
    await save();
  }
  entry.completed = results;
  delete entry.windows;
  delete entry.cues;
  await save();
}

function jobFailure(job: CourseJobRecord['job'], error: unknown): void {
  if (error instanceof UnavailableSourceError) {
    job.status = 'failed';
    job.message = error.message;
    return;
  }
  job.status = 'paused';
  const failure = error as { code?: string; status?: number; retryAt?: number } | null;
  if (failure?.code === 'needs-sign-in') {
    job.reason = 'needs-sign-in';
    job.message = 'Sign in to ChatGPT and retry the import. You can also use a basic outline.';
  } else if (failure?.code === 'rate-limited' || failure?.status === 429) {
    job.reason = 'rate-limited';
    job.message = 'The provider reached its request limit. Retry later.';
    if (typeof failure.retryAt === 'number') {
      const retryAt = new Date(failure.retryAt);
      if (Number.isFinite(retryAt.getTime())) job.retryAt = retryAt.toISOString();
    }
  } else {
    job.reason = 'provider-error';
    job.message = job.stage === 'analysis'
      ? 'Course analysis stopped. Retry the import or use a basic outline.'
      : 'YouTube data could not be loaded. Check the connection and retry the import.';
  }
}

export async function runImport(
  record: CourseJobRecord,
  reader: SourceReader,
  analyze: CourseAnalyzer | undefined,
  save: () => Promise<void>,
  visualContext?: CourseVisualInput,
  loadStoryboard?: LoadCourseStoryboard
) {
  record.job.status = 'running';
  if (record.visualFramesSupplied && !visualContext && !record.useBasic) {
    record.job.message = 'The video frames are no longer available. Remaining lessons use captions and chapters.';
  }
  await save();
  try {
    await loadManifest(record, reader, save);
    for (const [index, entry] of record.entries.entries()) {
      if (needsMetadata(entry)) {
        record.job.stage = 'metadata';
        await save();
        await loadMetadata(record.entries.slice(index).filter(needsMetadata).slice(0, YOUTUBE_PAGE_SIZE),
          reader, save);
      }
      const sameDuration = visualContext && entry.metadata &&
        Math.abs(visualContext.durationSec - entry.metadata.durationSec) <= 2;
      if (visualContext && entry.metadata && !sameDuration) {
        record.job.message = 'The local video duration differs from the linked video. The outline uses captions and chapters.';
      }
      const useStoryboard = analyze && 'videoId' in record.source && !record.useBasic && !record.visualFramesSupplied;
      await studyVideo(entry, record, reader, analyze, save, sameDuration ? visualContext.frames : undefined,
        useStoryboard ? loadStoryboard : undefined);
    }
    if (!record.entries.some(entry => entry.completed)) {
      const single = 'videoId' in record.source;
      throw new UnavailableSourceError(single
        ? record.entries[0]?.unavailable ?? 'This YouTube video is unavailable.'
        : 'This playlist has no available videos with a known duration.');
    }
    record.job.status = 'ready';
    record.job.stage = 'complete';
    delete record.useBasic;
  } catch (error) {
    jobFailure(record.job, error);
  }
  await save();
}
