import { parseYouTubeUrl, type PlayerAdapter, type PlayerStateSnapshot } from '@focusreels/core';

/** Lowest playback rate the adapter sends to the video element. */
export const MIN_PLAYBACK_RATE = 0.25;
/** Highest playback rate the adapter sends to the video element. */
export const MAX_PLAYBACK_RATE = 4;

/** Media events that change the state snapshot. */
const STATE_EVENTS = ['timeupdate', 'play', 'pause', 'ratechange', 'volumechange', 'loadedmetadata'] as const;

/** `HTMLMediaElement.HAVE_METADATA`. Duration and size are known at this level. */
const HAVE_METADATA = 1;

export interface HtmlVideoPlayerAdapterOptions {
  /**
   * Returns the video ID that the page currently shows, or `null`.
   * Defaults to the ID in the page URL, read through `parseYouTubeUrl`.
   */
  currentVideoId?: () => string | null;
}

type StateListener = (state: PlayerStateSnapshot) => void;

/**
 * Implements `PlayerAdapter` over a native `HTMLVideoElement`.
 *
 * Use it in a Chrome content script on a YouTube watch page. The adapter
 * controls the page's own player. It cannot load a different video, because
 * YouTube changes videos through its own navigation. `loadVideo` therefore
 * rejects when the requested ID is not the ID on the page.
 *
 * DOM listeners are added when the first state listener subscribes, and removed
 * when the last one unsubscribes. `destroy()` removes all of them.
 */
export class HtmlVideoPlayerAdapter implements PlayerAdapter {
  private readonly video: HTMLVideoElement;
  private readonly currentVideoId: () => string | null;
  private readonly listeners = new Set<StateListener>();
  private attached = false;
  private destroyed = false;

  constructor(video: HTMLVideoElement, options: HtmlVideoPlayerAdapterOptions = {}) {
    this.video = video;
    this.currentVideoId = options.currentVideoId ?? readPageVideoId(video);
  }

  async loadVideo(videoId: string, startSec?: number): Promise<void> {
    if (typeof videoId !== 'string' || videoId.length === 0) {
      throw new TypeError('videoId must be a non-empty string.');
    }
    if (this.currentVideoId() !== videoId) {
      throw new Error(
        `HtmlVideoPlayerAdapter can only control the video on this page. Requested ${videoId}, page shows another video.`
      );
    }
    if (startSec !== undefined) {
      this.seekTo(startSec);
    }
  }

  seekTo(seconds: number): void {
    if (!Number.isFinite(seconds)) {
      return;
    }
    const duration = this.getDuration();
    const upper = duration > 0 ? Math.min(seconds, duration) : seconds;
    this.video.currentTime = Math.max(0, upper);
  }

  play(): void {
    if (this.destroyed) {
      return;
    }
    const result: unknown = this.video.play();
    if (isPromiseLike(result)) {
      // Browsers reject play() when autoplay is blocked or pause() interrupts it.
      // Publish the real state so listeners see that playback did not start.
      result.then(undefined, () => this.emit());
    }
  }

  pause(): void {
    if (this.destroyed) {
      return;
    }
    this.video.pause();
  }

  /** Sets the rate, clamped to `[MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE]`. Non-finite values are ignored. */
  setPlaybackRate(rate: number): void {
    if (!Number.isFinite(rate)) {
      return;
    }
    this.video.playbackRate = clamp(rate, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE);
  }

  setMuted(muted: boolean): void {
    this.video.muted = muted;
  }

  getCurrentTime(): number {
    return finiteOrZero(this.video.currentTime);
  }

  getDuration(): number {
    return finiteOrZero(this.video.duration);
  }

  onStateChange(listener: StateListener): () => void {
    if (this.destroyed) {
      return () => {};
    }
    this.listeners.add(listener);
    this.attach();
    return () => {
      if (this.listeners.delete(listener) && this.listeners.size === 0) {
        this.detach();
      }
    };
  }

  destroy(): void {
    this.destroyed = true;
    this.listeners.clear();
    this.detach();
  }

  private readonly handleMediaEvent = (): void => {
    this.emit();
  };

  private snapshot(): PlayerStateSnapshot {
    const video = this.video;
    return {
      isReady: video.readyState >= HAVE_METADATA,
      isPlaying: !video.paused && !video.ended,
      currentTimeSec: this.getCurrentTime(),
      durationSec: this.getDuration(),
      playbackRate: video.playbackRate,
      isMuted: video.muted
    };
  }

  private emit(): void {
    if (this.listeners.size === 0) {
      return;
    }
    const state = this.snapshot();
    for (const listener of [...this.listeners]) {
      listener(state);
    }
  }

  private attach(): void {
    if (this.attached || this.destroyed) {
      return;
    }
    for (const type of STATE_EVENTS) {
      this.video.addEventListener(type, this.handleMediaEvent);
    }
    this.attached = true;
  }

  private detach(): void {
    if (!this.attached) {
      return;
    }
    for (const type of STATE_EVENTS) {
      this.video.removeEventListener(type, this.handleMediaEvent);
    }
    this.attached = false;
  }
}

function readPageVideoId(video: HTMLVideoElement): () => string | null {
  return () => {
    const href = video.ownerDocument?.defaultView?.location?.href;
    if (!href) {
      return null;
    }
    return parseYouTubeUrl(href)?.videoId ?? null;
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === 'object' && value !== null && typeof (value as PromiseLike<unknown>).then === 'function';
}
