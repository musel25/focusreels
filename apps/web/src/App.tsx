import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addStepBookmark,
  computeStreak,
  courseCoverage,
  createInitialState,
  createMemoryStorageAdapter,
  createStudyPlan,
  createWebLocalStorageAdapter,
  getTutorialProgressStats,
  getCourseBookmarks,
  isReelComplete,
  loadAppState,
  loadTranscriptCache,
  markReelCompleted,
  parseYouTubeUrl,
  previewResplit,
  removeStepBookmark,
  removeTranscriptCache,
  removeTutorial,
  resplitTutorial,
  saveAppState,
  saveTranscriptCache,
  setActiveVideo,
  toDateIso,
  unmarkReelCompleted,
  updateCourseCredit,
  updateAppSettings,
  updatePlaybackPosition,
  updateTutorialSettings,
  upsertTutorial,
  type AppSettings,
  type AppState,
  type FillerPanelSettings,
  type PlayerAdapter,
  type ReelEndBehavior,
  type ReelSegment,
  type ResplitPreview,
  type ResplitRequest,
  type StepBookmark,
  type StorageAdapter,
  type StudyPlanConfig,
  type TranscriptCue,
  type TutorialRecord,
  type WatchMode
} from '@focusreels/core';
import {
  ActivityHeatmap,
  AISettingsModal,
  BookmarksDialog,
  BTN_GHOST,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CelebrationModal,
  createMockPlayerAdapter,
  EmptyState,
  ImportTutorialWizard,
  playChime,
  ProgressHud,
  ReelsFeed,
  StudyPlanPanel,
  TutorialLibrary,
  YouTubeIFramePlayerAdapter,
  type CelebrationKind,
  type ImportTutorialInput
} from '@focusreels/ui';
import { analyzeVideoWithApi, fetchVideoFromApi, type FetchedVideo } from './api.js';
import { createDemoTutorial } from './demo.js';
import { CourseWorkspace } from './courses/CourseWorkspace.js';
import {
  buildImportedTutorial,
  carryOverProgress,
  clampIndex,
  dailyTargetCount,
  fullIndexOf,
  makeTutorialReelGenerator,
  messageOf,
  reelIndexForBookmark,
  visibleIndexOf,
  visibleReelsOf,
  withAiReels
} from './tutorial-helpers.js';

export interface AppProps {
  /** Persistence. Defaults to localStorage, or to memory when storage is blocked. */
  storageAdapter?: StorageAdapter;
  /** Creates the single persistent player. Defaults to the YouTube iframe, or the mock player with `?mockPlayer=1`. */
  createPlayer?: (container: HTMLElement) => PlayerAdapter;
  /** Used for every API call. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  /** Overrides today's date (`YYYY-MM-DD`). Used by tests. */
  todayIsoOverride?: string;
}

type View = 'courses' | 'course-plan' | 'watch' | 'plan' | 'library';

const COURSE_TABS: ReadonlyArray<{ value: View; label: string }> = [
  { value: 'courses', label: 'Library' },
  { value: 'course-plan', label: 'Plan' }
];

const REEL_TABS: ReadonlyArray<{ value: View; label: string }> = [
  { value: 'watch', label: 'Watch' },
  { value: 'plan', label: 'Plan' },
  { value: 'library', label: 'Library' }
];

function isCourseView(view: View): boolean {
  return view === 'courses' || view === 'course-plan';
}

function initialView(): View {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === 'reels'
    ? 'watch' : 'courses';
}

const PREVIEW_DEBOUNCE_MS = 350;
const MAX_PREVIEW_CACHE = 20;
const VIDEO_FETCH_TIMEOUT_MS = 15_000;

interface Celebration {
  kind: CelebrationKind;
  xpEarned: number;
}

interface PlaybackPoint {
  reelId: string;
  timeSec: number;
}

function createDefaultStorageAdapter(): StorageAdapter {
  try {
    return createWebLocalStorageAdapter();
  } catch {
    return createMemoryStorageAdapter();
  }
}

function usesMockPlayer(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('mockPlayer') === '1';
  } catch {
    return false;
  }
}

function defaultCreatePlayer(): (container: HTMLElement) => PlayerAdapter {
  if (usesMockPlayer()) {
    return () => createMockPlayerAdapter();
  }
  return (container) => new YouTubeIFramePlayerAdapter(container);
}

function defaultCoursePlayer(container: HTMLElement, onError: () => void): PlayerAdapter {
  return usesMockPlayer() ? createMockPlayerAdapter()
    : new YouTubeIFramePlayerAdapter(container, { nativeControls: true, onError });
}

function tutorialOf(state: AppState): TutorialRecord | undefined {
  const videoId = state.activeVideoId;
  return videoId !== null && Object.hasOwn(state.tutorials, videoId) ? state.tutorials[videoId] : undefined;
}

function withCourseProgress(state: AppState, tutorial: TutorialRecord): TutorialRecord {
  const id = tutorial.metadata.videoId;
  if (!state.courseState?.sources[id]) return tutorial;
  const coverage = courseCoverage(state, id);
  const completed = new Set(tutorial.completedReelIds);
  for (const reel of tutorial.reels) {
    if (isReelComplete(coverage, reel)) completed.add(reel.id);
  }
  return { ...tutorial, completedReelIds: [...completed], bookmarks: getCourseBookmarks(state, id) };
}

/** Feed index for a reel that the watch mode hides: the next visible reel. */
function landingFullIndex(reels: ReelSegment[], mode: WatchMode, fullIndex: number): number {
  return fullIndexOf(reels, mode, visibleIndexOf(reels, mode, fullIndex));
}

/**
 * Root component. Holds the app state, loads it on mount, and saves it after each change.
 * The Watch, Plan and Library tabs share one state object and one set of handlers.
 */
export function App(props: AppProps = {}) {
  const { fetchImpl, todayIsoOverride } = props;
  const [storage] = useState<StorageAdapter>(() => props.storageAdapter ?? createDefaultStorageAdapter());
  const [createPlayer] = useState(() => props.createPlayer ?? defaultCreatePlayer());
  const todayIso = todayIsoOverride ?? toDateIso(new Date());

  const [state, setState] = useState<AppState>(createInitialState);
  const stateRef = useRef<AppState>(state);
  const [hydrated, setHydrated] = useState(false);
  const [cuesByVideo, setCuesByVideo] = useState<Record<string, TranscriptCue[]>>({});
  const [view, setView] = useState<View>(initialView);
  const [celebration, setCelebration] = useState<Celebration | null>(null);
  const [playback, setPlayback] = useState<PlaybackPoint | null>(null);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [aiBusyVideoId, setAiBusyVideoId] = useState<string | null>(null);
  const [aiErrorState, setAiErrorState] = useState<{ videoId: string; message: string } | null>(null);
  const [aiNoticeState, setAiNoticeState] = useState<{ videoId: string; message: string } | null>(null);
  const aiInFlightRef = useRef(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [previewDurationSec, setPreviewDurationSec] = useState<number | undefined>(undefined);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewRequestIdRef = useRef(0);
  const previewCacheRef = useRef<Map<string, Promise<FetchedVideo>>>(new Map());
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [pendingResplitFocus, setPendingResplitFocus] = useState(false);
  const [resplitNotice, setResplitNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadAppState(storage)
      .then(async (loaded) => {
        if (cancelled) {
          return;
        }
        stateRef.current = loaded;
        setState(loaded);
        setHydrated(true);

        const activeId = loaded.activeVideoId;
        if (activeId) {
          const cachedCues = await loadTranscriptCache(storage, activeId);
          if (!cancelled && cachedCues.length > 0 && Object.hasOwn(stateRef.current.tutorials, activeId)) {
            setCuesByVideo((prev) => (prev[activeId] ? prev : { ...prev, [activeId]: cachedCues }));
          }
        }
      })
      .catch(() => {
        // Leave hydrated false so an empty initial state never overwrites persisted progress.
      });
    return () => {
      cancelled = true;
    };
  }, [storage]);

  useEffect(() => {
    if (!hydrated) {
      return;
    }
    saveAppState(storage, state).catch(() => undefined);
  }, [hydrated, state, storage]);

  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        clearTimeout(previewTimerRef.current);
      }
      previewAbortRef.current?.abort();
    };
  }, []);

  const handlePreviewUrlChange = useCallback(
    (validUrl: string | null) => {
      if (previewTimerRef.current !== null) {
        clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;

      const reqId = ++previewRequestIdRef.current;
      setPreviewDurationSec(undefined);
      if (!validUrl) {
        setPreviewLoading(false);
        return;
      }

      const cacheKey = parseYouTubeUrl(validUrl)?.videoId ?? validUrl;

      previewTimerRef.current = setTimeout(() => {
        previewTimerRef.current = null;
        if (previewRequestIdRef.current !== reqId) {
          return;
        }
        setPreviewLoading(true);
        let pending = previewCacheRef.current.get(cacheKey);
        if (!pending) {
          const controller = new AbortController();
          previewAbortRef.current = controller;
          if (previewCacheRef.current.size >= MAX_PREVIEW_CACHE) {
            const oldestKey = previewCacheRef.current.keys().next().value;
            if (oldestKey !== undefined) {
              previewCacheRef.current.delete(oldestKey);
            }
          }
          pending = fetchVideoFromApi(validUrl, fetchImpl, {
            signal: controller.signal,
            timeoutMs: VIDEO_FETCH_TIMEOUT_MS
          });
          previewCacheRef.current.set(cacheKey, pending);
        }
        pending
          .then((fetched) => {
            if (previewRequestIdRef.current !== reqId) {
              return;
            }
            setPreviewDurationSec(fetched.metadata.durationSec > 0 ? fetched.metadata.durationSec : undefined);
          })
          .catch(() => {
            previewCacheRef.current.delete(cacheKey);
            if (previewRequestIdRef.current === reqId) {
              setPreviewDurationSec(undefined);
            }
          })
          .finally(() => {
            if (previewRequestIdRef.current === reqId) {
              setPreviewLoading(false);
            }
          });
      }, PREVIEW_DEBOUNCE_MS);
    },
    [fetchImpl]
  );

  function selectView(nextView: View): void {
    if (isCourseView(view) !== isCourseView(nextView)) {
      const location = new URL(window.location.href);
      if (isCourseView(nextView)) location.searchParams.delete('view');
      else location.searchParams.set('view', 'reels');
      window.history.replaceState(null, '', location);
      setCelebration(null);
    }
    setView(nextView);
    if (nextView !== 'watch') {
      setBookmarksOpen(false);
    }
    if (nextView !== 'plan') {
      setResplitNotice(null);
      setPendingResplitFocus(false);
    }
  }

  function commit(next: AppState): void {
    stateRef.current = next;
    setState(next);
  }

  const updateState = useCallback((update: (current: AppState) => AppState) => {
    const next = update(stateRef.current);
    if (next !== stateRef.current) {
      stateRef.current = next;
      setState(next);
      // Course checkpoints can arrive while the browser is closing the page.
      if (hydrated) void saveAppState(storage, next).catch(() => undefined);
    }
  }, [hydrated, storage]);

  // ---------------------------------------------------------------------------
  // Derived values for the current render
  // ---------------------------------------------------------------------------

  const storedTutorial = tutorialOf(state);
  const tutorial = storedTutorial ? withCourseProgress(state, storedTutorial) : undefined;
  const visibleReels = tutorial ? visibleReelsOf(tutorial.reels, tutorial.watchMode) : [];
  const storedFullIndex = tutorial ? clampIndex(tutorial.currentReelIndex, tutorial.reels.length) : 0;
  const visibleIndex = tutorial ? visibleIndexOf(tutorial.reels, tutorial.watchMode, storedFullIndex) : 0;
  const activeReel: ReelSegment | undefined = visibleReels[visibleIndex];
  const dailyTarget = tutorial ? dailyTargetCount(tutorial, todayIso) : 0;
  const plan = tutorial
    ? createStudyPlan({
        videoId: tutorial.metadata.videoId,
        reels: tutorial.reels,
        completedReelIds: tutorial.completedReelIds,
        config: tutorial.planConfig,
        todayIso
      })
    : null;
  const streak = computeStreak(state.activityLog, todayIso);
  const todayCount = state.activityLog[todayIso]?.reelsCompleted ?? 0;

  const reelDurationSec = activeReel ? Math.max(0, activeReel.endSec - activeReel.startSec) : 0;
  const currentTimeSec =
    playback && activeReel && playback.reelId === activeReel.id ? playback.timeSec : (activeReel?.startSec ?? 0);
  const reelElapsedSec = activeReel ? clampOffset(currentTimeSec - activeReel.startSec, reelDurationSec) : 0;

  // ---------------------------------------------------------------------------
  // Watch handlers
  // ---------------------------------------------------------------------------

  function selectVisibleReel(index: number): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    const fullIndex = fullIndexOf(active.reels, active.watchMode, index);
    const reel = active.reels[fullIndex];
    if (!reel) {
      return;
    }
    commit(updatePlaybackPosition(current, active.metadata.videoId, fullIndex, reel.startSec));
  }

  function handleTimeUpdate(index: number, timeSec: number): void {
    setPlayback({ reelId: visibleReels[index]?.id ?? '', timeSec });
  }

  function completeReel(reel: ReelSegment): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active || !active.reels.some((candidate) => candidate.id === reel.id)) {
      return;
    }
    if (stateRef.current.courseState?.sources[active.metadata.videoId] &&
        isReelComplete(courseCoverage(current, active.metadata.videoId), reel)) return;
    const result = markReelCompleted(
      current,
      active.metadata.videoId,
      reel.id,
      todayIso,
      dailyTargetCount(active, todayIso)
    );
    if (!result.newlyCompleted) {
      return;
    }
    commit(result.state);
    if (result.xpEarned === 0) {
      return;
    }
    const kind: CelebrationKind | null = result.dailyGoalCompleted
      ? 'daily-goal'
      : result.setCompleted
        ? 'set'
        : null;
    playChime(kind ?? 'reel', current.settings.soundEnabled);
    if (kind) {
      setCelebration({ kind, xpEarned: result.xpEarned });
    }
  }

  function toggleReelDone(reel: ReelSegment): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    if (active.completedReelIds.includes(reel.id)) {
      commit(unmarkReelCompleted(current, active.metadata.videoId, reel.id));
      return;
    }
    const courseSource = current.courseState?.sources[active.metadata.videoId];
    if (courseSource && isReelComplete(courseCoverage(current, active.metadata.videoId), reel)) {
      commit(updateCourseCredit(current, active.metadata.videoId, reel, 'undo'));
      return;
    }
    completeReel(reel);
  }

  function addBookmark(fields: Pick<StepBookmark, 'reelId' | 'timestampSec' | 'title' | 'note'>): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    const videoId = active.metadata.videoId;
    commit(addStepBookmark(current, videoId, { videoId, ...fields }));
  }

  function addBookmarkFromFeed(reel: ReelSegment, timestampSec: number): void {
    addBookmark({ reelId: reel.id, timestampSec, title: reel.title, note: reel.summary ?? '' });
  }

  function addBookmarkFromDrawer(note: string): void {
    if (!activeReel) {
      return;
    }
    addBookmark({ reelId: activeReel.id, timestampSec: currentTimeSec, title: activeReel.title, note });
  }

  function jumpToBookmark(bookmark: StepBookmark): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    const fullIndex = reelIndexForBookmark(active.reels, bookmark);
    const reel = active.reels[fullIndex];
    if (!reel) {
      return;
    }
    const visible = visibleReelsOf(active.reels, active.watchMode);
    const isHiddenInMode = !visible.some((candidate) => candidate.id === reel.id);
    const baseState = isHiddenInMode
      ? updateTutorialSettings(current, active.metadata.videoId, { watchMode: 'full' })
      : current;
    commit(updatePlaybackPosition(baseState, active.metadata.videoId, fullIndex, reel.startSec));
  }

  function deleteBookmark(bookmarkId: string): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    const videoId = active.metadata.videoId;
    const library = current.courseState;
    const source = library?.sources[videoId];
    if (library && source?.bookmarks.some((bookmark) => bookmark.id === bookmarkId)) {
      commit({ ...current, courseState: { ...library, sources: { ...library.sources, [videoId]: {
        ...source, bookmarks: source.bookmarks.filter((bookmark) => bookmark.id !== bookmarkId)
      } } } });
    } else {
      commit(removeStepBookmark(current, videoId, bookmarkId));
    }
  }

  function changeWatchMode(mode: WatchMode): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    const videoId = active.metadata.videoId;
    const next = updateTutorialSettings(current, videoId, { watchMode: mode });
    const fullIndex = clampIndex(active.currentReelIndex, active.reels.length);
    const landing = landingFullIndex(active.reels, mode, fullIndex);
    const reel = active.reels[landing];
    commit(reel ? updatePlaybackPosition(next, videoId, landing, reel.startSec) : next);
  }

  function changeEndBehavior(behavior: ReelEndBehavior): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    commit(updateTutorialSettings(current, active.metadata.videoId, { reelEndBehavior: behavior }));
  }

  function updateFiller(patch: Partial<FillerPanelSettings>): void {
    const current = stateRef.current;
    commit(updateAppSettings(current, { fillerPanel: { ...current.settings.fillerPanel, ...patch } }));
  }

  function changePlaybackRate(rate: number): void {
    const current = stateRef.current;
    commit(updateAppSettings(current, { playbackRate: rate }));
  }

  // ---------------------------------------------------------------------------
  // Plan handlers
  // ---------------------------------------------------------------------------

  const activeVideoId = tutorial?.metadata.videoId ?? null;
  const aiBusy = activeVideoId !== null && aiBusyVideoId === activeVideoId;
  const aiError =
    activeVideoId !== null && aiErrorState?.videoId === activeVideoId ? aiErrorState.message : null;
  const aiNotice =
    activeVideoId !== null && aiNoticeState?.videoId === activeVideoId ? aiNoticeState.message : null;

  function replan(config: StudyPlanConfig): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    setAiNoticeState(null);
    commit(updateTutorialSettings(current, active.metadata.videoId, { planConfig: config }));
  }

  function jumpToVisibleReel(index: number): void {
    setView('watch');
    selectVisibleReel(index);
  }

  const stateWithLatestPlayback = useCallback(
    (base: AppState, active: TutorialRecord): AppState => {
      if (!playback || !activeReel || playback.reelId !== activeReel.id) {
        return base;
      }
      return updatePlaybackPosition(base, active.metadata.videoId, storedFullIndex, playback.timeSec);
    },
    [activeReel, playback, storedFullIndex]
  );

  const handlePreviewResplit = useCallback(
    (request: ResplitRequest): ResplitPreview => {
      const current = stateRef.current;
      const active = tutorialOf(current);
      if (!active) {
        return {
          reelsBefore: 0,
          reelsAfter: 0,
          completedBefore: 0,
          completedAfter: 0,
          frozenCount: 0,
          reopenedCount: 0,
          bookmarkCount: 0,
          bookmarksRemapped: 0,
          resumeReelNumber: 1,
          resumeTimeSec: 0
        };
      }
      const cues = cuesByVideo[active.metadata.videoId] ?? [];
      const synced = stateWithLatestPlayback(current, active);
      return previewResplit(
        synced,
        active.metadata.videoId,
        request,
        makeTutorialReelGenerator(active, cues),
        new Date().toISOString()
      );
    },
    [cuesByVideo, stateWithLatestPlayback]
  );

  function handleApplyResplit(request: ResplitRequest): void {
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    const videoId = active.metadata.videoId;
    const cues = cuesByVideo[videoId] ?? [];
    const synced = stateWithLatestPlayback(current, active);
    const outcome = resplitTutorial(
      synced,
      videoId,
      request,
      makeTutorialReelGenerator(active, cues),
      new Date().toISOString()
    );
    commit(outcome.state);
    setPlayback(null);
    setAiNoticeState(null);
    const updated = outcome.state.tutorials[videoId];
    setResplitNotice(
      updated
        ? `Updated to ${updated.reels.length} reels (${updated.completedReelIds.length} completed kept). Progress and XP preserved.`
        : 'Split updated.'
    );
  }

  function openResplitFromWatch(): void {
    setResplitNotice(null);
    setPendingResplitFocus(true);
    selectView('plan');
  }

  const clearPendingResplitFocus = useCallback(() => {
    setPendingResplitFocus(false);
  }, []);

  async function runAiAnalysis(): Promise<void> {
    if (aiInFlightRef.current) {
      return;
    }
    const current = stateRef.current;
    const active = tutorialOf(current);
    if (!active) {
      return;
    }
    const videoId = active.metadata.videoId;
    setAiErrorState(null);
    setAiNoticeState(null);
    if (current.settings.ai.provider === 'none') {
      setAiErrorState({ videoId, message: 'Choose an AI provider in AI Settings first.' });
      setAiSettingsOpen(true);
      return;
    }

    aiInFlightRef.current = true;
    setAiBusyVideoId(videoId);
    try {
      let transcript = cuesByVideo[videoId] ?? [];
      let refreshedMeta = active.metadata;

      if (transcript.length === 0) {
        try {
          const fetched = await fetchVideoFromApi(videoId, fetchImpl);
          if (fetched.cues.length > 0 && Object.hasOwn(stateRef.current.tutorials, videoId)) {
            transcript = fetched.cues;
            setCuesByVideo((prev) => ({ ...prev, [videoId]: fetched.cues }));
            void saveTranscriptCache(storage, videoId, fetched.cues);
          }
          if (fetched.metadata.durationSec > 0) {
            refreshedMeta = {
              ...active.metadata,
              ...fetched.metadata
            };
          }
        } catch {
          // API unavailable; fall through to the missing-captions error below.
        }
      }

      if (transcript.length === 0) {
        setAiErrorState({
          videoId,
          message: 'This video has no captions, so the AI filter cannot run. Import the video again.'
        });
        return;
      }

      const result = await analyzeVideoWithApi(
        {
          videoId,
          videoTitle: refreshedMeta.title || undefined,
          durationSec: refreshedMeta.durationSec,
          cues: transcript,
          targetSegmentSec: active.segmentConfig?.targetSegmentSec ?? current.settings.defaultSegmentSec,
          aiConfig: current.settings.ai
        },
        fetchImpl
      );
      if (result.reels.length === 0) {
        setAiErrorState({
          videoId,
          message: 'The AI did not return any reels. Try again or choose another provider.'
        });
        return;
      }
      const latest = stateRef.current;
      const latestTutorial = latest.tutorials[videoId];
      if (!latestTutorial) {
        return;
      }
      const nextTutorial = withAiReels(
        { ...latestTutorial, metadata: refreshedMeta, transcriptStatus: 'available' },
        result.reels
      );
      commit(upsertTutorial(latest, nextTutorial));
      const coreCount = result.reels.filter((r) => r.relevance === 'core').length;
      const exampleCount = result.reels.filter((r) => r.relevance === 'example').length;
      const fillerCount = result.reels.filter((r) => r.relevance === 'filler').length;
      setAiNoticeState({
        videoId,
        message: `AI split complete: ${result.reels.length} topics (${coreCount} core, ${exampleCount} example, ${fillerCount} filler).`
      });
    } catch (error) {
      setAiErrorState({ videoId, message: messageOf(error, 'AI analysis failed.') });
    } finally {
      aiInFlightRef.current = false;
      setAiBusyVideoId((prev) => (prev === videoId ? null : prev));
    }
  }

  // ---------------------------------------------------------------------------
  // Library handlers
  // ---------------------------------------------------------------------------

  function activateTutorial(next: TutorialRecord, nextCues: TranscriptCue[]): void {
    const current = stateRef.current;
    const merged = carryOverProgress(current.tutorials[next.metadata.videoId], next);
    commit(setActiveVideo(upsertTutorial(current, merged), next.metadata.videoId));
    setCuesByVideo((previous) => ({ ...previous, [next.metadata.videoId]: nextCues }));
    if (nextCues.length > 0) {
      void saveTranscriptCache(storage, next.metadata.videoId, nextCues);
    }
    setAiErrorState(null);
    setAiNoticeState(null);
    setResplitNotice(null);
    setPlayback(null);
    setView('watch');
  }

  function loadDemo(): void {
    const demo = createDemoTutorial(todayIso);
    activateTutorial(demo.tutorial, demo.cues);
  }

  async function importVideo(input: ImportTutorialInput): Promise<void> {
    if (previewTimerRef.current !== null) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    previewRequestIdRef.current += 1;
    setPreviewLoading(false);

    setImportBusy(true);
    setImportError(null);
    const cacheKey = input.videoId || input.url;
    let fetched: FetchedVideo | null = null;
    try {
      const cached = previewCacheRef.current.get(cacheKey);
      if (cached) {
        // Detach the preview abort controller so this shared in-flight request completes for import.
        previewAbortRef.current = null;
        fetched = await cached;
      } else {
        fetched = await fetchVideoFromApi(input.url, fetchImpl, { timeoutMs: VIDEO_FETCH_TIMEOUT_MS });
      }
    } catch {
      previewCacheRef.current.delete(cacheKey);
      fetched = null;
    }
    try {
      const built = buildImportedTutorial(input, fetched, todayIso, new Date().toISOString());
      previewCacheRef.current.delete(cacheKey);
      setPreviewDurationSec(undefined);
      activateTutorial(built.tutorial, built.cues);
    } catch (error) {
      setImportError(messageOf(error, 'Could not import this video.'));
    } finally {
      setImportBusy(false);
    }
  }

  function openTutorial(videoId: string): void {
    commit(setActiveVideo(stateRef.current, videoId));
    setPlayback(null);
    setAiNoticeState(null);
    setAiErrorState(null);
    setResplitNotice(null);
    setView('watch');
    if (!cuesByVideo[videoId]) {
      void loadTranscriptCache(storage, videoId).then((cachedCues) => {
        if (cachedCues.length > 0 && Object.hasOwn(stateRef.current.tutorials, videoId)) {
          setCuesByVideo((prev) => (prev[videoId] ? prev : { ...prev, [videoId]: cachedCues }));
        }
      });
    }
  }

  function deleteTutorial(videoId: string): void {
    commit(removeTutorial(stateRef.current, videoId));
    void removeTranscriptCache(storage, videoId);
    setCuesByVideo((previous) => {
      const { [videoId]: _removed, ...remaining } = previous;
      return remaining;
    });
  }

  function saveSettings(patch: Partial<AppSettings>): void {
    commit(updateAppSettings(stateRef.current, patch));
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const shellContainerClass =
    view === 'watch'
      ? 'mx-auto w-full max-w-[1680px] px-2 sm:px-4'
      : 'mx-auto w-full max-w-6xl px-4';
  const courseView = isCourseView(view);
  const tabs = courseView ? COURSE_TABS : REEL_TABS;

  function renderWatch() {
    if (!tutorial) {
      return (
        <div className="py-10">
          <EmptyState
            title="Nothing to watch yet"
            description="Import a YouTube tutorial, or load the demo to explore every screen."
            actions={
              <>
                <button type="button" className={BTN_PRIMARY} onClick={() => selectView('library')}>
                  Import a video
                </button>
                <button type="button" className={BTN_SECONDARY} onClick={loadDemo}>
                  Load Demo
                </button>
              </>
            }
          />
        </div>
      );
    }

    if (!activeReel) {
      return <p className="py-6 text-sm text-fg-3">This tutorial has no reels yet.</p>;
    }

    const stats = getTutorialProgressStats(tutorial);
    const videoId = tutorial.metadata.videoId;
    const manualCourseCredit = state.courseState?.sources[videoId]?.manual.some(
      (range) => range.startSec === activeReel.startSec && range.endSec === activeReel.endSec
    );
    const playedInCourse = tutorial.completedReelIds.includes(activeReel.id) &&
      !storedTutorial?.completedReelIds.includes(activeReel.id) && !manualCourseCredit;
    return (
      <div className="mx-auto flex w-full min-w-0 flex-col gap-2 overflow-x-clip">
        <ProgressHud
          key={tutorial.metadata.videoId}
          reelIndex={visibleIndex}
          totalReels={visibleReels.length}
          reelElapsedSec={reelElapsedSec}
          reelDurationSec={reelDurationSec}
          todayCompletedCount={todayCount}
          todayTargetCount={dailyTarget}
          reelsPerSet={tutorial.planConfig.reelsPerSet}
          totalCompletedCount={stats.completedCount}
          remainingSec={stats.remainingSec}
          streakDays={streak.currentStreak}
          xp={state.xp}
        />

        <ReelsFeed
          videoId={tutorial.metadata.videoId}
          reels={visibleReels}
          currentReelIndex={visibleIndex}
          completedReelIds={tutorial.completedReelIds}
          watchMode={tutorial.watchMode}
          reelEndBehavior={tutorial.reelEndBehavior}
          playbackRate={state.settings.playbackRate}
          fillerPlaybackRate={state.settings.fillerPlaybackRate}
          fillerPanel={state.settings.fillerPanel}
          createPlayer={createPlayer}
          onSelectReel={selectVisibleReel}
          onCompleteReel={completeReel}
          onToggleComplete={playedInCourse ? undefined : toggleReelDone}
          onBookmarkReel={addBookmarkFromFeed}
          onTimeUpdate={handleTimeUpdate}
          onUpdateFillerPanel={updateFiller}
          onChangeWatchMode={changeWatchMode}
          onChangeEndBehavior={changeEndBehavior}
          onChangePlaybackRate={changePlaybackRate}
          onOpenResplit={openResplitFromWatch}
          onRunAIAnalysis={() => void runAiAnalysis()}
          isAnalyzingAI={aiBusy}
          aiAvailable={state.settings.ai.provider !== 'none'}
          aiNotice={aiNotice}
          aiError={aiError}
          bookmarkCount={tutorial.bookmarks.length}
          bookmarksOpen={bookmarksOpen}
          onToggleBookmarks={() => setBookmarksOpen((open) => !open)}
        />

        <BookmarksDialog
          isOpen={bookmarksOpen}
          onClose={() => setBookmarksOpen(false)}
          bookmarks={tutorial.bookmarks}
          activeReel={activeReel}
          currentTimeSec={currentTimeSec}
          onAddBookmark={addBookmarkFromDrawer}
          onJumpToBookmark={(bookmark) => {
            jumpToBookmark(bookmark);
            setBookmarksOpen(false);
          }}
          onDeleteBookmark={deleteBookmark}
        />
      </div>
    );
  }

  function renderPlan() {
    if (!tutorial || !plan) {
      return (
        <div className="space-y-6">
          <EmptyState
            title="No study plan yet"
            description="Import a tutorial or load the demo to build a calm daily schedule."
            actions={
              <>
                <button type="button" className={BTN_PRIMARY} onClick={() => selectView('library')}>
                  Import a video
                </button>
                <button type="button" className={BTN_SECONDARY} onClick={loadDemo}>
                  Load Demo
                </button>
              </>
            }
          />
          <ActivityHeatmap activityLog={state.activityLog} todayIso={todayIso} days={28} />
        </div>
      );
    }
    const cachedCues = cuesByVideo[tutorial.metadata.videoId] ?? [];
    return (
      <StudyPlanPanel
        key={tutorial.metadata.videoId}
        tutorial={tutorial}
        plan={plan}
        todayIso={todayIso}
        fillerPlaybackRate={state.settings.fillerPlaybackRate}
        isAnalyzingAI={aiBusy}
        aiAvailable={state.settings.ai.provider !== 'none'}
        aiNotice={aiNotice}
        aiError={aiError}
        onReplan={replan}
        onChangeWatchMode={changeWatchMode}
        onRunAIAnalysis={() => void runAiAnalysis()}
        onOpenAISettings={() => setAiSettingsOpen(true)}
        onJumpToReel={jumpToVisibleReel}
        onPreviewResplit={handlePreviewResplit}
        onApplyResplit={handleApplyResplit}
        hasTranscriptOrChapters={
          cachedCues.length > 0 || (tutorial.metadata.chapters?.length ?? 0) > 0
        }
        focusResplitOnMount={pendingResplitFocus}
        onResplitFocused={clearPendingResplitFocus}
        resplitNotice={resplitNotice}
        activitySlot={<ActivityHeatmap activityLog={state.activityLog} todayIso={todayIso} days={28} />}
      />
    );
  }

  function renderLibrary() {
    return (
      <div className="space-y-8">
        <ImportTutorialWizard
          defaultSegmentSec={state.settings.defaultSegmentSec}
          defaultReelsPerSet={state.settings.defaultReelsPerSet}
          knownDurationSec={previewDurationSec}
          onValidUrlChange={handlePreviewUrlChange}
          isPreviewLoading={previewLoading}
          isLoading={importBusy}
          error={importError}
          onImport={importVideo}
        />
        <TutorialLibrary
          tutorials={Object.values(state.tutorials).map((record) => withCourseProgress(state, record))}
          activeVideoId={state.activeVideoId}
          onSelectTutorial={openTutorial}
          onDeleteTutorial={deleteTutorial}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-fg">
      <header className="sticky top-0 z-30 border-b border-line bg-overlay backdrop-blur-md">
        <div
          className={`${shellContainerClass} flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-1.5`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-accent" />
            <h1 className="shrink-0 text-base font-bold tracking-tight text-fg">FocusReels</h1>
            <p className="max-w-[11rem] truncate text-xs text-fg-3 sm:max-w-xs" aria-live="polite">
              {courseView ? null : tutorial ? tutorial.metadata.title : 'Classic reels'}
            </p>
          </div>

          <nav aria-label="Sections" className="order-3 w-full sm:order-2 sm:w-auto">
            <div
              role="tablist"
              className="flex w-full items-center gap-0.5 rounded-full border border-line bg-sunken p-0.5 sm:w-auto"
            >
              {tabs.map((item, index) => (
                <button
                  key={item.value}
                  ref={(node) => {
                    tabRefs.current[index] = node;
                  }}
                  id={`tab-${item.value}`}
                  type="button"
                  role="tab"
                  tabIndex={view === item.value ? 0 : -1}
                  aria-selected={view === item.value}
                  aria-controls="panel-main"
                  onClick={() => selectView(item.value)}
                  onKeyDown={(event) => {
                    let nextIndex: number | null = null;
                    if (event.key === 'ArrowRight') {
                      nextIndex = (index + 1) % tabs.length;
                    } else if (event.key === 'ArrowLeft') {
                      nextIndex = (index - 1 + tabs.length) % tabs.length;
                    } else if (event.key === 'Home') {
                      nextIndex = 0;
                    } else if (event.key === 'End') {
                      nextIndex = tabs.length - 1;
                    }
                    if (nextIndex !== null) {
                      event.preventDefault();
                      const nextTab = tabs[nextIndex];
                      if (nextTab) {
                        selectView(nextTab.value);
                        tabRefs.current[nextIndex]?.focus();
                      }
                    }
                  }}
                  className={`${courseView ? 'h-10 text-sm' : 'h-8 text-xs'} flex-1 rounded-full px-3.5 font-medium transition-colors duration-150 sm:flex-none ${
                    view === item.value
                      ? 'bg-raised text-fg'
                      : 'text-fg-3 hover:text-fg-2'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </nav>

          {courseView ? (
            <details className="relative order-2 shrink-0 sm:order-3">
              <summary className={BTN_GHOST.replace('h-8', 'min-h-11') + ' cursor-pointer list-none'}>More options</summary>
              <div className="absolute right-0 top-full z-10 mt-1 min-w-40 rounded-lg border border-line-strong bg-raised p-1 shadow-float">
                <button className={BTN_GHOST.replace('h-8', 'min-h-11') + ' w-full justify-start'} type="button"
                  onClick={() => selectView('watch')}>Classic reels</button>
              </div>
            </details>
          ) : (
            <div className="order-2 flex shrink-0 flex-wrap items-center gap-1 sm:order-3">
              <button type="button" className={BTN_GHOST} onClick={() => selectView('courses')}>Back to courses</button>
              <button type="button" className={BTN_GHOST} onClick={loadDemo}>Load Demo</button>
              <button type="button" className={BTN_GHOST} onClick={() => setAiSettingsOpen(true)}>AI Settings</button>
            </div>
          )}
        </div>
      </header>

      <main className={`${shellContainerClass} ${view === 'watch' ? 'py-2' : 'py-6'}`}>
        <div role="tabpanel" id="panel-main" aria-labelledby={`tab-${view}`}>
          {courseView && hydrated ? <CourseWorkspace state={state} onChange={updateState}
            section={view === 'courses' ? 'library' : 'plan'}
            onSectionChange={(section) => selectView(section === 'library' ? 'courses' : 'course-plan')}
            fetchImpl={fetchImpl} todayIsoOverride={todayIsoOverride}
            createPlayer={props.createPlayer ?? defaultCoursePlayer} /> : null}
          {view === 'watch' ? renderWatch() : null}
          {view === 'plan' ? renderPlan() : null}
          {view === 'library' ? renderLibrary() : null}
        </div>
      </main>

      {celebration ? (
        <CelebrationModal
          kind={celebration.kind}
          xpEarned={celebration.xpEarned}
          streakDays={streak.currentStreak}
          todayCompletedCount={todayCount}
          todayTargetCount={Math.max(1, dailyTarget)}
          bonusCount={5}
          onStopForToday={() => {
            setCelebration(null);
            selectView('plan');
          }}
          onContinueBonus={() => setCelebration(null)}
          onDismiss={() => setCelebration(null)}
        />
      ) : null}

      <AISettingsModal
        isOpen={aiSettingsOpen}
        settings={state.settings}
        onSave={saveSettings}
        onClose={() => setAiSettingsOpen(false)}
      />
    </div>
  );
}

/** Keeps a playback offset inside `[0, durationSec]`. Returns 0 for invalid input. */
function clampOffset(offsetSec: number, durationSec: number): number {
  if (!Number.isFinite(offsetSec) || durationSec <= 0) {
    return 0;
  }
  return Math.min(Math.max(0, offsetSec), durationSec);
}
