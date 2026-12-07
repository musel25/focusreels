import type {
  AIProviderConfig,
  AppSettings,
  AppState,
  CourseDay,
  CourseLesson,
  CourseModule,
  CourseOutline,
  CoursePace,
  CourseRecord,
  CourseSourceProgress,
  CourseState,
  CourseUnavailable,
  DailyActivity,
  FillerPanelSettings,
  ReelSegment,
  SegmentConfig,
  StepBookmark,
  StorageAdapter,
  StudyPlanConfig,
  TimeRange,
  TranscriptCache,
  TranscriptCue,
  TutorialRecord,
  VideoMetadata,
  YouTubeChapter
} from '../types.js';
import { MAX_COURSE_FRAMES } from '../types.js';
import { localDateIso } from '../course/index.js';
import { mergeCourseRanges } from '../course/ranges.js';
import { diffDaysIso } from '../planner/dates.js';
import {
  createDefaultSettings,
  createInitialState,
  sanitizeSegmentConfig
} from '../progress/index.js';

export const STATE_STORAGE_KEY = 'focusreels:state:v1';
export const TRANSCRIPT_STORAGE_PREFIX = 'focusreels:transcript:v1:';

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const WATCH_MODES = ['full', 'smart-speed', 'essential'] as const;
const REEL_END_BEHAVIORS = ['auto-advance', 'loop', 'pause'] as const;
const RELEVANCE_TAGS = ['core', 'example', 'filler'] as const;
const SEGMENT_SOURCES = ['fixed', 'chapters', 'transcript', 'ai', 'topic-local', 'topic-ai'] as const;
const TRANSCRIPT_STATUSES = ['available', 'unavailable', 'unknown'] as const;
const PLAN_MODES = ['days', 'minutes-per-day'] as const;
const FILLER_POSITIONS = ['top', 'bottom', 'side'] as const;
const AI_PROVIDERS = ['none', 'gemini', 'openai-compatible', 'ollama'] as const;

// ---------------------------------------------------------------------------
// Storage adapters
// ---------------------------------------------------------------------------

/** In-memory adapter. Data is lost when the process or page reloads. */
export function createMemoryStorageAdapter(): StorageAdapter {
  const items = new Map<string, string>();
  return {
    async getItem(key) {
      return items.get(key) ?? null;
    },
    async setItem(key, value) {
      items.set(key, value);
    },
    async removeItem(key) {
      items.delete(key);
    }
  };
}

/**
 * Adapter over a synchronous key-value store. Defaults to `globalThis.localStorage`.
 * Throws when no storage is given and `localStorage` is not available.
 */
export function createWebLocalStorageAdapter(storage?: KeyValueStorage): StorageAdapter {
  const target = storage ?? resolveLocalStorage();
  if (!target) {
    throw new Error('localStorage is not available. Pass a storage object to createWebLocalStorageAdapter.');
  }
  return {
    async getItem(key) {
      return target.getItem(key);
    },
    async setItem(key, value) {
      target.setItem(key, value);
    },
    async removeItem(key) {
      target.removeItem(key);
    }
  };
}

function resolveLocalStorage(): KeyValueStorage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    // Some browsers throw when storage access is blocked.
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Load and save
// ---------------------------------------------------------------------------

/**
 * Loads app state from the adapter.
 *
 * - Missing key: returns `createInitialState()`.
 * - Corrupt JSON or a non-object root: returns `createInitialState()`.
 * - Partial or mistyped data: each field is checked and replaced by its default when invalid.
 *   Tutorials without a valid `metadata.videoId` are dropped.
 */
export async function loadAppState(adapter: StorageAdapter, key: string = STATE_STORAGE_KEY): Promise<AppState> {
  let raw: string | null;
  try {
    raw = await adapter.getItem(key);
  } catch {
    return createInitialState();
  }
  if (raw === null) {
    return createInitialState();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    try {
      await adapter.setItem(`${key}:corrupt`, raw);
    } catch {
      // Ignore backup write failures on quota/blocked storage.
    }
    return createInitialState();
  }

  return normalizeAppState(parsed);
}

/**
 * Serializes the state as JSON and writes it under `key`.
 * Strips `settings.ai.apiKey` so secret API keys are never written to plain-text storage.
 */
export async function saveAppState(adapter: StorageAdapter, state: AppState, key: string = STATE_STORAGE_KEY): Promise<void> {
  const { apiKey: _omittedApiKey, ...safeAi } = state.settings.ai;
  const persistedState: AppState = {
    ...state,
    settings: {
      ...state.settings,
      ai: safeAi
    }
  };
  await adapter.setItem(key, JSON.stringify(persistedState));
}

export function transcriptCacheKey(videoId: string): string {
  return `${TRANSCRIPT_STORAGE_PREFIX}${videoId}`;
}

export async function saveTranscriptCache(
  adapter: StorageAdapter,
  videoId: string,
  cues: TranscriptCue[],
  fetchedAtIso: string = new Date().toISOString()
): Promise<boolean> {
  if (!videoId) return false;
  const payload: TranscriptCache = { videoId, fetchedAtIso, cues };
  try {
    await adapter.setItem(transcriptCacheKey(videoId), JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export async function loadTranscriptCache(
  adapter: StorageAdapter,
  videoId: string
): Promise<TranscriptCue[]> {
  if (!videoId) return [];
  let raw: string | null;
  try {
    raw = await adapter.getItem(transcriptCacheKey(videoId));
  } catch {
    return [];
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || !Array.isArray(parsed.cues)) {
      return [];
    }
    return parsed.cues
      .map((entry): TranscriptCue | null => {
        if (!isRecord(entry) || !isString(entry.text)) return null;
        const startSec = optionalNum(entry.startSec);
        const durationSec = optionalNum(entry.durationSec);
        if (startSec === undefined || durationSec === undefined) return null;
        return { startSec: Math.max(0, startSec), durationSec: Math.max(0, durationSec), text: entry.text };
      })
      .filter(isDefined);
  } catch {
    return [];
  }
}

export async function removeTranscriptCache(adapter: StorageAdapter, videoId: string): Promise<void> {
  if (!videoId) return;
  try {
    await adapter.removeItem(transcriptCacheKey(videoId));
  } catch {
    // Ignore storage delete errors.
  }
}

// ---------------------------------------------------------------------------
// Normalization helpers
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isDefined<T>(value: T | null): value is T {
  return value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function optionalStr(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function optionalNum(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonNeg(value: unknown): number {
  return Math.max(0, num(value, 0));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

// ---------------------------------------------------------------------------
// Normalizers
// ---------------------------------------------------------------------------

function normalizeAppState(raw: unknown): AppState {
  if (!isRecord(raw)) {
    return createInitialState();
  }

  const tutorials = normalizeTutorials(raw.tutorials);
  const activeVideoId =
    isString(raw.activeVideoId) && Object.hasOwn(tutorials, raw.activeVideoId) ? raw.activeVideoId : null;
  const courseState = isRecord(raw.courseState) ? normalizeCourseState(raw.courseState) : undefined;

  return {
    tutorials,
    activeVideoId,
    activityLog: normalizeActivityLog(raw.activityLog),
    xp: num(raw.xp, 0),
    settings: normalizeSettings(raw.settings),
    ...(courseState !== undefined && { courseState })
  };
}

function normalizeCourseState(raw: Json): CourseState {
  const records: Record<string, CourseRecord> = {};
  const sources: Record<string, CourseSourceProgress> = {};
  if (isRecord(raw.records)) {
    for (const [id, entry] of Object.entries(raw.records)) {
      if (!id || id === '__proto__') continue;
      const record = normalizeCourseRecord(entry, id);
      if (record) records[id] = record;
    }
  }
  if (isRecord(raw.sources)) {
    for (const [videoId, entry] of Object.entries(raw.sources)) {
      if (!videoId || videoId === '__proto__' || !isRecord(entry)) continue;
      sources[videoId] = {
        played: mergeCourseRanges(normalizeTimeRanges(entry.played) ?? []),
        manual: (normalizeTimeRanges(entry.manual) ?? []).flatMap((range) => mergeCourseRanges([range])),
        bookmarks: asArray(entry.bookmarks).map((item) => normalizeBookmark(item, videoId)).filter(isDefined)
      };
    }
  }
  const folders = [...new Set([
    ...asArray(raw.folders).filter(isString).map((name) => name.trim().slice(0, 48)),
    ...Object.values(records).map((record) => record.collection ?? '')
  ].filter(Boolean))];
  return {
    records,
    sources,
    pendingJobIds: [...new Set(asArray(raw.pendingJobIds).filter(isString).filter(Boolean))],
    activeCourseId: isString(raw.activeCourseId) && Object.hasOwn(records, raw.activeCourseId) ? raw.activeCourseId : null,
    ...(folders.length > 0 && { folders })
  };
}

function normalizeCourseRecord(raw: unknown, id: string): CourseRecord | null {
  if (!isRecord(raw)) return null;
  const outline = normalizeCourseOutline(raw.outline);
  const pace = normalizeCoursePace(raw.pace);
  if (!outline || !pace) return null;
  const lessons = new Map(outline.modules.flatMap((module) => module.lessons).map((lesson) => [lesson.id, lesson]));
  const day = normalizeCourseDay(raw.day, lessons);
  const resume = normalizeCourseResume(raw.resume, lessons);
  const title = optionalStr(raw.title)?.trim().slice(0, 160);
  const collection = optionalStr(raw.collection)?.trim().slice(0, 48);
  const lastStudiedAtIso = optionalStr(raw.lastStudiedAtIso);
  return {
    id, outline, pace, ...(day && { day }), ...(resume && { resume }),
    ...(title && { title }), ...(collection && { collection }),
    ...(raw.archived === true && { archived: true }),
    ...(lastStudiedAtIso && Number.isFinite(Date.parse(lastStudiedAtIso)) && { lastStudiedAtIso })
  };
}

function normalizeCourseOutline(raw: unknown): CourseOutline | null {
  if (!isRecord(raw) || !isString(raw.title) || !Array.isArray(raw.videos) || !Array.isArray(raw.modules)) return null;
  const videos = raw.videos
    .map((video) => isRecord(video) && isString(video.videoId) && video.videoId ? normalizeMetadata(video, video.videoId) : null)
    .filter(isDefined);
  const durations = new Map(videos.map((video) => [video.videoId, video.durationSec]));
  const modules = raw.modules
    .map((module): CourseModule | null => {
      if (!isRecord(module) || !isString(module.id) || !isString(module.title)) return null;
      const lessons = asArray(module.lessons).map((lesson) => normalizeCourseLesson(lesson, durations)).filter(isDefined);
      return lessons.length > 0 ? { id: module.id, title: module.title, lessons } : null;
    })
    .filter(isDefined);
  const evidence = isRecord(raw.visualEvidence) ? raw.visualEvidence : undefined;
  const supplied = Math.min(MAX_COURSE_FRAMES, Math.floor(nonNeg(evidence?.supplied)));
  const used = Math.min(supplied, Math.floor(nonNeg(evidence?.used)));
  return {
    title: raw.title,
    videos,
    modules,
    unavailable: asArray(raw.unavailable).map(normalizeCourseUnavailable).filter(isDefined),
    duplicateCount: Math.floor(nonNeg(raw.duplicateCount)),
    basic: bool(raw.basic, false),
    ...(supplied > 0 && { visualEvidence: { supplied, used } })
  };
}

function normalizeCourseLesson(raw: unknown, durations: ReadonlyMap<string, number>): CourseLesson | null {
  if (!isRecord(raw) || !isString(raw.id) || !isString(raw.videoId) || !isString(raw.title)) return null;
  const duration = durations.get(raw.videoId);
  const startSec = optionalNum(raw.startSec);
  const endSec = optionalNum(raw.endSec);
  if (duration === undefined || startSec === undefined || endSec === undefined
    || startSec < 0 || endSec <= startSec || endSec > duration) return null;
  return {
    id: raw.id,
    title: raw.title,
    videoId: raw.videoId,
    startSec,
    endSec,
    ...(isString(raw.summary) && { summary: raw.summary }),
    ...(typeof raw.optional === 'boolean' && { optional: raw.optional })
  };
}

function normalizeCourseUnavailable(raw: unknown): CourseUnavailable | null {
  if (!isRecord(raw) || !isString(raw.title) || !isString(raw.reason)) return null;
  return {
    title: raw.title,
    reason: raw.reason,
    ...(isString(raw.videoId) && { videoId: raw.videoId }),
    ...(isString(raw.url) && { url: raw.url })
  };
}

function isCalendarDate(value: unknown): value is string {
  if (!isString(value)) return false;
  try {
    diffDaysIso(value, value);
    return true;
  } catch {
    return false;
  }
}

function normalizeCoursePace(raw: unknown): CoursePace | null {
  if (!isRecord(raw)) return null;
  if (raw.mode === 'date' && isCalendarDate(raw.finishDateIso)) return { mode: 'date', finishDateIso: raw.finishDateIso };
  const minutesPerDay = optionalNum(raw.minutesPerDay);
  if (raw.mode === 'daily' && minutesPerDay !== undefined && minutesPerDay > 0) return { mode: 'daily', minutesPerDay };
  return null;
}

function normalizeCourseDay(raw: unknown, lessons: ReadonlyMap<string, CourseLesson>): CourseDay | undefined {
  if (!isRecord(raw) || !isCalendarDate(raw.dateIso) || !Array.isArray(raw.assignments)) return undefined;
  const targetSec = optionalNum(raw.targetSec);
  if (targetSec === undefined || targetSec < 0) return undefined;
  const assignments: CourseDay['assignments'] = [];
  for (const item of raw.assignments) {
    if (!isRecord(item) || !isString(item.lessonId)) return undefined;
    const lesson = lessons.get(item.lessonId);
    const startSec = optionalNum(item.startSec);
    const endSec = optionalNum(item.endSec);
    if (!lesson || lesson.videoId !== item.videoId || startSec === undefined || endSec === undefined
      || startSec < lesson.startSec || endSec > lesson.endSec || endSec <= startSec) return undefined;
    assignments.push({ lessonId: lesson.id, videoId: lesson.videoId, startSec, endSec });
  }
  return { dateIso: raw.dateIso, assignments, targetSec };
}

function normalizeCourseResume(raw: unknown, lessons: ReadonlyMap<string, CourseLesson>): CourseRecord['resume'] {
  if (!isRecord(raw) || !isString(raw.lessonId)) return undefined;
  const lesson = lessons.get(raw.lessonId);
  const timeSec = optionalNum(raw.timeSec);
  if (!lesson || timeSec === undefined || timeSec < lesson.startSec || timeSec >= lesson.endSec) return undefined;
  return { lessonId: lesson.id, timeSec };
}

function normalizeTutorials(raw: unknown): Record<string, TutorialRecord> {
  const result: Record<string, TutorialRecord> = {};
  if (!isRecord(raw)) {
    return result;
  }
  for (const entry of Object.values(raw)) {
    const tutorial = normalizeTutorial(entry);
    if (tutorial && tutorial.metadata.videoId !== '__proto__') {
      result[tutorial.metadata.videoId] = tutorial;
    }
  }
  return result;
}

function normalizeTimeRanges(raw: unknown): TimeRange[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const ranges: TimeRange[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const startSec = optionalNum(item.startSec);
    const endSec = optionalNum(item.endSec);
    if (startSec === undefined || endSec === undefined || endSec <= startSec) continue;
    ranges.push({ startSec: Math.max(0, startSec), endSec: Math.max(0, endSec) });
  }
  return ranges;
}

function normalizeSegmentConfig(raw: unknown): SegmentConfig | undefined {
  if (!isRecord(raw)) return undefined;
  return sanitizeSegmentConfig({
    strategy: isString(raw.strategy) ? (raw.strategy as SegmentConfig['strategy']) : undefined,
    targetSegmentSec: optionalNum(raw.targetSegmentSec),
    overlapSec: optionalNum(raw.overlapSec)
  });
}

function normalizeTutorial(raw: unknown): TutorialRecord | null {
  if (!isRecord(raw) || !isRecord(raw.metadata)) {
    return null;
  }
  const videoId = str(raw.metadata.videoId, '');
  if (videoId === '') {
    return null;
  }

  const createdAtIso = str(raw.createdAtIso, new Date().toISOString());

  const completedReelIds = asArray(raw.completedReelIds).filter(isString);
  const awardedReelIds = Array.isArray(raw.awardedReelIds)
    ? raw.awardedReelIds.filter(isString)
    : undefined;
  const watchedRanges = normalizeTimeRanges(raw.watchedRanges);
  const awardedRanges = normalizeTimeRanges(raw.awardedRanges);
  const segmentConfig = normalizeSegmentConfig(raw.segmentConfig);

  const tutorial: TutorialRecord = {
    metadata: normalizeMetadata(raw.metadata, videoId),
    reels: asArray(raw.reels)
      .map((reel) => normalizeReel(reel, videoId))
      .filter(isDefined),
    planConfig: isRecord(raw.planConfig) ? normalizePlanConfig(raw.planConfig) : defaultPlanConfig(),
    completedReelIds,
    currentReelIndex: Math.floor(nonNeg(raw.currentReelIndex)),
    currentTimeSec: nonNeg(raw.currentTimeSec),
    watchMode: oneOf<TutorialRecord['watchMode']>(raw.watchMode, WATCH_MODES, 'full'),
    reelEndBehavior: oneOf<TutorialRecord['reelEndBehavior']>(raw.reelEndBehavior, REEL_END_BEHAVIORS, 'auto-advance'),
    bookmarks: asArray(raw.bookmarks)
      .map((bookmark) => normalizeBookmark(bookmark, videoId))
      .filter(isDefined),
    createdAtIso,
    updatedAtIso: str(raw.updatedAtIso, createdAtIso)
  };
  if (awardedReelIds !== undefined) {
    tutorial.awardedReelIds = awardedReelIds;
  }
  if (watchedRanges !== undefined) {
    tutorial.watchedRanges = watchedRanges;
  }
  if (awardedRanges !== undefined) {
    tutorial.awardedRanges = awardedRanges;
  }
  if (segmentConfig !== undefined) {
    tutorial.segmentConfig = segmentConfig;
  }
  if (raw.transcriptStatus !== undefined) {
    tutorial.transcriptStatus = oneOf(raw.transcriptStatus, TRANSCRIPT_STATUSES, 'unknown');
  }
  if (raw.schemaVersion === 2) {
    tutorial.schemaVersion = 2;
  }
  return tutorial;
}

function normalizeMetadata(raw: Json, videoId: string): VideoMetadata {
  const metadata: VideoMetadata = {
    videoId,
    url: str(raw.url, ''),
    title: str(raw.title, ''),
    durationSec: nonNeg(raw.durationSec),
    thumbnailUrl: str(raw.thumbnailUrl, '')
  };
  const channelTitle = optionalStr(raw.channelTitle);
  if (channelTitle !== undefined) {
    metadata.channelTitle = channelTitle;
  }
  if (Array.isArray(raw.chapters)) {
    metadata.chapters = raw.chapters.map(normalizeChapter).filter(isDefined);
  }
  return metadata;
}

function normalizeChapter(raw: unknown): YouTubeChapter | null {
  if (!isRecord(raw) || !isString(raw.title)) {
    return null;
  }
  return { title: raw.title, startSec: nonNeg(raw.startSec), endSec: nonNeg(raw.endSec) };
}

function normalizeReel(raw: unknown, videoId: string): ReelSegment | null {
  if (!isRecord(raw) || !isString(raw.id)) {
    return null;
  }
  const reel: ReelSegment = {
    id: raw.id,
    videoId: str(raw.videoId, videoId),
    index: Math.floor(nonNeg(raw.index)),
    startSec: nonNeg(raw.startSec),
    endSec: nonNeg(raw.endSec),
    title: str(raw.title, ''),
    relevance: oneOf<ReelSegment['relevance']>(raw.relevance, RELEVANCE_TAGS, 'core'),
    source: oneOf<ReelSegment['source']>(raw.source, SEGMENT_SOURCES, 'fixed')
  };
  const summary = optionalStr(raw.summary);
  if (summary !== undefined) {
    reel.summary = summary;
  }
  return reel;
}

function normalizePlanConfig(raw: Json): StudyPlanConfig {
  const config: StudyPlanConfig = {
    mode: oneOf<StudyPlanConfig['mode']>(raw.mode, PLAN_MODES, 'days'),
    reelsPerSet: Math.max(1, Math.floor(num(raw.reelsPerSet, createDefaultSettings().defaultReelsPerSet))),
    startDateIso: str(raw.startDateIso, localDateIso())
  };
  const targetDays = optionalNum(raw.targetDays);
  if (targetDays !== undefined) {
    config.targetDays = targetDays;
  }
  const minutesPerDay = optionalNum(raw.minutesPerDay);
  if (minutesPerDay !== undefined) {
    config.minutesPerDay = minutesPerDay;
  }
  return config;
}

function defaultPlanConfig(): StudyPlanConfig {
  return {
    mode: 'days',
    targetDays: 7,
    reelsPerSet: createDefaultSettings().defaultReelsPerSet,
    startDateIso: localDateIso()
  };
}

function normalizeBookmark(raw: unknown, videoId: string): StepBookmark | null {
  if (!isRecord(raw) || !isString(raw.id) || !isString(raw.reelId)) {
    return null;
  }
  return {
    id: raw.id,
    videoId,
    reelId: raw.reelId,
    timestampSec: nonNeg(raw.timestampSec),
    title: str(raw.title, ''),
    note: str(raw.note, ''),
    createdAtIso: str(raw.createdAtIso, new Date().toISOString())
  };
}

function normalizeActivityLog(raw: unknown): Record<string, DailyActivity> {
  const result: Record<string, DailyActivity> = {};
  if (!isRecord(raw)) {
    return result;
  }
  for (const [dateIso, entry] of Object.entries(raw)) {
    if (!isRecord(entry) || dateIso === '__proto__') {
      continue;
    }
    result[dateIso] = {
      dateIso,
      reelsCompleted: nonNeg(entry.reelsCompleted),
      minutesWatched: nonNeg(entry.minutesWatched)
    };
  }
  return result;
}

function normalizeSettings(raw: unknown): AppSettings {
  const defaults = createDefaultSettings();
  const source: Json = isRecord(raw) ? raw : {};
  const rawRate = num(source.fillerPlaybackRate, defaults.fillerPlaybackRate);
  const rawBaseRate = optionalNum(source.playbackRate);
  const normalized: AppSettings = {
    defaultSegmentSec: Math.max(5, Math.floor(num(source.defaultSegmentSec, defaults.defaultSegmentSec))),
    overlapSec: Math.max(0, num(source.overlapSec, defaults.overlapSec)),
    defaultReelsPerSet: Math.max(1, Math.floor(num(source.defaultReelsPerSet, defaults.defaultReelsPerSet))),
    soundEnabled: bool(source.soundEnabled, defaults.soundEnabled),
    fillerPlaybackRate: Math.min(4, Math.max(0.5, rawRate)),
    fillerPanel: normalizeFillerPanel(source.fillerPanel, defaults.fillerPanel),
    ai: normalizeAiConfig(source.ai)
  };
  if (rawBaseRate !== undefined) {
    normalized.playbackRate = Math.min(2, Math.max(0.5, rawBaseRate));
  }
  return normalized;
}

function normalizeFillerPanel(raw: unknown, fallback: FillerPanelSettings): FillerPanelSettings {
  const source: Json = isRecord(raw) ? raw : {};
  const rawRate = optionalNum(source.playbackRate);
  const panel: FillerPanelSettings = {
    enabled: bool(source.enabled, fallback.enabled),
    videoId: str(source.videoId, fallback.videoId),
    presetName: str(source.presetName, fallback.presetName),
    position: oneOf<FillerPanelSettings['position']>(source.position, FILLER_POSITIONS, fallback.position)
  };
  if (rawRate !== undefined) {
    panel.playbackRate = Math.min(2, Math.max(0.5, rawRate));
  }
  return panel;
}

function normalizeAiConfig(raw: unknown): AIProviderConfig {
  const source: Json = isRecord(raw) ? raw : {};
  const config: AIProviderConfig = {
    provider: oneOf<AIProviderConfig['provider']>(source.provider, AI_PROVIDERS, 'none')
  };
  const baseUrl = optionalStr(source.baseUrl);
  if (baseUrl !== undefined) {
    config.baseUrl = baseUrl;
  }
  const model = optionalStr(source.model);
  if (model !== undefined) {
    config.model = model;
  }
  const apiKey = optionalStr(source.apiKey);
  if (apiKey !== undefined) {
    config.apiKey = apiKey;
  }
  return config;
}
