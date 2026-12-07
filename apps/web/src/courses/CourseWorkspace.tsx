import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bookmark, Check } from 'lucide-react';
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
  type CoursePace,
  type CourseRecord,
  type CourseState,
  type CourseVisualInput,
  type PlayerAdapter,
  type TimeRange
} from '@focusreels/core';
import { BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, FIELD, PANEL } from '@focusreels/ui';
import { createCourseApi, type ImportScope } from './api.js';
import { CoursePlayer } from './CoursePlayer.js';
import { CourseLibrary, type CourseLibraryDetails } from './CourseLibrary.js';
import { CourseStudyView } from './CourseStudyView.js';
import { clockTime, shortDate, videoMinutes } from './format.js';
import { ChatGptConnection, CourseImportPanel, CourseLinkForm, useImportJobs } from './import.js';
import { canRetryUnavailableVideos, getPendingCourseOutline, reconcileCourseImports } from './import-lifecycle.js';
import { CourseMeter, CourseOutlineList } from './outline.js';
import { PaceForm } from './pace.js';
import { SAMPLE_COURSE_ID, sampleCourse } from './sample.js';
import { StudyProgress } from './StudyProgress.js';
import { StudyFeedback } from './StudyFeedback.js';

interface Props {
  state: AppState;
  onChange: (update: (state: AppState) => AppState) => void;
  createPlayer: (node: HTMLElement, onError: () => void) => PlayerAdapter;
  fetchImpl?: typeof fetch;
  todayIsoOverride?: string;
  section: 'library' | 'plan';
  onSectionChange: (section: 'library' | 'plan') => void;
}

interface Session {
  courseId: string;
  lesson: CourseLesson;
  startSec: number;
  stopSec: number;
  sequence: number;
  autoplay: boolean;
  focusHeading: boolean;
}

const EMPTY_COURSES = emptyCourseState();
const RESUME_BUTTON = BTN_PRIMARY.replace('h-9', 'min-h-11') + ' max-w-full [overflow-wrap:anywhere] py-2 text-left';

function studyDay(record: CourseRecord, readCoverage: (id: string) => TimeRange[], today: string) {
  return record.day?.dateIso === today ? record.day : createCourseDay(record.outline, record.pace, readCoverage, today);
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

export function CourseWorkspace({
  state, onChange, createPlayer, fetchImpl, todayIsoOverride, section, onSectionChange
}: Props) {
  const today = useToday(todayIsoOverride);
  const api = useMemo(() => createCourseApi(fetchImpl), [fetchImpl]);
  const courses = state.courseState ?? EMPTY_COURSES;
  const activeId = courses.activeCourseId;
  const records = Object.values(courses.records);
  const selected = activeId ? courses.records[activeId] : undefined;
  const course = selected && !selected.archived ? selected : records.find((record) => !record.archived);
  const { jobs, rememberJob, unreachable } = useImportJobs(api, courses.pendingJobIds);
  const [importId, setImportId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [visualContextAvailable, setVisualContextAvailable] = useState(false);
  const [editingPace, setEditingPace] = useState(false);
  const [catchUp, setCatchUp] = useState<{ courseId: string; dailyMinutes: number } | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const sequenceRef = useRef(0);
  const [revealOutline, setRevealOutline] = useState(false);
  const lessonHeading = useRef<HTMLHeadingElement>(null);
  const readCoverage = (videoId: string) => courseCoverage(state, videoId);

  useEffect(() => {
    if (session?.focusHeading) lessonHeading.current?.focus();
  }, [session]);
  useEffect(() => {
    if (section === 'library') setSession(null);
  }, [section]);
  useEffect(() => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) return;
    const controller = new AbortController();
    void api.capabilities(controller.signal).then((capabilities) => {
      if (!controller.signal.aborted) setVisualContextAvailable(capabilities.visualContext === true);
    }).catch(() => {
      if (!controller.signal.aborted) setVisualContextAvailable(false);
    });
    return () => controller.abort();
  }, [api]);

  function changeCourses(update: (courseState: CourseState) => CourseState) {
    onChange((current) => {
      const previous = current.courseState ?? EMPTY_COURSES;
      const courseState = update(previous);
      return courseState === previous ? current : { ...current, courseState };
    });
  }

  useEffect(() => {
    if (courses.pendingJobIds.length === 0) return;
    onChange((current) => {
      if (!current.courseState) return current;
      const courseState = reconcileCourseImports(current.courseState, jobs);
      return courseState === current.courseState ? current : { ...current, courseState };
    });
  }, [courses.pendingJobIds, jobs, onChange]);

  function selectCourse(id: string) {
    setSession(null);
    setEditingPace(false);
    setImportId(null);
    setRevealOutline(false);
    changeCourses((previous) => ({ ...previous, activeCourseId: id }));
    onSectionChange('plan');
  }

  function saveRecord(record: CourseRecord, select = false) {
    changeCourses((previous) => ({
      ...previous,
      activeCourseId: select ? record.id : previous.activeCourseId,
      records: { ...previous.records, [record.id]: record }
    }));
  }

  function acceptImportedOutline(record: CourseRecord, job: CourseImportJob) {
    changeCourses((previous) => reconcileCourseImports({
      ...previous, records: { ...previous.records, [record.id]: record }
    }, { [job.id]: job }));
  }

  useEffect(() => {
    if (section !== 'plan' || !course || course.day?.dateIso === today) return;
    onChange((current) => {
      const library = current.courseState;
      const active = library?.records[course.id];
      if (!library || !active || active.day?.dateIso === today) return current;
      const day = createCourseDay(active.outline, active.pace, (id) => courseCoverage(current, id), today);
      return { ...current, courseState: { ...library, records: { ...library.records, [active.id]: { ...active, day } } } };
    });
  }, [course, today, onChange, section]);

  useEffect(() => {
    if (course?.pace.mode !== 'date' || !course.day || course.day.dateIso >= today ||
        course.pace.finishDateIso < today ||
        getCourseDayProgress(course.day, (id) => courseCoverage(state, id)).complete) return;
    setCatchUp({ courseId: course.id, dailyMinutes: Math.max(1, Math.ceil(course.day.targetSec / 60)) });
  }, [course, state, today]);

  async function startImport(url: string, scope?: ImportScope, visualContext?: CourseVisualInput) {
    if (starting || !url) return;
    setStarting(true);
    setError('');
    try {
      const job = await api.start(url, scope, visualContext);
      rememberJob(job);
      changeCourses((previous) => reconcileCourseImports({
        ...previous, pendingJobIds: [...new Set([...previous.pendingJobIds, job.id])]
      }, { [job.id]: job }));
      setShowAdd(false);
      setImportId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build a course. Try again.');
    } finally {
      setStarting(false);
    }
  }

  function openLesson(
    record: CourseRecord,
    lesson: CourseLesson,
    startSec: number,
    options: { ignoreDay?: boolean; autoplay?: boolean; focusHeading?: boolean } = {}
  ) {
    const day = studyDay(record, readCoverage, today);
    const assignedToLesson = day.assignments.filter((item) => item.lessonId === lesson.id);
    const dayProgress = getCourseDayProgress(day, readCoverage);
    const assignedEnd = Math.max(0, ...assignedToLesson.map((item) => item.endSec));
    const stopSec = !options.ignoreDay && !dayProgress.complete && assignedEnd > startSec
      ? Math.min(assignedEnd, lesson.endSec)
      : lesson.endSec;
    const sequence = ++sequenceRef.current;
    changeCourses((previous) => ({
      ...previous,
      activeCourseId: record.id,
      records: { ...previous.records, [record.id]: {
        ...(previous.records[record.id] ?? record), day, lastStudiedAtIso: new Date().toISOString(),
        resume: { lessonId: lesson.id, timeSec: startSec }
      } }
    }));
    setSession({
      courseId: record.id, lesson, startSec, stopSec, sequence,
      autoplay: options.autoplay ?? false,
      focusHeading: options.focusHeading ?? true
    });
    if (section !== 'plan') onSectionChange('plan');
  }

  function startCourse(job: CourseImportJob, pace: CoursePace) {
    if (!job.outline) return;
    const draft = courses.records[job.id];
    const record = { ...draft, id: job.id, outline: job.outline, pace, day: undefined };
    const next = getCourseResume(record, readCoverage);
    setImportId(null);
    setShowAdd(false);
    acceptImportedOutline(record, job);
    if (next) openLesson(record, next.lesson, next.timeSec);
    else selectCourse(record.id);
  }

  function checkpoint(courseId: string, sequence: number, lesson: CourseLesson, timeSec: number, played: TimeRange[]) {
    onChange((current) => {
      let next = current;
      for (const range of played) next = updateCourseCredit(next, lesson.videoId, range, 'playback');
      const library = next.courseState;
      const record = library?.records[courseId];
      if (sequence !== sequenceRef.current || !library || !record ||
          record.resume?.lessonId !== lesson.id || record.resume.timeSec === timeSec) return next;
      return {
        ...next,
        courseState: { ...library, records: { ...library.records, [record.id]: {
          ...record, resume: { lessonId: lesson.id, timeSec }
        } } }
      };
    });
  }

  const selectedJob = importId ? jobs[importId] : undefined;
  const selectedImportCourse = selectedJob ? courses.records[selectedJob.id] : undefined;
  const pending = courses.pendingJobIds.flatMap((id) => jobs[id] ? [jobs[id]] : []);

  function dismissImport(id: string) {
    setImportId(null);
    setShowAdd(false);
    changeCourses((previous) => ({ ...previous, pendingJobIds: previous.pendingJobIds.filter((jobId) => jobId !== id) }));
  }

  function openFromLibrary(id: string) {
    const record = courses.records[id];
    if (!record || record.archived) return;
    setImportId(null);
    const day = studyDay(record, readCoverage, today);
    const next = getCourseDayResume(record, day, readCoverage) ?? getCourseResume(record, readCoverage);
    const progress = getCourseProgress(record.outline, readCoverage);
    if (next && (progress.nextLesson || progress.totalModules === 0)) {
      openLesson(record, next.lesson, next.timeSec, { ignoreDay: getCourseDayProgress(day, readCoverage).complete });
    } else {
      selectCourse(id);
    }
  }

  function updateDetails(id: string, details: CourseLibraryDetails) {
    changeCourses((previous) => {
      const record = previous.records[id];
      if (!record) return previous;
      const updated = { ...record, ...details };
      if (details.title !== undefined) updated.title = details.title.trim().slice(0, 160) || undefined;
      if (details.collection !== undefined) updated.collection = details.collection.trim().slice(0, 48) || undefined;
      const folders = [...new Set([...(previous.folders ?? []), record.collection, updated.collection].filter(
        (name): name is string => Boolean(name)
      ))];
      return {
        ...previous,
        ...(folders.length > 0 && { folders }),
        activeCourseId: updated.archived && previous.activeCourseId === id ? null : previous.activeCourseId,
        records: { ...previous.records, [id]: updated }
      };
    });
  }

  function createFolder(value: string) {
    const name = value.trim().slice(0, 48);
    if (!name) return;
    changeCourses((previous) => {
      const folders = previous.folders ?? [];
      if (folders.some((folder) => folder.toLowerCase() === name.toLowerCase())) return previous;
      return { ...previous, folders: [...folders, name] };
    });
  }

  if (section === 'library') {
    const firstCourse = records.length === 0 && courses.pendingJobIds.length === 0;
    const adding = !selectedJob && (showAdd || firstCourse);
    return (
      <div className="mx-auto max-w-5xl space-y-5">
        <CourseLibrary records={records} activeCourseId={activeId} readCoverage={readCoverage}
          imports={pending} onOpenCourse={openFromLibrary} onUpdateCourse={updateDetails}
          folderNames={courses.folders} onCreateFolder={createFolder} onDismissImport={dismissImport}
          onOpenImport={(id) => { setImportId(id); setShowAdd(false); }}
          onAddCourse={() => {
            setError('');
            setImportId(null);
            setShowAdd(true);
            requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#course-import-form input')?.focus());
          }}
          beforeCourses={selectedJob ? (
            <section className="space-y-3">
              <button type="button" className={BTN_GHOST} onClick={() => { setImportId(null); setShowAdd(false); }}>
                <ArrowLeft aria-hidden="true" size={14} /> Back to library
              </button>
              <CourseImportPanel key={selectedJob.id} job={selectedJob} api={api} onUpdate={rememberJob}
                initialPace={selectedImportCourse?.pace}
                onOpenCourse={selectedImportCourse && !selectedImportCourse.archived ? () => openFromLibrary(selectedImportCourse.id) : undefined}
                pendingOutline={selectedImportCourse ? getPendingCourseOutline(selectedImportCourse, selectedJob) : undefined}
                onStartCourse={startCourse} onDismiss={() => dismissImport(selectedJob.id)} />
            </section>
          ) : adding ? (
            <section id="course-import-form" className={PANEL + ' max-w-3xl space-y-4'}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xl font-semibold tracking-tight">Create a course</h3>
                {!firstCourse ? <button type="button" className={BTN_GHOST} onClick={() => setShowAdd(false)}>Close</button> : null}
              </div>
              <CourseLinkForm onStart={startImport} busy={starting} visualContextAvailable={visualContextAvailable} />
              {error ? <p className="text-sm text-tone-alert" role="alert">{error}</p> : null}
              {firstCourse ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3">
                  <button type="button" className={BTN_SECONDARY.replace('h-9', 'min-h-11')} onClick={() => {
                    const example = courses.records[SAMPLE_COURSE_ID] ?? sampleCourse();
                    saveRecord(example, true);
                    setShowAdd(false);
                    onSectionChange('plan');
                  }}>Try a sample course</button>
                  <p className="text-sm text-fg-3">Four short SQL lessons.</p>
                </div>
              ) : null}
            </section>
          ) : null} />
        {unreachable ? <p className="text-sm text-fg-3" role="status">Waiting for the course service. Imports will refresh when it reconnects.</p> : null}
        <div className="border-t border-line pt-2"><ChatGptConnection api={api} /></div>
      </div>
    );
  }

  if (!course) {
    return (
      <section className={PANEL + ' mx-auto max-w-xl space-y-3'}>
        <h2 className="text-xl font-semibold">Study plan</h2>
        <p className="text-sm text-fg-2">Add a course to choose a daily pace or a finish date.</p>
        <button type="button" className={BTN_PRIMARY} onClick={() => { setShowAdd(true); onSectionChange('library'); }}>Add course</button>
      </section>
    );
  }

  const progress = getCourseProgress(course.outline, readCoverage);
  const courseTitle = course.title ?? course.outline.title;
  const day = studyDay(course, readCoverage, today);
  const daily = getCourseDayProgress(day, readCoverage);
  const forecast = getCoursePlanForecast(course.outline, course.pace, readCoverage, today, day);
  const saved = getCourseResume(course, readCoverage);
  const next = getCourseDayResume(course, day, readCoverage) ?? saved;
  const importTracked = courses.pendingJobIds.includes(course.id);
  const job = importTracked ? jobs[course.id] : undefined;
  const moreLessonsPending = importTracked && job?.status !== 'ready';
  const finished = progress.nextLesson === null && progress.totalModules > 0 && !moreLessonsPending;
  const playing = session?.courseId === course.id ? session : null;
  const pendingOutline = job ? getPendingCourseOutline(course, job) : undefined;
  const modules = course.outline.modules;
  const requiredModules = modules.filter((module) => module.lessons.some((lesson) => !lesson.optional));
  const requiredLessons = requiredModules.flatMap((module) => module.lessons.filter((lesson) => !lesson.optional));
  const completedIds = new Set(progress.completedLessonIds);
  const completedRequiredLessons = requiredLessons.filter((lesson) => completedIds.has(lesson.id)).length;
  const assignmentNames = (ids: string[]) => {
    const names = new Set(modules.flatMap((module) => module.lessons.some((lesson) => ids.includes(lesson.id)) ? [module.title] : []));
    return [...names].join(', ');
  };
  const todayModules = assignmentNames(day.assignments.map((item) => item.lessonId));
  const catchUpPace: CoursePace | null = course.pace.mode === 'date' && catchUp?.courseId === course.id
    ? { mode: 'daily', minutesPerDay: catchUp.dailyMinutes } : null;
  const outline = <CourseOutlineList outline={course.outline} completedIds={progress.completedLessonIds}
    reveal={Boolean(playing) || revealOutline} headingId="active-course-outline"
    activeLessonId={playing?.lesson.id ?? next?.lesson.id} onOpenLesson={(lesson) => openLesson(
      course, lesson, course.resume?.lessonId === lesson.id && course.resume.timeSec < lesson.endSec
        ? course.resume.timeSec : lesson.startSec
    )} />;

  if (playing) {
    const lesson = playing.lesson;
    const module = modules.find((item) => item.lessons.some((entry) => entry.id === lesson.id));
    const moduleLessons = module?.lessons.filter((item) => !item.optional) ?? [];
    const done = completedIds.has(lesson.id);
    const moduleDone = moduleLessons.length > 0 && moduleLessons.every((item) => completedIds.has(item.id));
    const manual = state.courseState?.sources[lesson.videoId]?.manual.some(
      (range) => range.startSec === lesson.startSec && range.endSec === lesson.endSec
    );
    const position = course.resume?.lessonId === lesson.id ? course.resume.timeSec : playing.startSec;
    const sourceUrl = 'https://www.youtube.com/watch?v=' + encodeURIComponent(lesson.videoId) + '&t=' + Math.floor(position);
    const upcoming = progress.nextLesson;
    const dayDone = day.targetSec > 0 && daily.complete;
    const reachedBoundary = position >= playing.stopSec;
    const lastAssignment = day.assignments.at(-1);
    const dayStopSec = !dayDone && lastAssignment?.lessonId === lesson.id && playing.startSec < lastAssignment.endSec
      ? lastAssignment.endSec : 0;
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
        <CourseStudyView activeLessonId={lesson.id} outline={outline}
          heading={<div>
              <p className="break-words text-sm text-fg-3">{courseTitle}{module ? ' / ' + module.title : ''}</p>
              <h2 ref={lessonHeading} tabIndex={-1} className="mt-1 break-words text-2xl font-semibold tracking-tight">{lesson.title}</h2>
              {lesson.summary ? <p className="mt-2 text-sm text-fg-2">{lesson.summary}</p> : null}
          </div>}
          progress={(
              <StudyProgress lessonNumber={lesson.optional ? 0 : requiredLessons.findIndex((item) => item.id === lesson.id) + 1}
                lessonCount={requiredLessons.length} moduleNumber={module ? requiredModules.indexOf(module) + 1 : 0}
                moduleCount={progress.totalModules} completedLessons={completedRequiredLessons}
                completedModules={progress.completedModules} dayTargetSec={day.targetSec} dayCompletedSec={daily.completedSec}
                courseTotalSec={progress.totalSec} courseRemainingSec={progress.remainingSec} optional={Boolean(lesson.optional)}
                moduleSteps={moduleLessons.map(({ id }) => ({ id, active: id === lesson.id, complete: completedIds.has(id) }))} />
          )}>
            <CoursePlayer sequence={playing.sequence} lesson={lesson} startSec={playing.startSec} stopSec={playing.stopSec} autoplay={playing.autoplay}
              dayStopSec={dayStopSec}
              played={state.courseState?.sources[lesson.videoId]?.played ?? []} credited={readCoverage(lesson.videoId)}
              markControl={!done || manual ? (
                <button type="button" className={BTN_SECONDARY.replace('h-9', 'min-h-11')} onClick={() => onChange((current) =>
                  updateCourseCredit(current, lesson.videoId, lesson, manual ? 'undo' : 'mark'))}>
                  {manual ? <Check aria-hidden="true" size={16} className="text-accent-text" /> : null}
                  {manual ? 'Undo mark done' : 'Mark lesson done'}
                </button>
              ) : null}
              onSeek={(target, wasPlaying) => {
                const timeSec = Math.min(lesson.endSec, Math.max(lesson.startSec, target));
                openLesson(course, lesson, timeSec, { autoplay: wasPlaying && timeSec < lesson.endSec, focusHeading: false });
              }}
              createPlayer={createPlayer} onCheckpoint={(sequence, sourceLesson, timeSec, ranges) =>
                checkpoint(course.id, sequence, sourceLesson, timeSec, ranges)} />
            <StudyFeedback sequence={playing.sequence} courseTitle={courseTitle} moduleTitle={module?.title ?? ''}
              lessonTitle={lesson.title} totalModules={progress.totalModules} moduleLessons={moduleLessons.length}
              targetSec={day.targetSec} atBoundary={reachedBoundary}
              completed={{ course: finished, day: dayDone, module: moduleDone, lesson: done }}>
                {done && moduleDone && module ? (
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
                      if (start) openLesson(course, start.lesson, start.timeSec, { ignoreDay: dayDone });
                    }}>
                      {dayDone ? 'Keep going' : done ? 'Next lesson · ' + videoMinutes(upcoming.endSec - upcoming.startSec) : 'Resume unwatched section'}
                    </button>
                  ) : null}
                </div>
            </StudyFeedback>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={BTN_GHOST.replace('h-8', 'min-h-11')} onClick={addBookmark}><Bookmark size={14} aria-hidden="true" /> Bookmark</button>
              <a href={sourceUrl} target="_blank" rel="noreferrer" className={BTN_GHOST}>Open on YouTube</a>
            </div>
            {bookmarks.length ? (
              <details className="text-sm">
                <summary className="min-h-11 cursor-pointer content-center text-fg-2">Bookmarks</summary>
                {bookmarks.map((item) => <button key={item.id} className={BTN_GHOST} onClick={() =>
                  openLesson(course, lesson, item.timestampSec, { ignoreDay: true })}>{clockTime(item.timestampSec - lesson.startSec)} · {item.title}</button>)}
              </details>
            ) : null}
        </CourseStudyView>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={BTN_GHOST} onClick={() => onSectionChange('library')}>
          <ArrowLeft aria-hidden="true" size={14} /> Library
        </button>
        {records.filter((item) => !item.archived).length > 1 ? (
          <label className="flex min-w-0 items-center gap-2 text-sm text-fg-3">
            Course
            <select className={FIELD + ' min-h-11 min-w-0 max-w-[15rem]'} value={course.id}
              onChange={(event) => selectCourse(event.currentTarget.value)}>
              {records.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.title ?? item.outline.title}</option>)}
            </select>
          </label>
        ) : null}
      </div>
      <header className="max-w-2xl">
        <h2 className="break-words text-3xl font-semibold tracking-tight">{courseTitle}</h2>
        <p className="mt-2 text-sm text-fg-2">
          <strong>{progress.completedModules} of {progress.totalModules} modules complete</strong>
          {' · '}{completedRequiredLessons} of {requiredLessons.length} lessons complete
          {' · '}{videoMinutes(progress.remainingSec)} left at 1×
        </p>
        <CourseMeter label="Course progress" max={progress.totalSec} value={progress.totalSec - progress.remainingSec} />
        {course.outline.visualEvidence ? (
          <p className="mt-2 text-sm text-fg-3">
            {course.outline.visualEvidence.used > 0
              ? `Outline analyzed with ${course.outline.visualEvidence.used} timestamped video frames.`
              : 'Outline built from available captions and chapters.'}
          </p>
        ) : null}
      </header>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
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
            {next && !finished ? (
              <button type="button" className={RESUME_BUTTON} onClick={() => openLesson(course, next.lesson, next.timeSec, { ignoreDay: daily.complete })}>
                <span>{daily.complete ? 'Keep going · ' : 'Resume '}{next.lesson.title}</span>
              </button>
            ) : null}
            {saved && saved.lesson.id !== next?.lesson.id ? (
              <button type="button" className={BTN_GHOST + ' h-auto min-h-11 max-w-full break-words text-left'}
                onClick={() => openLesson(course, saved.lesson, saved.timeSec, { ignoreDay: true })}>Resume saved lesson</button>
            ) : null}
          </section>
          {!finished ? (
            <section className={PANEL + ' space-y-3'} aria-label="Study plan">
              <h3 className="text-base font-semibold">Study plan</h3>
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
              <CourseSchedule course={course} today={today} readCoverage={readCoverage} />
            </section>
          ) : null}
        </div>
        {outline}
      </div>
      {job && (job.status === 'running' || job.status === 'queued') ? (
        <p role="status" className="text-sm text-fg-3">{job.processed} of {job.total} videos checked. You can study the current outline.</p>
      ) : null}
      {job && pendingOutline ? (
        <section className="space-y-2 border-t border-line pt-3">
          <p className="text-sm text-fg-2">Updated outline ready · {pendingOutline.modules.length} modules</p>
          <CourseOutlineList outline={pendingOutline} />
          <button className={BTN_SECONDARY} onClick={() => acceptImportedOutline({ ...course, outline: pendingOutline, day: undefined }, job)}>
            Use updated outline
          </button>
        </section>
      ) : null}
      {job && !pendingOutline && (job.status === 'paused' || job.status === 'failed' || job.outline?.basic || canRetryUnavailableVideos(job.outline)) ? (
        <button type="button" className={BTN_SECONDARY} onClick={() => {
          onSectionChange('library');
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
