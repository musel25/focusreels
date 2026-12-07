import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type TouchEvent as ReactTouchEvent,
  type WheelEvent as ReactWheelEvent
} from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  ListVideo,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pause,
  Play,
  Scissors,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2
} from 'lucide-react';
import {
  DEFAULT_FILLER_PRESETS,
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
import { ALERT_TEXT, NOTICE_TEXT, TACTILE_PRESS } from '../primitives/controls.js';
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
const OVERLAY_IDLE_MS = 2500;
const SPEED_TOAST_MS = 900;
const CENTER_FLASH_MS = 480;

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
  core: {
    label: 'Core',
    className: 'border border-accent/30 bg-accent-soft text-accent-text'
  },
  example: {
    label: 'Example',
    className: 'border border-tone-example/25 bg-tone-example/12 text-tone-example'
  },
  filler: {
    label: 'Filler',
    className: 'border border-dashed border-line-strong bg-fg/5 text-tone-filler'
  }
};

const RAIL_CIRCLE = `inline-flex size-11 items-center justify-center rounded-full border border-line bg-overlay text-fg-2 backdrop-blur-md hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`;
const RAIL_CIRCLE_ACTIVE = `inline-flex size-11 items-center justify-center rounded-full border border-accent/45 bg-accent-soft text-accent-text backdrop-blur-md hover:bg-accent-soft disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`;
const RAIL_HERO = `inline-flex size-12 sm:size-14 items-center justify-center rounded-full bg-accent text-accent-ink hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`;
const UTILITY_CHIP = `inline-flex h-8 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-xs font-medium text-fg-2 hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`;
const UTILITY_CHIP_ACTIVE = `inline-flex h-8 items-center gap-1.5 rounded-full border border-accent/50 bg-accent-soft px-3 text-xs font-medium text-accent-text hover:bg-accent-soft disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`;
const UTILITY_SELECT =
  'h-8 rounded-lg border border-line-strong bg-surface px-2.5 text-xs font-medium text-fg-2 transition-colors duration-150 hover:bg-raised hover:text-fg';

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
  /** Optional quick action inside the More menu to open Re-split in Plan. */
  onOpenResplit?: () => void;
  /** Optional 1-click AI topic split inside the More menu. */
  onRunAIAnalysis?: () => void;
  isAnalyzingAI?: boolean;
  aiAvailable?: boolean;
  aiNotice?: string | null;
  aiError?: string | null;
  /** Optional Bookmarks trigger rendered inside the utility bar. */
  bookmarkCount?: number;
  bookmarksOpen?: boolean;
  onToggleBookmarks?: () => void;
}

interface LiveState extends ReelsFeedProps {
  createPlayer: (container: HTMLElement) => PlayerAdapter;
  activeIndex: number;
  activeReel: ReelSegment | undefined;
  snapshot: PlayerStateSnapshot;
}

/**
 * Quiet Studio vertical reel feed on one persistent player.
 *
 * Reel changes inside the same video call `seekTo`. The iframe is never recreated.
 * Keyboard: ArrowDown/j next, ArrowUp/k previous, Space play/pause, [ / ] speed, f fullscreen, b bookmark, c complete.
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
    aiError = null,
    bookmarkCount,
    bookmarksOpen = false,
    onToggleBookmarks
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
  const [doneTick, setDoneTick] = useState(0);
  const [centerFlash, setCenterFlash] = useState<{ id: number; kind: 'play' | 'pause' } | null>(null);
  const [speedToast, setSpeedToast] = useState<string | null>(null);
  const [chromeRevealed, setChromeRevealed] = useState(true);
  const [openMenu, setOpenMenu] = useState<'none' | 'more' | 'reels'>('none');

  const stageRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuAnchorRef = useRef<HTMLDivElement>(null);
  const reelsTriggerRef = useRef<HTMLButtonElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<PlayerAdapter | null>(null);
  const loadedVideoIdRef = useRef<string | null>(null);
  const positionedReelIdRef = useRef<string | null>(null);
  const settlingReelIdRef = useRef<string | null>(null);
  const passCompletedReelIdRef = useRef<string | null>(null);
  const wheelLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speedToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevBaseRateRef = useRef<number | null>(null);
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

  // Show a brief centered speed chip when base playback speed changes (skip initial render).
  useEffect(() => {
    if (prevBaseRateRef.current === null) {
      prevBaseRateRef.current = baseRate;
      return;
    }
    if (prevBaseRateRef.current === baseRate) {
      return;
    }
    prevBaseRateRef.current = baseRate;
    setSpeedToast(`${baseRate}x`);
    if (speedToastTimerRef.current !== null) {
      clearTimeout(speedToastTimerRef.current);
    }
    speedToastTimerRef.current = setTimeout(() => {
      setSpeedToast(null);
      speedToastTimerRef.current = null;
    }, SPEED_TOAST_MS);
  }, [baseRate]);

  // Fade bottom stage metadata after 2.5s of uninterrupted playback; restore immediately on interaction or pause.
  const scheduleOverlayFade = useCallback((playing: boolean) => {
    if (idleTimerRef.current !== null) {
      clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    setChromeRevealed(true);
    if (playing) {
      idleTimerRef.current = setTimeout(() => {
        setChromeRevealed(false);
        idleTimerRef.current = null;
      }, OVERLAY_IDLE_MS);
    }
  }, []);

  useEffect(() => {
    scheduleOverlayFade(snapshot.isPlaying);
  }, [snapshot.isPlaying, activeReelId, scheduleOverlayFade]);

  useEffect(() => {
    return () => {
      if (idleTimerRef.current !== null) {
        clearTimeout(idleTimerRef.current);
      }
      if (speedToastTimerRef.current !== null) {
        clearTimeout(speedToastTimerRef.current);
      }
      if (wheelLockTimerRef.current !== null) {
        clearTimeout(wheelLockTimerRef.current);
      }
    };
  }, []);

  // Clear center play/pause flash via timer so it also clears under prefers-reduced-motion.
  const centerFlashId = centerFlash?.id ?? null;
  useEffect(() => {
    if (centerFlashId === null) {
      return;
    }
    const timer = setTimeout(() => {
      setCenterFlash((current) => (current?.id === centerFlashId ? null : current));
    }, CENTER_FLASH_MS);
    return () => clearTimeout(timer);
  }, [centerFlashId]);

  const closeMenu = useCallback((restoreFocusTo?: 'reels' | 'more') => {
    setOpenMenu('none');
    if (restoreFocusTo === 'reels') {
      reelsTriggerRef.current?.focus();
    } else if (restoreFocusTo === 'more') {
      moreTriggerRef.current?.focus();
    }
  }, []);

  // Move focus into an opened popover and close on Escape or outside click.
  useEffect(() => {
    if (openMenu === 'none') {
      return;
    }
    const firstFocusable = popoverRef.current?.querySelector<HTMLElement>(
      'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    firstFocusable?.focus();

    const handlePointerDown = (event: PointerEvent) => {
      if (menuAnchorRef.current && !menuAnchorRef.current.contains(event.target as Node)) {
        closeMenu();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMenu(openMenu);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu, closeMenu]);

  const effectiveFillerRate = Math.max(baseRate, fillerPlaybackRate ?? 2);
  const playbackRate = activeReel
    ? getPlaybackRateForReel(activeReel, watchMode, holding ? HOLD_RATE : baseRate, effectiveFillerRate)
    : baseRate;

  const canFullscreen =
    typeof document !== 'undefined' &&
    (document.fullscreenEnabled === true ||
      (document.fullscreenEnabled === undefined &&
        typeof Element !== 'undefined' &&
        typeof Element.prototype.requestFullscreen === 'function'));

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
      setCenterFlash((prev) => ({ id: (prev?.id ?? 0) + 1, kind: 'pause' }));
      player.pause();
      return;
    }
    const reel = current.activeReel;
    if (reel && current.snapshot.currentTimeSec >= reel.endSec - END_TOLERANCE_SEC) {
      seekToReelStart(reel);
    }
    setCenterFlash((prev) => ({ id: (prev?.id ?? 0) + 1, kind: 'play' }));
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
    setDoneTick((tick) => tick + 1);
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
      if (openMenu !== 'none' || isTextEntryTarget(event.target) || document.querySelector('[role="dialog"]')) {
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
  }, [openMenu, navigateBy, togglePlay, bookmark, completeAndNext, baseRate, setBaseRate, toggleFullscreen]);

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
    scheduleOverlayFade(snapshot.isPlaying);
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
  const elapsedPercent = reelDurationSec > 0 ? Math.min(100, Math.max(0, (reelOffsetSec / reelDurationSec) * 100)) : 0;
  const isCompleted = activeReel ? completedSet.has(activeReel.id) : false;
  const hasPrevious = activeIndex > 0;
  const hasNext = activeIndex < reelCount - 1;
  const badge = activeReel ? (RELEVANCE_BADGES[activeReel.relevance] ?? RELEVANCE_BADGES.core) : undefined;
  const fillerActive = fillerPanel.enabled;
  const isSideFiller = fillerActive && fillerPanel.position === 'side';
  const isTopFiller = fillerActive && fillerPanel.position === 'top';
  const isBottomFiller = fillerActive && fillerPanel.position === 'bottom';
  const isStackedFiller = isTopFiller || isBottomFiller;
  const overlayVisible = !snapshot.isPlaying || chromeRevealed;
  const fillerSpeed = normalizePlaybackSpeed(fillerPanel.playbackRate);
  const activeFillerPreset =
    DEFAULT_FILLER_PRESETS.find((item) => item.videoId === fillerPanel.videoId) ?? DEFAULT_FILLER_PRESETS[0];

  const fillerNode = <FillerVideoPanel settings={fillerPanel} onChange={onUpdateFillerPanel} compact />;

  const stageWrapperClass = isFullscreen
    ? isSideFiller
      ? 'grid h-screen w-screen max-w-none grid-cols-[minmax(0,2fr)_minmax(0,1fr)] overflow-hidden bg-sunken'
      : 'flex h-screen w-screen max-w-none flex-col overflow-hidden bg-sunken [--filler-h:22vh]'
    : isStackedFiller
      ? 'mx-auto flex w-full sm:w-[min(100%,calc((100dvh-var(--chrome-desktop)-var(--filler-h))*16/9))] flex-col overflow-hidden bg-sunken sm:rounded-xl sm:border sm:border-line [--filler-h:clamp(4.5rem,14dvh,7.25rem)]'
      : isSideFiller
        ? 'grid w-full grid-cols-1 overflow-hidden bg-sunken sm:rounded-xl sm:border sm:border-line lg:h-[calc(100dvh-var(--chrome-desktop))] lg:min-h-[480px] lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]'
        : 'relative mx-auto w-full sm:w-[min(100%,calc((100dvh-var(--chrome-desktop))*16/9))] overflow-hidden bg-sunken sm:rounded-xl sm:border sm:border-line';

  const videoBoxClass = isFullscreen
    ? 'relative min-h-0 flex-1 w-full overflow-hidden bg-sunken'
    : isSideFiller
      ? 'relative aspect-video w-full overflow-hidden bg-sunken lg:aspect-auto lg:h-full'
      : 'relative aspect-video w-full overflow-hidden bg-sunken';

  const fillerSlotClass = isTopFiller
    ? 'order-first h-[var(--filler-h)] w-full shrink-0 overflow-hidden bg-sunken'
    : isBottomFiller
      ? 'h-[var(--filler-h)] w-full shrink-0 overflow-hidden bg-sunken'
      : 'aspect-video w-full overflow-hidden bg-sunken lg:aspect-auto lg:h-full';

  return (
    <section aria-label="Reels feed" className="mx-auto flex w-full min-w-0 flex-col gap-2 text-fg">
      {/* Main row: dominant 16:9 stage + streamlined right rail on desktop; stacked with action bar directly under video on mobile */}
      <div className="flex w-full min-w-0 flex-col items-center justify-center gap-2 sm:flex-row sm:items-center sm:gap-4">
        {/* Stage container: full-bleed on mobile, crisp rounded-xl on sm+ */}
        <div className="-mx-2 flex w-[calc(100%+1rem)] min-w-0 flex-1 flex-col items-center sm:mx-0 sm:w-full">
          <div ref={stageRef} data-testid="shorts-stage" className={stageWrapperClass}>
            {/* Main tutorial video viewport (kept first in DOM so toggling/moving filler never remounts player) */}
            <div
              data-testid="video-stage"
              className={videoBoxClass}
              onPointerMove={() => scheduleOverlayFade(snapshot.isPlaying)}
              onPointerDown={() => scheduleOverlayFade(snapshot.isPlaying)}
              onFocus={() => scheduleOverlayFade(snapshot.isPlaying)}
            >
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
                  <span className="flex size-16 items-center justify-center rounded-full border border-line-strong bg-overlay text-fg backdrop-blur-md motion-safe:transition-transform motion-safe:duration-200 motion-safe:hover:scale-105">
                    <Play aria-hidden="true" className="ml-0.5 size-7 fill-current" />
                  </span>
                ) : null}

                {centerFlash ? (
                  <span
                    key={centerFlash.id}
                    className="pointer-events-none absolute flex size-16 items-center justify-center rounded-full border border-line-strong bg-overlay text-fg backdrop-blur-md motion-safe:animate-center-flash"
                  >
                    {centerFlash.kind === 'play' ? (
                      <Play aria-hidden="true" className="ml-0.5 size-7 fill-current" />
                    ) : (
                      <Pause aria-hidden="true" className="size-7 fill-current" />
                    )}
                  </span>
                ) : null}
              </div>

              {/* Subtle 2x Hold active indicator */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute left-3 top-3 z-20 rounded-full border border-accent/40 bg-overlay px-2.5 py-0.5 text-xs font-semibold tabular-nums text-accent-text backdrop-blur-md transition-opacity duration-150 ${
                  holding ? 'opacity-100' : 'opacity-0'
                }`}
              >
                2x
              </span>

              {/* Transient base-speed toast when stepping speed */}
              {speedToast ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-4 z-20 -translate-x-1/2 rounded-full border border-line-strong bg-overlay px-3 py-1 text-xs font-semibold tabular-nums text-fg backdrop-blur-md motion-safe:animate-fade-in"
                >
                  {speedToast}
                </span>
              ) : null}

              {/* On-screen Exit Fullscreen control inside fullscreen stage */}
              {isFullscreen ? (
                <button
                  type="button"
                  aria-label="Exit fullscreen"
                  onClick={toggleFullscreen}
                  className={`absolute right-3 top-3 z-30 inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-overlay px-3 text-xs font-medium text-fg backdrop-blur-md hover:bg-raised ${TACTILE_PRESS}`}
                >
                  <Minimize2 aria-hidden="true" className="size-4" />
                  Exit fullscreen
                </button>
              ) : null}

              {/* Quiet bottom overlay: fades cleanly while playing, leaving only the 2px hairline scrub track */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20">
                <div
                  className={`bg-gradient-to-t from-canvas/85 via-canvas/45 to-transparent px-4 pb-1 pt-10 transition-opacity duration-300 ease-calm ${
                    overlayVisible ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  <div className="flex items-end justify-between gap-3">
                    <article aria-live="polite" className="min-w-0 flex-1">
                      <div key={activeReel?.id ?? 'empty'} className="min-w-0 space-y-1 motion-safe:animate-rise-in">
                        <div className="flex flex-wrap items-center gap-2">
                          {badge ? (
                            <span
                              className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium backdrop-blur-sm ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          ) : null}
                          {onToggleComplete && activeReel ? (
                            <button
                              type="button"
                              aria-label={isCompleted ? 'Undo done' : 'Mark done'}
                              aria-pressed={isCompleted}
                              onClick={() => onToggleComplete(activeReel)}
                              className={`pointer-events-auto inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-xs font-medium backdrop-blur-sm ${TACTILE_PRESS} ${
                                isCompleted
                                  ? 'border-accent/40 bg-accent-soft text-accent-text'
                                  : 'border-line bg-overlay text-fg-2 hover:bg-raised hover:text-fg'
                              }`}
                            >
                              <Check aria-hidden="true" className="size-3.5" />
                              {isCompleted ? 'Done' : 'Mark done'}
                            </button>
                          ) : isCompleted ? (
                            <span className="inline-flex h-6 items-center gap-1 rounded-full border border-accent/40 bg-accent-soft px-2.5 text-xs font-medium text-accent-text backdrop-blur-sm">
                              <Check aria-hidden="true" className="size-3.5" />
                              Done
                            </span>
                          ) : null}
                          {activeReel ? (
                            <span className="text-xs font-medium tabular-nums text-fg-2">
                              {`${formatTimestamp(activeReel.startSec)} – ${formatTimestamp(activeReel.endSec)}`}
                            </span>
                          ) : null}
                        </div>

                        <h2
                          className="truncate text-base font-semibold tracking-tight text-fg"
                          title={activeReel?.title}
                        >
                          {activeReel?.title ?? 'No reel selected'}
                        </h2>
                        {activeReel?.summary ? (
                          <p className="truncate text-xs text-fg-2">{activeReel.summary}</p>
                        ) : null}
                      </div>
                    </article>

                    {canFullscreen && !isFullscreen ? (
                      <button
                        type="button"
                        aria-label="Fullscreen"
                        title="Fullscreen (f)"
                        onClick={toggleFullscreen}
                        className={`pointer-events-auto inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-line bg-overlay text-fg-2 backdrop-blur-md hover:bg-raised hover:text-fg ${TACTILE_PRESS}`}
                      >
                        <Maximize2 aria-hidden="true" className="size-4" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Hairline scrub row stays softly readable even while playing */}
                <div
                  className={`pointer-events-auto flex min-w-0 items-center gap-2.5 bg-canvas/55 px-4 pb-2 pt-0.5 text-xs tabular-nums text-fg-2 transition-opacity duration-300 ease-calm ${
                    overlayVisible ? 'opacity-100' : 'opacity-65'
                  }`}
                >
                  <span>{formatTimestamp(activeReel ? activeReel.startSec + reelOffsetSec : 0)}</span>
                  <input
                    type="range"
                    aria-label="Reel position"
                    min={0}
                    max={reelDurationSec}
                    step={0.1}
                    value={reelOffsetSec}
                    disabled={!activeReel}
                    style={{ '--elapsed': `${elapsedPercent}%` } as CSSProperties}
                    onChange={(event) => {
                      if (activeReel) {
                        playerRef.current?.seekTo(activeReel.startSec + Number(event.target.value));
                      }
                    }}
                    className="reel-scrub min-w-0 flex-1"
                  />
                  <span>{formatTimestamp(reelDurationSec)}</span>
                </div>
              </div>
            </div>

            {/* Single embedded zero-seam split-screen filler slot (order-first places it flush above video in top mode) */}
            {fillerActive ? <div className={fillerSlotClass}>{fillerNode}</div> : null}
          </div>
        </div>

        {/* Streamlined Action Rail: 1 hero circle + 3 quiet circles + 1 paired ↑/↓ pill */}
        <div
          role="group"
          aria-label="Reel actions"
          className="flex w-full shrink-0 items-center justify-between gap-2 px-1 sm:w-14 sm:flex-col sm:justify-center sm:gap-3 sm:px-0"
        >
          <div className="flex flex-col items-center gap-1 sm:mb-2">
            <button
              type="button"
              aria-label="Complete & Next"
              title="Complete & Next (c)"
              className={RAIL_HERO}
              onClick={completeAndNext}
              disabled={!activeReel}
            >
              <Check
                key={doneTick}
                aria-hidden="true"
                className={`size-6 stroke-2 [stroke-dasharray:24] ${
                  doneTick > 0 ? 'motion-safe:animate-check-draw' : ''
                }`}
              />
            </button>
            <span className="hidden text-xs font-medium text-accent-text sm:inline">Complete</span>
          </div>

          <div className="flex items-center gap-2 sm:flex-col sm:gap-3">
            <button
              type="button"
              aria-label={snapshot.isPlaying ? 'Pause' : 'Play'}
              title="Play / Pause (Space)"
              className={RAIL_CIRCLE}
              onClick={togglePlay}
              disabled={!activeReel}
            >
              {snapshot.isPlaying ? (
                <Pause aria-hidden="true" className="size-5" />
              ) : (
                <Play aria-hidden="true" className="ml-0.5 size-5" />
              )}
            </button>

            {onBookmarkReel ? (
              <button
                type="button"
                aria-label="Bookmark"
                title="Save step bookmark (b)"
                className={RAIL_CIRCLE}
                onClick={bookmark}
                disabled={!activeReel}
              >
                <Bookmark aria-hidden="true" className="size-5" />
              </button>
            ) : null}

            <button
              type="button"
              aria-label={snapshot.isMuted ? 'Unmute' : 'Mute'}
              aria-pressed={snapshot.isMuted}
              title={snapshot.isMuted ? 'Unmute' : 'Mute'}
              className={snapshot.isMuted ? RAIL_CIRCLE_ACTIVE : RAIL_CIRCLE}
              onClick={toggleMute}
            >
              {snapshot.isMuted ? (
                <VolumeX aria-hidden="true" className="size-5" />
              ) : (
                <Volume2 aria-hidden="true" className="size-5" />
              )}
            </button>
          </div>

          <span aria-hidden="true" className="hidden h-px w-6 bg-line sm:block" />

          <div
            role="group"
            aria-label="Scroll reels"
            className="inline-flex shrink-0 items-center divide-x divide-line overflow-hidden rounded-full border border-line bg-overlay backdrop-blur-md sm:flex-col sm:divide-x-0 sm:divide-y"
          >
            <button
              type="button"
              aria-label="Previous"
              title="Previous reel (↑)"
              className={`inline-flex size-11 items-center justify-center text-fg-2 hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`}
              onClick={() => navigateBy(-1)}
              disabled={!hasPrevious}
            >
              <ChevronUp aria-hidden="true" className="size-5" />
            </button>
            <button
              type="button"
              aria-label="Next"
              title="Next reel (↓)"
              className={`inline-flex size-11 items-center justify-center text-fg-2 hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`}
              onClick={() => navigateBy(1)}
              disabled={!hasNext}
            >
              <ChevronDown aria-hidden="true" className="size-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Single-row calm utility bar */}
      <div
        ref={menuAnchorRef}
        className="relative flex w-full flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-fg-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* Unified speed pill with press-and-hold 2x */}
          <div
            role="group"
            aria-label="Video speed"
            className="inline-flex h-8 items-center rounded-full border border-line-strong bg-surface p-0.5 text-fg"
          >
            <button
              type="button"
              aria-label="Slower video"
              title="Slower ([)"
              disabled={baseRate <= PLAYBACK_SPEED_STEPS[0]}
              onClick={() => setBaseRate(stepPlaybackSpeed(baseRate, -1))}
              className={`inline-flex size-7 items-center justify-center rounded-full text-sm font-medium text-fg-2 hover:bg-raised hover:text-fg disabled:opacity-50 ${TACTILE_PRESS}`}
            >
              −
            </button>
            <button
              type="button"
              aria-label="Reset video speed"
              title="Click to reset video speed to 1x"
              onClick={() => setBaseRate(1)}
              className="min-w-11 px-1 text-center text-xs font-medium tabular-nums text-fg hover:text-accent-text"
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
              className={`inline-flex size-7 items-center justify-center rounded-full text-sm font-medium text-fg-2 hover:bg-raised hover:text-fg disabled:opacity-50 ${TACTILE_PRESS}`}
            >
              +
            </button>
            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-line" />
            <button
              type="button"
              aria-label="2x Hold"
              aria-pressed={holding}
              title="Hold for 2x speed"
              onPointerDown={startHold}
              onPointerUp={endHold}
              onPointerLeave={endHold}
              onPointerCancel={endHold}
              onBlur={endHold}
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
              className={`inline-flex h-7 items-center justify-center rounded-full px-2 text-xs font-medium tabular-nums ${TACTILE_PRESS} ${
                holding ? 'bg-accent-soft text-accent-text' : 'text-fg-3 hover:bg-raised hover:text-fg'
              }`}
            >
              2x
            </button>
          </div>

          <select
            aria-label="Watch mode"
            value={watchMode}
            onChange={(event) => onChangeWatchMode(event.target.value as WatchMode)}
            className={UTILITY_SELECT}
          >
            {WATCH_MODE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value} className="bg-surface text-fg">
                {option.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            aria-label="Filler"
            aria-pressed={fillerPanel.enabled}
            title="Toggle split-screen filler video"
            onClick={() => onUpdateFillerPanel({ enabled: !fillerPanel.enabled })}
            className={fillerPanel.enabled ? UTILITY_CHIP_ACTIVE : UTILITY_CHIP}
          >
            <Sparkles aria-hidden="true" className="size-3.5" />
            Filler
          </button>

          {onToggleBookmarks !== undefined && bookmarkCount !== undefined ? (
            <button
              type="button"
              aria-expanded={bookmarksOpen}
              onClick={onToggleBookmarks}
              className={bookmarksOpen ? UTILITY_CHIP_ACTIVE : UTILITY_CHIP}
            >
              <Bookmark aria-hidden="true" className="size-3.5" />
              <span className="tabular-nums">{`Bookmarks (${bookmarkCount})`}</span>
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            ref={reelsTriggerRef}
            type="button"
            aria-expanded={openMenu === 'reels'}
            onClick={() => setOpenMenu((current) => (current === 'reels' ? 'none' : 'reels'))}
            className={openMenu === 'reels' ? UTILITY_CHIP_ACTIVE : UTILITY_CHIP}
          >
            <ListVideo aria-hidden="true" className="size-3.5" />
            Reels
          </button>

          <button
            ref={moreTriggerRef}
            type="button"
            aria-label="More options"
            aria-expanded={openMenu === 'more'}
            onClick={() => setOpenMenu((current) => (current === 'more' ? 'none' : 'more'))}
            className={openMenu === 'more' ? UTILITY_CHIP_ACTIVE : UTILITY_CHIP}
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </button>
        </div>

        {/* Reels list popover */}
        {openMenu === 'reels' ? (
          <div
            ref={popoverRef}
            className="absolute bottom-full right-0 z-30 mb-2 max-h-80 w-full max-w-md overflow-y-auto rounded-xl border border-line-strong bg-surface p-2 text-fg shadow-float motion-safe:animate-rise-in"
          >
            <aside aria-label="Reel rail">
              <div className="flex items-center justify-between px-2 pb-1.5 pt-1">
                <span className="eyebrow">Reels</span>
                <span className="text-xs tabular-nums text-fg-3">{`${reelCount} total`}</span>
              </div>
              {reelCount === 0 ? (
                <p className="px-2 py-3 text-sm text-fg-3">No reels yet.</p>
              ) : (
                <nav aria-label="Reel list" className="space-y-0.5">
                  {reels.map((reel, index) => {
                    const reelBadge = RELEVANCE_BADGES[reel.relevance] ?? RELEVANCE_BADGES.core;
                    const isCurrent = index === activeIndex;
                    return (
                      <button
                        key={reel.id}
                        type="button"
                        aria-current={isCurrent ? 'true' : undefined}
                        onClick={() => {
                          onSelectReel(index);
                          closeMenu('reels');
                        }}
                        className={`flex h-9 w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors duration-150 ${
                          isCurrent ? 'bg-raised text-fg' : 'text-fg-2 hover:bg-raised/60 hover:text-fg'
                        }`}
                      >
                        <span className="w-5 shrink-0 text-xs font-medium tabular-nums text-fg-3">{index + 1}</span>
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">{reel.title}</span>
                        <span className="shrink-0 text-xs tabular-nums text-fg-3">{formatTimestamp(reel.startSec)}</span>
                        {completedSet.has(reel.id) ? (
                          <Check aria-hidden="true" className="size-3.5 shrink-0 text-accent-text" />
                        ) : null}
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${reelBadge.className}`}>
                          {reelBadge.label}
                        </span>
                      </button>
                    );
                  })}
                </nav>
              )}
            </aside>
          </div>
        ) : null}

        {/* Secondary Watch actions popover (⋯) */}
        {openMenu === 'more' ? (
          <div
            ref={popoverRef}
            role="region"
            aria-label="More playback options"
            className="absolute bottom-full right-0 z-30 mb-2 w-72 space-y-3 rounded-xl border border-line-strong bg-surface p-3.5 text-fg shadow-float motion-safe:animate-rise-in"
          >
            <div className="space-y-1">
              <label className="block text-xs font-medium text-fg-3">
                <span className="mb-1 block">When a reel ends</span>
                <select
                  aria-label="When a reel ends"
                  value={reelEndBehavior}
                  onChange={(event) => onChangeEndBehavior(event.target.value as ReelEndBehavior)}
                  className="h-9 w-full rounded-lg border border-field bg-sunken px-2.5 text-xs text-fg"
                >
                  {END_BEHAVIOR_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value} className="bg-surface text-fg">
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {onOpenResplit || onRunAIAnalysis ? (
              <div className="flex flex-col gap-1.5 border-t border-line pt-2.5">
                {onRunAIAnalysis ? (
                  <button
                    type="button"
                    onClick={() => {
                      onRunAIAnalysis();
                      setOpenMenu('none');
                    }}
                    disabled={isAnalyzingAI}
                    aria-busy={isAnalyzingAI}
                    title={
                      aiAvailable
                        ? 'Split video into AI topics and tag filler'
                        : 'Configure AI provider to split by topics'
                    }
                    className={`inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-accent/40 bg-accent-soft px-3 text-xs font-semibold text-accent-text hover:bg-accent/20 disabled:pointer-events-none disabled:opacity-50 ${TACTILE_PRESS}`}
                  >
                    <Wand2 aria-hidden="true" className="size-4" />
                    {isAnalyzingAI ? 'AI splitting…' : 'AI Split'}
                  </button>
                ) : null}
                {onOpenResplit ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu('none');
                      onOpenResplit();
                    }}
                    className={`inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-line-strong px-3 text-xs font-medium text-fg-2 hover:bg-raised hover:text-fg ${TACTILE_PRESS}`}
                  >
                    <Scissors aria-hidden="true" className="size-4" />
                    Re-split
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Filler video settings */}
            <div className="space-y-2 border-t border-line pt-2.5">
              <span className="eyebrow block">Filler video</span>
              <select
                aria-label="Menu filler preset"
                value={activeFillerPreset?.videoId ?? ''}
                onChange={(event) => {
                  const next = DEFAULT_FILLER_PRESETS.find((item) => item.videoId === event.target.value);
                  if (next) {
                    onUpdateFillerPanel({ presetName: next.name, videoId: next.videoId });
                  }
                }}
                className="h-8 w-full rounded-lg border border-field bg-sunken px-2.5 text-xs text-fg"
              >
                {DEFAULT_FILLER_PRESETS.map((item) => (
                  <option key={item.videoId} value={item.videoId} className="bg-surface text-fg">
                    {item.name}
                  </option>
                ))}
              </select>

              <div className="flex items-center justify-between gap-2">
                <div role="group" aria-label="Menu filler position" className="inline-flex gap-1">
                  {(['top', 'bottom', 'side'] as const).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      aria-pressed={fillerPanel.position === pos}
                      onClick={() => onUpdateFillerPanel({ position: pos })}
                      className={`h-7 rounded-full border px-2.5 text-xs font-medium capitalize ${TACTILE_PRESS} ${
                        fillerPanel.position === pos
                          ? 'border-accent/50 bg-accent-soft text-accent-text'
                          : 'border-line-strong text-fg-3 hover:bg-raised hover:text-fg'
                      }`}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
                <span className="text-xs tabular-nums text-fg-3">{`${fillerSpeed}x`}</span>
              </div>
            </div>

            {/* Compact keyboard shortcuts */}
            <div className="border-t border-line pt-2.5 text-xs text-fg-3">
              <span className="eyebrow mb-1.5 block">Shortcuts</span>
              <p className="leading-relaxed">
                ↑/↓ reel · Space play · [ / ] speed · f fullscreen · b bookmark · c complete
              </p>
            </div>
          </div>
        ) : null}
      </div>

      {reelCount === 0 ? <p className="text-sm text-fg-3">No reels yet.</p> : null}

      {aiNotice ? (
        <p role="status" className={NOTICE_TEXT}>
          {aiNotice}
        </p>
      ) : null}
      {aiError ? (
        <p role="alert" className={ALERT_TEXT}>
          {aiError}
        </p>
      ) : null}
    </section>
  );
}
