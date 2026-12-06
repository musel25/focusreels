import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addStepBookmark,
  computeStreak,
  createInitialState,
  createMemoryStorageAdapter,
  createStudyPlan,
  createWebLocalStorageAdapter,
  getTutorialProgressStats,
  loadAppState,
  loadTranscriptCache,
  markReelCompleted,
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
  BookmarksDrawer,
  CelebrationModal,
  createMockPlayerAdapter,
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

type View = 'watch' | 'plan' | 'library';

const VIEW_TABS: ReadonlyArray<{ value: View; label: string }> = [
  { value: 'watch', label: 'Watch' },
  { value: 'plan', label: 'Plan' },
  { value: 'library', label: 'Library' }
];

const BUTTON_PRIMARY =
  'inline-flex min-h-9 items-center rounded-lg bg-emerald-500 px-3.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300';
const BUTTON_SECONDARY =
  'inline-flex min-h-9 items-center rounded-lg border border-zinc-700 px-3 text-xs font-medium text-zinc-200 hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:text-sm';
const PANEL =
  'rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-zinc-100';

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
    // Storage is blocked (for example, in some private windows). Keep the app usable for this session.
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

function tutorialOf(state: AppState): TutorialRecord | undefined {
  const videoId = state.activeVideoId;
  return videoId !== null && Object.hasOwn(state.tutorials, videoId) ? state.tutorials[videoId] : undefined;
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
  // Handlers read the latest state from this ref. This keeps back-to-back events correct.
  const stateRef = useRef<AppState>(state);
  const [hydrated, setHydrated] = useState(false);
  const [cuesByVideo, setCuesByVideo] = useState<Record<string, TranscriptCue[]>>({});
  const [view, setView] = useState<View>('watch');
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
    // Storage errors must not break the UI. The app keeps working with in-memory state.
    saveAppState(storage, state).catch(() => undefined);
  }, [hydrated, state, storage]);

  useEffect(() => {
    if (!bookmarksOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setBookmarksOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [bookmarksOpen]);

  function selectView(nextView: 'watch' | 'plan' | 'library'): void {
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

  // ---------------------------------------------------------------------------
  // Derived values for the current render
  // ---------------------------------------------------------------------------

  const tutorial = tutorialOf(state);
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
    commit(removeStepBookmark(current, active.metadata.videoId, bookmarkId));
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

      // Auto-fetch captions on demand when a tutorial was imported earlier without captions cached.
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
      // Read the tutorial again. The user may have opened another one during the request.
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

  /** Stores a tutorial, keeps its progress when it is reloaded, and makes it the active one. */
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
    setImportBusy(true);
    setImportError(null);
    let fetched: FetchedVideo | null = null;
    try {
      fetched = await fetchVideoFromApi(input.url, fetchImpl);
    } catch {
      // The API is offline or returned an error. Use the offline fallback below.
      fetched = null;
    }
    try {
      const built = buildImportedTutorial(input, fetched, todayIso, new Date().toISOString());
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

  function renderWatch() {
    if (!tutorial) {
      return (
        <section className={`${PANEL} border-dashed text-center`} aria-labelledby="watch-empty-title">
          <h2 id="watch-empty-title" className="text-lg font-semibold">
            Nothing to watch yet
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
            Import a YouTube tutorial, or load the demo to explore every screen.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button type="button" className={BUTTON_PRIMARY} onClick={() => setView('library')}>
              Import a video
            </button>
            <button type="button" className={BUTTON_SECONDARY} onClick={loadDemo}>
              Load Demo
            </button>
          </div>
        </section>
      );
    }

    if (!activeReel) {
      return <p className="text-sm text-zinc-400">This tutorial has no reels yet.</p>;
    }

    const stats = getTutorialProgressStats(tutorial);
    return (
      <div className="mx-auto flex w-full min-w-0 flex-col gap-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <ProgressHud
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
          </div>
          <button
            type="button"
            aria-expanded={bookmarksOpen}
            onClick={() => setBookmarksOpen((open) => !open)}
            className={`${BUTTON_SECONDARY} shrink-0 self-start sm:self-center`}
          >
            {`Bookmarks (${tutorial.bookmarks.length})`}
          </button>
        </div>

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
          onToggleComplete={toggleReelDone}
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
        />

        {bookmarksOpen ? (
          <div
            className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-xs"
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setBookmarksOpen(false);
              }
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Saved bookmarks"
              className="flex h-full w-full max-w-md flex-col gap-3 overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-4 shadow-2xl"
            >
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setBookmarksOpen(false)}
                  className={BUTTON_SECONDARY}
                >
                  Close
                </button>
              </div>
              <BookmarksDrawer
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
          </div>
        ) : null}
      </div>
    );
  }

  function renderPlan() {
    if (!tutorial || !plan) {
      return (
        <section className={PANEL}>
          <h2 className="text-lg font-semibold">No study plan yet</h2>
          <p className="mt-2 text-sm text-zinc-400">Import a tutorial or load the demo to build a plan.</p>
        </section>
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
      />
    );
  }

  function renderLibrary() {
    return (
      <div className="space-y-8">
        <ImportTutorialWizard
          defaultSegmentSec={state.settings.defaultSegmentSec}
          defaultReelsPerSet={state.settings.defaultReelsPerSet}
          isLoading={importBusy}
          error={importError}
          onImport={importVideo}
        />
        <TutorialLibrary
          tutorials={Object.values(state.tutorials)}
          activeVideoId={state.activeVideoId}
          onSelectTutorial={openTutorial}
          onDeleteTutorial={deleteTutorial}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-50">
      <header className="sticky top-0 z-30 border-b border-white/10 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-1 sm:px-4">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="shrink-0 text-lg font-bold tracking-tight text-emerald-300">FocusReels</h1>
            <p className="max-w-[12rem] truncate text-xs text-zinc-400 sm:max-w-xs" aria-live="polite">
              {tutorial ? tutorial.metadata.title : 'No tutorial selected'}
            </p>
          </div>

          <nav aria-label="Sections" className="order-3 w-full sm:order-2 sm:w-auto">
            <div
              role="tablist"
              className="flex w-full items-center gap-1 rounded-full border border-white/10 bg-zinc-900/90 p-1 sm:w-auto"
            >
              {VIEW_TABS.map((item) => (
                <button
                  key={item.value}
                  id={`tab-${item.value}`}
                  type="button"
                  role="tab"
                  aria-selected={view === item.value}
                  aria-controls="panel-main"
                  onClick={() => selectView(item.value)}
                  className={`min-h-8 flex-1 rounded-full px-3.5 text-xs font-semibold transition-colors sm:flex-none ${
                    view === item.value
                      ? 'bg-emerald-500 text-zinc-950 shadow-sm'
                      : 'text-zinc-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </nav>

          <div className="order-2 flex shrink-0 items-center gap-1.5 sm:order-3">
            <button type="button" className={BUTTON_SECONDARY} onClick={loadDemo}>
              Load Demo
            </button>
            <button type="button" className={BUTTON_SECONDARY} onClick={() => setAiSettingsOpen(true)}>
              AI Settings
            </button>
          </div>
        </div>
      </header>

      <main className={view === 'watch' ? 'w-full px-2 py-1.5 sm:px-3' : 'mx-auto max-w-6xl px-4 py-6'}>
        <div role="tabpanel" id="panel-main" aria-labelledby={`tab-${view}`}>
          {view === 'watch' ? renderWatch() : null}
          {view === 'plan' ? (
            <div className="space-y-6">
              {renderPlan()}
              <ActivityHeatmap activityLog={state.activityLog} todayIso={todayIso} days={28} />
            </div>
          ) : null}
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
            setView('plan');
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
