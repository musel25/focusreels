import { describe, expect, it } from 'vitest';
import { emptyCourseState, type CourseImportJob, type CourseOutline, type CourseRecord } from '@focusreels/core';
import { getPendingCourseOutline, reconcileCourseImports } from '../../src/courses/import-lifecycle.js';

const firstVideo = {
  videoId: 'first', title: 'Tables', durationSec: 300, thumbnailUrl: '', url: 'https://www.youtube.com/watch?v=first'
};
const secondVideo = {
  videoId: 'second', title: 'Relationships', durationSec: 300, thumbnailUrl: '', url: 'https://www.youtube.com/watch?v=second'
};
const firstLesson = { id: 'rows', videoId: 'first', startSec: 0, endSec: 300, title: 'Read rows' };
const secondLesson = { id: 'joins', videoId: 'second', startSec: 0, endSec: 300, title: 'Join tables' };
const firstOutline: CourseOutline = {
  title: 'SQL course', videos: [firstVideo], modules: [{ id: 'tables', title: 'Work with tables', lessons: [firstLesson] }],
  unavailable: [], duplicateCount: 0, basic: false
};

function importJob(status: CourseImportJob['status'], outline?: CourseOutline): CourseImportJob {
  return {
    id: 'sql', status, stage: status === 'ready' ? 'complete' : 'analysis',
    processed: outline?.videos.length ?? 0, total: 2, outline
  };
}

describe('course import reconciliation', () => {
  it('saves the first playable lessons before the playlist is ready', () => {
    const current = { ...emptyCourseState(), pendingJobIds: ['sql'] };
    const saved = reconcileCourseImports(current, { sql: importJob('running', firstOutline) });

    expect(saved.records.sql).toEqual({ id: 'sql', pace: { mode: 'daily', minutesPerDay: 20 }, outline: firstOutline });
    expect(saved.pendingJobIds).toBe(current.pendingJobIds);
    expect(saved.activeCourseId).toBeNull();
    const reloadedOutline = { ...firstOutline, videos: [{
      videoId: 'first', url: 'https://www.youtube.com/watch?v=first', title: 'Tables', durationSec: 300, thumbnailUrl: ''
    }] };
    expect(reconcileCourseImports(saved, { sql: importJob('running', reloadedOutline) })).toBe(saved);
  });

  it('adds lessons from another source to a started course and preserves its study state', () => {
    const record: CourseRecord = {
      id: 'sql', outline: firstOutline, title: 'My SQL course', collection: 'Professional', archived: true,
      pace: { mode: 'date', finishDateIso: '2027-01-10' }, lastStudiedAtIso: '2026-12-06T18:00:00.000Z',
      resume: { lessonId: 'rows', timeSec: 54 },
      day: { dateIso: '2026-12-06', targetSec: 130, assignments: [{ lessonId: 'rows', videoId: 'first', startSec: 0, endSec: 130 }] }
    };
    const sources = { first: { played: [{ startSec: 0, endSec: 54 }], manual: [], bookmarks: [] } };
    const state = { ...emptyCourseState(), records: { sql: record }, sources, pendingJobIds: ['sql', 'another-import'] };
    const fullOutline = {
      ...firstOutline,
      videos: [firstVideo, secondVideo],
      modules: [{ id: 'tables', title: 'Work with tables', lessons: [firstLesson, secondLesson] }]
    };
    const complete = importJob('ready', fullOutline);
    const updated = reconcileCourseImports(state, { sql: complete });

    expect(updated.records.sql).toEqual({ ...record, outline: fullOutline });
    expect(updated.records.sql?.day).toBe(record.day);
    expect(updated.sources).toBe(sources);
    expect(updated.pendingJobIds).toEqual(['another-import']);
    expect(getPendingCourseOutline(updated.records.sql!, complete)).toBeUndefined();
    expect(reconcileCourseImports(updated, { sql: complete })).toBe(updated);
  });

  it('extends a started module when another analysis window from that video is ready', () => {
    const partialOutline = { ...firstOutline, videos: [{ ...firstVideo, durationSec: 600 }] };
    const record: CourseRecord = {
      id: 'sql', outline: partialOutline, pace: { mode: 'daily', minutesPerDay: 12 },
      resume: { lessonId: 'rows', timeSec: 54 },
      day: { dateIso: '2026-12-06', targetSec: 130, assignments: [{ lessonId: 'rows', videoId: 'first', startSec: 0, endSec: 130 }] }
    };
    const state = { ...emptyCourseState(), records: { sql: record }, pendingJobIds: ['sql'] };
    const outline = {
      ...partialOutline,
      modules: [{ id: 'tables', title: 'Work with tables', lessons: [
        firstLesson, { id: 'values', videoId: 'first', startSec: 300, endSec: 600, title: 'Read values' }
      ] }]
    };
    const finished = importJob('ready', outline);
    const updated = reconcileCourseImports(state, { sql: finished });

    expect(getPendingCourseOutline(record, finished)).toBeUndefined();
    expect(updated.records.sql).toEqual({ ...record, outline });
    expect(updated.records.sql?.day).toBe(record.day);
    expect(updated.pendingJobIds).toEqual([]);
  });

  it('keeps a changed lesson boundary from a started source for explicit review', () => {
    const record: CourseRecord = {
      id: 'sql', outline: firstOutline, pace: { mode: 'daily', minutesPerDay: 12 },
      resume: { lessonId: 'rows', timeSec: 190 }
    };
    const state = { ...emptyCourseState(), records: { sql: record }, pendingJobIds: ['sql'] };
    const outline = {
      ...firstOutline,
      modules: [{ id: 'tables', title: 'Work with tables', lessons: [
        { ...firstLesson, endSec: 180 }, { id: 'values', videoId: 'first', startSec: 180, endSec: 300, title: 'Read values' }
      ] }]
    };
    const revised = importJob('ready', outline);

    expect(reconcileCourseImports(state, { sql: revised })).toBe(state);
    expect(getPendingCourseOutline(record, revised)).toBe(outline);
    const accepted = { ...state, records: { sql: { ...record, outline } } };
    expect(reconcileCourseImports(accepted, { sql: revised }).pendingJobIds).toEqual([]);
  });

  it('retains a ready import that offers caption or unavailable-video recovery', () => {
    const current = { ...emptyCourseState(), pendingJobIds: ['sql'] };
    for (const outline of [
      { ...firstOutline, basic: true },
      { ...firstOutline, unavailable: [{ videoId: 'second', title: 'Relationships', reason: 'Private video' }] }
    ]) {
      const jobs = { sql: importJob('ready', outline) };
      const saved = reconcileCourseImports(current, jobs);

      expect(saved.records.sql?.outline).toBe(outline);
      expect(saved.pendingJobIds).toBe(current.pendingJobIds);
      expect(reconcileCourseImports(saved, jobs)).toBe(saved);
    }
  });

  it('keeps imports with no playable lessons available for recovery', () => {
    const current = { ...emptyCourseState(), pendingJobIds: ['sql'] };
    const outline = {
      ...firstOutline, videos: [], modules: [],
      unavailable: [{ videoId: 'first', title: 'Tables', reason: 'Private video' }]
    };

    for (const status of ['paused', 'failed', 'ready'] as const) {
      expect(reconcileCourseImports(current, { sql: importJob(status, outline) })).toBe(current);
    }
  });
});
