import { describe, expect, it } from 'vitest';
import { findCourseLessonAt, getCourseTimeline } from '../../src/index.js';
import type { CourseLesson, CourseOutline } from '../../src/index.js';

const source = { videoId: 'source', title: 'Full video', url: 'https://example.test/s', durationSec: 600, thumbnailUrl: '' };

function lesson(id: string, startSec: number, endSec: number, extra: Partial<CourseLesson> = {}): CourseLesson {
  return { id, title: id, startSec, endSec, videoId: 'source', ...extra };
}

function outline(lessons: CourseLesson[], durationSec = source.durationSec): CourseOutline {
  const half = Math.ceil(lessons.length / 2);
  return {
    title: 'Course title',
    videos: [{ ...source, durationSec }],
    modules: [
      { id: 'one', title: 'One', lessons: lessons.slice(0, half) },
      { id: 'two', title: 'Two', lessons: lessons.slice(half) }
    ],
    unavailable: [],
    duplicateCount: 0,
    basic: false
  };
}

const gapped = outline([lesson('a', 0, 100), lesson('b', 100, 200), lesson('c', 300, 400)]);

describe('findCourseLessonAt', () => {
  it('keeps the exact time inside a lesson', () => {
    expect(findCourseLessonAt(gapped, 'source', 150.5)).toEqual({ lesson: lesson('b', 100, 200), timeSec: 150.5 });
  });

  it('uses half-open ranges so a shared boundary belongs to the next lesson', () => {
    expect(findCourseLessonAt(gapped, 'source', 100)?.lesson.id).toBe('b');
    expect(findCourseLessonAt(gapped, 'source', 99.99)?.lesson.id).toBe('a');
  });

  it('snaps a gap to the next lesson start', () => {
    expect(findCourseLessonAt(gapped, 'source', 250)).toEqual({ lesson: lesson('c', 300, 400), timeSec: 300 });
    expect(findCourseLessonAt(gapped, 'source', 200)).toEqual({ lesson: lesson('c', 300, 400), timeSec: 300 });
  });

  it('snaps a time before the first lesson to the first start', () => {
    const late = outline([lesson('a', 30, 100)]);
    expect(findCourseLessonAt(late, 'source', 5)).toEqual({ lesson: lesson('a', 30, 100), timeSec: 30 });
    expect(findCourseLessonAt(late, 'source', -4)?.timeSec).toBe(30);
  });

  it('clamps a time at or after the last end to just before it so the lesson can resume', () => {
    for (const timeSec of [400, 999]) {
      const hit = findCourseLessonAt(gapped, 'source', timeSec);
      expect(hit?.lesson.id).toBe('c');
      expect(hit!.timeSec).toBeLessThan(400);
      expect(hit!.timeSec).toBeGreaterThan(399);
      expect(hit!.timeSec).toBeGreaterThanOrEqual(hit!.lesson.startSec);
    }
  });

  it('keeps a very short last lesson resumable', () => {
    const hit = findCourseLessonAt(outline([lesson('tiny', 10, 10.1)]), 'source', 50);
    expect(hit!.timeSec).toBeGreaterThanOrEqual(10);
    expect(hit!.timeSec).toBeLessThan(10.1);
  });

  describe('overlapping lessons', () => {
    const overlap = outline([
      lesson('extra', 0, 200, { optional: true }),
      lesson('first', 50, 150),
      lesson('second', 100, 250)
    ]);

    it('prefers the active lesson only when it contains the time', () => {
      expect(findCourseLessonAt(overlap, 'source', 120, 'second')?.lesson.id).toBe('second');
      expect(findCourseLessonAt(overlap, 'source', 70, 'second')?.lesson.id).toBe('first');
      expect(findCourseLessonAt(overlap, 'source', 120, 'missing')?.lesson.id).toBe('first');
    });

    it('prefers a required lesson over an optional one', () => {
      expect(findCourseLessonAt(overlap, 'source', 20)?.lesson.id).toBe('extra');
      expect(findCourseLessonAt(overlap, 'source', 60)?.lesson.id).toBe('first');
    });

    it('prefers the active lesson even when it is optional', () => {
      expect(findCourseLessonAt(overlap, 'source', 60, 'extra')?.lesson.id).toBe('extra');
    });
  });

  it('ignores lessons from other videos and returns null when the video has none', () => {
    const mixed = outline([lesson('a', 0, 100), lesson('other', 0, 600, { videoId: 'other' })]);
    expect(findCourseLessonAt(mixed, 'source', 50)?.lesson.id).toBe('a');
    expect(findCourseLessonAt(mixed, 'missing', 50)).toBeNull();
  });

  it('treats a non-finite time as the start of the video', () => {
    expect(findCourseLessonAt(gapped, 'source', Number.NaN)).toEqual({ lesson: lesson('a', 0, 100), timeSec: 0 });
  });
});

describe('getCourseTimeline', () => {
  it('returns the video title, duration and its lessons in time order without changing the outline', () => {
    const unordered = outline([lesson('late', 300, 400), lesson('early', 0, 100), lesson('other', 0, 50, { videoId: 'x' })]);
    const before = JSON.stringify(unordered);
    const timeline = getCourseTimeline(unordered, 'source');
    expect(timeline).toMatchObject({ title: 'Full video', durationSec: 600 });
    expect(timeline.lessons.map(({ id }) => id)).toEqual(['early', 'late']);
    expect(JSON.stringify(unordered)).toBe(before);
  });

  it('falls back to the last lesson end when the duration is unknown', () => {
    const unknown = outline([lesson('a', 0, 100), lesson('b', 100, 340)], 0);
    expect(getCourseTimeline(unknown, 'source').durationSec).toBe(340);
  });

  it('falls back to the course title when the video is not listed', () => {
    const timeline = getCourseTimeline({ ...gapped, videos: [] }, 'source');
    expect(timeline.title).toBe('Course title');
    expect(timeline.durationSec).toBe(400);
  });

  it('returns an empty timeline for an unknown video', () => {
    expect(getCourseTimeline(gapped, 'missing')).toEqual({ title: 'Course title', durationSec: 0, lessons: [] });
  });
});
