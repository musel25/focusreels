export type RelevanceTag = 'core' | 'example' | 'filler';

export type WatchMode = 'full' | 'smart-speed' | 'essential';

export type ReelEndBehavior = 'auto-advance' | 'loop' | 'pause';

export type SegmentSource = 'fixed' | 'chapters' | 'transcript' | 'ai' | 'topic-local' | 'topic-ai';

export type SegmentStrategy = 'auto' | 'fixed' | 'topics';

export interface TimeRange {
  startSec: number;
  endSec: number;
}

export interface SegmentConfig {
  strategy: SegmentStrategy;
  targetSegmentSec: number;
  overlapSec: number;
}

export interface TranscriptCache {
  videoId: string;
  fetchedAtIso: string;
  cues: TranscriptCue[];
}

export interface YouTubeChapter {
  title: string;
  startSec: number;
  endSec: number;
}

export interface TranscriptCue {
  startSec: number;
  durationSec: number;
  text: string;
}

export interface VideoMetadata {
  videoId: string;
  url: string;
  title: string;
  channelTitle?: string;
  durationSec: number;
  thumbnailUrl: string;
  chapters?: YouTubeChapter[];
}

export interface ReelSegment {
  id: string;
  videoId: string;
  index: number;
  startSec: number;
  endSec: number;
  title: string;
  summary?: string;
  relevance: RelevanceTag;
  source: SegmentSource;
}

export interface StudyPlanConfig {
  mode: 'days' | 'minutes-per-day';
  targetDays?: number;
  minutesPerDay?: number;
  reelsPerSet: number;
  startDateIso: string;
}

export interface DailyMission {
  dayIndex: number;
  dateIso: string;
  reelIds: string[];
  estimatedMinutes: number;
  completedCount: number;
  totalCount: number;
  isToday: boolean;
}

export interface StudyPlan {
  videoId: string;
  config: StudyPlanConfig;
  missions: DailyMission[];
  todayMission: DailyMission | null;
  remainingReels: number;
  remainingMinutes: number;
  estimatedCompletionDateIso: string;
}

export interface StepBookmark {
  id: string;
  videoId: string;
  reelId: string;
  timestampSec: number;
  title: string;
  note: string;
  createdAtIso: string;
}

export interface CourseLesson extends TimeRange {
  id: string;
  videoId: string;
  title: string;
  summary?: string;
  optional?: boolean;
}

export interface CourseModule {
  id: string;
  title: string;
  lessons: CourseLesson[];
}

export interface CourseUnavailable {
  videoId?: string;
  title: string;
  reason: string;
  url?: string;
}

export const MAX_COURSE_FRAMES = 32;
export const MAX_COURSE_FRAME_DATA_URL_LENGTH = 64_000;

export interface CourseFrame {
  timeSec: number;
  imageDataUrl: string;
}

export interface CourseVisualInput {
  durationSec: number;
  frames: CourseFrame[];
}

export interface CourseOutline {
  title: string;
  videos: VideoMetadata[];
  modules: CourseModule[];
  unavailable: CourseUnavailable[];
  duplicateCount: number;
  basic: boolean;
  visualEvidence?: { supplied: number; used: number };
}

export interface CourseImportJob {
  id: string;
  title?: string;
  status: 'queued' | 'running' | 'paused' | 'ready' | 'failed';
  stage: string;
  processed: number;
  total: number;
  outline?: CourseOutline;
  message?: string;
  reason?: 'needs-sign-in' | 'rate-limited' | 'provider-error' | 'missing-job';
  retryAt?: string;
}

export type CoursePace = { mode: 'date'; finishDateIso: string } | { mode: 'daily'; minutesPerDay: number };

export interface CourseDay {
  dateIso: string;
  assignments: (TimeRange & { lessonId: string; videoId: string })[];
  targetSec: number;
}

export interface CourseRecord {
  id: string;
  outline: CourseOutline;
  pace: CoursePace;
  day?: CourseDay;
  resume?: { lessonId: string; timeSec: number };
  title?: string;
  collection?: string;
  archived?: boolean;
  lastStudiedAtIso?: string;
}

export interface CourseSourceProgress {
  played: TimeRange[];
  manual: TimeRange[];
  bookmarks: StepBookmark[];
}

export interface CourseState {
  records: Record<string, CourseRecord>;
  sources: Record<string, CourseSourceProgress>;
  pendingJobIds: string[];
  activeCourseId: string | null;
  folders?: string[];
}

export interface DailyActivity {
  dateIso: string;
  reelsCompleted: number;
  minutesWatched: number;
}

export interface TutorialRecord {
  metadata: VideoMetadata;
  reels: ReelSegment[];
  planConfig: StudyPlanConfig;
  segmentConfig?: SegmentConfig;
  watchedRanges?: TimeRange[];
  awardedRanges?: TimeRange[];
  completedReelIds: string[];
  awardedReelIds?: string[];
  transcriptStatus?: 'available' | 'unavailable' | 'unknown';
  schemaVersion?: 2;
  currentReelIndex: number;
  currentTimeSec: number;
  watchMode: WatchMode;
  reelEndBehavior: ReelEndBehavior;
  bookmarks: StepBookmark[];
  createdAtIso: string;
  updatedAtIso: string;
}

export interface FillerPanelSettings {
  enabled: boolean;
  videoId: string;
  presetName: string;
  position: 'top' | 'bottom' | 'side';
  playbackRate?: number;
}

export interface AIProviderConfig {
  provider: 'none' | 'gemini' | 'openai-compatible' | 'ollama';
  baseUrl?: string;
  model?: string;
  apiKey?: string;
}

export interface AppSettings {
  defaultSegmentSec: number;
  overlapSec: number;
  defaultReelsPerSet: number;
  soundEnabled: boolean;
  playbackRate?: number;
  fillerPlaybackRate: number;
  fillerPanel: FillerPanelSettings;
  ai: AIProviderConfig;
}

export interface AppState {
  tutorials: Record<string, TutorialRecord>;
  activeVideoId: string | null;
  activityLog: Record<string, DailyActivity>;
  xp: number;
  settings: AppSettings;
  courseState?: CourseState;
}

export interface PlayerStateSnapshot {
  isReady: boolean;
  isPlaying: boolean;
  isBuffering?: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: number;
  isMuted: boolean;
}

export interface PlayerAdapter {
  loadVideo(videoId: string, startSec?: number): Promise<void>;
  seekTo(seconds: number): void;
  play(): void;
  pause(): void;
  setPlaybackRate(rate: number): void;
  setMuted(muted: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  onStateChange(listener: (state: PlayerStateSnapshot) => void): () => void;
  destroy(): void;
}

export interface StorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
