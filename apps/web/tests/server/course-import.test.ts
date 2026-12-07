// @vitest-environment node

import { fork } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import type { CourseImportJob } from '@focusreels/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { callAIProvider } from '../../server/ai-proxy';
import { createCourseRouter } from '../../server/courses';
import { analyzeWindow, planWindows, type CourseAnalyzer } from '../../server/courses/outline';
import { CourseFramesUnsupportedError } from '../../server/courses/visual-context';

const firstId = 'AbCdEf12345';
const secondId = 'GHiJKl67890';
const playlistId = 'PLabcdefghijklmnopqrstuvwxyz';
const playlistUrl = `https://www.youtube.com/playlist?list=${playlistId}`;
const watchUrl = `https://www.youtube.com/watch?v=${firstId}`;
const timedtextUrl = 'https://www.youtube.com/api/timedtext?lang=en';
const jpeg = 'data:image/jpeg;base64,/9j/4Q==';
type Router = ReturnType<typeof createCourseRouter>;

describe('course lesson anchors', () => {
  const metadata = { videoId: firstId, title: 'SQL workshop', url: watchUrl, thumbnailUrl: '', durationSec: 1200 };

  it('keeps every cue in a dense transcript in an analysis window', async () => {
    const cues = Array.from({ length: 200 }, (_, index) => ({
      startSec: index * 6,
      durationSec: 5,
      text: 'Cue ' + index + ' ' + 'explain the query '.repeat(9)
    }));
    const prompts: string[] = [];
    for (const window of planWindows(metadata, cues)) {
      await analyzeWindow(metadata, window, cues, async (prompt) => {
        prompts.push(prompt.split('Window captions:')[1]!.split('Context after:')[0]!);
        return outline('SQL', [window.startSec]);
      });
    }
    expect(prompts.length).toBeGreaterThan(1);
    expect(prompts.join('').match(/\bCue \d+ /g)).toHaveLength(200);
  });

  it('rejects a fabricated caption anchor even if its span fits the video', async () => {
    const window = { startSec: 0, endSec: 1200 };
    const cues = [{ startSec: 600, durationSec: 5, text: 'Join the two tables.' }];
    const result = await analyzeWindow(metadata, window, cues, async () => outline('Join data', [0, 604]));
    expect(result.basic).toBe(true);
  });

  it('accepts a frame timestamp to split a lesson with no captions', async () => {
    const frames = [{ timeSec: 300, imageDataUrl: jpeg }, { timeSec: 700, imageDataUrl: jpeg }];
    const analyze = vi.fn<CourseAnalyzer>().mockResolvedValue(outline('The silent demo', [0, 300]));
    const result = await analyzeWindow(metadata, { startSec: 0, endSec: 600 }, [], analyze, frames);
    expect(analyze).toHaveBeenCalledWith(expect.stringContaining('frame timestamps'), expect.any(Object), frames.slice(0, 1));
    expect(result.visualFramesUsed).toBe(1);
    expect(result.lessons.map(({ startSec, endSec }) => [startSec, endSec])).toEqual([[0, 300], [300, 600]]);
  });

  it('falls back to captions when the selected model rejects images', async () => {
    const cues = [{ startSec: 310, durationSec: 8, text: 'Now try another query.' }];
    const analyze = vi.fn<CourseAnalyzer>().mockRejectedValueOnce(new CourseFramesUnsupportedError())
      .mockResolvedValueOnce(outline('Queries', [0, 310]));
    const result = await analyzeWindow(metadata, { startSec: 0, endSec: 600 }, cues, analyze, [{ timeSec: 300, imageDataUrl: jpeg }]);
    expect(analyze).toHaveBeenCalledTimes(2);
    expect(analyze.mock.calls[1]?.[2]).toBeUndefined();
    expect(result.visualFramesUsed).toBeUndefined();
    expect(result.lessons.map(({ startSec }) => startSec)).toEqual([0, 310]);
  });

  it('uses source times from a linked clip with no captions', async () => {
    const window = { startSec: 300, endSec: 900 };
    const analyzeVideo = vi.fn().mockResolvedValue(outline('Read the diagram', [300, 531]));
    const result = await analyzeWindow(metadata, window, [], undefined, [], analyzeVideo);

    expect(analyzeVideo).toHaveBeenCalledWith(
      expect.stringContaining('absolute seconds from the start of the video'),
      expect.any(Object),
      { videoId: firstId, ...window }
    );
    expect(result).toMatchObject({ basic: false, youtubeVideoUsed: true });
    expect(result.lessons.map(({ startSec, endSec }) => [startSec, endSec])).toEqual([[300, 531], [531, 900]]);
  });

  it('falls back to captions when a linked clip returns relative times', async () => {
    const analyze = vi.fn<CourseAnalyzer>().mockResolvedValue(outline('Read the captions', [300, 610]));
    const analyzeVideo = vi.fn().mockResolvedValue(outline('Wrong timeline', [0, 200]));
    const cues = [{ startSec: 610, durationSec: 5, text: 'Now join the tables.' }];
    const result = await analyzeWindow(metadata, { startSec: 300, endSec: 900 }, cues, analyze, [], analyzeVideo);

    expect(result.youtubeVideoUsed).toBeUndefined();
    expect(result.title).toBe('Read the captions');
    expect(result.lessons.map(({ startSec }) => startSec)).toEqual([300, 610]);
  });

  it('sends Gemini a bounded public YouTube clip with the same output schema', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      candidates: [{ content: { parts: [{ text: '{"moduleTitle":"Read a diagram"}' }] } }]
    }));
    const responseSchema = { type: 'object' };
    const response = await callAIProvider('Plan a course', { provider: 'gemini', apiKey: 'test-key' }, fetchImpl, {
      responseSchema,
      youtubeClip: { videoId: firstId, startSec: 10.5, endSec: 950 }
    });

    expect(response).toBe('{"moduleTitle":"Read a diagram"}');
    const [url, request] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\//);
    expect(request?.headers).toHaveProperty('x-goog-api-key', 'test-key');
    expect(JSON.parse(String(request?.body))).toMatchObject({
      contents: [{ parts: [
        { fileData: { fileUri: watchUrl, mimeType: 'video/*' }, videoMetadata: { startOffset: '10.5s', endOffset: '950s' } },
        { text: 'Plan a course' }
      ] }],
      generationConfig: { responseJsonSchema: responseSchema }
    });
  });
});

function post(app: Router, url: string, body: unknown) {
  return app.request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

async function start(app: Router, url = watchUrl, scope?: 'playlist' | 'video') {
  const response = await post(app, '/jobs', { url, scope });
  expect(response.status).toBe(202);
  const job = await response.json() as CourseImportJob;
  expect(job).toMatchObject({ status: 'queued', processed: 0 });
  expect(job.id).toMatch(/^[0-9a-f-]{36}$/);
  return job.id;
}

async function waitForJob(app: Router, id: string, predicate?: (job: CourseImportJob) => boolean) {
  return vi.waitFor(async () => {
    const response = await app.request(`/jobs/${id}`);
    expect(response.status).toBe(200);
    const job = await response.json() as CourseImportJob;
    expect(
      predicate ? predicate(job) : ['ready', 'paused', 'failed'].includes(job.status)
    ).toBe(true);
    return job;
  }, { interval: 10, timeout: 5000 });
}

function playlistItem(id: string, title: string) {
  return { snippet: { title, resourceId: { videoId: id } }, contentDetails: { videoId: id } };
}

function video(id: string, title: string, duration = 'PT10M', embeddable = true) {
  return {
    id,
    snippet: { title, channelTitle: 'Workshop', description: '', thumbnails: {} },
    contentDetails: { duration },
    status: { embeddable, privacyStatus: 'public', uploadStatus: 'processed' }
  };
}

function watchResponse(title: string, duration: number, description = '') {
  return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify({
    playabilityStatus: { status: 'OK' },
    videoDetails: { title, lengthSeconds: String(duration), shortDescription: description },
    captions: { playerCaptionsTracklistRenderer: {
      captionTracks: [{ languageCode: 'en', baseUrl: timedtextUrl }]
    } }
  })};</script>`);
}

function outline(moduleTitle: string, starts: number[]) {
  return JSON.stringify({
    moduleTitle,
    lessons: starts.map((startSec, index) => ({
      startSec,
      title: `Lesson ${index + 1}`,
      summary: `Practice the concept in lesson ${index + 1}.`,
      optional: false
    }))
  });
}

describe('course import jobs', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'focusreels-courses-'));
  });
  afterEach(() => rm(directory, { recursive: true, force: true }));

  it('uses the linked video with a link-only import and uses captions after a caption upload', async () => {
    const analyzeVideo = vi.fn().mockResolvedValue(outline('Video lesson plan', [0, 333]));
    const analyze = vi.fn<CourseAnalyzer>().mockResolvedValue(outline('Caption lesson plan', [0, 310]));
    const fetchImpl: typeof fetch = async (input) => String(input) === timedtextUrl
      ? new Response('') : watchResponse('Diagrams', 600);
    const app = createCourseRouter({ directory, fetchImpl, allowLocalCaptions: true, analyze, analyzeVideo });
    const id = await start(app, `https://youtu.be/${firstId}?t=30`);
    const job = await waitForJob(app, id);
    expect(job.outline?.modules[0]?.title).toBe('Video lesson plan');
    expect(analyzeVideo).toHaveBeenCalledOnce();
    expect(analyze).not.toHaveBeenCalled();

    const text = 'WEBVTT\n\n00:05:10.000 --> 00:05:15.000\nDraw the shape.';
    expect((await post(app, `/jobs/${id}/captions`, { videoId: firstId, text })).status).toBe(202);
    const updated = await waitForJob(app, id, current => current.status === 'ready' &&
      current.outline?.modules[0]?.title === 'Caption lesson plan');
    expect(updated.outline?.modules[0]?.lessons[1]?.startSec).toBe(310);
    expect(analyzeVideo).toHaveBeenCalledOnce();
  });

  it('uses a basic outline when a linked video is rejected and has no captions', async () => {
    const analyzeVideo = vi.fn().mockRejectedValue(new Error('Video unavailable to Gemini'));
    const fetchImpl: typeof fetch = async (input) => String(input) === timedtextUrl
      ? new Response('') : watchResponse('Diagrams', 600);
    const app = createCourseRouter({ directory, fetchImpl, allowLocalCaptions: true, analyzeVideo });
    const job = await waitForJob(app, await start(app));
    expect(analyzeVideo).toHaveBeenCalledOnce();
    expect(job).toMatchObject({ status: 'ready', outline: { basic: true } });
  });

  it('keeps frame imports local and rejects non-JPEG URLs', async () => {
    const visualContext = { durationSec: 600, frames: [{ timeSec: 300, imageDataUrl: jpeg }] };
    const publicApp = createCourseRouter({ directory });
    expect((await post(publicApp, '/jobs', { url: watchUrl, visualContext })).status).toBe(403);
    const local = createCourseRouter({ directory, allowLocalVisualContext: true, analyze: vi.fn() });
    expect(await (await local.request('/capabilities')).json()).toEqual({ visualContext: true });
    const invalid = { ...visualContext, frames: [{ timeSec: 300, imageDataUrl: 'https://example.com/frame.jpg' }] };
    expect((await post(local, '/jobs', { url: watchUrl, visualContext: invalid })).status).toBe(400);
  });

  it('reports the frame evidence for a local job and never writes image data to its checkpoint', async () => {
    const frame = { timeSec: 300, imageDataUrl: jpeg };
    const analyze = vi.fn<CourseAnalyzer>().mockResolvedValue(outline('Read a diagram', [0, 300]));
    const fetchImpl: typeof fetch = async (input) => String(input) === timedtextUrl
      ? new Response('<text start="0" dur="8">Start the demonstration.</text>') : watchResponse('Diagrams', 600);
    const app = createCourseRouter({ directory, fetchImpl, allowLocalCaptions: true, allowLocalVisualContext: true, analyze });
    const response = await post(app, '/jobs', { url: watchUrl, visualContext: { durationSec: 600, frames: [frame] } });
    expect(response.status).toBe(202);
    const { id } = await response.json() as CourseImportJob;
    const job = await waitForJob(app, id);
    expect(job.outline?.visualEvidence).toEqual({ supplied: 1, used: 1 });
    expect(analyze.mock.calls[0]?.[2]).toEqual([frame]);
    expect(await readFile(join(directory, `${id}.json`), 'utf8')).not.toContain(jpeg);
  });

  it('keeps baseline analysis when the supplied video length does not match the source', async () => {
    const fetchImpl: typeof fetch = async (input) => String(input) === timedtextUrl
      ? new Response('<text start="0" dur="8">Start the demonstration.</text>') : watchResponse('Diagrams', 600);
    const analyze = vi.fn<CourseAnalyzer>().mockResolvedValue(outline('Read a diagram', [0]));
    const app = createCourseRouter({ directory, fetchImpl, allowLocalCaptions: true, allowLocalVisualContext: true, analyze });
    const response = await post(app, '/jobs', { url: watchUrl, visualContext: {
      durationSec: 900, frames: [{ timeSec: 300, imageDataUrl: jpeg }]
    } });
    const { id } = await response.json() as CourseImportJob;
    const job = await waitForJob(app, id);
    expect(job.outline?.visualEvidence).toEqual({ supplied: 1, used: 0 });
    expect(analyze.mock.calls[0]?.[2]).toBeUndefined();
    expect(job.message).toMatch(/duration/i);
  });

  it('paginates playlists, batches metadata, and reports videos that cannot be studied', async () => {
    const entries = Array.from({ length: 51 }, (_, index) => ({
      id: `vid${String(index).padStart(8, '0')}`, title: `Video ${index + 1}`
    }));
    const unavailable = ['vid00000050', 'Deleted0000', 'NoEmbed0000', 'NoTime00000'];
    const pagesRequested: string[] = [];
    const batches: number[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlists')) {
        return Response.json({ items: [{ id: playlistId, snippet: { title: 'Workshop course' } }] });
      }
      if (url.pathname.endsWith('/playlistItems')) {
        expect(url.searchParams.get('maxResults')).toBe('50');
        const page = url.searchParams.get('pageToken') ?? '';
        pagesRequested.push(page);
        return Response.json(page === '' ? {
          items: entries.slice(0, 50).map(({ id, title }) => playlistItem(id, title)),
          nextPageToken: 'first-page'
        } : {
          items: [
            playlistItem('vid00000000', 'Duplicate video'),
            playlistItem('vid00000050', 'Private video'),
            playlistItem('Deleted0000', 'Deleted video'),
            playlistItem('NoEmbed0000', 'Embed disabled'),
            playlistItem('NoTime00000', 'Unknown duration')
          ]
        });
      }
      if (url.pathname.endsWith('/videos')) {
        const ids = url.searchParams.get('id')?.split(',') ?? [];
        batches.push(ids.length);
        const items = ids.flatMap(id => {
          if (id === 'NoEmbed0000') return [video(id, 'Embed disabled', 'PT10M', false)];
          if (id === 'NoTime00000') return [video(id, 'Unknown duration', 'PT0S')];
          if (unavailable.includes(id)) return [];
          return [video(id, entries.find(entry => entry.id === id)?.title ?? id)];
        });
        // The API is not required to return resources in the request order.
        return Response.json({ items: items.reverse() });
      }
      throw new Error(`Unexpected request: ${url.pathname}`);
    };

    const app = createCourseRouter({ directory, fetchImpl, youtubeApiKey: 'test-key' });
    const job = await waitForJob(app, await start(app, playlistUrl));
    expect(job.status).toBe('ready');
    expect(job.processed).toBe(54);
    expect(job.total).toBe(54);
    expect(job.outline).toMatchObject({ title: 'Workshop course', duplicateCount: 1, basic: true });
    expect(job.outline?.videos.map(({ videoId }) => videoId))
      .toEqual(entries.slice(0, 50).map(({ id }) => id));
    expect(job.outline?.unavailable.map(({ videoId, reason }) => [videoId, reason])).toEqual([
      ['vid00000050', expect.stringMatching(/private/i)],
      ['Deleted0000', expect.stringMatching(/deleted/i)],
      ['NoEmbed0000', expect.stringMatching(/embed/i)],
      ['NoTime00000', expect.stringMatching(/duration/i)]
    ]);
    expect(pagesRequested).toEqual(['', 'first-page']);
    expect(batches).toEqual([50, 4]);
  });

  it('uses the video from a watch link by default and rejects a YouTube Mix for playlist scope', async () => {
    const requests: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      requests.push(String(input));
      return watchResponse('A focused tutorial', 300);
    };
    const app = createCourseRouter({ directory, fetchImpl });
    const url = `${watchUrl}&list=RD${firstId}`;
    const job = await waitForJob(app, await start(app, url));
    expect(job.outline?.videos.map(({ videoId }) => videoId)).toEqual([firstId]);
    expect(requests).toEqual([watchUrl]);

    const response = await post(app, '/jobs', { url, scope: 'playlist' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringMatching(/mix/i) });
  });

  it('covers the entire source when model anchors are malformed', async () => {
    const fetchImpl: typeof fetch = async (input) => String(input) === timedtextUrl
      ? new Response('<text start="120" dur="10">A demonstration</text>')
      : watchResponse('Train a model', 1780, '4:00 Load the data\n14:00 Train the model');
    const analyze = vi.fn(async () => outline('Broken split', [120, 900, 200]));
    const app = createCourseRouter({ directory, fetchImpl, analyze, allowLocalCaptions: true });
    const job = await waitForJob(app, await start(app));
    const lessons = job.outline?.modules.flatMap(module => module.lessons) ?? [];
    expect(job.status).toBe('ready');
    expect(job.outline?.basic).toBe(true);
    expect(lessons[0]?.startSec).toBe(0);
    expect(lessons.at(-1)?.endSec).toBe(1780);
    expect(lessons.some(lesson => lesson.title.includes('Load the data'))).toBe(true);
    expect(lessons.every((lesson, index) => lesson.startSec === (lessons[index - 1]?.endSec ?? 0)
      && lesson.endSec > lesson.startSec && lesson.endSec - lesson.startSec <= 1200)).toBe(true);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it('keeps the source required except for a clearly marked sponsor break', async () => {
    const fetchImpl: typeof fetch = async input => String(input) === timedtextUrl
      ? new Response('<text start="600" dur="10">Thanks to our sponsor</text>')
      : watchResponse('Workshop', 1000, '0:00 Prepare the material\n10:00 Sponsor\n12:00 Workshop');
    const analyze = async () => JSON.stringify({
      moduleTitle: 'Apply the workshop steps',
      lessons: [
        { startSec: 0, title: 'Prepare the material', optional: true },
        { startSec: 600, title: 'Sponsor', optional: true },
        { startSec: 720, title: 'Do the workshop', optional: true }
      ]
    });
    const app = createCourseRouter({ directory, fetchImpl, analyze, allowLocalCaptions: true });
    const job = await waitForJob(app, await start(app));
    expect(job.outline?.basic).toBe(false);
    expect(job.outline?.modules[0]?.lessons.map(lesson => [
      lesson.startSec, lesson.endSec, lesson.optional
    ])).toEqual([[0, 600, false], [600, 720, true], [720, 1000, false]]);
  });

  it('retries from the last committed analysis window after a router restart', async () => {
    const fetchImpl: typeof fetch = async (input) => String(input) === timedtextUrl
      ? new Response('<text start="10" dur="10">First concept</text><text start="600" dur="10">Practice the first concept</text><text start="1300" dur="10">Second concept</text><text start="1800" dur="10">Practice the second concept</text>')
      : watchResponse('Two concepts', 2400);
    const options = { directory, fetchImpl, allowLocalCaptions: true };
    const analyze = vi.fn()
      .mockResolvedValueOnce(outline('First concept', [0, 600]))
      .mockRejectedValueOnce(Object.assign(new Error('Sign in'), { code: 'needs-sign-in' }));
    const original = createCourseRouter({ ...options, analyze });
    const id = await start(original);
    const paused = await waitForJob(original, id);
    expect(paused).toMatchObject({ status: 'paused', reason: 'needs-sign-in', title: 'Two concepts' });
    expect(paused.outline?.modules.flatMap(module => module.lessons.map(lesson => [
      lesson.startSec, lesson.endSec
    ]))).toEqual([[0, 600], [600, 1200]]);
    expect(analyze).toHaveBeenCalledTimes(2);

    const resumedAnalyze = vi.fn(async () => outline('Second concept', [1200, 1800]));
    const restarted = createCourseRouter({ ...options, analyze: resumedAnalyze });
    const response = await post(restarted, `/jobs/${id}/retry`, {});
    expect(response.status).toBe(202);
    const ready = await waitForJob(restarted, id);
    expect(ready.status).toBe('ready');
    expect(ready.outline?.basic).toBe(false);
    expect(ready.outline?.modules.map(({ title }) => title)).toEqual(['First concept', 'Second concept']);
    expect(ready.outline?.modules.flatMap(module => module.lessons.map(lesson => [
      lesson.startSec, lesson.endSec
    ]))).toEqual([[0, 600], [600, 1200], [1200, 1800], [1800, 2400]]);
    expect(resumedAnalyze).toHaveBeenCalledTimes(1);
  });

  it('publishes committed lessons before the last analysis window of a video finishes', async () => {
    const fetchImpl: typeof fetch = async (input) => String(input) === timedtextUrl
      ? new Response('<text start="10" dur="10">Read rows</text><text start="1300" dur="10">Read values</text>')
      : watchResponse('Read tables', 2400);
    let finishFirst: (value: string) => void = () => {};
    let finishSecond: (value: string) => void = () => {};
    const first = new Promise<string>(resolve => { finishFirst = resolve; });
    const second = new Promise<string>(resolve => { finishSecond = resolve; });
    const analyze = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const app = createCourseRouter({ directory, fetchImpl, analyze, allowLocalCaptions: true });
    const id = await start(app);
    try {
      const starting = await waitForJob(app, id, job => job.status === 'running' && analyze.mock.calls.length === 1);
      expect(starting.title).toBe('Read tables');
      expect(starting.outline).toBeUndefined();
      finishFirst(outline('Practice queries', [0]));

      const partial = await waitForJob(app, id, job => job.status === 'running' && analyze.mock.calls.length === 2);
      expect(partial.processed).toBe(0);
      expect(partial.outline?.videos.map(({ videoId }) => videoId)).toEqual([firstId]);
      expect(partial.outline?.modules[0]?.lessons.map(({ startSec, endSec }) => [startSec, endSec])).toEqual([[0, 1200]]);
    } finally {
      finishFirst(outline('Practice queries', [0]));
      finishSecond(outline('Practice queries', [1200]));
      await waitForJob(app, id);
    }
  });

  it('makes available videos public while a later video is still in analysis', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlists')) {
        return Response.json({ items: [{ id: playlistId, snippet: { title: 'Workshop course' } }] });
      }
      if (url.pathname.endsWith('/playlistItems')) {
        return Response.json({ items: [playlistItem(firstId, 'First'), playlistItem(secondId, 'Second')] });
      }
      if (url.pathname.endsWith('/videos')) {
        return Response.json({ items: [video(firstId, 'First'), video(secondId, 'Second')] });
      }
      if (url.pathname === '/api/timedtext') {
        return new Response('<text start="0" dur="10">A demonstration</text>');
      }
      return watchResponse('Tutorial', 600);
    };
    let finishSecond: (value: string) => void = () => {};
    const second = new Promise<string>(resolve => { finishSecond = resolve; });
    const analyze = vi.fn()
      .mockResolvedValueOnce(outline('First module', [0]))
      .mockReturnValueOnce(second);
    const app = createCourseRouter({
      directory, fetchImpl, analyze, allowLocalCaptions: true, youtubeApiKey: 'test-key'
    });
    const id = await start(app, `${watchUrl}&list=${playlistId}`, 'playlist');
    try {
      const partial = await waitForJob(app, id, job => job.processed === 1 && job.status === 'running');
      expect(partial.outline?.videos.map(({ videoId }) => videoId)).toEqual([firstId]);
      expect(partial.outline?.modules.map(({ title }) => title)).toEqual(['First module']);
    } finally {
      finishSecond(outline('Second module', [0]));
    }
    const job = await waitForJob(app, id);
    expect(job.status).toBe('ready');
    expect(job.outline?.videos.map(({ videoId }) => videoId)).toEqual([firstId, secondId]);
  });

  it('resumes on a poll after a restart while analysis was running', async () => {
    const fetchImpl: typeof fetch = async (input) => String(input) === timedtextUrl
      ? new Response('<text start="10" dur="10">First</text><text start="600" dur="10">First practice</text><text start="1300" dur="10">Second</text><text start="1800" dur="10">Second practice</text>')
      : watchResponse('Two concepts', 2400);
    let finishSecond: (value: string) => void = () => {};
    const second = new Promise<string>(resolve => { finishSecond = resolve; });
    const analyze = vi.fn()
      .mockResolvedValueOnce(outline('First concept', [0, 600]))
      .mockReturnValueOnce(second);
    const original = createCourseRouter({ directory, fetchImpl, analyze, allowLocalCaptions: true });
    const id = await start(original);
    const jobFile = `${id}.json`;
    const restartedDirectory = join(directory, 'restart');
    try {
      await vi.waitFor(() => expect(analyze).toHaveBeenCalledTimes(2));
      await mkdir(restartedDirectory);
      await copyFile(join(directory, jobFile), join(restartedDirectory, jobFile));
    } finally {
      finishSecond(outline('Second concept', [1200, 1800]));
    }
    await waitForJob(original, id);

    const resumedAnalyze = vi.fn(async () => outline('Second concept', [1200, 1800]));
    const restarted = createCourseRouter({
      directory: restartedDirectory, fetchImpl, analyze: resumedAnalyze, allowLocalCaptions: true
    });
    const ready = await waitForJob(restarted, id);
    expect(ready.status).toBe('ready');
    expect(ready.outline?.basic).toBe(false);
    expect(ready.outline?.modules.map(({ title }) => title)).toEqual(['First concept', 'Second concept']);
    expect(resumedAnalyze).toHaveBeenCalledTimes(1);
  });

  it('leaves live work with its process and resumes after that process exits', async () => {
    const worker = fork(fileURLToPath(new URL('./course-import-worker.ts', import.meta.url)), [directory], {
      execArgv: ['--import', 'tsx'],
      stdio: ['ignore', 'ignore', 'inherit', 'ipc']
    });
    const exited = once(worker, 'exit');
    const started = Promise.race([
      once(worker, 'message').then(([message]) => message as { id: string }),
      exited.then(([code]) => { throw new Error(`Course worker stopped before analysis: ${code}`); })
    ]);
    const analyze = vi.fn(async () => outline('Recovered analysis', [0]));
    const app = createCourseRouter({ directory, analyze });
    let id: string;
    try {
      ({ id } = await started);
      const job = await waitForJob(app, id, current => current.stage === 'analysis');
      expect(job.status).toBe('running');
      const retry = await post(app, `/jobs/${id}/retry`, { basic: true });
      expect(retry.status).toBe(409);
      const upload = await post(app, `/jobs/${id}/captions`, {
        videoId: firstId, text: 'WEBVTT\n\n00:00.000 --> 00:01.000\nA caption'
      });
      expect(upload.status).toBe(409);
      await delay(75);
      expect(analyze).not.toHaveBeenCalled();
    } finally {
      worker.kill('SIGKILL');
      await exited;
    }

    const ready = await waitForJob(app, id);
    expect(ready.status).toBe('ready');
    expect(ready.outline?.modules[0]?.title).toBe('Recovered analysis');
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it('accepts only one of two concurrent caption updates', async () => {
    let finish: (value: string) => void = () => {};
    const analysis = new Promise<string>(resolve => { finish = resolve; });
    const analyze = vi.fn(async () => analysis);
    const options = { directory, fetchImpl: async () => watchResponse('Records', 600), analyze };
    const first = createCourseRouter(options);
    const second = createCourseRouter(options);
    const id = await start(first);
    const initial = await waitForJob(first, id);
    const captions = (text: string) => ({
      videoId: firstId, text: `WEBVTT\n\n00:00.000 --> 00:01.000\n${text}`
    });
    try {
      const responses = await Promise.all([
        post(first, `/jobs/${id}/captions`, captions('First caption')),
        post(second, `/jobs/${id}/captions`, captions('Second caption'))
      ]);
      expect(responses.map(response => response.status).sort()).toEqual([202, 409]);
      const updating = await waitForJob(first, id, job => job.status === 'running');
      expect(updating.outline).toEqual(initial.outline);
    } finally {
      finish(outline('Updated records', [0]));
      await waitForJob(first, id);
    }
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it('retries only missing video metadata and retains available lessons', async () => {
    let secondIsPublic = false;
    const requestedVideoIds: string[][] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlists')) {
        return Response.json({ items: [{ id: playlistId, snippet: { title: 'Workshop course' } }] });
      }
      if (url.pathname.endsWith('/playlistItems')) {
        return Response.json({ items: [playlistItem(firstId, 'First'), playlistItem(secondId, 'Private video')] });
      }
      if (url.pathname.endsWith('/videos')) {
        const ids = url.searchParams.get('id')?.split(',') ?? [];
        requestedVideoIds.push(ids);
        return Response.json({
          items: ids.flatMap(id => {
            if (id === firstId) return [video(id, 'First')];
            return secondIsPublic ? [video(id, 'Second')] : [];
          })
        });
      }
      throw new Error('Unexpected YouTube request.');
    };

    const app = createCourseRouter({ directory, fetchImpl, youtubeApiKey: 'test-key' });
    const id = await start(app, playlistUrl);
    const partial = await waitForJob(app, id);
    expect(partial.status).toBe('ready');
    expect(partial.outline?.unavailable).toEqual([expect.objectContaining({ videoId: secondId })]);

    secondIsPublic = true;
    expect((await post(app, `/jobs/${id}/retry`, {})).status).toBe(202);
    const updated = await waitForJob(app, id);
    expect(updated.status).toBe('ready');
    expect(updated.outline?.videos.map(({ videoId }) => videoId)).toEqual([firstId, secondId]);
    expect(updated.outline?.unavailable).toEqual([]);
    expect(updated.outline?.modules[0]).toEqual(partial.outline?.modules[0]);
    expect(requestedVideoIds).toEqual([[firstId, secondId], [secondId]]);
  });

  it.each([
    ['WebVTT', 'WEBVTT\n\n00:00.000 --> 00:03.000\nEnter a record\n\n05:00.000 --> 05:03.000\nSave it'],
    ['SRT', '1\r\n00:00:00,000 --> 00:00:03,000\r\nEnter a record\r\n\r\n2\r\n00:05:00,000 --> 00:05:03,000\r\nSave it']
  ])('adds an outline from uploaded %s captions after a basic import', async (_format, text) => {
    const fetchImpl: typeof fetch = async () => watchResponse('Practice data entry', 600);
    const analyze = vi.fn(async () => outline('Enter records', [0, 300]));
    const app = createCourseRouter({ directory, fetchImpl, analyze });
    const id = await start(app);
    const original = await waitForJob(app, id);
    expect(original.outline?.basic).toBe(true);
    const wrongFile = await post(app, `/jobs/${id}/captions`, { videoId: firstId, text: 'No timestamps' });
    expect(wrongFile.status).toBe(400);

    const response = await post(app, `/jobs/${id}/captions`, {
      videoId: firstId,
      text
    });
    expect(response.status).toBe(202);
    const ready = await waitForJob(app, id);
    expect(ready.outline?.basic).toBe(false);
    expect(ready.outline?.modules[0]).toMatchObject({
      title: 'Enter records',
      lessons: [
        { startSec: 0, endSec: 300 },
        { startSec: 300, endSec: 600 }
      ]
    });
  });

  it('finishes with a basic outline after a provider limit without retrying unavailable media', async () => {
    let metadataRequests = 0;
    const fetchImpl: typeof fetch = async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/playlists')) {
        return Response.json({ items: [{ id: playlistId, snippet: { title: 'Practice' } }] });
      }
      if (url.pathname.endsWith('/playlistItems')) {
        return Response.json({ items: [playlistItem(secondId, 'Private video'), playlistItem(firstId, 'Practice')] });
      }
      if (url.pathname.endsWith('/videos')) {
        metadataRequests += 1;
        if (metadataRequests > 1) return new Response(null, { status: 429 });
        return Response.json({ items: [video(firstId, 'Practice')] });
      }
      return url.pathname === '/api/timedtext'
        ? new Response('<text start="5" dur="10">Start the lesson</text>')
        : watchResponse('Practice data entry', 600);
    };
    const analyze = vi.fn(async () => {
      throw Object.assign(new Error('Rate limited'), { status: 429, retryAt: 1800000000000 });
    });
    const app = createCourseRouter({
      directory, fetchImpl, analyze, allowLocalCaptions: true, youtubeApiKey: 'test-key'
    });
    const id = await start(app, playlistUrl);
    const paused = await waitForJob(app, id);
    expect(paused).toMatchObject({
      status: 'paused', reason: 'rate-limited', retryAt: '2027-01-15T08:00:00.000Z'
    });

    const response = await post(app, `/jobs/${id}/retry`, { basic: true });
    expect(response.status).toBe(202);
    const job = await waitForJob(app, id);
    expect(job.status).toBe('ready');
    expect(job.outline?.basic).toBe(true);
    expect(job.outline?.modules[0]?.lessons[0]).toMatchObject({ startSec: 0, endSec: 600 });
    expect(analyze).toHaveBeenCalledTimes(1);
  });
});
