import type { CourseLesson, CourseOutline } from '../types.js';

/** How far before a video end a clamped time lands. The lesson must still contain the time. */
const END_RESUME_MARGIN_SEC = 0.25;

function videoLessons(outline: CourseOutline, videoId: string): CourseLesson[] {
  return outline.modules
    .flatMap((module) => module.lessons)
    .filter((lesson) => lesson.videoId === videoId)
    .sort((a, b) => a.startSec - b.startSec);
}

function pickLesson(candidates: readonly CourseLesson[], preferredLessonId?: string): CourseLesson {
  return candidates.find(({ id }) => id === preferredLessonId)
    ?? candidates.find(({ optional }) => !optional)
    ?? candidates[0]!;
}

/**
 * Resolves a source time to a lesson. Ranges are half-open. Overlaps prefer the active lesson,
 * then a required lesson. A gap snaps to the next start. Past the end, the time stays resumable.
 * Lessons must be in time order.
 */
export function findTimelineLessonAt(
  lessons: readonly CourseLesson[],
  timeSec: number,
  preferredLessonId?: string
): { lesson: CourseLesson; timeSec: number } | null {
  if (lessons.length === 0) return null;
  const time = Number.isNaN(timeSec) ? 0 : timeSec;

  const hits = lessons.filter(({ startSec, endSec }) => time >= startSec && time < endSec);
  if (hits.length > 0) return { lesson: pickLesson(hits, preferredLessonId), timeSec: time };

  const nextStart = lessons.find(({ startSec }) => startSec > time)?.startSec;
  if (nextStart !== undefined) {
    const lesson = pickLesson(lessons.filter(({ startSec }) => startSec === nextStart), preferredLessonId);
    return { lesson, timeSec: nextStart };
  }

  const lastEnd = Math.max(...lessons.map(({ endSec }) => endSec));
  const lesson = pickLesson(lessons.filter(({ endSec }) => endSec === lastEnd), preferredLessonId);
  return { lesson, timeSec: Math.max(lesson.startSec, lastEnd - END_RESUME_MARGIN_SEC) };
}

export function findCourseLessonAt(
  outline: CourseOutline,
  videoId: string,
  timeSec: number,
  preferredLessonId?: string
): { lesson: CourseLesson; timeSec: number } | null {
  return findTimelineLessonAt(videoLessons(outline, videoId), timeSec, preferredLessonId);
}

export function getCourseTimeline(
  outline: CourseOutline,
  videoId: string
): { durationSec: number; title: string; lessons: CourseLesson[] } {
  const lessons = videoLessons(outline, videoId);
  const video = outline.videos.find((candidate) => candidate.videoId === videoId);
  const lastEnd = lessons.reduce((end, { endSec }) => Math.max(end, endSec), 0);
  const durationSec = video && Number.isFinite(video.durationSec) && video.durationSec > 0 ? video.durationSec : lastEnd;
  return { durationSec, title: video?.title || outline.title, lessons };
}
