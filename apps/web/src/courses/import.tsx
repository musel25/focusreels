import { useEffect, useId, useState, type FormEvent } from 'react';
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, FIELD, FIELD_LABEL, PANEL } from '@focusreels/ui';
import type { CourseImportJob, CoursePace } from '@focusreels/core';
import type { CourseApi, ImportScope } from './api.js';
import { CourseOutlineList } from './outline.js';
import { PaceForm } from './pace.js';
import { videoMinutes } from './format.js';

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
      const next = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
      setUnreachable(next.length < ids.length);
      setJobs((previous) => ({ ...previous, ...Object.fromEntries(next.map((job) => [job.id, job])) }));
      const unfinished = ids.filter((_id, index) => {
        const result = results[index];
        return result?.status === 'rejected' || (result?.status === 'fulfilled' &&
          (result.value.status === 'queued' || result.value.status === 'running'));
      });
      if (unfinished.length) timer = setTimeout(() => void poll(unfinished), next.length < ids.length ? 5000 : 2000);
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
  return { jobs, rememberJob, unreachable };
}

export function CourseLinkForm({
  onStart, busy
}: {
  onStart: (url: string, scope?: ImportScope) => void;
  busy: boolean;
}) {
  const id = useId();
  const [url, setUrl] = useState('');
  let showPlaylistChoice = false;
  try {
    const params = new URL(url).searchParams;
    showPlaylistChoice = params.has('list') && (params.has('v') || new URL(url).hostname === 'youtu.be');
  } catch {
    // The input is still being edited.
  }
  return (
    <form className="space-y-2" onSubmit={(event) => {
      event.preventDefault();
      onStart(url.trim());
    }}>
      <label htmlFor={id} className={FIELD_LABEL}>YouTube video or playlist link</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input id={id} name="url" type="url" autoComplete="url" value={url} onChange={(event) => setUrl(event.currentTarget.value)}
          placeholder="https://www.youtube.com/…" className={FIELD + ' min-h-11 min-w-0'} required />
        <button className={BTN_PRIMARY + ' min-h-11 shrink-0'} disabled={!url.trim() || busy}>
          {busy ? 'Starting…' : showPlaylistChoice ? 'Build from video' : 'Build course'}
        </button>
      </div>
      {showPlaylistChoice ? (
        <button type="button" className={BTN_GHOST + ' min-h-11'} disabled={busy} onClick={() => onStart(url.trim(), 'playlist')}>
          Use full playlist
        </button>
      ) : null}
    </form>
  );
}

interface ImportPanelProps {
  job: CourseImportJob;
  todayIso: string;
  api: CourseApi;
  onUpdate: (job: CourseImportJob) => void;
  onStartCourse: (job: CourseImportJob, pace: CoursePace) => void;
  onDismiss: () => void;
  initialPace?: CoursePace;
}

const STAGES: Record<string, string> = {
  metadata: 'Reading the video links',
  captions: 'Reading chapters and captions',
  analysis: 'Finding lesson boundaries',
  complete: 'Outline ready'
};

export function CourseImportPanel({ job, todayIso, api, onUpdate, onStartCourse, onDismiss, initialPace }: ImportPanelProps) {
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

  const outline = job.outline;
  const requiredSeconds = outline?.modules.flatMap((module) => module.lessons).reduce(
    (total, lesson) => total + (lesson.optional ? 0 : lesson.endSec - lesson.startSec), 0
  ) ?? 0;
  return (
    <section className="space-y-4" aria-label="Course import">
      {working ? (
        <div className={PANEL} role="status">
          <p className="font-semibold">{STAGES[job.stage] ?? 'Building your course'}</p>
          {job.total > 0 ? <p className="text-sm text-fg-2">{job.processed} of {job.total} videos checked</p> : null}
          <p className="mt-1 text-sm text-fg-3">You can leave this screen and return to the import.</p>
        </div>
      ) : null}
      {job.message ? <p role="status" className="text-sm text-fg-2">{job.message}</p> : null}
      {job.retryAt ? <p className="text-sm text-fg-3">Retry after {new Date(job.retryAt).toLocaleString()}.</p> : null}
      {job.status === 'paused' || job.status === 'failed' || (!working && outline?.unavailable.length) ? (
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
      {outline && outline.modules.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className={PANEL + ' space-y-4'}>
            <div className="space-y-1">
              <h2 className="break-words text-xl font-semibold tracking-tight">{outline.title}</h2>
              <p className="text-sm text-fg-2">{outline.modules.length} modules · {videoMinutes(requiredSeconds)} of required video</p>
              {outline.basic ? <p className="text-sm text-fg-3">Basic outline from chapters or available video time.</p> : null}
              {outline.duplicateCount ? <p className="text-sm text-fg-3">{outline.duplicateCount} repeated videos counted once.</p> : null}
            </div>
            {!initialPace || !working ? <PaceForm outline={outline} remainingSec={requiredSeconds} todayIso={todayIso} initial={initialPace}
              submitText={initialPace ? 'Use this outline' : working ? 'Start available lessons' : 'Start first lesson'}
              onSubmit={(pace) => onStartCourse(job, pace)} /> : null}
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
      {!working ? <button type="button" className={BTN_GHOST} onClick={onDismiss}>Dismiss import</button> : null}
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
