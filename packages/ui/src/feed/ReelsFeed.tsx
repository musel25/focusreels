import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent as ReactTouchEvent, type WheelEvent as ReactWheelEvent } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
  Zap
} from 'lucide-react';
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
import { normalizePlaybackSpeed, PLAYBACK_SPEED_STEPS, stepPlaybackSpeed } from './speed.js';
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

const ACTION_CIRCLE_BASE =
  'inline-flex size-12 items-center justify-center rounded-full border transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed disabled:opacity-40';
const ACTION_CIRCLE_IDLE = 'border-white/10 bg-zinc-900/90 text-zinc-100 hover:bg-zinc-800';
const ACTION_CIRCLE_ACTIVE =
  'border-emerald-400/60 bg-emerald-500/20 text-emerald-200 ring-1 ring-inset ring-emerald-400/40';
const ACTION_CIRCLE_HERO =
  'border-emerald-300/60 bg-emerald-500 text-zinc-950 shadow-lg shadow-emerald-500/25 hover:bg-emerald-400';
const SELECT_CLASS =
  'min-h-9 rounded-full border border-white/10 bg-zinc-900/90 px-3 text-xs font-medium text-zinc-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400';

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
  /** User-selected base speed for the tutorial video (0.5x to 2x). Defaults to 1x. */
  playbackRate?: number;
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
  onChangePlaybackRate?: (rate: number) => void;
  /** Optional quick button to open the Re-split & Topics controls in Plan. */
  onOpenResplit?: () => void;
  /** Optional 1-click AI topic split right from Watch. */
  onRunAIAnalysis?: () => void;
  isAnalyzingAI?: boolean;
  aiAvailable?: boolean;
  aiNotice?: string | null;
  aiError?: string | null;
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
    playbackRate: requestedPlaybackRate,
    fillerPlaybackRate,
    fillerPanel,
    createPlayer = defaultCreatePlayer,
    onSelectReel,
    onToggleComplete,
    onBookmarkReel,
    onUpdateFillerPanel,
    onChangeWatchMode,
    onChangeEndBehavior,
    onChangePlaybackRate,
    onOpenResplit,
    onRunAIAnalysis,
    isAnalyzingAI = false,
    aiAvailable = false,
    aiNotice = null,
    aiError = null
  } = props;

  const reelCount = reels.length;
  const activeIndex = clamp(currentReelIndex, 0, Math.max(0, reelCount - 1));
  const activeReel = reels[activeIndex];
  const activeReelId = activeReel?.id;

  const completedSet = useMemo(() => new Set(completedReelIds), [completedReelIds]);
  const [snapshot, setSnapshot] = useState<PlayerStateSnapshot>(INITIAL_SNAPSHOT);
  const [holding, setHolding] = useState(false);
  const [localBaseRate, setLocalBaseRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<PlayerAdapter | null>(null);
  const loadedVideoIdRef = useRef<string | null>(null);
  const positionedReelIdRef = useRef<string | null>(null);
  const settlingReelIdRef = useRef<string | null>(null);
  const passCompletedReelIdRef = useRef<string | null>(null);
  const wheelLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartYRef = useRef<number | null>(null);

  const baseRate = normalizePlaybackSpeed(requestedPlaybackRate ?? localBaseRate);
  const setBaseRate = useCallback(
    (nextRate: number) => {
      const clamped = normalizePlaybackSpeed(nextRate);
      setLocalBaseRate(clamped);
      onChangePlaybackRate?.(clamped);
    },
    [onChangePlaybackRate]
  );

  const effectiveFillerRate = Math.max(baseRate, fillerPlaybackRate ?? 2);
  const playbackRate = activeReel
    ? getPlaybackRateForReel(activeReel, watchMode, holding ? HOLD_RATE : baseRate, effectiveFillerRate)
    : baseRate;

  const canFullscreen =
    typeof document !== 'undefined' &&
    (document.fullscreenEnabled !== false);

  const toggleFullscreen = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement) {
      Promise.resolve(document.exitFullscreen?.()).catch(() => undefined);
    } else if (typeof stage.requestFullscreen === 'function') {
      Promise.resolve(stage.requestFullscreen()).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement && document.fullscreenElement === stageRef.current));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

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
        case '[':
          event.preventDefault();
          setBaseRate(stepPlaybackSpeed(baseRate, -1));
          break;
        case ']':
          event.preventDefault();
          setBaseRate(stepPlaybackSpeed(baseRate, 1));
          break;
        case 'f':
        case 'F':
          if (event.repeat) {
            return;
          }
          toggleFullscreen();
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigateBy, togglePlay, bookmark, completeAndNext, baseRate, setBaseRate, toggleFullscreen]);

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
  const badge = activeReel ? (RELEVANCE_BADGES[activeReel.relevance] ?? RELEVANCE_BADGES.core) : undefined;
  const fillerActive = fillerPanel.enabled;
  const isSideFiller = fillerActive && fillerPanel.position === 'side';
  const isTopFiller = fillerActive && fillerPanel.position === 'top';
  const isBottomFiller = fillerActive && fillerPanel.position === 'bottom';
  const isStackedFiller = isTopFiller || isBottomFiller;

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
    const reelBadge = RELEVANCE_BADGES[reel.relevance] ?? RELEVANCE_BADGES.core;
    return (
      <button
        key={reel.id}
        type="button"
        onClick={() => onSelectReel(index)}
        className="flex min-w-0 items-center gap-2.5 rounded-full border border-white/10 bg-zinc-900/80 px-3 py-1.5 text-left transition-colors hover:bg-zinc-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
      >
        <span className="shrink-0 text-xs font-semibold tabular-nums text-zinc-400">{index + 1}</span>
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-zinc-100">{reel.title}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-zinc-400">{formatTimestamp(reel.startSec)}</span>
        {completedSet.has(reel.id) ? <Check aria-hidden="true" className="size-3.5 shrink-0 text-emerald-300" /> : null}
        <span
          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${reelBadge.className}`}
        >
          {reelBadge.label}
        </span>
      </button>
    );
  };

  const fillerNode = <FillerVideoPanel settings={fillerPanel} onChange={onUpdateFillerPanel} compact />;

  const stageWrapperClass = isFullscreen
    ? isSideFiller
      ? 'grid h-screen w-screen max-w-none grid-cols-[minmax(0,2fr)_minmax(0,1fr)] overflow-hidden bg-black'
      : 'flex h-screen w-screen max-w-none flex-col overflow-hidden bg-black [--filler-h:22vh]'
    : isStackedFiller
      ? 'mx-auto flex w-[min(100%,calc((100dvh-7.5rem-var(--filler-h))*16/9))] flex-col overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/15 [--filler-h:clamp(6rem,20dvh,12rem)]'
      : isSideFiller
        ? 'grid w-full grid-cols-1 overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/15 lg:h-[calc(100dvh-7.5rem)] lg:min-h-[520px] lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]'
        : 'relative mx-auto w-[min(100%,calc((100dvh-7.5rem)*16/9))] overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/15';

  const videoBoxClass = isFullscreen
    ? 'relative min-h-0 flex-1 w-full overflow-hidden bg-black'
    : isSideFiller
      ? 'relative aspect-video w-full overflow-hidden bg-black lg:aspect-auto lg:h-full'
      : 'relative aspect-video w-full overflow-hidden bg-black';

  const fillerSlotClass = isTopFiller
    ? 'order-first h-[var(--filler-h)] w-full shrink-0 overflow-hidden bg-black'
    : isBottomFiller
      ? 'h-[var(--filler-h)] w-full shrink-0 overflow-hidden bg-black'
      : 'aspect-video w-full overflow-hidden bg-black lg:aspect-auto lg:h-full';

  return (
    <section
      aria-label="Reels feed"
      className="mx-auto flex w-full min-w-0 flex-col gap-1.5 text-zinc-100"
    >
      {/* YouTube Shorts-inspired centerpiece: full-viewport video stage + floating right action rail + scroll arrows */}
      <div className="flex w-full min-w-0 flex-col items-center justify-center gap-2 sm:flex-row sm:items-center lg:gap-3">
        <div className="flex w-full min-w-0 flex-1 flex-col items-center">
          <div ref={stageRef} data-testid="shorts-stage" className={stageWrapperClass}>
            {/* Main tutorial video viewport (kept first in DOM so toggling/moving filler never remounts player) */}
            <div data-testid="video-stage" className={videoBoxClass}>
              <div ref={containerRef} className="absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full" />
              <div
                aria-hidden="true"
                data-testid="gesture-layer"
                className="absolute inset-0 z-10 flex cursor-pointer items-center justify-center touch-pan-y"
                onClick={togglePlay}
                onWheel={handleWheel}
                onTouchStart={handleTouchStart}
                onTouchEnd={handleTouchEnd}
              >
                {!snapshot.isPlaying && activeReel ? (
                  <span className="flex size-16 items-center justify-center rounded-full bg-black/55 text-white ring-1 ring-white/25 backdrop-blur-sm transition-transform hover:scale-105">
                    <Play aria-hidden="true" className="ml-1 size-7 fill-current" />
                  </span>
                ) : null}
              </div>

              {/* On-screen Exit Fullscreen button when viewing the stage in fullscreen */}
              {isFullscreen ? (
                <button
                  type="button"
                  aria-label="Exit fullscreen"
                  onClick={toggleFullscreen}
                  className="absolute right-3 top-3 z-30 inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/20 bg-black/75 px-3 text-xs font-semibold text-white backdrop-blur hover:bg-black/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
                >
                  <Minimize2 aria-hidden="true" className="size-4" />
                  Exit fullscreen
                </button>
              ) : null}

              {/* Bottom gradient overlay: reel counter, relevance badge, title, summary, and full-bleed scrub bar.
                  Top edge stays completely clear so a top filler video touches the tutorial video with 0px seam. */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-4 pb-2.5 pt-8">
                <article aria-live="polite" className="min-w-0 space-y-1 pr-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-black/65 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-100 ring-1 ring-white/15 backdrop-blur-sm">
                      {reelCount > 0 ? `Reel ${activeIndex + 1} of ${reelCount}` : 'No reels'}
                    </span>
                    <span className="rounded-full bg-black/60 px-2 py-0.5 text-[11px] tabular-nums text-zinc-300 ring-1 ring-white/10 backdrop-blur-sm">
                      {completedCount} of {reelCount} done
                    </span>
                    {badge ? (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset backdrop-blur-sm ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    ) : null}
                    {activeReel ? (
                      <span className="text-xs font-medium tabular-nums text-zinc-300">
                        {formatTimestamp(activeReel.startSec)} – {formatTimestamp(activeReel.endSec)}
                      </span>
                    ) : null}
                    {isCompleted ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-400/40 backdrop-blur-sm">
                        <Check aria-hidden="true" className="size-3" />
                        Done
                      </span>
                    ) : null}
                  </div>
                  <h2 className="truncate text-base font-bold text-white drop-shadow sm:text-lg" title={activeReel?.title}>
                    {activeReel?.title ?? 'No reel selected'}
                  </h2>
                  {activeReel?.summary ? (
                    <p className="truncate text-xs text-zinc-200/90 sm:text-sm">{activeReel.summary}</p>
                  ) : null}
                </article>

                <div className="pointer-events-auto mt-1.5 flex min-w-0 items-center gap-2.5 text-[11px] tabular-nums text-zinc-300">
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
                    className="h-1.5 min-w-0 flex-1 cursor-pointer accent-emerald-400"
                  />
                  <span>{formatTimestamp(reelDurationSec)}</span>
                </div>
              </div>
            </div>

            {/* Single embedded zero-seam split-screen filler slot (order-first puts it directly above video in top mode) */}
            {fillerActive ? <div className={fillerSlotClass}>{fillerNode}</div> : null}
          </div>

          {/* Slim single-line utility bar neatly tucked below the video stage */}
          <div className="mt-1.5 flex w-full flex-wrap items-center justify-between gap-2 px-1 text-xs text-zinc-400">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Video speed"
                className="inline-flex min-h-9 items-center rounded-full border border-white/10 bg-zinc-900/90 p-0.5 text-zinc-100"
              >
                <button
                  type="button"
                  aria-label="Slower video"
                  title="Slower ([)"
                  disabled={baseRate <= PLAYBACK_SPEED_STEPS[0]}
                  onClick={() => setBaseRate(stepPlaybackSpeed(baseRate, -1))}
                  className="inline-flex size-8 items-center justify-center rounded-full text-sm font-bold hover:bg-white/10 disabled:opacity-35"
                >
                  −
                </button>
                <button
                  type="button"
                  aria-label="Reset video speed"
                  title="Click to reset video speed to 1x"
                  onClick={() => setBaseRate(1)}
                  className="min-w-12 px-1 text-center text-xs font-semibold tabular-nums hover:text-emerald-300"
                >
                  {`${baseRate}x`}
                </button>
                <span className="sr-only" aria-live="polite">
                  {`Video speed ${baseRate}x`}
                </span>
                <button
                  type="button"
                  aria-label="Faster video"
                  title="Faster (])"
                  disabled={baseRate >= PLAYBACK_SPEED_STEPS[PLAYBACK_SPEED_STEPS.length - 1]!}
                  onClick={() => setBaseRate(stepPlaybackSpeed(baseRate, 1))}
                  className="inline-flex size-8 items-center justify-center rounded-full text-sm font-bold hover:bg-white/10 disabled:opacity-35"
                >
                  +
                </button>
              </div>
              <label className="flex items-center gap-1.5">
                <span className="text-zinc-400">Watch mode</span>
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
              <label className="flex items-center gap-1.5">
                <span className="text-zinc-400">When a reel ends</span>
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
              {onOpenResplit ? (
                <button
                  type="button"
                  onClick={onOpenResplit}
                  className="inline-flex min-h-9 items-center rounded-full border border-white/10 bg-zinc-900/90 px-3 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400"
                >
                  Re-split
                </button>
              ) : null}
              {onRunAIAnalysis ? (
                <button
                  type="button"
                  onClick={onRunAIAnalysis}
                  disabled={isAnalyzingAI}
                  aria-busy={isAnalyzingAI}
                  title={aiAvailable ? 'Split video into AI topics and tag filler' : 'Configure AI provider to split by topics'}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/15 px-3 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 disabled:opacity-50"
                >
                  <Wand2 aria-hidden="true" className="size-3.5" />
                  {isAnalyzingAI ? 'AI splitting…' : 'AI Split'}
                </button>
              ) : null}
            </div>
            <p className="hidden text-[11px] text-zinc-400 xl:block">
              Keys: ↑/↓ reel · Space play · [ / ] speed · f fullscreen · b bookmark · c complete
            </p>
          </div>
          {aiNotice ? (
            <p role="status" className="mt-1 w-full px-1 text-xs font-medium text-emerald-300">
              {aiNotice}
            </p>
          ) : null}
          {aiError ? (
            <p role="alert" className="mt-1 w-full px-1 text-xs font-medium text-amber-300">
              {aiError}
            </p>
          ) : null}
        </div>

        {/* Right-side YouTube Shorts floating circular action rail */}
        <div
          role="group"
          aria-label="Reel actions"
          className="flex shrink-0 flex-wrap items-center justify-center gap-2 sm:flex-col sm:gap-2.5"
        >
          <div className="flex flex-col items-center gap-0.5">
            <button
              type="button"
              aria-label="Complete & Next"
              title="Complete & Next (c)"
              className={`${ACTION_CIRCLE_BASE} ${ACTION_CIRCLE_HERO}`}
              onClick={completeAndNext}
              disabled={!activeReel}
            >
              <Check aria-hidden="true" className="size-6 stroke-[2.5]" />
            </button>
            <span className="text-[11px] font-medium text-emerald-300 [@media(max-height:800px)]:hidden">Complete</span>
          </div>

          <div className="flex flex-col items-center gap-0.5">
            <button
              type="button"
              aria-label={snapshot.isPlaying ? 'Pause' : 'Play'}
              title="Play / Pause (Space)"
              className={`${ACTION_CIRCLE_BASE} ${ACTION_CIRCLE_IDLE}`}
              onClick={togglePlay}
              disabled={!activeReel}
            >
              {snapshot.isPlaying ? (
                <Pause aria-hidden="true" className="size-5" />
              ) : (
                <Play aria-hidden="true" className="ml-0.5 size-5" />
              )}
            </button>
            <span className="text-[11px] text-zinc-400 [@media(max-height:800px)]:hidden">
              {snapshot.isPlaying ? 'Pause' : 'Play'}
            </span>
          </div>

          <div className="flex flex-col items-center gap-0.5">
            <button
              type="button"
              aria-label="2x Hold"
              aria-pressed={holding}
              title="Hold for 2x speed"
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
              className={`${ACTION_CIRCLE_BASE} ${holding ? ACTION_CIRCLE_ACTIVE : ACTION_CIRCLE_IDLE}`}
            >
              <Zap aria-hidden="true" className="size-5" />
            </button>
            <span className="text-[11px] text-zinc-400 [@media(max-height:800px)]:hidden">2x Hold</span>
          </div>

          {onBookmarkReel ? (
            <div className="flex flex-col items-center gap-0.5">
              <button
                type="button"
                aria-label="Bookmark"
                title="Save step bookmark (b)"
                className={`${ACTION_CIRCLE_BASE} ${ACTION_CIRCLE_IDLE}`}
                onClick={bookmark}
                disabled={!activeReel}
              >
                <Bookmark aria-hidden="true" className="size-5" />
              </button>
              <span className="text-[11px] text-zinc-400 [@media(max-height:800px)]:hidden">Save</span>
            </div>
          ) : null}

          <div className="flex flex-col items-center gap-0.5">
            <button
              type="button"
              aria-label="Filler"
              aria-pressed={fillerPanel.enabled}
              title="Toggle Subway Surfers / split-screen filler"
              className={`${ACTION_CIRCLE_BASE} ${fillerPanel.enabled ? ACTION_CIRCLE_ACTIVE : ACTION_CIRCLE_IDLE}`}
              onClick={() => onUpdateFillerPanel({ enabled: !fillerPanel.enabled })}
            >
              <Sparkles aria-hidden="true" className="size-5" />
            </button>
            <p aria-hidden="true" className="text-[11px] text-zinc-400 [@media(max-height:800px)]:hidden">
              Filler
            </p>
          </div>

          {onToggleComplete && activeReel ? (
            <div className="flex flex-col items-center gap-0.5">
              <button
                type="button"
                aria-label={isCompleted ? 'Undo done' : 'Mark done'}
                aria-pressed={isCompleted}
                className={`${ACTION_CIRCLE_BASE} ${isCompleted ? ACTION_CIRCLE_ACTIVE : ACTION_CIRCLE_IDLE}`}
                onClick={() => onToggleComplete(activeReel)}
              >
                <Check aria-hidden="true" className="size-5" />
              </button>
              <span className="text-[11px] text-zinc-400 [@media(max-height:800px)]:hidden">
                {isCompleted ? 'Undo' : 'Done'}
              </span>
            </div>
          ) : null}

          <div className="flex flex-col items-center gap-0.5">
            <button
              type="button"
              aria-label={snapshot.isMuted ? 'Unmute' : 'Mute'}
              aria-pressed={snapshot.isMuted}
              className={`${ACTION_CIRCLE_BASE} ${snapshot.isMuted ? ACTION_CIRCLE_ACTIVE : ACTION_CIRCLE_IDLE}`}
              onClick={toggleMute}
            >
              {snapshot.isMuted ? <VolumeX aria-hidden="true" className="size-5" /> : <Volume2 aria-hidden="true" className="size-5" />}
            </button>
            <span className="text-[11px] text-zinc-400 [@media(max-height:800px)]:hidden">
              {snapshot.isMuted ? 'Muted' : 'Sound'}
            </span>
          </div>

          {canFullscreen ? (
            <div className="flex flex-col items-center gap-0.5">
              <button
                type="button"
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                title="Toggle fullscreen (f)"
                className={`${ACTION_CIRCLE_BASE} ${isFullscreen ? ACTION_CIRCLE_ACTIVE : ACTION_CIRCLE_IDLE}`}
                onClick={toggleFullscreen}
              >
                {isFullscreen ? (
                  <Minimize2 aria-hidden="true" className="size-5" />
                ) : (
                  <Maximize2 aria-hidden="true" className="size-5" />
                )}
              </button>
              <span className="text-[11px] text-zinc-400 [@media(max-height:800px)]:hidden">
                {isFullscreen ? 'Exit' : 'Full'}
              </span>
            </div>
          ) : null}
        </div>

        {/* Far-right vertical Shorts scroll arrows (Previous ↑ / Next ↓) */}
        <div
          role="group"
          aria-label="Scroll reels"
          className="flex shrink-0 flex-row items-center gap-2 sm:flex-col sm:gap-3"
        >
          <button
            type="button"
            aria-label="Previous"
            title="Previous reel (↑)"
            className={`${ACTION_CIRCLE_BASE} ${ACTION_CIRCLE_IDLE}`}
            onClick={() => navigateBy(-1)}
            disabled={!hasPrevious}
          >
            <ChevronUp aria-hidden="true" className="size-6" />
          </button>
          <button
            type="button"
            aria-label="Next"
            title="Next reel (↓)"
            className={`${ACTION_CIRCLE_BASE} ${ACTION_CIRCLE_IDLE}`}
            onClick={() => navigateBy(1)}
            disabled={!hasNext}
          >
            <ChevronDown aria-hidden="true" className="size-6" />
          </button>
        </div>
      </div>

      {/* Sleek single-row horizontal Up Next / Previous strip below stage (never squishes the video!) */}
      <aside aria-label="Reel rail" className="mx-auto flex w-full min-w-0 flex-col gap-2 pt-1">
        {previousIndices.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">Previous</h3>
            <nav aria-label="Reel list" className="flex flex-wrap gap-1.5">
              {previousIndices.map(renderRailItem)}
            </nav>
          </div>
        ) : null}
        {upcomingIndices.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">Up next</h3>
            <nav aria-label="Upcoming reels" className="grid w-full grid-cols-1 gap-1.5 sm:grid-cols-3">
              {upcomingIndices.map(renderRailItem)}
            </nav>
          </div>
        ) : null}
        {reelCount === 0 ? <p className="text-sm text-zinc-400">No reels yet.</p> : null}
      </aside>
    </section>
  );
}
