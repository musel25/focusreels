import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Bookmark, Check, Plus } from 'lucide-react';
import {
  addDaysIso,
  courseCoverage,
  createCourseDay,
  emptyCourseState,
  getCourseBookmarks,
  getCourseDayProgress,
  getCourseDayResume,
  getCoursePlanForecast,
  getCourseProgress,
  getCourseResume,
  localDateIso,
  updateCourseCredit,
  type AppState,
  type CourseImportJob,
  type CourseLesson,
  type CourseOutline,
  type CoursePace,
  type CourseRecord,
  type CourseState,
  type PlayerAdapter,
  type TimeRange
} from '@focusreels/core';
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, PANEL } from '@focusreels/ui';
import { createCourseApi, type ImportScope } from './api.js';
import { CoursePlayer } from './CoursePlayer.js';
import { clockTime, shortDate, videoMinutes } from './format.js';
import { ChatGptConnection, CourseImportPanel, CourseLinkForm, useImportJobs } from './import.js';
import { CourseMeter, CourseOutlineList } from './outline.js';
import { PaceForm } from './pace.js';

interface Props {
  state: AppState;
  onChange: (update: (state: AppState) => AppState) => void;
  createPlayer: (node: HTMLElement, onError: () => void) => PlayerAdapter;
  fetchImpl?: typeof fetch;
  todayIsoOverride?: string;
}

interface Session {
  courseId: string;
  lesson: CourseLesson;
  startSec: number;
  stopSec: number;
  sequence: number;
}

const EMPTY_COURSES = emptyCourseState();
const RESUME_BUTTON = BTN_PRIMARY.replace('h-9', 'min-h-11') + ' max-w-full break-all py-2 text-left';

function outlineSignature(outline: CourseOutline): string {
  return JSON.stringify([
    outline.title, outline.basic, outline.duplicateCount,
    outline.unavailable.map((video) => [video.videoId, video.title, video.reason, video.url]),
    outline.modules.map((module) => [module.id, module.title, module.lessons.map((lesson) => [
      lesson.id, lesson.videoId, lesson.startSec, lesson.endSec, lesson.title, lesson.summary, Boolean(lesson.optional)
    ])])
  ]);
}

function useToday(override?: string) {
  const [today, setToday] = useState(() => localDateIso());
  useEffect(() => {
    if (override) return;
    let timeout: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(timeout);
      const now = new Date();
      setToday(localDateIso(now));
      const tomorrow = new Date(now);
      tomorrow.setHours(24, 0, 0, 20);
      timeout = setTimeout(refresh, tomorrow.getTime() - now.getTime());
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('focus', refresh);
    };
  }, [override]);
  return override ?? today;
}

export function CourseWorkspace({ state, onChange, createPlayer, fetchImpl, todayIsoOverride }: Props) {
  const today = useToday(todayIsoOverride);
  const api = useMemo(() => createCourseApi(fetchImpl), [fetchImpl]);
  const courses = state.courseState ?? EMPTY_COURSES;
  const activeId = courses.activeCourseId;
  const course = activeId ? courses.records[activeId] : undefined;
  const { jobs, rememberJob, unreachable } = useImportJobs(api, courses.pendingJobIds);
  const [importId, setImportId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [editingPace, setEditingPace] = useState(false);
  const [catchUp, setCatchUp] = useState<{ courseId: string; dailyMinutes: number } | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [revealOutline, setRevealOutline] = useState(false);
  const lessonHeading = useRef<HTMLHeadingElement>(null);
  const readCoverage = (videoId: string) => courseCoverage(state, videoId);

  useEffect(() => {
    if (session) lessonHeading.current?.focus();
  }, [session]);

  function changeCourses(update: (courseState: CourseState) => CourseState) {
    onChange((current) => ({ ...current, courseState: update(current.courseState ?? EMPTY_COURSES) }));
  }

  function selectCourse(id: string | null) {
    setSession(null);
    setEditingPace(false);
    setImportId(null);
    setRevealOutline(false);
    changeCourses((previous) => ({ ...previous, activeCourseId: id }));
  }

  function saveRecord(record: CourseRecord, select = false) {
    changeCourses((previous) => ({
      ...previous,
      activeCourseId: select ? record.id : previous.activeCourseId,
      records: { ...previous.records, [record.id]: record }
    }));
  }

  useEffect(() => {
    if (!course || course.day?.dateIso === today) return;
    onChange((current) => {
      const library = current.courseState;
      const active = library?.records[course.id];
      if (!library || !active || active.day?.dateIso === today) return current;
      const day = createCourseDay(active.outline, active.pace, (id) => courseCoverage(current, id), today);
      return { ...current, courseState: { ...library, records: { ...library.records, [active.id]: { ...active, day } } } };
    });
  }, [course, today, onChange]);

  useEffect(() => {
    if (course?.pace.mode !== 'date' || !course.day || course.day.dateIso >= today ||
        course.pace.finishDateIso < today ||
        getCourseDayProgress(course.day, (id) => courseCoverage(state, id)).complete) return;
    setCatchUp({ courseId: course.id, dailyMinutes: Math.max(1, Math.ceil(course.day.targetSec / 60)) });
  }, [course, state, today]);

  async function startImport(url: string, scope?: ImportScope) {
    if (starting || !url) return;
    setStarting(true);
    setError('');
    try {
      const job = await api.start(url, scope);
      rememberJob(job);
      setImportId(job.id);
      changeCourses((previous) => ({ ...previous, pendingJobIds: [...new Set([...previous.pendingJobIds, job.id])] }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build a course. Try again.');
    } finally {
      setStarting(false);
    }
  }

  function openLesson(record: CourseRecord, lesson: CourseLesson, startSec: number, ignoreDay = false) {
    const day = record.day?.dateIso === today ? record.day : createCourseDay(record.outline, record.pace, readCoverage, today);
    const assignedToLesson = day.assignments.filter((item) => item.lessonId === lesson.id);
    const dayProgress = getCourseDayProgress(day, readCoverage);
    const assignedEnd = Math.max(0, ...assignedToLesson.map((item) => item.endSec));
    const stopSec = !ignoreDay && !dayProgress.complete && assignedEnd > startSec
      ? Math.min(assignedEnd, lesson.endSec)
      : lesson.endSec;
    saveRecord({ ...record, day, resume: { lessonId: lesson.id, timeSec: startSec } }, true);
    setSession((current) => ({ courseId: record.id, lesson, startSec, stopSec, sequence: (current?.sequence ?? 0) + 1 }));
  }

  function startCourse(job: CourseImportJob, pace: CoursePace) {
    if (!job.outline) return;
    const draft = courses.records[job.id];
    const record = { ...draft, id: job.id, outline: job.outline, pace, day: undefined };
    const next = getCourseResume(record, readCoverage);
    setImportId(null);
    if (next) openLesson(record, next.lesson, next.timeSec);
    else saveRecord(record, true);
  }

  function checkpoint(courseId: string, lesson: CourseLesson, timeSec: number, played: TimeRange[]) {
    onChange((current) => {
      let next = current;
      for (const range of played) next = updateCourseCredit(next, lesson.videoId, range, 'playback');
      const library = next.courseState;
      const record = library?.records[courseId];
      if (!library || !record || record.resume?.lessonId !== lesson.id || record.resume.timeSec === timeSec) return next;
      return {
        ...next,
        courseState: { ...library, records: { ...library.records, [record.id]: {
          ...record, resume: { lessonId: lesson.id, timeSec }
        } } }
      };
    });
  }

  const selectedJob = importId ? jobs[importId] : undefined;
  const pending = courses.pendingJobIds.map((id) => jobs[id]).filter(
    (job): job is CourseImportJob => Boolean(job && !courses.records[job.id])
  );

  if (!course) {
    const draft = selectedJob ?? pending[0];
    return (
      <div className="mx-auto max-w-4xl space-y-7">
        <section className="max-w-2xl space-y-4">
          <div className="space-y-1">
            <h2 className="text-2xl font-semibold tracking-tight">Create a course</h2>
            <p className="text-sm text-fg-2">Paste a link. FocusReels builds the lessons and helps you set a pace.</p>
          </div>
          <CourseLinkForm onStart={(url, scope) => void startImport(url, scope)} busy={starting} />
          {error ? <p className="text-sm text-tone-alert" role="alert">{error}</p> : null}
          {unreachable ? <p className="text-sm text-fg-3" role="status">Waiting for the course service. Imports will refresh when it reconnects.</p> : null}
          <ChatGptConnection api={api} />
        </section>
        {draft ? (
          <CourseImportPanel key={draft.id} job={draft} todayIso={today} api={api} onUpdate={rememberJob}
            initialPace={courses.records[draft.id]?.pace}
            onStartCourse={startCourse} onDismiss={() => {
              setImportId(null);
              changeCourses((previous) => ({ ...previous, pendingJobIds: previous.pendingJobIds.filter((id) => id !== draft.id) }));
            }} />
        ) : null}
        {pending.filter((job) => job.id !== draft?.id).map((job) => (
          <button type="button" className={BTN_SECONDARY} key={job.id} onClick={() => setImportId(job.id)}>
            {job.outline?.title ?? 'Open saved import'}
          </button>
        ))}
        {Object.keys(courses.records).length ? (
          <section className="space-y-2">
            <h2 className="text-lg font-semibold">Your courses</h2>
            <ul className="divide-y divide-line">
              {Object.values(courses.records).map((record) => {
                const progress = getCourseProgress(record.outline, readCoverage);
                return (
                  <li key={record.id}>
                    <button type="button" className="flex min-h-14 w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-surface"
                      onClick={() => selectCourse(record.id)}>
                      <BookOpen aria-hidden="true" size={18} className="shrink-0 text-accent-text" />
                      <span className="min-w-0 grow break-words">{record.outline.title}</span>
                      <span className="shrink-0 text-sm text-fg-3">{progress.completedModules} / {progress.totalModules}</span>
                      <ArrowRight aria-hidden="true" size={16} className="shrink-0 text-fg-3" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    );
  }

  const progress = getCourseProgress(course.outline, readCoverage);
  const day = course.day?.dateIso === today ? course.day : createCourseDay(course.outline, course.pace, readCoverage, today);
  const daily = getCourseDayProgress(day, readCoverage);
  const forecast = getCoursePlanForecast(course.outline, course.pace, readCoverage, today, day);
  const saved = getCourseResume(course, readCoverage);
  const next = getCourseDayResume(course, day, readCoverage) ?? saved;
  const finished = progress.nextLesson === null && progress.totalModules > 0;
  const playing = session?.courseId === course.id ? session : null;
  const job = jobs[course.id];
  const pendingOutline = job?.status === 'ready' && job.outline && outlineSignature(job.outline) !== outlineSignature(course.outline)
    ? job.outline : null;
  const modules = course.outline.modules;
  const assignmentNames = (ids: string[]) => {
    const names = new Set(modules.flatMap((module) => module.lessons.some((lesson) => ids.includes(lesson.id)) ? [module.title] : []));
    return [...names].join(', ');
  };
  const todayModules = assignmentNames(day.assignments.map((item) => item.lessonId));
  const catchUpPace: CoursePace | null = course.pace.mode === 'date' && catchUp?.courseId === course.id
    ? { mode: 'daily', minutesPerDay: catchUp.dailyMinutes } : null;
  const outline = <CourseOutlineList outline={course.outline} completedIds={progress.completedLessonIds}
    reveal={revealOutline} headingId="active-course-outline"
    activeLessonId={playing?.lesson.id ?? next?.lesson.id} onOpenLesson={(lesson) => openLesson(
      course, lesson, course.resume?.lessonId === lesson.id && course.resume.timeSec < lesson.endSec
        ? course.resume.timeSec : lesson.startSec
    )} />;

  if (playing) {
    const lesson = playing.lesson;
    const module = modules.find((item) => item.lessons.some((entry) => entry.id === lesson.id));
    const done = progress.completedLessonIds.includes(lesson.id);
    const manual = state.courseState?.sources[lesson.videoId]?.manual.some(
      (range) => range.startSec === lesson.startSec && range.endSec === lesson.endSec
    );
    const position = course.resume?.lessonId === lesson.id ? course.resume.timeSec : playing.startSec;
    const sourceUrl = 'https://www.youtube.com/watch?v=' + encodeURIComponent(lesson.videoId) + '&t=' + Math.floor(position);
    const upcoming = progress.nextLesson;
    const dayDone = day.targetSec > 0 && daily.complete;
    const reachedBoundary = position >= playing.stopSec;
    function addBookmark() {
      changeCourses((previous) => {
        const source = previous.sources[lesson.videoId] ?? { played: [], manual: [], bookmarks: [] };
        const bookmark = {
          id: crypto.randomUUID(), videoId: lesson.videoId, reelId: lesson.id, timestampSec: position,
          title: lesson.title, note: '', createdAtIso: new Date().toISOString()
        };
        return { ...previous, sources: { ...previous.sources, [lesson.videoId]: {
          ...source, bookmarks: [...source.bookmarks, bookmark]
        } } };
      });
    }
    const bookmarks = getCourseBookmarks(state, lesson.videoId).filter(
      (item) => item.timestampSec >= lesson.startSec && item.timestampSec < lesson.endSec
    );
    return (
      <div className="space-y-4">
        <button type="button" className={BTN_GHOST} onClick={() => setSession(null)}>
          <ArrowLeft aria-hidden="true" size={14} /> Back to course
        </button>
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
          <section className="min-w-0 space-y-4">
            <div>
              <p className="break-words text-sm text-fg-3">{course.outline.title}{module ? ' / ' + module.title : ''}</p>
              <h2 ref={lessonHeading} tabIndex={-1} className="mt-1 break-words text-2xl font-semibold tracking-tight">{lesson.title}</h2>
              {lesson.summary ? <p className="mt-2 text-sm text-fg-2">{lesson.summary}</p> : null}
            </div>
            <CoursePlayer sequence={playing.sequence} lesson={lesson} startSec={playing.startSec} stopSec={playing.stopSec}
              createPlayer={createPlayer} onCheckpoint={(sourceLesson, timeSec, ranges) => checkpoint(course.id, sourceLesson, timeSec, ranges)} />
            <div className="flex flex-wrap gap-2">
              {!done || manual ? (
                <button type="button" className={BTN_SECONDARY} onClick={() => onChange((current) =>
                  updateCourseCredit(current, lesson.videoId, lesson, manual ? 'undo' : 'mark'))}>
                  {manual ? 'Undo mark done' : 'Mark lesson done'}
                </button>
              ) : null}
              <button type="button" className={BTN_GHOST} onClick={addBookmark}><Bookmark size={14} aria-hidden="true" /> Bookmark</button>
              <a href={sourceUrl} target="_blank" rel="noreferrer" className={BTN_GHOST}>Open on YouTube</a>
            </div>
            {bookmarks.length ? (
              <details className="text-sm">
                <summary className="min-h-9 cursor-pointer content-center text-fg-2">Bookmarks</summary>
                {bookmarks.map((item) => <button key={item.id} className={BTN_GHOST} onClick={() =>
                  openLesson(course, lesson, item.timestampSec, true)}>{clockTime(item.timestampSec - lesson.startSec)} · {item.title}</button>)}
              </details>
            ) : null}
            {done || dayDone || reachedBoundary ? (
              <div className={PANEL + ' space-y-2'}>
                <p role="status" className="flex items-center gap-2 text-sm font-semibold">
                  {done || dayDone ? <Check aria-hidden="true" className="text-accent-text" size={16} /> : null}
                  {finished ? 'Course complete' : dayDone ? 'Today’s plan complete' : done ? 'Lesson complete' : 'This lesson has unwatched sections'}
                </p>
                {done && (finished || dayDone) ? <p className="text-sm text-fg-2">Lesson complete</p> : null}
                {done && module?.lessons.filter((item) => !item.optional).every((item) => progress.completedLessonIds.includes(item.id)) ? (
                  <details className="text-sm text-fg-2">
                    <summary className="cursor-pointer">Review {module.title}</summary>
                    <p className="mt-1">Recall a step or example from “{lesson.title}”.</p>
                    {lesson.summary ? <p className="mt-1">{lesson.summary}</p> : null}
                  </details>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {finished || dayDone ? (
                    <button type="button" className={BTN_PRIMARY} onClick={() => {
                      setSession(null);
                      if (finished) {
                        setRevealOutline(true);
                        requestAnimationFrame(() => document.getElementById('active-course-outline')?.focus());
                      }
                    }}>
                      {finished ? 'Review outline' : 'Done for today'}
                    </button>
                  ) : null}
                  {upcoming && (dayDone || done || reachedBoundary) ? (
                    <button type="button" className={dayDone ? BTN_SECONDARY : BTN_PRIMARY} onClick={() => {
                      const withoutResume = { ...course, resume: undefined };
                      const start = (dayDone ? null : getCourseDayResume(withoutResume, day, readCoverage))
                        ?? getCourseResume(withoutResume, readCoverage);
                      if (start) openLesson(course, start.lesson, start.timeSec, dayDone);
                    }}>
                      {dayDone ? 'Keep going' : done ? 'Next lesson · ' + videoMinutes(upcoming.endSec - upcoming.startSec) : 'Resume unwatched section'}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </section>
          {outline}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={BTN_GHOST} onClick={() => selectCourse(null)}>
          <ArrowLeft aria-hidden="true" size={14} /> Courses
        </button>
        <button type="button" className={BTN_GHOST} onClick={() => selectCourse(null)}>
          <Plus aria-hidden="true" size={14} /> New course
        </button>
      </div>
      <header className="max-w-2xl">
        <h2 className="break-words text-3xl font-semibold tracking-tight">{course.outline.title}</h2>
        <p className="mt-2 text-sm text-fg-2">
          <strong>{progress.completedModules} of {progress.totalModules} modules complete</strong>
          {' · '}{videoMinutes(progress.remainingSec)} left at 1×
        </p>
        <CourseMeter label="Course progress" max={progress.totalSec} value={progress.totalSec - progress.remainingSec} />
      </header>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <section className={PANEL + ' min-w-0 space-y-4'} aria-label="Today's study">
          <div className="space-y-1">
            <h3 className="text-lg font-semibold">
              {finished ? 'Course complete' : daily.complete ? 'Today’s plan complete' : 'Today’s study'}
            </h3>
            {todayModules ? <p className="text-sm text-fg-2">{todayModules}</p> : null}
            {!finished && next ? (
              <p className="break-words text-sm text-fg-2">
                {next.lesson.title} · {videoMinutes(next.lesson.endSec - next.timeSec)} left
                {next.timeSec > next.lesson.startSec ? ' · Resume at ' + clockTime(next.timeSec - next.lesson.startSec) : ''}
              </p>
            ) : null}
          </div>
          {day.targetSec > 0 ? (
            <div>
              <p className="text-sm tabular-nums text-fg-2">{videoMinutes(Math.min(day.targetSec, daily.completedSec))} of {videoMinutes(day.targetSec)} planned</p>
              <CourseMeter label="Today’s progress" max={day.targetSec} value={daily.completedSec} />
            </div>
          ) : null}
          {next && !finished ? <button type="button" className={RESUME_BUTTON} onClick={() => openLesson(course, next.lesson, next.timeSec, daily.complete)}>
            <span>{daily.complete ? 'Keep going · ' : 'Resume '}{next.lesson.title}</span>
          </button> : null}
          {saved && saved.lesson.id !== next?.lesson.id ? (
            <button type="button" className={BTN_GHOST + ' h-auto min-h-9 max-w-full break-words text-left'}
              onClick={() => openLesson(course, saved.lesson, saved.timeSec, true)}>Resume saved lesson</button>
          ) : null}
          {!finished ? (
            <div className="space-y-2 border-t border-line pt-3">
              {catchUpPace && course.pace.mode === 'date' ? (
                <div className="space-y-2">
                  <p className="text-sm text-fg-2">Your progress is saved. Choose how to pace the work that remains.</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={BTN_SECONDARY} onClick={() => setCatchUp(null)}>
                      Keep {shortDate(course.pace.finishDateIso)} · {forecast.minutesPerDay} min/day
                    </button>
                    <button type="button" className={BTN_SECONDARY} onClick={() => {
                      saveRecord({ ...course, pace: catchUpPace, day: createCourseDay(course.outline, catchUpPace, readCoverage, today) });
                      setCatchUp(null);
                    }}>
                      Keep {catchUpPace.minutesPerDay} min/day · Finish {shortDate(
                        getCoursePlanForecast(course.outline, catchUpPace, readCoverage, today).finishDateIso
                      )}
                    </button>
                  </div>
                </div>
              ) : null}
              <p className="text-sm text-fg-2">
                {course.pace.mode === 'date' && course.pace.finishDateIso < today
                  ? 'Choose a new finish date.'
                  : 'About ' + forecast.minutesPerDay + ' min/day · Estimated finish ' + shortDate(forecast.finishDateIso)}
              </p>
              {editingPace ? (
                <PaceForm initial={course.pace} outline={course.outline} readCoverage={readCoverage}
                  remainingSec={progress.remainingSec} todayIso={today} submitText="Save pace"
                  onCancel={() => setEditingPace(false)} onSubmit={(pace) => {
                    saveRecord({ ...course, pace, day: createCourseDay(course.outline, pace, readCoverage, today) });
                    setEditingPace(false);
                    setCatchUp(null);
                  }} />
              ) : (
                <button type="button" className={BTN_GHOST} onClick={() => setEditingPace(true)}>Adjust plan</button>
              )}
            </div>
          ) : null}
        </section>
        {outline}
      </div>
      {!finished ? <CourseSchedule course={course} today={today} readCoverage={readCoverage} /> : null}
      {job && (job.status === 'running' || job.status === 'queued') ? (
        <p role="status" className="text-sm text-fg-3">{job.processed} of {job.total} videos checked. You can study the current outline.</p>
      ) : null}
      {pendingOutline ? (
        <section className="space-y-2 border-t border-line pt-3">
          <p className="text-sm text-fg-2">Updated outline ready · {pendingOutline.modules.length} modules</p>
          <CourseOutlineList outline={pendingOutline} />
          <button className={BTN_SECONDARY} onClick={() => saveRecord({ ...course, outline: pendingOutline, day: undefined })}>
            Use updated outline
          </button>
        </section>
      ) : null}
      {job && !pendingOutline && (job.status === 'paused' || job.status === 'failed' || job.outline?.unavailable.length) ? (
        <button type="button" className={BTN_SECONDARY} onClick={() => {
          selectCourse(null);
          setImportId(job.id);
        }}>Manage imported videos</button>
      ) : null}
    </div>
  );
}

function CourseSchedule({ course, today, readCoverage }: {
  course: CourseRecord;
  today: string;
  readCoverage: (id: string) => TimeRange[];
}) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(7);
  const upcoming = [];
  if (open) {
    const planned = new Map<string, TimeRange[]>();
    const withPlanned = (id: string) => [...readCoverage(id), ...(planned.get(id) ?? [])];
    for (let offset = 0; offset < limit; offset += 1) {
      const date = addDaysIso(today, offset);
      const day = offset === 0 && course.day?.dateIso === today
        ? course.day
        : createCourseDay(course.outline, course.pace, withPlanned, date);
      if (!day.assignments.length) break;
      upcoming.push(day);
      for (const item of day.assignments) {
        const ranges = planned.get(item.videoId) ?? [];
        ranges.push(item);
        planned.set(item.videoId, ranges);
      }
    }
  }
  return (
    <details className="rounded-xl border border-line bg-surface" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer content-center px-4 text-sm font-semibold">Study schedule</summary>
      {open ? (
        <div className="border-t border-line px-4 pb-3">
          <ol className="divide-y divide-line">
            {upcoming.map((day) => {
              const ids = new Set(day.assignments.map((item) => item.lessonId));
              return (
                <li key={day.dateIso} className="grid gap-1 py-2 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <span className="text-fg-2">{day.dateIso === today ? 'Today' : shortDate(day.dateIso)} · {videoMinutes(day.targetSec)}</span>
                  <span className="break-words text-fg-3">{course.outline.modules.flatMap((module) => module.lessons)
                    .filter((lesson) => ids.has(lesson.id)).map((lesson) => lesson.title).join(', ')}</span>
                </li>
              );
            })}
          </ol>
          {upcoming.length === limit ? (
            <button className={BTN_GHOST} onClick={() => setLimit(limit + 7)}>Show more days</button>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
