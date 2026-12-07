import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { CourseLesson, TimeRange } from '@focusreels/core';
import { clockTime } from './format.js';
import './VideoTimeline.css';

interface Props {
  lesson: CourseLesson;
  positionSec: number;
  dayStopSec: number;
  played: TimeRange[];
  credited: TimeRange[];
  onSeek: (timeSec: number) => void;
}

const KEY_STEP_SEC = 5;

function percent(seconds: number, durationSec: number): number {
  return durationSec > 0 ? Math.min(100, Math.max(0, (seconds / durationSec) * 100)) : 0;
}

function pct(value: number): string {
  return String(Math.round(value * 1000) / 1000) + '%';
}

/** Returns the coverage within the lesson in elapsed seconds. */
function visibleRanges(ranges: readonly TimeRange[], lesson: TimeRange): TimeRange[] {
  return ranges
    .flatMap(({ startSec, endSec }) => {
      if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) return [];
      const start = Math.max(startSec, lesson.startSec);
      const end = Math.min(endSec, lesson.endSec);
      return end > start ? [{ startSec: start - lesson.startSec, endSec: end - lesson.startSec }] : [];
    })
    .sort((a, b) => a.startSec - b.startSec);
}

function Span({ layer, range, durationSec }: { layer: string; range: TimeRange; durationSec: number }) {
  const left = percent(range.startSec, durationSec);
  const width = percent(range.endSec, durationSec) - left;
  return <span className="vt-span" data-layer={layer} style={{ left: pct(left), width: pct(width) }} />;
}

export function VideoTimeline({ lesson, positionSec, dayStopSec, played, credited, onSeek }: Props) {
  const { startSec, endSec } = lesson;
  const durationSec = endSec - startSec;
  const slider = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const dragging = useRef<number | null>(null);

  const position = Number.isFinite(positionSec) ? Math.min(endSec, Math.max(startSec, positionSec)) - startSec : 0;
  const stopTime = dayStopSec > 0 && dayStopSec >= startSec && dayStopSec <= endSec
    ? clockTime(dayStopSec - startSec) : null;
  const positionTime = clockTime(position);
  const durationTime = clockTime(durationSec);

  function seekElapsed(elapsedSec: number) {
    const target = Math.min(durationSec, Math.max(0, elapsedSec));
    onSeek(target === durationSec ? endSec : startSec + target);
  }

  function elapsedAt(clientX: number): number | null {
    const rect = slider.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || !Number.isFinite(clientX)) return null;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * durationSec;
  }

  function updatePreview(event: PointerEvent) {
    const elapsedSec = elapsedAt(event.clientX);
    if (elapsedSec !== null) setPreview(elapsedSec);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button > 0) return;
    slider.current?.focus({ preventScroll: true });
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // A synthetic or ended pointer cannot be captured. Dragging still works inside the slider.
    }
    dragging.current = event.pointerId;
    updatePreview(event);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (dragging.current === event.pointerId || (dragging.current === null && event.pointerType === 'mouse')) {
      updatePreview(event);
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (dragging.current !== event.pointerId) return;
    dragging.current = null;
    const elapsedSec = elapsedAt(event.clientX) ?? preview;
    setPreview(null);
    if (elapsedSec !== null) seekElapsed(elapsedSec);
  }

  function onPointerCancel() {
    dragging.current = null;
    setPreview(null);
  }

  function onPointerLeave() {
    if (dragging.current === null) setPreview(null);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = {
      ArrowRight: position + KEY_STEP_SEC,
      ArrowUp: position + KEY_STEP_SEC,
      ArrowLeft: position - KEY_STEP_SEC,
      ArrowDown: position - KEY_STEP_SEC,
      Home: 0,
      End: durationSec
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    seekElapsed(target);
  }

  const valueText = [
    positionTime + ' of ' + durationTime,
    lesson.title,
    stopTime && 'stop for today at ' + stopTime
  ].filter(Boolean).join(', ');

  return (
    <div className="vt">
      <div className="vt-readout" aria-hidden="true">
        <span>Lesson</span>
        <span className="vt-now">{positionTime}</span>
        <span className="vt-sep">/</span>
        <span className="vt-total">{durationTime}</span>
        {stopTime && <span className="vt-stop-note">Stop for today {stopTime}</span>}
      </div>
      <div
        ref={slider}
        className="vt-slider"
        role="slider"
        tabIndex={0}
        aria-label="Lesson timeline"
        aria-valuemin={0}
        aria-valuemax={durationSec}
        aria-valuenow={position}
        aria-valuetext={valueText}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={onPointerLeave}
        onKeyDown={onKeyDown}
      >
        <div className="vt-track" data-layer="track" aria-hidden="true">
          {visibleRanges(credited, lesson).map((range) => (
            <Span key={'c' + range.startSec + '-' + range.endSec} layer="credited" range={range} durationSec={durationSec} />
          ))}
          {visibleRanges(played, lesson).map((range) => (
            <Span key={'p' + range.startSec + '-' + range.endSec} layer="played" range={range} durationSec={durationSec} />
          ))}
          {stopTime && <span className="vt-stop" data-layer="stop" style={{ left: pct(percent(dayStopSec - startSec, durationSec)) }} />}
          {preview !== null && <span className="vt-ghost" style={{ left: pct(percent(preview, durationSec)) }} />}
          <span className="vt-playhead" data-layer="playhead" style={{ left: pct(percent(position, durationSec)) }} />
        </div>
        {preview !== null && (
          <div
            className="vt-preview"
            data-testid="timeline-preview"
            aria-hidden="true"
            style={{ left: `clamp(min(2rem, 50%), ${pct(percent(preview, durationSec))}, max(50%, calc(100% - 2rem)))` }}
          >
            {clockTime(preview)}
          </div>
        )}
      </div>
    </div>
  );
}
