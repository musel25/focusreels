import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, FIELD, FIELD_LABEL, PANEL } from '@focusreels/ui';
import { parseYouTubeUrl, type CourseImportJob, type CourseOutline, type CoursePace, type CourseVisualInput } from '@focusreels/core';
import { CourseApiError, type CourseApi, type ImportScope } from './api.js';
import {
  canRetryUnavailableVideos, courseImportStage, courseImportStatus, courseImportTitle, hasPlayableLessons
} from './import-lifecycle.js';
import { CourseOutlineList } from './outline.js';
import { videoMinutes } from './format.js';
import { collectCourseFrames } from './visual-frames.js';

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'Try again.';
}

export function useImportJobs(api: CourseApi, pendingIds: string[]) {
  const [jobs, setJobs] = useState<Record<string, CourseImportJob>>({});
  const [unreachable, setUnreachable] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (pendingIds.length === 0) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll(ids: string[]) {
      const results = await Promise.allSettled(ids.map((id) => api.get(id, controller.signal)));
      if (controller.signal.aborted) return;
      const next: [string, CourseImportJob][] = [];
      const unfinished: string[] = [];
      let waiting = false;
      for (const [index, result] of results.entries()) {
        const id = ids[index]!;
        if (result.status === 'fulfilled') {
          const job = result.value;
          next.push([id, job]);
          if (job.status === 'queued' || job.status === 'running') unfinished.push(id);
        } else if (result.reason instanceof CourseApiError && result.reason.status === 404) {
          next.push([id, {
            id, status: 'failed', reason: 'missing-job', stage: 'metadata', processed: 0, total: 0,
            message: 'This import is no longer available. Dismiss it and add the YouTube link again.'
          }]);
        } else {
          waiting = true;
          unfinished.push(id);
        }
      }
      setUnreachable(waiting);
      if (next.length) setJobs((previous) => ({ ...previous, ...Object.fromEntries(next) }));
      if (unfinished.length) timer = setTimeout(() => void poll(unfinished), waiting ? 5000 : 2000);
    }
    void poll(pendingIds);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, pendingIds, refresh]);

  const rememberJob = (job: CourseImportJob) => {
    setJobs((previous) => ({ ...previous, [job.id]: job }));
    if (job.status === 'queued' || job.status === 'running') setRefresh((count) => count + 1);
  };
  return { jobs, rememberJob, unreachable: unreachable && pendingIds.length > 0 };
}

type FrameSelection = { status: 'preparing' } | { status: 'ready'; context: CourseVisualInput } | { status: 'error' };

export function CourseLinkForm({
  onStart, busy, visualContextAvailable = false
}: {
  onStart: (url: string, scope?: ImportScope, visualContext?: CourseVisualInput) => void | Promise<void>;
  busy: boolean;
  visualContextAvailable?: boolean;
}) {
  const id = useId();
  const [url, setUrl] = useState('');
  const [frameSelection, setFrameSelection] = useState<FrameSelection | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const frameTask = useRef<AbortController | null>(null);
  const videoId = visualContextAvailable ? parseYouTubeUrl(url)?.videoId : undefined;
  const canChooseFrames = Boolean(videoId);
  const selection = canChooseFrames ? frameSelection : null;
  const preparing = selection?.status === 'preparing';

  useEffect(() => {
    if (!visualContextAvailable) setFrameSelection(null);
    return () => frameTask.current?.abort();
  }, [visualContextAvailable]);

  let showPlaylistChoice = false;
  try {
    const link = new URL(url);
    showPlaylistChoice = link.searchParams.has('list') && (link.searchParams.has('v') || link.hostname === 'youtu.be');
  } catch {
    // The input is still being edited.
  }

  function clearFrames() {
    frameTask.current?.abort();
    frameTask.current = null;
    if (fileInput.current) fileInput.current.value = '';
    setFrameSelection(null);
  }

  async function prepareFrames(file: File) {
    frameTask.current?.abort();
    const controller = new AbortController();
    frameTask.current = controller;
    setFrameSelection({ status: 'preparing' });
    try {
      const context = await collectCourseFrames(file, controller.signal);
      if (!controller.signal.aborted) setFrameSelection({ status: 'ready', context });
    } catch {
      if (!controller.signal.aborted) setFrameSelection({ status: 'error' });
    } finally {
      if (frameTask.current === controller) frameTask.current = null;
    }
  }

  function submit(scope?: ImportScope) {
    const source = url.trim();
    if (!source || busy) return;
    if (scope === 'playlist') {
      clearFrames();
      void onStart(source, scope);
    } else if (selection?.status === 'ready') {
      void onStart(source, 'video', selection.context);
    } else if (!preparing) {
      if (selection?.status === 'error') clearFrames();
      void onStart(source);
    }
  }

  let submitLabel = showPlaylistChoice ? 'Build from video' : 'Build course';
  if (selection?.status === 'error') submitLabel = 'Build without frames';
  if (preparing) submitLabel = 'Preparing frames…';
  if (busy) submitLabel = 'Starting…';

  return (
    <form className="space-y-2" onSubmit={(event) => {
      event.preventDefault();
      submit();
    }}>
      <label htmlFor={id} className={FIELD_LABEL}>YouTube video or playlist link</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input id={id} name="url" type="url" autoComplete="url" value={url} onChange={(event) => {
          const nextUrl = event.currentTarget.value;
          if (canChooseFrames && parseYouTubeUrl(nextUrl)?.videoId !== videoId) clearFrames();
          setUrl(nextUrl);
        }}
          placeholder="https://www.youtube.com/…" className={FIELD + ' min-h-11 min-w-0'} required />
        <button type="submit" className={BTN_PRIMARY + ' min-h-11 shrink-0'} disabled={!url.trim() || busy || preparing}>
          {submitLabel}
        </button>
      </div>
      {showPlaylistChoice ? (
        <button type="button" className={BTN_GHOST + ' min-h-11'} disabled={busy} onClick={() => submit('playlist')}>
          {selection ? 'Use full playlist without frames' : 'Use full playlist'}
        </button>
      ) : null}
      {canChooseFrames ? (
        <details className="border-t border-line">
          <summary className="min-h-11 cursor-pointer rounded-lg py-3 text-sm text-fg-2 hover:text-fg">Add video frames (optional)</summary>
          <div className="space-y-2 pb-2">
            <p id={id + '-file-help'} className="max-w-prose text-sm text-fg-3">
              Choose a file of the linked video with the same start and end. The file stays in your browser. FocusReels sends sampled frames and timestamps for ChatGPT analysis.
            </p>
            <label htmlFor={id + '-video-file'} className={FIELD_LABEL}>Video file</label>
            <input id={id + '-video-file'} ref={fileInput} type="file" accept="video/*,.mp4,.mov,.m4v,.webm"
              aria-describedby={id + '-file-help'} disabled={busy} className={FIELD.replace(' px-3', '') +
                ' min-h-11 file:mr-3 file:h-full file:cursor-pointer file:border-0 file:bg-raised file:px-3 file:font-medium file:text-fg disabled:opacity-50'}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) void prepareFrames(file);
              }} />
            <p role="status" className={preparing ? 'sr-only' : 'text-sm text-fg-3 empty:hidden'}>
              {preparing ? 'Preparing frames…' : null}
              {selection?.status === 'ready' ? `${selection.context.frames.length} ${selection.context.frames.length === 1 ? 'frame' : 'frames'} ready` : null}
            </p>
            {selection?.status === 'error' ? (
              <p role="alert" className="text-sm text-tone-alert">Could not read frames from this file. Choose a different video file or build without frames.</p>
            ) : null}
            {selection ? (
              <button type="button" className={BTN_GHOST + ' min-h-11'} disabled={busy} onClick={() => {
                clearFrames();
                fileInput.current?.focus();
              }}>{preparing ? 'Cancel frame preparation' : 'Remove video file'}</button>
            ) : null}
          </div>
        </details>
      ) : null}
    </form>
  );
}

interface ImportPanelProps {
  job: CourseImportJob;
  api: CourseApi;
  onUpdate: (job: CourseImportJob) => void;
  onStartCourse: (job: CourseImportJob, pace: CoursePace) => void;
  onOpenCourse?: () => void;
  onDismiss: () => void;
  initialPace?: CoursePace;
  pendingOutline?: CourseOutline;
}

export function CourseImportPanel({ job, api, onUpdate, onStartCourse, onOpenCourse, onDismiss, initialPace, pendingOutline }: ImportPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const working = job.status === 'running' || job.status === 'queued';

  async function update(action: () => Promise<CourseImportJob>) {
    setBusy(true);
    setError('');
    try {
      onUpdate(await action());
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('captions');
    const videoId = form.get('video');
    if (!(file instanceof File) || !file.size || typeof videoId !== 'string') return;
    if (file.size > 1024 * 1024) {
      setError('Choose a caption file smaller than 1 MB.');
      return;
    }
    await update(async () => api.addCaptions(job.id, videoId, await file.text()));
  }

  const outline = pendingOutline ?? job.outline;
  const playable = hasPlayableLessons(outline);
  const stage = courseImportStage(job);
  const failed = job.status === 'failed' || (job.status === 'ready' && !playable);
  const message = job.message || (failed && !playable ? 'No playable lessons are available. Check the YouTube link and retry the import.' : '');
  const canRetry = job.reason !== 'missing-job' && !working &&
    (job.status === 'paused' || failed || canRetryUnavailableVideos(outline));
  const requiredSeconds = outline?.modules.flatMap((module) => module.lessons).reduce(
    (total, lesson) => total + (lesson.optional ? 0 : lesson.endSec - lesson.startSec), 0
  ) ?? 0;
  return (
    <section className="space-y-4" aria-label="Course import">
      {!playable ? <h2 className="break-words text-xl font-semibold tracking-tight">{courseImportTitle(job)}</h2> : null}
      <div className={PANEL + ' space-y-1'} role="status">
        <p className={'font-semibold' + (failed ? ' text-tone-alert' : '')}>{courseImportStatus(job)}</p>
        {stage ? <p className="text-sm text-fg-2">{stage}</p> : null}
        {job.status !== 'ready' && job.total > 0 ? <p className="text-sm text-fg-2">{job.processed} of {job.total} videos checked</p> : null}
        {message ? <p className="text-sm text-fg-2">{message}</p> : null}
        {job.retryAt ? <p className="text-sm text-fg-3">Retry after {new Date(job.retryAt).toLocaleString()}.</p> : null}
        {working ? <p className="text-sm text-fg-3">You can leave this screen and return to the import.</p> : null}
      </div>
      {canRetry ? (
        <div className="flex flex-wrap items-start gap-2">
          <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => void update(() => api.retry(job.id))}>
            Retry import
          </button>
          {job.status === 'paused' ? (
            <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => void update(() => api.retry(job.id, true))}>
              Build basic outline
            </button>
          ) : null}
          {job.reason === 'needs-sign-in' ? <ChatGptConnection api={api} /> : null}
        </div>
      ) : null}
      {playable ? (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className={PANEL + ' space-y-4'}>
            <div className="space-y-1">
              <h2 className="break-words text-xl font-semibold tracking-tight">{outline.title}</h2>
              <p className="text-sm text-fg-2">{outline.modules.length} modules · {videoMinutes(requiredSeconds)} of required video</p>
              {outline.basic ? <p className="text-sm text-fg-3">Basic outline from chapters or available video time.</p> : null}
              {outline.duplicateCount ? <p className="text-sm text-fg-3">{outline.duplicateCount} repeated videos counted once.</p> : null}
              {pendingOutline ? <p className="text-sm text-fg-2">Updated outline ready for review.</p> : null}
            </div>
            {onOpenCourse || (pendingOutline && initialPace) ? (
              <div className="flex flex-wrap gap-2">
                {onOpenCourse ? <button type="button" className={BTN_PRIMARY} onClick={onOpenCourse}>Open course</button> : null}
                {pendingOutline && initialPace ? (
                  <button type="button" className={BTN_SECONDARY} onClick={() => onStartCourse(job, initialPace)}>Use updated outline</button>
                ) : null}
              </div>
            ) : null}
            {outline.basic && !working ? (
              <details className="border-t border-line pt-3">
                <summary className="cursor-pointer text-sm text-fg-2">Add timestamped captions</summary>
                <form onSubmit={(event) => void upload(event)} className="mt-3 space-y-3">
                  <label className={FIELD_LABEL} htmlFor={id + '-video'}>Video</label>
                  <select id={id + '-video'} name="video" className={FIELD}>
                    {outline.videos.map((video) => <option key={video.videoId} value={video.videoId}>{video.title}</option>)}
                  </select>
                  <label className={FIELD_LABEL} htmlFor={id + '-captions'}>SRT or VTT file</label>
                  <input id={id + '-captions'} name="captions" type="file" accept=".srt,.vtt" className="max-w-full text-sm" required />
                  <button className={BTN_SECONDARY} disabled={busy}>Improve outline</button>
                </form>
              </details>
            ) : null}
          </div>
          <CourseOutlineList outline={outline} />
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-tone-alert">{error}</p> : null}
      {!working ? <button type="button" className={BTN_GHOST} disabled={busy} onClick={onDismiss}>Dismiss import</button> : null}
    </section>
  );
}

export function ChatGptConnection({ api }: { api: CourseApi }) {
  const [status, setStatus] = useState<{ connected: boolean; message?: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function statusCheck() {
    try {
      setStatus(await api.chatGptStatus());
      setError('');
    } catch {
      setError('ChatGPT sign-in is available on a configured local backend.');
    }
  }

  async function connect() {
    setBusy(true);
    try {
      const { url } = await api.startChatGpt();
      const authorization = new URL(url);
      if (authorization.origin !== 'https://auth.openai.com') throw new Error('The sign-in link is invalid.');
      window.location.assign(authorization.href);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <details className="text-sm" onToggle={(event) => {
      if (event.currentTarget.open) void statusCheck();
    }}>
      <summary className="min-h-9 cursor-pointer content-center text-fg-2">ChatGPT connection</summary>
      <div className="space-y-2 pb-2">
        {status?.message ? <p role="status" className="text-fg-2">{status.message}</p> : null}
        {status?.connected ? (
          <button type="button" className={BTN_SECONDARY} onClick={() => void api.signOutChatGpt()
            .then(setStatus).catch((err: unknown) => setError(messageOf(err)))}>
            Disconnect ChatGPT
          </button>
        ) : status ? (
          <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => void connect()}>
            Continue with ChatGPT
          </button>
        ) : null}
        {error ? <p role="status" className="text-fg-3">{error}</p> : null}
      </div>
    </details>
  );
}
