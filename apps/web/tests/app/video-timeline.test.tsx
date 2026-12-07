import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { getCourseTimeline, type CourseLesson, type CourseOutline, type TimeRange } from '@focusreels/core';
import { VideoTimeline } from '../../src/courses/VideoTimeline.js';

// jsdom has no PointerEvent. This keeps clientX, pointerId and pointerType on test events.
if (typeof window.PointerEvent === 'undefined') {
  class TestPointerEvent extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? 'mouse';
    }
  }
  Object.defineProperty(window, 'PointerEvent', { value: TestPointerEvent, configurable: true });
}

function lesson(id: string, title: string, startSec: number, endSec: number): CourseLesson {
  return { id, title, startSec, endSec, videoId: 'source' };
}

function timelineFor(durationSec: number, lessons: CourseLesson[]) {
  const outline: CourseOutline = {
    title: 'Course',
    videos: [{ videoId: 'source', title: 'Full video', url: '', durationSec, thumbnailUrl: '' }],
    modules: [{ id: 'm', title: 'M', lessons }],
    unavailable: [],
    duplicateCount: 0,
    basic: false
  };
  return getCourseTimeline(outline, 'source');
}

const lessons = [
  lesson('intro', 'Intro', 0, 100),
  lesson('joins', 'Joins', 100, 300),
  lesson('wrap', 'Wrap up', 300, 400)
];
const timeline = timelineFor(400, lessons);

interface Overrides {
  timeline?: ReturnType<typeof timelineFor>;
  activeLessonId?: string;
  positionSec?: number;
  stopSec?: number;
  played?: TimeRange[];
  credited?: TimeRange[];
  onSeek?: (timeSec: number) => void;
}

function renderTimeline(overrides: Overrides = {}) {
  const onSeek = overrides.onSeek ?? vi.fn();
  const view = render(
    <VideoTimeline
      timeline={timeline}
      activeLessonId="joins"
      positionSec={125}
      stopSec={0}
      played={[]}
      credited={[]}
      {...overrides}
      onSeek={onSeek}
    />
  );
  const slider = screen.getByRole('slider');
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
    left: 100, right: 500, width: 400, top: 0, bottom: 44, height: 44, x: 100, y: 0, toJSON: () => ({})
  });
  const track = slider.querySelector('[data-layer="track"]');
  if (track) vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
    left: 100, right: 500, width: 400, top: 18, bottom: 26, height: 8, x: 100, y: 18, toJSON: () => ({})
  });
  return { ...view, slider, onSeek };
}

const layer = (container: HTMLElement, name: string) => [...container.querySelectorAll<HTMLElement>(`[data-layer="${name}"]`)];

describe('VideoTimeline', () => {
  it('shows the absolute position and duration, with hours only when needed', () => {
    const { unmount } = renderTimeline();
    expect(screen.getByText('2:05')).toBeInTheDocument();
    expect(screen.getByText('6:40')).toBeInTheDocument();
    unmount();

    const long = timelineFor(7_325, [lesson('only', 'Only', 0, 7_325)]);
    renderTimeline({ timeline: long, activeLessonId: 'only', positionSec: 3_725 });
    expect(screen.getByText('1:02:05')).toBeInTheDocument();
    expect(screen.getByText('2:02:05')).toBeInTheDocument();
  });

  it('is one slider with accessible value text', () => {
    const { slider } = renderTimeline();
    expect(screen.getAllByRole('slider')).toHaveLength(1);
    expect(slider).toHaveAttribute('aria-valuemin', '0');
    expect(slider).toHaveAttribute('aria-valuemax', '400');
    expect(slider).toHaveAttribute('aria-valuenow', '125');
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('2:05'));
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('Joins'));
    expect(slider).toHaveAttribute('tabindex', '0');
  });

  it('draws played and credited coverage apart from the playhead', () => {
    const { container } = renderTimeline({
      played: [{ startSec: 0, endSec: 200 }],
      credited: [{ startSec: 40, endSec: 120 }]
    });
    const [played] = layer(container, 'played');
    const [credited] = layer(container, 'credited');
    expect(played).toHaveStyle({ left: '0%', width: '50%' });
    expect(credited).toHaveStyle({ left: '10%', width: '20%' });
    const [playhead] = layer(container, 'playhead');
    expect(playhead).toHaveStyle({ left: '31.25%' });
    expect(playhead).not.toBe(played);
  });

  it('ignores invalid coverage and never changes the coverage it receives', () => {
    const played = [{ startSec: 380, endSec: 900 }, { startSec: -20, endSec: 20 }, { startSec: 50, endSec: 50 }];
    const credited = [{ startSec: Number.NaN, endSec: 10 }];
    const before = JSON.stringify({ played, credited });
    const { container } = renderTimeline({ played, credited });
    expect(JSON.stringify({ played, credited })).toBe(before);
    expect(layer(container, 'credited')).toHaveLength(0);
    expect(layer(container, 'played').map((node) => node.style.left + '/' + node.style.width)).toEqual(['0%/5%', '95%/5%']);
  });

  it('marks the active lesson band and quiet lesson boundaries', () => {
    const { container } = renderTimeline();
    expect(layer(container, 'active')[0]).toHaveStyle({ left: '25%', width: '50%' });
    expect(layer(container, 'boundary').map((node) => node.style.left)).toEqual(['25%', '75%']);
  });

  it('shows the day stop marker only when it is inside the video', () => {
    const { container, unmount } = renderTimeline({ stopSec: 200 });
    expect(layer(container, 'stop')[0]).toHaveStyle({ left: '50%' });
    expect(screen.getByText(/stop for today.*3:20/i)).toBeInTheDocument();
    unmount();
    for (const stopSec of [0, 400, 900, Number.NaN]) {
      const view = renderTimeline({ stopSec });
      expect(layer(view.container, 'stop')).toHaveLength(0);
      view.unmount();
    }
  });

  it('previews the absolute time and lesson title on hover and clears on leave', () => {
    const { slider, onSeek } = renderTimeline();
    fireEvent.pointerMove(slider, { clientX: 300, pointerType: 'mouse' });
    const preview = screen.getByTestId('timeline-preview');
    expect(preview).toHaveTextContent('3:20');
    expect(preview).toHaveTextContent('Joins');
    fireEvent.pointerMove(slider, { clientX: 440, pointerType: 'mouse' });
    expect(screen.getByTestId('timeline-preview')).toHaveTextContent('Wrap up');
    fireEvent.pointerLeave(slider, { pointerType: 'mouse' });
    expect(screen.queryByTestId('timeline-preview')).not.toBeInTheDocument();
    expect(onSeek).not.toHaveBeenCalled();
  });

  it('previews the lesson a gap will snap to', () => {
    const gappy = timelineFor(400, [lesson('a', 'First', 0, 100), lesson('b', 'After gap', 300, 400)]);
    const { slider } = renderTimeline({ timeline: gappy, activeLessonId: 'a' });
    fireEvent.pointerMove(slider, { clientX: 300, pointerType: 'mouse' });
    expect(screen.getByTestId('timeline-preview')).toHaveTextContent('After gap');
  });

  it('seeks on click only once, when the pointer is released', () => {
    const { slider, onSeek } = renderTimeline();
    fireEvent.pointerDown(slider, { clientX: 200, pointerId: 1, pointerType: 'mouse', button: 0 });
    expect(onSeek).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider, { clientX: 200, pointerId: 1, pointerType: 'mouse', button: 0 });
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(100);
    expect(screen.queryByTestId('timeline-preview')).not.toBeInTheDocument();
  });

  it('previews while dragging and commits only the release position', () => {
    const { slider, onSeek } = renderTimeline();
    fireEvent.pointerDown(slider, { clientX: 150, pointerId: 1, pointerType: 'touch' });
    fireEvent.pointerMove(slider, { clientX: 260, pointerId: 1, pointerType: 'touch' });
    expect(screen.getByTestId('timeline-preview')).toHaveTextContent('2:40');
    fireEvent.pointerMove(slider, { clientX: 340, pointerId: 1, pointerType: 'touch' });
    expect(onSeek).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider, { clientX: 340, pointerId: 1, pointerType: 'touch' });
    expect(onSeek).toHaveBeenCalledOnce();
    expect(onSeek).toHaveBeenCalledWith(240);
  });

  it('clamps pointer positions to the video and ignores a cancelled drag', () => {
    const { slider, onSeek } = renderTimeline();
    fireEvent.pointerDown(slider, { clientX: 20, pointerId: 1 });
    fireEvent.pointerUp(slider, { clientX: 9_000, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(400);
    fireEvent.pointerDown(slider, { clientX: 20, pointerId: 2 });
    fireEvent.pointerCancel(slider, { pointerId: 2 });
    fireEvent.pointerUp(slider, { clientX: 20, pointerId: 2 });
    expect(onSeek).toHaveBeenCalledTimes(1);
  });

  it('moves with the keyboard by 5 seconds and jumps with Home and End', async () => {
    const user = userEvent.setup();
    const { slider, onSeek } = renderTimeline();
    await user.tab();
    expect(slider).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(onSeek).toHaveBeenLastCalledWith(130);
    await user.keyboard('{ArrowLeft}');
    expect(onSeek).toHaveBeenLastCalledWith(120);
    await user.keyboard('{Home}');
    expect(onSeek).toHaveBeenLastCalledWith(0);
    await user.keyboard('{End}');
    expect(onSeek).toHaveBeenLastCalledWith(400);
  });

  it('clamps keyboard seeks to the video', async () => {
    const user = userEvent.setup();
    const { slider, onSeek } = renderTimeline({ positionSec: 2 });
    slider.focus();
    await user.keyboard('{ArrowLeft}');
    expect(onSeek).toHaveBeenLastCalledWith(0);
  });

  it('keeps focus on the slider across seeks and position updates', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [positionSec, setPositionSec] = useState(125);
      return (
        <VideoTimeline timeline={timeline} activeLessonId="joins" positionSec={positionSec}
          stopSec={0} played={[]} credited={[]} onSeek={setPositionSec} />
      );
    }
    render(<Harness />);
    const slider = screen.getByRole('slider');
    await user.tab();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(slider).toHaveFocus();
    expect(slider).toHaveAttribute('aria-valuenow', '135');
    expect(within(document.body).getByText('2:15')).toBeInTheDocument();

    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 100, right: 500, width: 400, top: 0, bottom: 44, height: 44, x: 100, y: 0, toJSON: () => ({})
    });
    fireEvent.pointerDown(slider, { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(slider, { clientX: 200, pointerId: 1 });
    expect(slider).toHaveFocus();
    expect(slider).toHaveAttribute('aria-valuenow', '100');
  });

  it('does not load network thumbnails', () => {
    const { container } = renderTimeline();
    expect(container.querySelectorAll('img, video, iframe, link, [style*="url("]')).toHaveLength(0);
  });
});
