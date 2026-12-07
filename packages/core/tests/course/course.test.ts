import { describe, expect, it } from 'vitest';
import * as core from '../../src/index.js';
import type { CourseLesson, CourseOutline, CourseRecord, TimeRange, TutorialRecord } from '../../src/index.js';

const today = '2026-12-06';
const pace = { mode: 'daily', minutesPerDay: 15 } as const;
const noCoverage = () => [];
const video = {
  videoId: 'source',
  title: 'Query data',
  url: 'https://www.youtube.com/watch?v=source',
  durationSec: 5_400,
  thumbnailUrl: ''
};

function lesson(id: string, startSec: number, endSec: number, optional = false): CourseLesson {
  return { id, title: id, startSec, endSec, videoId: video.videoId, ...(optional && { optional }) };
}

function outline(...lessons: CourseLesson[]): CourseOutline {
  return {
    title: video.title,
    videos: [video],
    modules: [{ id: 'module', title: 'SQL', lessons }],
    unavailable: [],
    duplicateCount: 0,
    basic: false
  };
}

describe('course pace', () => {
  it('undoes only the chosen manual mark when course lessons overlap', () => {
    const first = { startSec: 0, endSec: 60 };
    const second = { startSec: 30, endSec: 90 };
    const one = core.updateCourseCredit(core.createInitialState(), video.videoId, first, 'mark');
    const both = core.updateCourseCredit(one, video.videoId, second, 'mark');
    const undone = core.updateCourseCredit(both, video.videoId, second, 'undo');
    expect(core.courseCoverage(undone, video.videoId)).toEqual([first]);
  });
  it('plans 90 minutes over six calendar days, including today', () => {
    const deadline = { mode: 'date', finishDateIso: '2026-12-11' } as const;
    expect(core.getCourseForecast(5_400, deadline, today)).toEqual({ minutesPerDay: 15, finishDateIso: '2026-12-11' });
    expect(core.getCourseForecast(5_400, pace, today)).toEqual({ minutesPerDay: 15, finishDateIso: '2026-12-11' });
  });

  it('updates the required pace or the finish date after a missed day', () => {
    const deadline = { mode: 'date', finishDateIso: '2026-12-11' } as const;
    expect(core.getCourseForecast(5_400, deadline, '2026-12-07')).toEqual({ minutesPerDay: 18, finishDateIso: '2026-12-11' });
    expect(core.getCourseForecast(5_400, pace, '2026-12-07')).toEqual({ minutesPerDay: 15, finishDateIso: '2026-12-12' });
  });

  it('takes account of the time already spent on the current calendar day', () => {
    expect(core.getCourseForecast(4_500, pace, today, 0)).toEqual({ minutesPerDay: 15, finishDateIso: '2026-12-11' });
    expect(core.getCourseForecast(0, pace, today, 0)).toEqual({ minutesPerDay: 15, finishDateIso: today });
  });

  it('uses the local day on each side of midnight', () => {
    expect(core.localDateIso(new Date(2026, 11, 6, 23, 59))).toBe('2026-12-06');
    expect(core.localDateIso(new Date(2026, 11, 7, 0, 1))).toBe('2026-12-07');
  });

  it('ends a day at a whole lesson when the next lesson does not fit', () => {
    const course = outline(lesson('read', 0, 600), lesson('join', 600, 1_200));
    expect(core.createCourseDay(course, pace, noCoverage, today)).toEqual({
      dateIso: today,
      assignments: [{ lessonId: 'read', videoId: 'source', startSec: 0, endSec: 600 }],
      targetSec: 600
    });
  });

  it('fills a fixed-date budget when stopping at a whole lesson would miss the deadline', () => {
    const course = outline(
      lesson('read', 0, 360),
      lesson('sort', 360, 720),
      lesson('join', 720, 1_080),
      lesson('group', 1_080, 1_440)
    );
    const deadline = { mode: 'date', finishDateIso: '2026-12-08' } as const;
    const firstDay = core.createCourseDay(course, deadline, noCoverage, today);
    expect(firstDay.assignments).toEqual([
      { lessonId: 'read', videoId: 'source', startSec: 0, endSec: 360 },
      { lessonId: 'sort', videoId: 'source', startSec: 360, endSec: 480 }
    ]);
    expect(firstDay.targetSec).toBe(480);
    expect(core.createCourseDay(course, deadline, () => [{ startSec: 0, endSec: 480 }], '2026-12-07').targetSec).toBe(480);
    expect(core.createCourseDay(course, deadline, () => [{ startSec: 0, endSec: 960 }], '2026-12-08').targetSec).toBe(480);
  });

  it('counts four study days for four six-minute lessons at ten minutes per day', () => {
    const course = outline(
      lesson('read', 0, 360),
      lesson('sort', 360, 720),
      lesson('join', 720, 1_080),
      lesson('group', 1_080, 1_440)
    );
    expect(core.getCoursePlanForecast(course, { mode: 'daily', minutesPerDay: 10 }, noCoverage, today))
      .toEqual({ minutesPerDay: 10, finishDateIso: '2026-12-09' });
  });

  it('uses the remaining work in the saved day instead of repacking today after progress', () => {
    const course = outline(lesson('read', 0, 360), lesson('join', 360, 720), lesson('group', 720, 1_080));
    const daily = { mode: 'daily', minutesPerDay: 10 } as const;
    const snapshot = core.createCourseDay(course, daily, noCoverage, today);
    const coverage = () => [{ startSec: 0, endSec: 360 }];
    expect(core.getCoursePlanForecast(course, daily, coverage, today, snapshot))
      .toEqual({ minutesPerDay: 10, finishDateIso: '2026-12-08' });
    expect(core.getCoursePlanForecast(course, daily, coverage, '2026-12-07', snapshot))
      .toEqual({ minutesPerDay: 10, finishDateIso: '2026-12-08' });
  });

  it('uses future days for fixed-date work outside the saved day', () => {
    const course = outline(lesson('read', 0, 360), lesson('join', 360, 720), lesson('group', 720, 1_080));
    const deadline = { mode: 'date', finishDateIso: '2026-12-08' } as const;
    const snapshot = core.createCourseDay(course, deadline, noCoverage, today);
    const coverage = () => [{ startSec: 0, endSec: 360 }];
    expect(core.getCoursePlanForecast(course, deadline, coverage, today, snapshot))
      .toEqual({ minutesPerDay: 6, finishDateIso: '2026-12-08' });
  });

  it('packs a lesson into the last day of an overlong lesson when it fits', () => {
    const course = outline(lesson('join', 0, 1_500), lesson('group', 1_500, 1_800));
    expect(core.getCoursePlanForecast(course, { mode: 'daily', minutesPerDay: 10 }, noCoverage, today))
      .toEqual({ minutesPerDay: 10, finishDateIso: '2026-12-08' });
  });

  it('continues an overlong lesson the next day and preserves the earlier snapshot', () => {
    const course = outline(lesson('join', 0, 1_800));
    const firstDay = core.createCourseDay(course, pace, noCoverage, today);
    const covered = () => [{ startSec: 0, endSec: 900 }];
    const secondDay = core.createCourseDay(course, pace, covered, '2026-12-07');
    expect(firstDay).toEqual({ dateIso: today, assignments: [{ lessonId: 'join', videoId: 'source', startSec: 0, endSec: 900 }], targetSec: 900 });
    expect(core.getCourseDayProgress(firstDay, covered)).toEqual({ completedSec: 900, remainingSec: 0, complete: true });
    expect(secondDay).toEqual({ dateIso: '2026-12-07', assignments: [{ lessonId: 'join', videoId: 'source', startSec: 900, endSec: 1_800 }], targetSec: 900 });
  });
});

describe('course progress', () => {
  it('counts a required source range once and excludes optional time', () => {
    const course = outline(lesson('read', 0, 600), lesson('join', 300, 900), lesson('sponsor', 900, 960, true));
    const progress = core.getCourseProgress(course, () => [{ startSec: 0, endSec: 600 }]);
    expect(progress).toMatchObject({ totalSec: 900, remainingSec: 300, completedModules: 0, totalModules: 1 });
    expect(progress.completedLessonIds).toEqual(['read']);
    expect(progress.nextLesson?.id).toBe('join');
    expect(core.createCourseDay(course, pace, noCoverage, today).targetSec).toBe(900);
  });

  it('allows up to one second on lesson edges only after actual coverage', () => {
    const course = outline(lesson('join', 0, 100), lesson('tip', 100, 101));
    const covered = () => [{ startSec: 0.6, endSec: 99.4 }];
    expect(core.getCourseProgress(course, covered).completedLessonIds).toEqual(['join']);
    expect(core.getCourseProgress(course, () => [
      { startSec: 0, endSec: 50 },
      { startSec: 50.2, endSec: 100 }
    ]).completedLessonIds).toEqual([]);
  });

  it('shares finished tutorial spans and course playback by source without changing XP', () => {
    const tutorial: TutorialRecord = {
      metadata: video,
      reels: [
        { id: 'r1', videoId: 'source', index: 0, startSec: 0, endSec: 60, title: 'Setup', relevance: 'core', source: 'chapters' }
      ],
      planConfig: { mode: 'days', targetDays: 1, reelsPerSet: 2, startDateIso: today },
      completedReelIds: ['r1'],
      watchedRanges: [{ startSec: 0, endSec: 50 }],
      currentReelIndex: 0,
      currentTimeSec: 50,
      watchMode: 'full',
      reelEndBehavior: 'pause',
      bookmarks: [{
        id: 'b1', videoId: 'source', reelId: 'r1', timestampSec: 42, title: 'Review', note: '', createdAtIso: today
      }],
      createdAtIso: today,
      updatedAtIso: today
    };
    const initial = { ...core.createInitialState(), tutorials: { source: tutorial }, xp: 30 };
    const state = core.updateCourseCredit(initial, 'source', { startSec: 50, endSec: 80 }, 'playback');
    const coverage = (id: string) => core.courseCoverage(state, id);
    expect(coverage('source')).toEqual([{ startSec: 0, endSec: 80 }]);
    expect(core.getCourseProgress(outline(lesson('course-a', 10, 70)), coverage).remainingSec).toBe(0);
    expect(core.getCourseProgress(outline(lesson('course-b', 30, 100)), coverage).remainingSec).toBe(20);
    expect(core.getCourseBookmarks(state, 'source')).toEqual(tutorial.bookmarks);
    expect(state.tutorials).toBe(initial.tutorials);
    expect(state.xp).toBe(30);
  });

  it('undoes manual credit without removing played time or inflating replay credit', () => {
    let state = core.updateCourseCredit(core.createInitialState(), 'source', { startSec: 0, endSec: 60 }, 'playback');
    state = core.updateCourseCredit(state, 'source', { startSec: 10, endSec: 50 }, 'playback');
    state = core.updateCourseCredit(state, 'source', { startSec: 0, endSec: 180 }, 'mark');
    state = core.updateCourseCredit(state, 'source', { startSec: 20, endSec: 120 }, 'undo');
    expect(core.courseCoverage(state, 'source')).toEqual([{ startSec: 0, endSec: 60 }, { startSec: 120, endSec: 180 }]);
  });

  it('recovers from a stale resume after shared credit completes the saved lesson', () => {
    const course = outline(lesson('read', 0, 600), lesson('join', 600, 1_200));
    const record: CourseRecord = {
      id: 'course', outline: course, pace, resume: { lessonId: 'read', timeSec: 120 }
    };
    const covered = () => [{ startSec: 0, endSec: 680 }];
    expect(core.getCourseResume(record, covered)).toEqual({ lesson: course.modules[0]?.lessons[1], timeSec: 680 });
    expect(core.getCourseResume({ ...record, resume: { lessonId: 'join', timeSec: 720 } }, covered)?.timeSec).toBe(720);
  });

  it('credits normal playback at speed and ignores seeks and idle player samples', () => {
    const clip = lesson('read', 0, 120);
    const previous = { timeSec: 40, wallMs: 500, rate: 2, isPlaying: true };
    expect(core.getCoursePlaybackRange(previous, { ...previous, timeSec: 42, wallMs: 1_500 }, clip)).toEqual({ startSec: 40, endSec: 42 });
    expect(core.getCoursePlaybackRange(previous, { ...previous, timeSec: 118, wallMs: 1_500 }, clip)).toBeNull();
    expect(core.getCoursePlaybackRange(previous, { ...previous, timeSec: 10, wallMs: 1_500 }, clip)).toBeNull();
    expect(core.getCoursePlaybackRange({ ...previous, isPlaying: false }, { ...previous, timeSec: 42, wallMs: 1_500 }, clip)).toBeNull();
    expect(core.getCoursePlaybackRange(previous, { ...previous, timeSec: 60, wallMs: 10_500 }, clip)).toBeNull();
  });

  it('credits the final interval of playback when the player pauses', () => {
    const clip = lesson('read', 0, 120);
    const previous = { timeSec: 40, wallMs: 500, rate: 1, isPlaying: true };
    const atPause = { ...previous, timeSec: 40.1, wallMs: 620, isPlaying: false };
    expect(core.getCoursePlaybackRange(previous, atPause, clip)).toEqual({ startSec: 40, endSec: 40.1 });
    expect(core.getCoursePlaybackRange(previous, { ...atPause, timeSec: 118 }, clip)).toBeNull();
  });

  it('keeps continuous coverage when the playback speed changes', () => {
    const clip = lesson('read', 0, 120);
    const previous = { timeSec: 40, wallMs: 500, rate: 1, isPlaying: true };
    const faster = { ...previous, timeSec: 41.5, wallMs: 1_500, rate: 2 };
    expect(core.getCoursePlaybackRange(previous, faster, clip)).toEqual({ startSec: 40, endSec: 41.5 });
  });
});

describe('course storage', () => {
  it('keeps empty folders and turns existing collections into folders', async () => {
    const adapter = core.createMemoryStorageAdapter();
    const state = {
      ...core.createInitialState(),
      courseState: {
        ...core.emptyCourseState(),
        folders: [' To study ', 'To study'],
        records: { course: { id: 'course', pace, outline: outline(lesson('join', 0, 120)), collection: 'Data' } }
      }
    };
    await core.saveAppState(adapter, state);
    const loaded = await core.loadAppState(adapter);
    expect(loaded.courseState?.folders).toEqual(['To study', 'Data']);
    expect(loaded.courseState?.records.course?.collection).toBe('Data');
  });

  it('restores the day snapshot and source credit after reload and drops stale resume entries', async () => {
    const course = outline(lesson('join', 0, 1_800));
    const day = core.createCourseDay(course, pace, noCoverage, today);
    const played: TimeRange[] = [{ startSec: 0, endSec: 20 }];
    const adapter = core.createMemoryStorageAdapter();
    const state = {
      ...core.createInitialState(),
      xp: 30,
      courseState: {
        records: { course: { id: 'course', pace, outline: course, day, resume: { lessonId: 'removed', timeSec: 60 } } },
        sources: { source: { played, manual: [], bookmarks: [] } },
        pendingJobIds: ['job'],
        activeCourseId: 'course'
      }
    };
    await core.saveAppState(adapter, state);
    const loaded = await core.loadAppState(adapter);
    expect(loaded.courseState).toEqual({
      ...state.courseState,
      records: { course: { id: 'course', pace, outline: course, day } }
    });
    expect(core.getCourseDayProgress(day, (videoId) => core.courseCoverage(loaded, videoId)).remainingSec).toBe(880);
    expect(loaded.xp).toBe(30);
  });
});
