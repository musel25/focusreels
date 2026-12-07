import type { CourseImportJob, CourseLesson, CourseModule, CourseOutline, CourseRecord, CourseState, VideoMetadata } from '@focusreels/core';

const STATUS_LABELS: Record<CourseImportJob['status'], string> = {
  queued: 'Queued',
  running: 'Building',
  paused: 'Paused',
  ready: 'Ready',
  failed: 'Needs attention'
};

const STAGE_LABELS = new Map([
  ['metadata', 'Reading the video links'],
  ['captions', 'Reading chapters and captions'],
  ['analysis', 'Finding lesson boundaries']
]);

export function courseImportTitle(job: CourseImportJob): string {
  return job.outline?.title ?? job.title ?? 'Course import';
}

export function courseImportStatus(job: CourseImportJob): string {
  if (job.status === 'ready' && !hasPlayableLessons(job.outline)) return STATUS_LABELS.failed;
  return STATUS_LABELS[job.status];
}

export function courseImportStage(job: CourseImportJob): string | undefined {
  return job.status === 'running' ? STAGE_LABELS.get(job.stage) : undefined;
}

export function hasPlayableLessons(outline: CourseOutline | undefined): outline is CourseOutline {
  return outline?.modules.some((module) => module.lessons.length > 0) ?? false;
}

export function canRetryUnavailableVideos(outline: CourseOutline | undefined): boolean {
  return outline?.unavailable.some((video) => Boolean(video.videoId)) ?? false;
}

function sameItems<T>(first: T[], second: T[], equal: (a: T, b: T) => boolean): boolean {
  return first === second || (first.length === second.length && first.every((item, index) => equal(item, second[index]!)));
}

function sameLesson(a: CourseLesson, b: CourseLesson): boolean {
  return a.id === b.id && a.videoId === b.videoId && a.startSec === b.startSec && a.endSec === b.endSec &&
    a.title === b.title && a.summary === b.summary && Boolean(a.optional) === Boolean(b.optional);
}

function sameModule(a: CourseModule, b: CourseModule): boolean {
  return a.id === b.id && a.title === b.title && sameItems(a.lessons, b.lessons, sameLesson);
}

function sameVideo(a: VideoMetadata, b: VideoMetadata): boolean {
  return a.videoId === b.videoId && a.durationSec === b.durationSec && a.title === b.title && a.url === b.url &&
    a.thumbnailUrl === b.thumbnailUrl && a.channelTitle === b.channelTitle &&
    sameItems(a.chapters ?? [], b.chapters ?? [], (left, right) => left.title === right.title &&
      left.startSec === right.startSec && left.endSec === right.endSec);
}

function sameOutline(a: CourseOutline, b: CourseOutline): boolean {
  return a === b || (a.title === b.title && a.basic === b.basic && a.duplicateCount === b.duplicateCount &&
    a.visualEvidence?.supplied === b.visualEvidence?.supplied && a.visualEvidence?.used === b.visualEvidence?.used &&
    sameItems(a.videos, b.videos, sameVideo) &&
    sameItems(a.unavailable, b.unavailable, (left, right) => left.videoId === right.videoId &&
      left.title === right.title && left.reason === right.reason && left.url === right.url) &&
    sameItems(a.modules, b.modules, sameModule));
}

function keepsExistingLessons(previous: CourseOutline, next: CourseOutline): boolean {
  if (previous === next) return true;
  const previousEnds = new Map<string, number>();
  for (const module of previous.modules) {
    for (const lesson of module.lessons) {
      previousEnds.set(lesson.videoId, Math.max(lesson.endSec, previousEnds.get(lesson.videoId) ?? 0));
    }
  }
  // Compare the existing ranges. New videos and later windows can add lessons.
  const existingModules = next.modules.flatMap((module) => {
    const lessons = module.lessons.filter((lesson) => lesson.startSec < (previousEnds.get(lesson.videoId) ?? 0));
    return lessons.length ? [{ ...module, lessons }] : [];
  });
  return sameItems(previous.modules, existingModules, sameModule);
}

function hasStarted(course: CourseRecord): boolean {
  return Boolean(course.lastStudiedAtIso || course.resume);
}

export function getPendingCourseOutline(course: CourseRecord, job?: CourseImportJob): CourseOutline | undefined {
  if (job?.status === 'ready' && hasPlayableLessons(job.outline) && hasStarted(course) &&
      !keepsExistingLessons(course.outline, job.outline)) return job.outline;
  return undefined;
}

export function reconcileCourseImports(current: CourseState, jobs: Readonly<Record<string, CourseImportJob>>): CourseState {
  let records = current.records;
  const completed = new Set<string>();
  for (const id of current.pendingJobIds) {
    if (!Object.hasOwn(jobs, id)) continue;
    const job = jobs[id]!;
    const outline = job.outline;
    if (!hasPlayableLessons(outline)) continue;
    const existing = Object.hasOwn(records, id) ? records[id] : undefined;
    if (!existing || !sameOutline(existing.outline, outline)) {
      const preservesPlan = existing && keepsExistingLessons(existing.outline, outline);
      if (existing && !preservesPlan && hasStarted(existing)) continue;
      if (records === current.records) records = { ...records };
      records[id] = existing
        ? { ...existing, outline, ...(preservesPlan ? {} : { day: undefined }) }
        : { id, outline, pace: { mode: 'daily', minutesPerDay: 20 } };
    }
    if (job.status === 'ready' && !outline.basic && !canRetryUnavailableVideos(outline)) completed.add(id);
  }
  if (records === current.records && !completed.size) return current;
  return {
    ...current,
    records,
    pendingJobIds: completed.size ? current.pendingJobIds.filter((id) => !completed.has(id)) : current.pendingJobIds
  };
}
