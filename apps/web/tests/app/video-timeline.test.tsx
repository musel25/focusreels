import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { CourseLesson, TimeRange } from '@focusreels/core';
import { createMockPlayerAdapter } from '@focusreels/ui';
import { CoursePlayer } from '../../src/courses/CoursePlayer.js';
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

const joins = lesson('joins', 'Joins', 100, 300);

interface Overrides {
  lesson?: CourseLesson;
  positionSec?: number;
  dayStopSec?: number;
  played?: TimeRange[];
  credited?: TimeRange[];
  onSeek?: (timeSec: number) => void;
}

function renderTimeline(overrides: Overrides = {}) {
  const { lesson = joins, dayStopSec = 0, ...rest } = overrides;
  const onSeek = rest.onSeek ?? vi.fn();
  const view = render(
    <VideoTimeline
      lesson={lesson}
      positionSec={125}
      dayStopSec={dayStopSec}
      played={[]}
      credited={[]}
      {...rest}
      onSeek={onSeek}
    />
  );
  const slider = screen.getByRole('slider');
  mockSliderBounds(slider);
  return { ...view, slider, onSeek };
}

function mockSliderBounds(slider: HTMLElement) {
  vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
    left: 100, right: 500, width: 400, top: 0, bottom: 44, height: 44, x: 100, y: 0, toJSON: () => ({})
  });
}

const layer = (container: HTMLElement, name: string) => [...container.querySelectorAll<HTMLElement>(`[data-layer="${name}"]`)];

describe('VideoTimeline', () => {
  it('shows time elapsed in the lesson and the lesson duration', () => {
    const { unmount } = renderTimeline();
    expect(screen.getByText('0:25')).toBeInTheDocument();
    expect(screen.getByText('3:20')).toBeInTheDocument();
    unmount();

    const long = lesson('long', 'Long lesson', 500, 7_825);
    renderTimeline({ lesson: long, positionSec: 4_225 });
    expect(screen.getByText('1:02:05')).toBeInTheDocument();
    expect(screen.getByText('2:02:05')).toBeInTheDocument();
  });

  it('is one slider with accessible value text', () => {
    const { slider } = renderTimeline();
    expect(screen.getAllByRole('slider')).toHaveLength(1);
    expect(slider).toHaveAttribute('aria-valuemin', '0');
    expect(slider).toHaveAccessibleName('Lesson timeline');
    expect(slider).toHaveAttribute('aria-valuemax', '200');
    expect(slider).toHaveAttribute('aria-valuenow', '25');
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('0:25 of 3:20'));
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('Joins'));
    expect(slider).toHaveAttribute('tabindex', '0');
  });

  it('clips played and credited coverage to the active lesson', () => {
    const { container } = renderTimeline({
      played: [{ startSec: 0, endSec: 200 }],
      credited: [{ startSec: 250, endSec: 340 }]
    });
    const [played] = layer(container, 'played');
    const [credited] = layer(container, 'credited');
    expect(played).toHaveStyle({ left: '0%', width: '50%' });
    expect(credited).toHaveStyle({ left: '75%', width: '25%' });
    const [playhead] = layer(container, 'playhead');
    expect(playhead).toHaveStyle({ left: '12.5%' });
  });

  it('ignores invalid coverage and never changes the coverage it receives', () => {
    const played = [{ startSec: 380, endSec: 900 }, { startSec: 220, endSec: 240 }, { startSec: 120, endSec: 120 }];
    const credited = [{ startSec: Number.NaN, endSec: 130 }, { startSec: 280, endSec: Number.POSITIVE_INFINITY }];
    const before = JSON.stringify({ played, credited });
    const { container } = renderTimeline({ played, credited });
    expect(JSON.stringify({ played, credited })).toBe(before);
    expect(layer(container, 'credited')).toHaveLength(0);
    expect(layer(container, 'played')).toHaveLength(1);
    expect(layer(container, 'played')[0]).toHaveStyle({ left: '60%', width: '10%' });
  });

  it.each([{ positionSec: 60, elapsedSec: '0' }, { positionSec: 380, elapsedSec: '200' }])(
    'clamps a reported playback position of $positionSec to the lesson',
    ({ positionSec, elapsedSec }) => {
      const { slider } = renderTimeline({ positionSec });
      expect(slider).toHaveAttribute('aria-valuenow', elapsedSec);
    }
  );

  it.each([
    { dayStopSec: 200, elapsed: '1:40', left: '50%' },
    { dayStopSec: 300, elapsed: '3:20', left: '100%' }
  ])('marks an actual day stop at $dayStopSec', ({ dayStopSec, elapsed, left }) => {
    const { container, slider } = renderTimeline({ dayStopSec });
    expect(layer(container, 'stop')[0]).toHaveStyle({ left });
    expect(screen.getByText('Stop for today ' + elapsed)).toBeInTheDocument();
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('stop for today at ' + elapsed));
  });

  it.each([0, 99, 301, Number.NaN])('omits the day stop marker for %s', (dayStopSec) => {
    const { container } = renderTimeline({ dayStopSec });
    expect(layer(container, 'stop')).toHaveLength(0);
  });

  it('previews elapsed lesson time on hover and clears on leave', () => {
    const { slider, onSeek } = renderTimeline();
    fireEvent.pointerMove(slider, { clientX: 300, pointerType: 'mouse' });
    const preview = screen.getByTestId('timeline-preview');
    expect(preview).toHaveTextContent('1:40');
    fireEvent.pointerMove(slider, { clientX: 440, pointerType: 'mouse' });
    expect(screen.getByTestId('timeline-preview')).toHaveTextContent('2:50');
    fireEvent.pointerLeave(slider, { pointerType: 'mouse' });
    expect(screen.queryByTestId('timeline-preview')).not.toBeInTheDocument();
    expect(onSeek).not.toHaveBeenCalled();
  });

  it('commits the source time once when the pointer is released', () => {
    const { slider, onSeek } = renderTimeline();
    fireEvent.pointerDown(slider, { clientX: 200, pointerId: 1, pointerType: 'mouse', button: 0 });
    expect(onSeek).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider, { clientX: 200, pointerId: 1, pointerType: 'mouse', button: 0 });
    expect(onSeek).toHaveBeenCalledTimes(1);
    expect(onSeek).toHaveBeenCalledWith(150);
    expect(screen.queryByTestId('timeline-preview')).not.toBeInTheDocument();
  });

  it('previews while dragging and commits only the release position', () => {
    const { slider, onSeek } = renderTimeline();
    fireEvent.pointerDown(slider, { clientX: 150, pointerId: 1, pointerType: 'touch' });
    fireEvent.pointerMove(slider, { clientX: 260, pointerId: 1, pointerType: 'touch' });
    expect(screen.getByTestId('timeline-preview')).toHaveTextContent('1:20');
    fireEvent.pointerMove(slider, { clientX: 340, pointerId: 1, pointerType: 'touch' });
    expect(onSeek).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider, { clientX: 340, pointerId: 1, pointerType: 'touch' });
    expect(onSeek).toHaveBeenCalledOnce();
    expect(onSeek).toHaveBeenCalledWith(220);
  });

  it('clamps pointer positions to lesson limits and ignores a cancelled drag', () => {
    const { slider, onSeek } = renderTimeline();
    fireEvent.pointerDown(slider, { clientX: 20, pointerId: 1 });
    fireEvent.pointerUp(slider, { clientX: 9_000, pointerId: 1 });
    expect(onSeek).toHaveBeenLastCalledWith(300);
    fireEvent.pointerDown(slider, { clientX: 20, pointerId: 2 });
    fireEvent.pointerUp(slider, { clientX: 20, pointerId: 2 });
    expect(onSeek).toHaveBeenLastCalledWith(100);
    fireEvent.pointerDown(slider, { clientX: 20, pointerId: 3 });
    fireEvent.pointerCancel(slider, { pointerId: 3 });
    fireEvent.pointerUp(slider, { clientX: 20, pointerId: 3 });
    expect(onSeek).toHaveBeenCalledTimes(2);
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
    expect(onSeek).toHaveBeenLastCalledWith(100);
    await user.keyboard('{End}');
    expect(onSeek).toHaveBeenLastCalledWith(300);
  });

  it('clamps keyboard seeks to the lesson', async () => {
    const user = userEvent.setup();
    const { slider, onSeek } = renderTimeline({ positionSec: 102 });
    slider.focus();
    await user.keyboard('{ArrowLeft}');
    expect(onSeek).toHaveBeenLastCalledWith(100);
  });

  it('keeps focus on the slider across seeks and position updates', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [positionSec, setPositionSec] = useState(125);
      return (
        <VideoTimeline lesson={joins} dayStopSec={0} positionSec={positionSec}
          played={[]} credited={[]} onSeek={setPositionSec} />
      );
    }
    render(<Harness />);
    const slider = screen.getByRole('slider');
    await user.tab();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(slider).toHaveFocus();
    expect(slider).toHaveAttribute('aria-valuenow', '35');
    expect(screen.getByText('0:35')).toBeInTheDocument();

    mockSliderBounds(slider);
    fireEvent.pointerDown(slider, { clientX: 200, pointerId: 1 });
    fireEvent.pointerUp(slider, { clientX: 200, pointerId: 1 });
    expect(slider).toHaveFocus();
    expect(slider).toHaveAttribute('aria-valuenow', '50');
  });

  it('does not load network thumbnails', () => {
    const { container } = renderTimeline();
    expect(container.querySelectorAll('img, video, iframe, link, [style*="url("]')).toHaveLength(0);
  });
});

describe('CoursePlayer scrubbing', () => {
  it.each([false, true])('seeks without playback credit when autoplay is %s', async (autoplay) => {
    const adapter = createMockPlayerAdapter(400);
    const createPlayer = () => adapter;
    const onCheckpoint = vi.fn();
    const onSeek = vi.fn();

    function Harness() {
      const [session, setSession] = useState({ startSec: 125, sequence: 1, autoplay });
      return (
        <CoursePlayer {...session} lesson={joins} stopSec={300} dayStopSec={0}
          played={[]} credited={[]} markControl={null} createPlayer={createPlayer} onCheckpoint={onCheckpoint}
          onSeek={(timeSec, wasPlaying) => {
            onSeek(timeSec, wasPlaying);
            setSession({ startSec: timeSec, sequence: session.sequence + 1, autoplay: wasPlaying });
          }} />
      );
    }

    const clock = vi.spyOn(performance, 'now').mockReturnValue(5_000);
    try {
      render(<Harness />);
      await waitFor(() => expect(screen.getByRole('button', { name: autoplay ? 'Pause lesson' : 'Play lesson' })).toBeEnabled());
      const slider = screen.getByRole('slider');
      mockSliderBounds(slider);
      fireEvent.pointerDown(slider, { clientX: 151, pointerId: 1 });
      expect(adapter.getCurrentTime()).toBe(125);
      clock.mockReturnValue(5_250);
      await act(async () => {
        fireEvent.pointerUp(slider, { clientX: 151, pointerId: 1 });
      });
      expect(onSeek).toHaveBeenCalledWith(125.5, autoplay);
      expect(adapter.getCurrentTime()).toBe(125.5);
      expect(adapter.getSnapshot().isPlaying).toBe(autoplay);
      expect(onCheckpoint.mock.calls.flatMap(([, , , ranges]) => ranges)).toEqual([]);
      expect(slider).toHaveFocus();
    } finally {
      clock.mockRestore();
    }
  });
});
