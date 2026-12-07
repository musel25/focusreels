import { addDaysIso, diffDaysIso } from '../planner/dates.js';
import type {
  AppState,
  CourseDay,
  CourseLesson,
  CourseOutline,
  CoursePace,
  CourseRecord,
  CourseSourceProgress,
  CourseState,
  StepBookmark,
  TimeRange
} from '../types.js';
import {
  addSourceRanges,
  insertCourseRange,
  lessonGaps,
  mergeCourseRanges,
  rangeLength,
  sourceSeconds,
  uncoveredRanges
} from './ranges.js';

type ReadCoverage = (videoId: string) => readonly TimeRange[];

export function emptyCourseState(): CourseState {
  return { records: {}, sources: {}, pendingJobIds: [], activeCourseId: null };
}

export function localDateIso(now = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function cachedCoverage(readCoverage: ReadCoverage): ReadCoverage {
  const byVideo = new Map<string, TimeRange[]>();
  return (videoId) => {
    let ranges = byVideo.get(videoId);
    if (!ranges) {
      ranges = mergeCourseRanges(readCoverage(videoId));
      byVideo.set(videoId, ranges);
    }
    return ranges;
  };
}

export function getCourseProgress(outline: CourseOutline, readCoverage: ReadCoverage) {
  const coverage = cachedCoverage(readCoverage);
  const required = new Map<string, TimeRange[]>();
  const gapsBySource = new Map<string, TimeRange[]>();
  const completedLessonIds: string[] = [];
  let completedModules = 0;
  let totalModules = 0;
  let nextLesson: CourseLesson | null = null;

  for (const module of outline.modules) {
    let hasRequired = false;
    let hasRemaining = false;
    for (const lesson of module.lessons) {
      const gaps = lessonGaps(lesson, coverage(lesson.videoId));
      if (gaps.length === 0) completedLessonIds.push(lesson.id);
      if (lesson.optional) continue;
      hasRequired = true;
      addSourceRanges(required, lesson.videoId, [lesson]);
      if (gaps.length === 0) continue;
      hasRemaining = true;
      nextLesson ??= lesson;
      addSourceRanges(gapsBySource, lesson.videoId, gaps);
    }
    if (hasRequired) totalModules += 1;
    if (hasRequired && !hasRemaining) completedModules += 1;
  }
  return {
    remainingSec: sourceSeconds(gapsBySource),
    totalSec: sourceSeconds(required),
    completedModules,
    totalModules,
    completedLessonIds,
    nextLesson
  };
}

function dayBudgetSec(remainingSec: number, pace: CoursePace, todayIso: string): number {
  if (pace.mode === 'daily') return Math.max(1, pace.minutesPerDay * 60);
  return Math.ceil(remainingSec / Math.max(1, diffDaysIso(todayIso, pace.finishDateIso) + 1));
}

export function getCourseForecast(
  remainingSec: number,
  pace: CoursePace,
  todayIso: string,
  todayBudgetRemainingSec?: number
): { minutesPerDay: number; finishDateIso: string } {
  const budget = dayBudgetSec(remainingSec, pace, todayIso);
  if (pace.mode === 'date') {
    return { minutesPerDay: Math.ceil(budget / 60), finishDateIso: pace.finishDateIso };
  }

  const availableToday = Math.min(budget, Math.max(0, todayBudgetRemainingSec ?? budget));
  const futureDays = Math.ceil(Math.max(0, remainingSec - availableToday) / budget);
  return { minutesPerDay: pace.minutesPerDay, finishDateIso: addDaysIso(todayIso, futureDays) };
}

function remainingCourseLessons(outline: CourseOutline, readCoverage: ReadCoverage) {
  const coverage = cachedCoverage(readCoverage);
  const claimedBySource = new Map<string, TimeRange[]>();
  return outline.modules.flatMap((module) => module.lessons).flatMap((lesson) => {
    if (lesson.optional) return [];
    const claimed = claimedBySource.get(lesson.videoId) ?? [];
    const ranges = lessonGaps(lesson, coverage(lesson.videoId)).flatMap((gap) => uncoveredRanges(gap, claimed));
    if (ranges.length === 0) return [];
    for (const range of ranges) insertCourseRange(claimed, range);
    claimedBySource.set(lesson.videoId, claimed);
    return [{ lesson, ranges, seconds: ranges.reduce((total, range) => total + rangeLength(range), 0) }];
  });
}

function moveWholeLesson(lessonSec: number, usedSec: number, budgetSec: number): boolean {
  return usedSec > 0 && lessonSec <= budgetSec && lessonSec > budgetSec - usedSec;
}

export function createCourseDay(
  outline: CourseOutline,
  pace: CoursePace,
  readCoverage: ReadCoverage,
  todayIso: string
): CourseDay {
  const remaining = remainingCourseLessons(outline, readCoverage);
  const budget = dayBudgetSec(remaining.reduce((total, { seconds }) => total + seconds, 0), pace, todayIso);
  const day: CourseDay = { dateIso: todayIso, assignments: [], targetSec: 0 };
  for (const { lesson, ranges, seconds: lessonSec } of remaining) {
    if (pace.mode === 'daily' && moveWholeLesson(lessonSec, day.targetSec, budget)) break;

    for (const range of ranges) {
      const seconds = Math.min(budget - day.targetSec, rangeLength(range));
      if (seconds <= 0) break;
      const assignment = {
        lessonId: lesson.id,
        videoId: lesson.videoId,
        startSec: range.startSec,
        endSec: Math.min(range.endSec, range.startSec + seconds)
      };
      day.assignments.push(assignment);
      day.targetSec += rangeLength(assignment);
    }
    if (day.targetSec >= budget) break;
  }
  return day;
}

/** Forecasts the same lesson packing as the daily plan, assuming today's saved work is complete. */
export function getCoursePlanForecast(
  outline: CourseOutline,
  pace: CoursePace,
  readCoverage: ReadCoverage,
  todayIso: string,
  todaySnapshot?: CourseDay
): { minutesPerDay: number; finishDateIso: string } {
  const today = todaySnapshot?.dateIso === todayIso ? todaySnapshot : undefined;
  const coverage = cachedCoverage(readCoverage);
  const assignedBySource = new Map<string, TimeRange[]>();
  for (const assignment of today?.assignments ?? []) {
    addSourceRanges(assignedBySource, assignment.videoId, [assignment]);
  }
  const afterToday = (id: string) => [...coverage(id), ...(assignedBySource.get(id) ?? [])];
  const remaining = remainingCourseLessons(outline, today ? afterToday : coverage);

  if (pace.mode === 'date') {
    const futureDays = diffDaysIso(todayIso, pace.finishDateIso);
    const futureSec = remaining.reduce((total, { seconds }) => total + seconds, 0);
    if (!today) return getCourseForecast(futureSec, pace, todayIso);

    const totalSec = remainingCourseLessons(outline, coverage).reduce((total, { seconds }) => total + seconds, 0);
    const requiredSec = futureDays > 0 ? Math.max(totalSec - futureSec, futureSec / futureDays) : totalSec;
    return { minutesPerDay: Math.ceil(requiredSec / 60), finishDateIso: pace.finishDateIso };
  }

  const budget = dayBudgetSec(0, pace, todayIso);
  let dayOffset = today && remaining.length > 0 ? 1 : 0;
  let usedSec = 0;
  for (const { seconds } of remaining) {
    if (moveWholeLesson(seconds, usedSec, budget)) {
      dayOffset += 1;
      usedSec = 0;
    }
    // An overlong lesson may span many days. Skip full days in one calculation.
    const fullDaysBeforeFinish = Math.ceil((usedSec + seconds) / budget) - 1;
    dayOffset += fullDaysBeforeFinish;
    usedSec += seconds - fullDaysBeforeFinish * budget;
  }
  return { minutesPerDay: pace.minutesPerDay, finishDateIso: addDaysIso(todayIso, dayOffset) };
}

export function getCourseDayProgress(day: CourseDay, readCoverage: ReadCoverage) {
  const coverage = cachedCoverage(readCoverage);
  const gapsBySource = new Map<string, TimeRange[]>();
  for (const assignment of day.assignments) {
    addSourceRanges(gapsBySource, assignment.videoId, lessonGaps(assignment, coverage(assignment.videoId)));
  }
  const remainingSec = sourceSeconds(gapsBySource);
  return { completedSec: Math.max(0, day.targetSec - remainingSec), remainingSec, complete: remainingSec === 0 };
}

export function getCourseResume(record: CourseRecord, readCoverage: ReadCoverage):
  { lesson: CourseLesson; timeSec: number } | null {
  const coverage = cachedCoverage(readCoverage);
  const lessons = record.outline.modules.flatMap((module) => module.lessons);
  const { resume } = record;
  if (resume) {
    const lesson = lessons.find(({ id }) => id === resume.lessonId);
    if (lesson && resume.timeSec >= lesson.startSec && resume.timeSec < lesson.endSec
      && lessonGaps(lesson, coverage(lesson.videoId)).length > 0) {
      return { lesson, timeSec: resume.timeSec };
    }
  }
  for (const lesson of lessons) {
    if (lesson.optional) continue;
    const firstGap = lessonGaps(lesson, coverage(lesson.videoId))[0];
    if (firstGap) return { lesson, timeSec: firstGap.startSec };
  }
  return null;
}

export function getCourseDayResume(record: CourseRecord, day: CourseDay, readCoverage: ReadCoverage):
  { lesson: CourseLesson; timeSec: number } | null {
  const coverage = cachedCoverage(readCoverage);
  const lessons = new Map(record.outline.modules.flatMap((module) => module.lessons).map((lesson) => [lesson.id, lesson]));
  for (const assignment of day.assignments) {
    const lesson = lessons.get(assignment.lessonId);
    const firstGap = lessonGaps(assignment, coverage(assignment.videoId))[0];
    if (!lesson || !firstGap) continue;
    const saved = record.resume;
    const timeSec = saved?.lessonId === lesson.id && saved.timeSec >= assignment.startSec && saved.timeSec < assignment.endSec
      ? saved.timeSec : firstGap.startSec;
    return { lesson, timeSec };
  }
  return null;
}

function courseSource(state: AppState, videoId: string): CourseSourceProgress | undefined {
  const sources = state.courseState?.sources;
  return sources && Object.hasOwn(sources, videoId) ? sources[videoId] : undefined;
}

export function courseCoverage(state: AppState, videoId: string): TimeRange[] {
  const source = courseSource(state, videoId);
  const tutorial = Object.hasOwn(state.tutorials, videoId) ? state.tutorials[videoId] : undefined;
  const completedIds = new Set(tutorial?.completedReelIds);
  const legacy = tutorial?.reels.filter(({ id }) => completedIds.has(id)) ?? [];
  const legacyRanges = [...legacy, ...(tutorial?.watchedRanges ?? [])].map((range) => ({
    startSec: range.startSec,
    endSec: tutorial && tutorial.metadata.durationSec > 0
      ? Math.min(range.endSec, tutorial.metadata.durationSec)
      : range.endSec
  }));
  return mergeCourseRanges([...legacyRanges, ...(source?.played ?? []), ...(source?.manual ?? [])]);
}

export function getCourseBookmarks(state: AppState, videoId: string): StepBookmark[] {
  const bookmarks = [
    ...(state.tutorials[videoId]?.bookmarks ?? []),
    ...(courseSource(state, videoId)?.bookmarks ?? [])
  ];
  return [...new Map(bookmarks.map((bookmark) => [bookmark.id, bookmark])).values()];
}

export function updateCourseCredit(
  state: AppState,
  videoId: string,
  range: TimeRange,
  action: 'playback' | 'mark' | 'undo'
): AppState {
  const clean = mergeCourseRanges([range])[0];
  if (!videoId || !clean) return state;

  const courseState = state.courseState ?? emptyCourseState();
  const source = courseSource(state, videoId) ?? { played: [], manual: [], bookmarks: [] };
  const key = action === 'playback' ? 'played' : 'manual';
  const previous = source[key];
  const sameSpan = (span: TimeRange) => span.startSec === clean.startSec && span.endSec === clean.endSec;
  const exactMark = previous.some(sameSpan);
  if (action === 'undo' && !previous.some((span) => span.startSec < clean.endSec && span.endSec > clean.startSec)) return state;
  if (action === 'mark' && previous.some(sameSpan)) return state;
  if (action === 'playback' && previous.some((span) => span.startSec <= clean.startSec && span.endSec >= clean.endSec)) return state;

  let next: TimeRange[];
  if (action === 'undo') {
    next = exactMark ? previous.filter((span) => !sameSpan(span)) : previous.flatMap((span) => uncoveredRanges(span, [clean]));
  } else {
    next = action === 'mark' ? [...previous, clean] : mergeCourseRanges([...previous, clean]);
  }
  return {
    ...state,
    courseState: { ...courseState, sources: { ...courseState.sources, [videoId]: { ...source, [key]: next } } }
  };
}

export interface CoursePlaybackSample {
  timeSec: number;
  wallMs: number;
  isPlaying: boolean;
  rate: number;
}

export function getCoursePlaybackRange(
  previous: CoursePlaybackSample | null | undefined,
  current: CoursePlaybackSample,
  lesson: TimeRange
): TimeRange | null {
  if (!previous?.isPlaying || previous.rate <= 0 || current.rate <= 0) return null;
  const elapsed = (current.wallMs - previous.wallMs) / 1_000;
  const advance = current.timeSec - previous.timeSec;
  if (elapsed <= 0 || elapsed > 2.5 || advance <= 0) return null;
  const minimum = current.isPlaying ? elapsed * Math.min(previous.rate, current.rate) - 0.35 : 0;
  const maximum = elapsed * Math.max(previous.rate, current.rate) + 0.35;
  if (!(advance >= minimum && advance <= maximum)) return null;

  const startSec = Math.max(previous.timeSec, lesson.startSec);
  const endSec = Math.min(current.timeSec, lesson.endSec);
  return endSec > startSec ? { startSec, endSec } : null;
}
export * from './timeline.js';
