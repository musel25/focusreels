import type { PlayerAdapter, PlayerStateSnapshot } from '@focusreels/core';

const YT_API_URL = 'https://www.youtube.com/iframe_api';
const DEFAULT_POLL_INTERVAL_MS = 200;

/** Player state codes from the YouTube IFrame API. */
const YT_PLAYER_STATE = {
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5
} as const;
const YT_STATE_UNSTARTED = -1;

interface YTPlayerEvent {
  data: number;
}

interface YTPlayerOptions {
  width?: string;
  height?: string;
  videoId?: string;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: () => void;
    onStateChange?: (event: YTPlayerEvent) => void;
    onError?: (event: YTPlayerEvent) => void;
  };
}

/** Subset of the YouTube IFrame Player methods used by this adapter. */
interface YTPlayer {
  loadVideoById(options: { videoId: string; startSeconds?: number }): void;
  cueVideoById(options: { videoId: string; startSeconds?: number }): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  setPlaybackRate(rate: number): void;
  getPlaybackRate(): number;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  getCurrentTime(): number;
  getDuration(): number;
  destroy(): void;
}

interface YTNamespace {
  Player: new (element: HTMLElement, options: YTPlayerOptions) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YTNamespace> | null = null;

/**
 * Loads the YouTube IFrame API once per page.
 * Resolves at once when `window.YT.Player` already exists.
 */
function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (!apiPromise) {
    apiPromise = new Promise<YTNamespace>((resolve, reject) => {
      const previousCallback = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        previousCallback?.();
        if (window.YT?.Player) {
          resolve(window.YT);
        } else {
          reject(new Error('YouTube IFrame API loaded without YT.Player.'));
        }
      };

      const script = document.createElement('script');
      script.src = YT_API_URL;
      script.async = true;
      script.onerror = () => {
        apiPromise = null;
        reject(new Error(`Failed to load ${YT_API_URL}`));
      };
      document.head.appendChild(script);
    });
  }
  return apiPromise;
}

function toSafeSeconds(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export interface YouTubeIFramePlayerOptions {
  /** Interval between snapshots while the video plays. Defaults to 200 ms. */
  pollIntervalMs?: number;
  /** Receives a YouTube error code, or an Error when the API fails to load. */
  onError?: (error: unknown) => void;
  /** Use YouTube's controls and cue source changes with playback paused. */
  nativeControls?: boolean;
}

/**
 * PlayerAdapter over one persistent YouTube IFrame Player.
 *
 * The player is created on the first `loadVideo` call. Later calls for the same
 * video only seek, so switching reels does not reload the iframe.
 */
export class YouTubeIFramePlayerAdapter implements PlayerAdapter {
  private readonly mount: HTMLDivElement;
  private readonly listeners = new Set<(snapshot: PlayerStateSnapshot) => void>();
  private readonly pollIntervalMs: number;
  private readonly onError: ((error: unknown) => void) | undefined;
  private readonly nativeControls: boolean;

  private player: YTPlayer | null = null;
  private playerPromise: Promise<YTPlayer | null> | null = null;
  private resolvePlayer: ((player: YTPlayer | null) => void) | null = null;
  private isReady = false;
  private destroyed = false;
  private loadedVideoId: string | null = null;
  private playerState: number = YT_STATE_UNSTARTED;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  private pendingSeekSec: number | null = null;
  private pendingPlaying: boolean | null = null;
  private desiredRate = 1;
  private desiredMuted = false;

  constructor(container: HTMLElement, options: YouTubeIFramePlayerOptions = {}) {
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.onError = options.onError;
    this.nativeControls = options.nativeControls ?? false;
    this.mount = container.ownerDocument.createElement('div');
    this.mount.style.width = '100%';
    this.mount.style.height = '100%';
    container.appendChild(this.mount);
  }

  async loadVideo(videoId: string, startSec = 0): Promise<void> {
    if (this.destroyed) {
      return;
    }
    const start = toSafeSeconds(startSec);
    const createsPlayer = this.playerPromise === null;
    const player = await this.ensurePlayer(videoId, start);
    // The call that created the player already loaded this video.
    if (player === null || createsPlayer || this.destroyed) {
      return;
    }
    if (this.loadedVideoId === videoId) {
      this.seekTo(start);
      return;
    }
    this.loadedVideoId = videoId;
    if (this.nativeControls) {
      this.stopPolling();
      this.playerState = YT_PLAYER_STATE.CUED;
      player.cueVideoById({ videoId, startSeconds: start });
      return;
    }
    player.loadVideoById({ videoId, startSeconds: start });
    this.emit();
  }

  seekTo(seconds: number): void {
    if (this.destroyed) {
      return;
    }
    const target = toSafeSeconds(seconds);
    if (this.player && this.isReady) {
      const preservePause = this.nativeControls && this.playerState !== YT_PLAYER_STATE.PLAYING &&
        this.playerState !== YT_PLAYER_STATE.BUFFERING;
      this.player.seekTo(target, true);
      if (this.nativeControls) {
        if (preservePause) this.player.pauseVideo();
        this.emit(target);
      }
    } else {
      this.pendingSeekSec = target;
    }
  }

  play(): void {
    this.setPlaying(true);
  }

  pause(): void {
    this.setPlaying(false);
  }

  setPlaybackRate(rate: number): void {
    if (this.destroyed) {
      return;
    }
    this.desiredRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
    if (this.player && this.isReady) {
      this.player.setPlaybackRate(this.desiredRate);
    }
    this.emit();
  }

  setMuted(muted: boolean): void {
    if (this.destroyed) {
      return;
    }
    this.desiredMuted = muted;
    if (this.player && this.isReady) {
      if (muted) {
        this.player.mute();
      } else {
        this.player.unMute();
      }
    }
    this.emit();
  }

  getCurrentTime(): number {
    if (this.player && this.isReady) {
      return toSafeSeconds(this.player.getCurrentTime());
    }
    return this.pendingSeekSec ?? 0;
  }

  getDuration(): number {
    if (this.player && this.isReady) {
      return toSafeSeconds(this.player.getDuration());
    }
    return 0;
  }

  onStateChange(listener: (snapshot: PlayerStateSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.stopPolling();
    this.listeners.clear();
    this.resolvePlayer?.(null);
    this.resolvePlayer = null;
    this.player?.destroy();
    this.player = null;
    this.isReady = false;
    this.mount.remove();
  }

  private ensurePlayer(videoId: string, startSec: number): Promise<YTPlayer | null> {
    if (!this.playerPromise) {
      this.playerPromise = loadYouTubeIframeApi().then(
        (YT) => this.createYouTubePlayer(YT, videoId, startSec),
        (error: unknown) => {
          // Allow a later call to retry the API load.
          this.playerPromise = null;
          this.reportError(error);
          return null;
        }
      );
    }
    return this.playerPromise;
  }

  private createYouTubePlayer(YT: YTNamespace, videoId: string, startSec: number): Promise<YTPlayer | null> {
    if (this.destroyed) {
      return Promise.resolve(null);
    }
    return new Promise<YTPlayer | null>((resolve) => {
      this.resolvePlayer = resolve;
      this.loadedVideoId = videoId;
      this.player = new YT.Player(this.mount, {
        width: '100%',
        height: '100%',
        videoId,
        playerVars: {
          autoplay: 0,
          controls: this.nativeControls ? 1 : 0,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          start: Math.floor(startSec),
          origin: window.location.origin
        },
        events: {
          onReady: () => this.handleReady(),
          onStateChange: (event) => this.handleStateChange(event.data),
          onError: (event) => this.reportError(event.data)
        }
      });
    });
  }

  private handleReady(): void {
    const player = this.player;
    if (!player || this.destroyed) {
      return;
    }
    this.isReady = true;
    player.setPlaybackRate(this.desiredRate);
    if (this.desiredMuted) {
      player.mute();
    } else {
      player.unMute();
    }
    if (this.pendingSeekSec !== null) {
      player.seekTo(this.pendingSeekSec, true);
      this.pendingSeekSec = null;
    }
    if (this.pendingPlaying !== null) {
      if (this.pendingPlaying) {
        player.playVideo();
      } else {
        player.pauseVideo();
      }
      this.pendingPlaying = null;
    }
    this.resolvePlayer?.(player);
    this.resolvePlayer = null;
    this.emit();
  }

  private handleStateChange(state: number): void {
    if (this.destroyed) {
      return;
    }
    this.playerState = state;
    if (state === YT_PLAYER_STATE.PLAYING) {
      this.startPolling();
    } else {
      this.stopPolling();
    }
    this.emit();
  }

  private setPlaying(playing: boolean): void {
    if (this.destroyed) {
      return;
    }
    if (this.player && this.isReady) {
      if (playing) {
        this.player.playVideo();
      } else {
        this.player.pauseVideo();
      }
      this.pendingPlaying = null;
    } else {
      this.pendingPlaying = playing;
    }
  }

  private startPolling(): void {
    if (this.pollTimer !== null) {
      return;
    }
    this.pollTimer = setInterval(() => this.emit(), this.pollIntervalMs);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private emit(currentTimeOverride?: number): void {
    if (this.destroyed || this.listeners.size === 0) {
      return;
    }
    const snapshot = this.buildSnapshot(currentTimeOverride);
    for (const listener of [...this.listeners]) {
      listener(snapshot);
    }
  }

  private buildSnapshot(currentTimeOverride?: number): PlayerStateSnapshot {
    const ready = this.player !== null && this.isReady;
    return {
      isReady: this.isReady,
      isPlaying: this.playerState === YT_PLAYER_STATE.PLAYING,
      ...(this.playerState === YT_PLAYER_STATE.BUFFERING && { isBuffering: true }),
      currentTimeSec: currentTimeOverride ?? this.getCurrentTime(),
      durationSec: this.getDuration(),
      playbackRate: ready && this.player ? this.player.getPlaybackRate() : this.desiredRate,
      isMuted: ready && this.player ? this.player.isMuted() : this.desiredMuted
    };
  }

  private reportError(error: unknown): void {
    this.onError?.(error);
  }
}
