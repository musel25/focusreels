import { useEffect, useRef, useState } from 'react';
import {
  getCoursePlaybackRange,
  type CourseLesson,
  type PlayerAdapter,
  type TimeRange
} from '@focusreels/core';
import { BTN_PRIMARY, FIELD } from '@focusreels/ui';
import { clockTime } from './format.js';

interface Props {
  lesson: CourseLesson;
  startSec: number;
  stopSec: number;
  sequence: number;
  createPlayer: (node: HTMLElement, onError: () => void) => PlayerAdapter;
  onCheckpoint: (lesson: CourseLesson, timeSec: number, ranges: TimeRange[]) => void;
}

interface Sample {
  timeSec: number;
  wallMs: number;
  isPlaying: boolean;
  rate: number;
}

export function CoursePlayer({ lesson, startSec, stopSec, sequence, createPlayer, onCheckpoint }: Props) {
  const mount = useRef<HTMLDivElement>(null);
  const player = useRef<PlayerAdapter | null>(null);
  const flushCheckpoint = useRef<(() => void) | null>(null);
  const checkpoint = useRef(onCheckpoint);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [position, setPosition] = useState(startSec);
  const [rate, setRate] = useState(1);

  useEffect(() => {
    checkpoint.current = onCheckpoint;
  }, [onCheckpoint]);

  useEffect(() => {
    if (!mount.current) return;
    const adapter = createPlayer(mount.current, () => setFailed(true));
    player.current = adapter;
    return () => {
      flushCheckpoint.current?.();
      adapter.destroy();
      player.current = null;
    };
  }, [createPlayer]);

  useEffect(() => {
    const activePlayer = player.current;
    if (!activePlayer) return;
    const adapter: PlayerAdapter = activePlayer;
    let disposed = false;
    let loaded = false;
    let previous: Sample | null = null;
    let ranges: TimeRange[] = [];
    let lastSavedAt = 0;
    let lastSavedTime = startSec;
    let lastTime = startSec;
    let stopped = false;

    function save() {
      if (lastSavedTime === lastTime && ranges.length === 0) return;
      checkpoint.current(lesson, lastTime, ranges);
      lastSavedAt = performance.now();
      lastSavedTime = lastTime;
      ranges = [];
    }

    function saveLivePosition() {
      if (loaded && player.current === adapter) {
        const observed = adapter.getCurrentTime();
        if (Number.isFinite(observed) && observed >= lesson.startSec - 1) {
          lastTime = Math.min(stopSec, Math.max(lesson.startSec, observed));
        }
      }
      save();
    }
    flushCheckpoint.current = saveLivePosition;

    setReady(false);
    setFailed(false);
    setPlaying(false);
    setPosition(startSec);
    const remove = adapter.onStateChange((snapshot) => {
      if (!loaded || disposed || !snapshot.isReady) return;
      if (stopped && snapshot.currentTimeSec >= stopSec) {
        if (snapshot.isPlaying) adapter.pause();
        return;
      }
      if (stopped) {
        stopped = false;
        previous = null;
      }
      const sample = {
        timeSec: snapshot.currentTimeSec,
        wallMs: performance.now(),
        isPlaying: snapshot.isPlaying,
        rate: snapshot.playbackRate
      };
      const range = getCoursePlaybackRange(previous, sample, lesson);
      if (range && range.startSec < stopSec) ranges.push({ ...range, endSec: Math.min(range.endSec, stopSec) });
      previous = sample;
      lastTime = Math.min(stopSec, Math.max(lesson.startSec, sample.timeSec));
      setPosition(lastTime);
      setPlaying(sample.isPlaying);
      if (sample.timeSec >= stopSec) {
        stopped = true;
        save();
        adapter.pause();
        setPlaying(false);
      } else if (!sample.isPlaying || sample.wallMs - lastSavedAt >= 1500) {
        save();
      }
    });

    adapter.pause();
    void adapter.loadVideo(lesson.videoId, startSec).then(() => {
      if (disposed) return;
      loaded = true;
      adapter.pause();
      setReady(true);
    }).catch(() => {
      if (!disposed) setFailed(true);
    });
    window.addEventListener('pagehide', saveLivePosition);
    return () => {
      disposed = true;
      remove();
      window.removeEventListener('pagehide', saveLivePosition);
      saveLivePosition();
      if (flushCheckpoint.current === saveLivePosition) flushCheckpoint.current = null;
    };
  }, [lesson, startSec, stopSec, sequence, createPlayer]);

  const atBoundary = position >= stopSec;
  return (
    <div className="min-w-0 space-y-3">
      <div ref={mount} className="aspect-video min-h-[200px] w-full overflow-hidden rounded-xl bg-sunken" />
      {failed ? (
        <p role="status" className="text-sm text-tone-alert">This video cannot play here. Open it on YouTube.</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={!ready || failed || atBoundary}
          onClick={() => playing ? player.current?.pause() : player.current?.play()}
        >
          {playing ? 'Pause lesson' : 'Play lesson'}
        </button>
        <span className="text-sm tabular-nums text-fg-2">
          {clockTime(position - lesson.startSec)} / {clockTime(lesson.endSec - lesson.startSec)}
        </span>
        <label className="flex items-center gap-2 text-sm text-fg-2">
          Speed
          <select
            className={FIELD + ' w-auto'}
            value={rate}
            onChange={(event) => {
              const value = Number(event.currentTarget.value);
              setRate(value);
              player.current?.setPlaybackRate(value);
            }}
          >
            {[0.75, 1, 1.25, 1.5, 2].map((value) => <option key={value} value={value}>{value}×</option>)}
          </select>
        </label>
      </div>
    </div>
  );
}
