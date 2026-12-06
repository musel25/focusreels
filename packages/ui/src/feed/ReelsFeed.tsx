import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent as ReactTouchEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { Bookmark, Check, ChevronUp, Pause, Play, SkipForward, Volume2, VolumeX, Zap } from 'lucide-react';
import {
  formatTimestamp,
  getPlaybackRateForReel,
  type FillerPanelSettings,
  type PlayerAdapter,
  type PlayerStateSnapshot,
  type RelevanceTag,
  type ReelEndBehavior,
  type ReelSegment,
  type WatchMode
} from '@focusreels/core';
import { FillerVideoPanel } from './FillerVideoPanel.js';
import { YouTubeIFramePlayerAdapter } from './youtube-iframe-adapter.js';

/** A reel counts as ended this many seconds before its end time. */
const END_TOLERANCE_SEC = 0.15;
/** Snapshots this far outside a reel are ignored while a seek is pending. */
const SEEK_SETTLE_TOLERANCE_SEC = 0.5;
/** Seeking back this far re-arms the completion callback for the reel. */
const REWIND_RESET_SEC = 1;
const WHEEL_THRESHOLD_PX = 30;
const WHEEL_DEBOUNCE_MS = 450;
const SWIPE_THRESHOLD_PX = 50;
const HOLD_RATE = 2;
const RAIL_BEFORE = 2;
const RAIL_AFTER = 3;

const INITIAL_SNAPSHOT: PlayerStateSnapshot = {
  isReady: false,
  isPlaying: false,
  currentTimeSec: 0,
  durationSec: 0,
  playbackRate: 1,
  isMuted: false
};

const WATCH_MODE_OPTIONS: ReadonlyArray<{ value: WatchMode; label: string }> = [
  { value: 'full', label: 'Full' },
  { value: 'smart-speed', label: 'Smart Speed' },
  { value: 'essential', label: 'Essential' }
];

const END_BEHAVIOR_OPTIONS: ReadonlyArray<{ value: ReelEndBehavior; label: string }> = [
  { value: 'auto-advance', label: 'Auto-advance' },
  { value: 'loop', label: 'Loop reel' },
  { value: 'pause', label: 'Pause at end' }
];

const RELEVANCE_BADGES: Record<RelevanceTag, { label: string; className: string }> = {
  core: { label: 'Core', className: 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/40' },
  example: { label: 'Example', className: 'bg-sky-500/15 text-sky-300 ring-sky-400/40' },
  filler: { label: 'Filler', className: 'bg-amber-500/15 text-amber-300 ring-amber-400/40' }
};

const CONTROL_BASE =
  'inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-40';
const CONTROL_IDLE = 'bg-white/5 text-slate-200 hover:bg-white/10';
const CONTROL_ACTIVE = 'bg-emerald-500/20 text-emerald-200 ring-1 ring-inset ring-emerald-400/50';
const SELECT_CLASS =
  'min-h-11 rounded-xl border border-white/10 bg-slate-900 px-3 text-sm text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400';

function defaultCreatePlayer(container: HTMLElement): PlayerAdapter {
  return new YouTubeIFramePlayerAdapter(container);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isWithinReel(timeSec: number, reel: ReelSegment): boolean {
  return timeSec >= reel.startSec - SEEK_SETTLE_TOLERANCE_SEC && timeSec < reel.endSec - END_TOLERANCE_SEC;
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

function isControlTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return isTextEntryTarget(target) || ['BUTTON', 'A'].includes(target.tagName);
}

export interface ReelsFeedProps {
  videoId: string;
  reels: ReelSegment[];
  currentReelIndex: number;
  completedReelIds: string[];
  watchMode: WatchMode;
  reelEndBehavior: ReelEndBehavior;
  fillerPlaybackRate?: number;
  fillerPanel: FillerPanelSettings;
  /** Creates the single persistent player. Defaults to `YouTubeIFramePlayerAdapter`. */
  createPlayer?: (container: HTMLElement) => PlayerAdapter;
  onSelectReel: (index: number) => void;
  /** Called once per pass through a reel, when playback reaches its end. */
  onCompleteReel: (reel: ReelSegment) => void;
  onToggleComplete?: (reel: ReelSegment) => void;
  onBookmarkReel?: (reel: ReelSegment, timestampSec: number) => void;
  onTimeUpdate?: (reelIndex: number, currentTimeSec: number) => void;
  onUpdateFillerPanel: (patch: Partial<FillerPanelSettings>) => void;
  onChangeWatchMode: (mode: WatchMode) => void;
  onChangeEndBehavior: (behavior: ReelEndBehavior) => void;
}

interface LiveState extends ReelsFeedProps {
  createPlayer: (container: HTMLElement) => PlayerAdapter;
  activeIndex: number;
  activeReel: ReelSegment | undefined;
  snapshot: PlayerStateSnapshot;
}

/**
 * Vertical reel feed on one persistent player.
 *
 * Reel changes inside the same video call `seekTo`. The iframe is never recreated.
 * Keyboard: ArrowDown/j next, ArrowUp/k previous, Space play/pause, b bookmark, c complete and next.
 */
export function ReelsFeed(props: ReelsFeedProps) {
  const {
    videoId,
    reels,
    currentReelIndex,
    completedReelIds,
    watchMode,
    reelEndBehavior,
    fillerPlaybackRate,
    fillerPanel,
    createPlayer = defaultCreatePlayer,
    onSelectReel,
    onToggleComplete,
    onBookmarkReel,
    onUpdateFillerPanel,
    onChangeWatchMode,
    onChangeEndBehavior
  } = props;

  const reelCount = reels.length;
  const activeIndex = clamp(currentReelIndex, 0, Math.max(0, reelCount - 1));
  const activeReel = reels[activeIndex];
  const activeReelId = activeReel?.id;

  const completedSet = useMemo(() => new Set(completedReelIds), [completedReelIds]);
  const [snapshot, setSnapshot] = useState<PlayerStateSnapshot>(INITIAL_SNAPSHOT);
  const [holding, setHolding] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<PlayerAdapter | null>(null);
  const loadedVideoIdRef = useRef<string | null>(null);
  const positionedReelIdRef = useRef<string | null>(null);
  const settlingReelIdRef = useRef<string | null>(null);
  const passCompletedReelIdRef = useRef<string | null>(null);
  const wheelLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const playbackRate = activeReel
    ? getPlaybackRateForReel(activeReel, watchMode, holding ? HOLD_RATE : 1, fillerPlaybackRate)
    : 1;

  // Event handlers read the latest props through this ref, so the player is not re-created.
  const live: LiveState = { ...props, createPlayer, activeIndex, activeReel, snapshot };
  const liveRef = useRef<LiveState>(live);
  useEffect(() => {
    liveRef.current = live;
  });

  const seekToReelStart = useCallback((reel: ReelSegment) => {
    settlingReelIdRef.current = reel.id;
    passCompletedReelIdRef.current = null;
    playerRef.current?.seekTo(reel.startSec);
  }, []);

  const navigateBy = useCallback((delta: number) => {
    const current = liveRef.current;
    if (current.reels.length === 0) {
      return;
    }
    const next = clamp(current.activeIndex + delta, 0, current.reels.length - 1);
    if (next !== current.activeIndex) {
      current.onSelectReel(next);
    }
  }, []);

  const togglePlay = useCallback(() => {
    const current = liveRef.current;
    const player = playerRef.current;
    if (!player || !current.activeReel) {
      return;
    }
    if (current.snapshot.isPlaying) {
      player.pause();
      return;
    }
    const reel = current.activeReel;
    if (reel && current.snapshot.currentTimeSec >= reel.endSec - END_TOLERANCE_SEC) {
      seekToReelStart(reel);
    }
    player.play();
  }, [seekToReelStart]);

  const completeAndNext = useCallback(() => {
    const current = liveRef.current;
    const reel = current.activeReel;
    if (!reel) {
      return;
    }
    passCompletedReelIdRef.current = reel.id;
    current.onCompleteReel(reel);
    if (current.activeIndex + 1 < current.reels.length) {
      current.onSelectReel(current.activeIndex + 1);
    } else {
      playerRef.current?.pause();
    }
  }, []);

  const bookmark = useCallback(() => {
    const current = liveRef.current;
    const reel = current.activeReel;
    const player = playerRef.current;
    if (!reel || !player || !current.onBookmarkReel) {
      return;
    }
    current.onBookmarkReel(reel, player.getCurrentTime());
  }, []);

  const toggleMute = useCallback(() => {
    playerRef.current?.setMuted(!liveRef.current.snapshot.isMuted);
  }, []);

  const startHold = useCallback(() => setHolding(true), []);
  const endHold = useCallback(() => setHolding(false), []);

  // One player for the lifetime of the feed.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return undefined;
    }
    const player = liveRef.current.createPlayer(container);
    playerRef.current = player;
    loadedVideoIdRef.current = null;
    positionedReelIdRef.current = null;
    settlingReelIdRef.current = null;
    passCompletedReelIdRef.current = null;

    const handleSnapshot = (next: PlayerStateSnapshot) => {
      setSnapshot(next);
      const current = liveRef.current;
      const reel = current.activeReel;
      if (!reel) {
        return;
      }

      // Ignore stale snapshots until the seek to the reel start has taken effect.
      if (settlingReelIdRef.current === reel.id) {
        if (!isWithinReel(next.currentTimeSec, reel)) {
          return;
        }
        settlingReelIdRef.current = null;
      }

      current.onTimeUpdate?.(current.activeIndex, next.currentTimeSec);

      if (next.currentTimeSec < reel.endSec - END_TOLERANCE_SEC) {
        if (passCompletedReelIdRef.current === reel.id && next.currentTimeSec < reel.endSec - REWIND_RESET_SEC) {
          passCompletedReelIdRef.current = null;
        }
        return;
      }
      if (passCompletedReelIdRef.current === reel.id) {
        return;
      }

      passCompletedReelIdRef.current = reel.id;
      current.onCompleteReel(reel);
      if (current.reelEndBehavior === 'loop') {
        seekToReelStart(reel);
        player.play();
      } else if (current.reelEndBehavior === 'pause') {
        player.pause();
      } else if (current.activeIndex + 1 < current.reels.length) {
        current.onSelectReel(current.activeIndex + 1);
      } else {
        player.pause();
      }
    };

    const unsubscribe = player.onStateChange(handleSnapshot);
    return () => {
      unsubscribe();
      player.destroy();
      if (playerRef.current === player) {
        playerRef.current = null;
      }
    };
  }, [seekToReelStart]);

  // Load the video once. Later reel changes seek within the same player.
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !activeReel) {
      return;
    }
    if (loadedVideoIdRef.current !== videoId) {
      loadedVideoIdRef.current = videoId;
      positionedReelIdRef.current = activeReel.id;
      settlingReelIdRef.current = activeReel.id;
      passCompletedReelIdRef.current = null;
      void player.loadVideo(videoId, activeReel.startSec);
      return;
    }
    if (positionedReelIdRef.current !== activeReel.id) {
      positionedReelIdRef.current = activeReel.id;
      seekToReelStart(activeReel);
    }
  }, [videoId, activeReel, seekToReelStart]);

  useEffect(() => {
    playerRef.current?.setPlaybackRate(playbackRate);
  }, [playbackRate, activeReelId]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      if (isTextEntryTarget(event.target) || document.querySelector('[role="dialog"]')) {
        return;
      }
      switch (event.key) {
        case 'ArrowDown':
        case 'j':
          event.preventDefault();
          navigateBy(1);
          break;
        case 'ArrowUp':
        case 'k':
          event.preventDefault();
          navigateBy(-1);
          break;
        case ' ':
          if (event.repeat || isControlTarget(event.target)) {
            return;
          }
          event.preventDefault();
          togglePlay();
          break;
        case 'b':
        case 'B':
          if (event.repeat) {
            return;
          }
          bookmark();
          break;
        case 'c':
        case 'C':
          if (event.repeat) {
            return;
          }
          completeAndNext();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigateBy, togglePlay, bookmark, completeAndNext]);

  useEffect(() => {
    return () => {
      if (wheelLockTimerRef.current !== null) {
        clearTimeout(wheelLockTimerRef.current);
      }
    };
  }, []);

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (Math.abs(event.deltaY) < WHEEL_THRESHOLD_PX || wheelLockTimerRef.current !== null) {
      return;
    }
    wheelLockTimerRef.current = setTimeout(() => {
      wheelLockTimerRef.current = null;
    }, WHEEL_DEBOUNCE_MS);
    navigateBy(event.deltaY > 0 ? 1 : -1);
  };

  const handleTouchStart = (event: ReactTouchEvent<HTMLDivElement>) => {
    touchStartYRef.current = event.touches[0]?.clientY ?? null;
  };

  const handleTouchEnd = (event: ReactTouchEvent<HTMLDivElement>) => {
    const startY = touchStartYRef.current;
    touchStartYRef.current = null;
    const endY = event.changedTouches[0]?.clientY;
    if (startY === null || endY === undefined) {
      return;
    }
    const deltaY = startY - endY;
    if (Math.abs(deltaY) < SWIPE_THRESHOLD_PX) {
      return;
    }
    navigateBy(deltaY > 0 ? 1 : -1);
  };

  const reelDurationSec = activeReel ? Math.max(0, activeReel.endSec - activeReel.startSec) : 0;
  const reelOffsetSec = activeReel ? clamp(snapshot.currentTimeSec - activeReel.startSec, 0, reelDurationSec) : 0;
  const isCompleted = activeReel ? completedSet.has(activeReel.id) : false;
  const hasPrevious = activeIndex > 0;
  const hasNext = activeIndex < reelCount - 1;
  const completedCount = reels.filter((reel) => completedSet.has(reel.id)).length;
  const badge = activeReel ? RELEVANCE_BADGES[activeReel.relevance] : undefined;

  const previousIndices = Array.from(
    { length: Math.min(RAIL_BEFORE, activeIndex) },
    (_, offset) => activeIndex - Math.min(RAIL_BEFORE, activeIndex) + offset
  );
  const upcomingIndices = Array.from(
    { length: Math.max(0, Math.min(RAIL_AFTER, reelCount - 1 - activeIndex)) },
    (_, offset) => activeIndex + 1 + offset
  );

  const renderRailItem = (index: number) => {
    const reel = reels[index];
    if (!reel) {
      return null;
    }
    const reelBadge = RELEVANCE_BADGES[reel.relevance];
    return (
      <button
        key={reel.id}
        type="button"
        onClick={() => onSelectReel(index)}
        className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-left transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
      >
        <span className="w-6 shrink-0 text-xs tabular-nums text-slate-400">{index + 1}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-slate-100">{reel.title}</span>
          <span className="block text-xs tabular-nums text-slate-500">{formatTimestamp(reel.startSec)}</span>
        </span>
        {completedSet.has(reel.id) ? <Check aria-hidden="true" className="size-4 shrink-0 text-emerald-300" /> : null}
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${reelBadge.className}`}
        >
          {reelBadge.label}
        </span>
      </button>
    );
  };

  const fillerNode = (
    <FillerVideoPanel settings={fillerPanel} onChange={onUpdateFillerPanel} />
  );

  return (
    <section
      aria-label="Reels feed"
      className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 bg-slate-950 px-4 py-4 text-slate-100 sm:px-6"
    >
      <header className="flex items-center justify-between gap-3 text-sm text-slate-400">
        <span>{reelCount > 0 ? `Reel ${activeIndex + 1} of ${reelCount}` : 'No reels'}</span>
        <span>
          {completedCount} of {reelCount} done
        </span>
      </header>

      <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-black shadow-lg ring-1 ring-white/10">
            <div ref={containerRef} className="absolute inset-0" />
            <div
              aria-hidden="true"
              data-testid="gesture-layer"
              className="absolute inset-0 z-10 touch-pan-y"
              onClick={togglePlay}
              onWheel={handleWheel}
              onTouchStart={handleTouchStart}
              onTouchEnd={handleTouchEnd}
            />
          </div>

          <article aria-live="polite" className="flex min-w-0 flex-col gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {badge ? (
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${badge.className}`}>
                  {badge.label}
                </span>
              ) : null}
              {activeReel ? (
                <span className="text-xs tabular-nums text-slate-400">
                  {formatTimestamp(activeReel.startSec)} – {formatTimestamp(activeReel.endSec)}
                </span>
              ) : null}
              {isCompleted ? <span className="text-xs font-medium text-emerald-300">Done</span> : null}
            </div>
            <h2 className="truncate text-lg font-semibold sm:text-xl" title={activeReel?.title}>
              {activeReel?.title ?? 'No reel selected'}
            </h2>
            {activeReel?.summary ? <p className="truncate text-sm text-slate-300">{activeReel.summary}</p> : null}
          </article>

          <div className="flex min-w-0 items-center gap-3 text-xs tabular-nums text-slate-400">
            <span>{formatTimestamp(activeReel ? activeReel.startSec + reelOffsetSec : 0)}</span>
            <input
              type="range"
              aria-label="Reel position"
              min={0}
              max={reelDurationSec}
              step={0.1}
              value={reelOffsetSec}
              disabled={!activeReel}
              onChange={(event) => {
                if (activeReel) {
                  playerRef.current?.seekTo(activeReel.startSec + Number(event.target.value));
                }
              }}
              className="min-w-0 flex-1 accent-emerald-400"
            />
            <span>{formatTimestamp(reelDurationSec)}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={`${CONTROL_BASE} ${CONTROL_IDLE}`} onClick={() => navigateBy(-1)} disabled={!hasPrevious}>
              <ChevronUp aria-hidden="true" className="size-4" />
              Previous
            </button>
            <button
              type="button"
              className={`${CONTROL_BASE} ${CONTROL_IDLE}`}
              onClick={togglePlay}
              disabled={!activeReel}
            >
              {snapshot.isPlaying ? <Pause aria-hidden="true" className="size-4" /> : <Play aria-hidden="true" className="size-4" />}
              {snapshot.isPlaying ? 'Pause' : 'Play'}
            </button>
            <button type="button" className={`${CONTROL_BASE} ${CONTROL_IDLE}`} onClick={toggleMute} aria-pressed={snapshot.isMuted}>
              {snapshot.isMuted ? <VolumeX aria-hidden="true" className="size-4" /> : <Volume2 aria-hidden="true" className="size-4" />}
              {snapshot.isMuted ? 'Unmute' : 'Mute'}
            </button>
            <button
              type="button"
              aria-pressed={holding}
              onPointerDown={startHold}
              onPointerUp={endHold}
              onPointerLeave={endHold}
              onPointerCancel={endHold}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  startHold();
                }
              }}
              onKeyUp={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  endHold();
                }
              }}
              className={`${CONTROL_BASE} ${holding ? CONTROL_ACTIVE : CONTROL_IDLE}`}
            >
              <Zap aria-hidden="true" className="size-4" />
              2x Hold
            </button>
            {onBookmarkReel ? (
              <button type="button" className={`${CONTROL_BASE} ${CONTROL_IDLE}`} onClick={bookmark} disabled={!activeReel}>
                <Bookmark aria-hidden="true" className="size-4" />
                Bookmark
              </button>
            ) : null}
            {onToggleComplete && activeReel ? (
              <button
                type="button"
                aria-pressed={isCompleted}
                className={`${CONTROL_BASE} ${isCompleted ? CONTROL_ACTIVE : CONTROL_IDLE}`}
                onClick={() => onToggleComplete(activeReel)}
              >
                <Check aria-hidden="true" className="size-4" />
                {isCompleted ? 'Undo done' : 'Mark done'}
              </button>
            ) : null}
            <button
              type="button"
              className={`${CONTROL_BASE} bg-emerald-500/20 text-emerald-100 ring-1 ring-inset ring-emerald-400/50 hover:bg-emerald-500/30`}
              onClick={completeAndNext}
              disabled={!activeReel}
            >
              <Check aria-hidden="true" className="size-4" />
              Complete &amp; Next
            </button>
            <button type="button" className={`${CONTROL_BASE} ${CONTROL_IDLE}`} onClick={() => navigateBy(1)} disabled={!hasNext}>
              <SkipForward aria-hidden="true" className="size-4" />
              Next
            </button>
            <button
              type="button"
              aria-pressed={fillerPanel.enabled}
              className={`${CONTROL_BASE} ${fillerPanel.enabled ? CONTROL_ACTIVE : CONTROL_IDLE}`}
              onClick={() => onUpdateFillerPanel({ enabled: !fillerPanel.enabled })}
            >
              Filler
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-slate-400">
              <span>Watch mode</span>
              <select
                aria-label="Watch mode"
                value={watchMode}
                onChange={(event) => onChangeWatchMode(event.target.value as WatchMode)}
                className={SELECT_CLASS}
              >
                {WATCH_MODE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-400">
              <span>When a reel ends</span>
              <select
                aria-label="When a reel ends"
                value={reelEndBehavior}
                onChange={(event) => onChangeEndBehavior(event.target.value as ReelEndBehavior)}
                className={SELECT_CLASS}
              >
                {END_BEHAVIOR_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <p className="hidden text-xs text-slate-500 sm:block">
            Keys: ↑ or k previous, ↓ or j next, Space play or pause, b bookmark, c complete and next.
          </p>

          {fillerPanel.position === 'bottom' ? fillerNode : null}
        </div>

        <aside aria-label="Reel rail" className="flex min-w-0 flex-col gap-3 lg:w-72 lg:shrink-0">
          {fillerPanel.position === 'side' ? fillerNode : null}
          {previousIndices.length > 0 ? (
            <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Previous</h3>
          ) : null}
          <nav aria-label="Reel list" className="flex flex-col gap-2">
            {previousIndices.map(renderRailItem)}
          </nav>
          {upcomingIndices.length > 0 ? (
            <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Up next</h3>
          ) : null}
          <nav aria-label="Upcoming reels" className="flex flex-col gap-2">
            {upcomingIndices.map(renderRailItem)}
          </nav>
          {reelCount === 0 ? <p className="text-sm text-slate-400">No reels yet.</p> : null}
        </aside>
      </div>
    </section>
  );
}
