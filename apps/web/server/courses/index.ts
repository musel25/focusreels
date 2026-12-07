import { homedir } from 'node:os';
import { join } from 'node:path';

import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { CourseVisualInput } from '@focusreels/core';

import { createJobStore, newJob, publicJob, queueJob, runImport, type CourseJobRecord } from './jobs';
import { parseCaptionFile, type CourseAnalyzer } from './outline';
import { createSourceReader, parseCourseSource } from './sources';
import { MAX_VISUAL_IMPORT_BODY_BYTES, parseCourseVisualInput } from './visual-context';
import type { LoadCourseStoryboard } from './youtube-storyboard';

export interface CourseRouterOptions {
  fetchImpl?: typeof fetch;
  directory?: string;
  youtubeApiKey?: string;
  allowLocalCaptions?: boolean;
  allowLocalVisualContext?: boolean;
  loadStoryboard?: LoadCourseStoryboard;
  analyze?: CourseAnalyzer;
}

const MAX_PENDING = 20;
const MAX_CAPTION_BODY_BYTES = 2_000_000;

function isPending(status: string): boolean {
  return status === 'queued' || status === 'running';
}

export function createCourseRouter(options: CourseRouterOptions = {}) {
  const reader = createSourceReader(options.fetchImpl ?? fetch, options.youtubeApiKey,
    options.allowLocalCaptions ?? false);
  const store = createJobStore(options.directory ?? join(homedir(), '.focusreels', 'course-jobs'));
  const app = new Hono();
  const pending = new Set<string>();
  const visualInputs = new Map<string, CourseVisualInput>();
  const visualContextEnabled = Boolean(options.allowLocalVisualContext && options.analyze);
  let running: string | undefined;
  let creating = 0;

  async function work(): Promise<void> {
    if (running) return;
    for (const id of pending) {
      pending.delete(id);
      running = id;
      try {
        await store.withClaim(id, async record => {
          if (isPending(record.job.status)) {
            await runImport(record, reader, options.analyze, () => store.save(record), visualInputs.get(id),
              options.loadStoryboard);
          }
        });
      } catch {
        // A failed disk operation leaves the previous atomic checkpoint available for the next poll.
        console.error('Could not save a course import checkpoint.');
      } finally {
        visualInputs.delete(id);
        running = undefined;
      }
    }
  }

  function schedule(id: string, afterCurrent = false) {
    if (!afterCurrent && (running === id || pending.size >= MAX_PENDING)) return;
    pending.add(id);
    void work();
  }

  async function updateJob(
    context: Context,
    id: string,
    operation: (record: CourseJobRecord) => Promise<Response>
  ): Promise<Response> {
    const result = await store.withClaim(id, operation);
    if (result.status === 'missing') return context.json({ error: 'Course import not found.' }, 404);
    if (result.status !== 'claimed') return context.json({ error: 'This course import is busy. Try again shortly.' }, 409);
    if (result.value.status === 202) schedule(id, true);
    return result.value;
  }

  app.onError(() => appResponse('Course import storage could not be accessed.', 500));

  app.get('/capabilities', context => context.json({ visualContext: visualContextEnabled }));

  app.post('/jobs', limitBody(visualContextEnabled ? MAX_VISUAL_IMPORT_BODY_BYTES : 4096), async context => {
    const body = await context.req.json<{ url?: unknown; scope?: unknown; visualContext?: unknown }>().catch(() => null);
    if (typeof body?.url !== 'string' ||
        (body.scope !== undefined && body.scope !== 'video' && body.scope !== 'playlist')) {
      return context.json({ error: 'Enter a valid YouTube link and import scope.' }, 400);
    }

    let visualContext: CourseVisualInput | undefined;
    if (body.visualContext !== undefined) {
      if (!visualContextEnabled) return context.json({ error: 'Video frames are available in the local ChatGPT setup.' }, 403);
      visualContext = parseCourseVisualInput(body.visualContext);
      if (!visualContext) return context.json({ error: 'The video frames are invalid or too large.' }, 400);
    }

    let source;
    try {
      source = parseCourseSource(body.url, body.scope);
    } catch (error) {
      return context.json({ error: error instanceof Error ? error.message : 'Invalid YouTube link.' }, 400);
    }
    if ('playlistId' in source) {
      if (visualContext) return context.json({ error: 'Use frames from the linked video in a single-video import.' }, 400);
      if (!options.youtubeApiKey) return context.json({ error: 'Configure a YouTube Data API key to import playlists.' }, 400);
    }
    if (pending.size + creating >= MAX_PENDING) {
      return context.json({ error: 'Too many course imports are queued. Try again shortly.' }, 429);
    }
    const record = newJob(source);
    if (visualContext) record.visualFramesSupplied = visualContext.frames.length;
    creating += 1;
    try {
      await store.save(record);
      if (visualContext) visualInputs.set(record.job.id, visualContext);
      schedule(record.job.id, true);
      return context.json(publicJob(record), 202);
    } finally {
      creating -= 1;
    }
  });

  app.get('/jobs/:id', async context => {
    const id = context.req.param('id');
    const record = await store.read(id);
    if (!record) return context.json({ error: 'Course import not found.' }, 404);
    if (isPending(record.job.status)) schedule(id);
    return context.json(publicJob(record));
  });

  app.post('/jobs/:id/retry', limitBody(4096), async context => {
    const id = context.req.param('id');
    const body = await context.req.json<{ basic?: unknown }>().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        (body.basic !== undefined && typeof body.basic !== 'boolean')) {
      return context.json({ error: 'Specify whether to use a basic outline.' }, 400);
    }
    const useBasic = body.basic === true;
    return updateJob(context, id, async record => {
      if (isPending(record.job.status)) return context.json(publicJob(record), 202);
      const missing = record.entries.filter(entry => entry.unavailable && entry.videoId);
      if (record.job.status === 'ready' && missing.length === 0) return context.json(publicJob(record));
      if (record.job.status !== 'paused') {
        for (const entry of missing) entry.retryMetadata = true;
      }
      queueJob(record, useBasic);
      await store.save(record);
      return context.json(publicJob(record), 202);
    });
  });

  app.post('/jobs/:id/captions', limitBody(MAX_CAPTION_BODY_BYTES), async context => {
    const id = context.req.param('id');
    const body = await context.req.json<{ videoId?: unknown; text?: unknown }>().catch(() => null);
    const videoId = body?.videoId;
    const text = body?.text;
    if (typeof videoId !== 'string' || typeof text !== 'string') {
      return context.json({ error: 'Select a course video and upload a caption file.' }, 400);
    }
    return updateJob(context, id, async record => {
      if (isPending(record.job.status)) {
        return context.json({ error: 'Wait for this course import to finish before adding captions.' }, 409);
      }
      const entry = record.entries.find(item => item.videoId === videoId);
      if (!entry?.metadata) return context.json({ error: 'This video is unavailable for this course.' }, 404);
      const cues = parseCaptionFile(text, entry.metadata.durationSec);
      if (cues.length === 0) {
        return context.json({ error: 'Use an SRT or WebVTT file with timestamps inside this video.' }, 400);
      }
      entry.cues = cues;
      entry.windows = [];
      queueJob(record, false);
      await store.save(record);
      return context.json(publicJob(record), 202);
    });
  });

  return app;
}

function limitBody(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: context => context.json({ error: 'This request is too large.' }, 413)
  });
}

function appResponse(error: string, status: number): Response {
  return Response.json({ error }, { status });
}
