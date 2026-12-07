import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { findTimelineLessonAt, type getCourseTimeline, type TimeRange } from '@focusreels/core';
import './VideoTimeline.css';

interface Props {
  timeline: ReturnType<typeof getCourseTimeline>;
  activeLessonId: string;
  positionSec: number;
  stopSec: number;
  played: TimeRange[];
  credited: TimeRange[];
  onSeek: (timeSec: number) => void;
}

const KEY_STEP_SEC = 5;

function timestamp(seconds: number, withHours: boolean): string {
  const total = Math.floor(Math.max(0, Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const secs = String(total % 60).padStart(2, '0');
  if (!withHours) return Math.floor(total / 60) + ':' + secs;
  return hours + ':' + String(minutes).padStart(2, '0') + ':' + secs;
}

function percent(seconds: number, durationSec: number): number {
  return durationSec > 0 ? Math.min(100, Math.max(0, (seconds / durationSec) * 100)) : 0;
}

function pct(value: number): string {
  return String(Math.round(value * 1000) / 1000) + '%';
}

/** Returns sorted copies clipped to the video. The input is never changed. */
function visibleRanges(ranges: readonly TimeRange[], durationSec: number): TimeRange[] {
  return ranges
    .map(({ startSec, endSec }) => ({ startSec: Math.max(0, startSec), endSec: Math.min(durationSec, endSec) }))
    .filter(({ startSec, endSec }) => Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec)
    .sort((a, b) => a.startSec - b.startSec);
}

function Span({ layer, range, durationSec }: { layer: string; range: TimeRange; durationSec: number }) {
  const left = percent(range.startSec, durationSec);
  const width = percent(range.endSec, durationSec) - left;
  return <span className="vt-span" data-layer={layer} style={{ left: pct(left), width: pct(width) }} />;
}

export function VideoTimeline({ timeline, activeLessonId, positionSec, stopSec, played, credited, onSeek }: Props) {
  const { durationSec, lessons } = timeline;
  const slider = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const dragging = useRef<number | null>(null);

  const withHours = durationSec >= 3600;
  const position = Math.min(durationSec, Math.max(0, Number.isFinite(positionSec) ? positionSec : 0));
  const active = lessons.find(({ id }) => id === activeLessonId);
  const current = findTimelineLessonAt(lessons, position, activeLessonId)?.lesson;
  const showStop = Number.isFinite(stopSec) && stopSec > 0 && stopSec < durationSec;

  const boundaries = [...new Set(lessons.flatMap(({ startSec, endSec }) => [startSec, endSec]))]
    .filter((seconds) => seconds > 0 && seconds < durationSec)
    .sort((a, b) => a - b);

  function timeAt(clientX: number): number | null {
    const rect = slider.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || !Number.isFinite(clientX)) return null;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * durationSec;
  }

  function updatePreview(event: PointerEvent) {
    const timeSec = timeAt(event.clientX);
    if (timeSec !== null) setPreview(timeSec);
    return timeSec;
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
    const timeSec = timeAt(event.clientX) ?? preview;
    setPreview(null);
    if (timeSec !== null) onSeek(timeSec);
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
    onSeek(Math.min(durationSec, Math.max(0, target)));
  }

  const previewLesson = preview === null ? undefined : findTimelineLessonAt(lessons, preview, activeLessonId)?.lesson;
  const valueText = [
    timestamp(position, withHours) + ' of ' + timestamp(durationSec, withHours),
    current?.title,
    showStop ? 'stop for today at ' + timestamp(stopSec, withHours) : undefined
  ].filter(Boolean).join(', ');

  return (
    <div className="vt">
      <div className="vt-readout" aria-hidden="true">
        <span>Video</span>
        <span className="vt-now">{timestamp(position, withHours)}</span>
        <span className="vt-sep">/</span>
        <span className="vt-total">{timestamp(durationSec, withHours)}</span>
        {showStop && <span className="vt-stop-note">Stop for today {timestamp(stopSec, withHours)}</span>}
      </div>
      <div
        ref={slider}
        className="vt-slider"
        role="slider"
        tabIndex={0}
        aria-label="Video timeline"
        aria-valuemin={0}
        aria-valuemax={durationSec}
        aria-valuenow={Math.round(position * 100) / 100}
        aria-valuetext={valueText}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={onPointerLeave}
        onKeyDown={onKeyDown}
      >
        <div className="vt-track" data-layer="track" aria-hidden="true">
          {active && <Span layer="active" range={active} durationSec={durationSec} />}
          {visibleRanges(credited, durationSec).map((range) => (
            <Span key={'c' + range.startSec + '-' + range.endSec} layer="credited" range={range} durationSec={durationSec} />
          ))}
          {visibleRanges(played, durationSec).map((range) => (
            <Span key={'p' + range.startSec + '-' + range.endSec} layer="played" range={range} durationSec={durationSec} />
          ))}
          {boundaries.map((seconds) => (
            <span key={seconds} className="vt-boundary" data-layer="boundary" style={{ left: pct(percent(seconds, durationSec)) }} />
          ))}
          {showStop && <span className="vt-stop" data-layer="stop" style={{ left: pct(percent(stopSec, durationSec)) }} />}
          {preview !== null && <span className="vt-ghost" style={{ left: pct(percent(preview, durationSec)) }} />}
          <span className="vt-playhead" data-layer="playhead" style={{ left: pct(percent(position, durationSec)) }} />
        </div>
        {preview !== null && (
          <div
            className="vt-preview"
            data-testid="timeline-preview"
            aria-hidden="true"
            style={{ left: `clamp(min(8rem, 50%), ${pct(percent(preview, durationSec))}, max(50%, calc(100% - 8rem)))` }}
          >
            <span className="vt-preview-time">{timestamp(preview, withHours)}</span>
            {previewLesson && <span className="vt-preview-title">{previewLesson.title}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
