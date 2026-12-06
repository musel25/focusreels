import type { PlayerAdapter, PlayerStateSnapshot } from '@focusreels/core';

export interface MockPlayerAdapter extends PlayerAdapter {
  /** Video ID from the last `loadVideo` call, or null before the first call. */
  readonly loadedVideoId: string | null;
  /** Moves the simulated playhead and emits a snapshot. */
  simulateTime(sec: number): void;
  /** Sets the simulated playing state and emits a snapshot. */
  simulatePlaying(playing: boolean): void;
  /** Returns the current snapshot without emitting it. */
  getSnapshot(): PlayerStateSnapshot;
}

const DEFAULT_DURATION_SEC = 600;

function toSafeSeconds(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Deterministic in-memory PlayerAdapter for unit tests, Storybook and demo mode.
 * Every state change emits a snapshot synchronously.
 */
export function createMockPlayerAdapter(initialDurationSec: number = DEFAULT_DURATION_SEC): MockPlayerAdapter {
  const durationSec = toSafeSeconds(initialDurationSec);
  const listeners = new Set<(snapshot: PlayerStateSnapshot) => void>();

  let loadedVideoId: string | null = null;
  let isReady = false;
  let isPlaying = false;
  let currentTimeSec = 0;
  let playbackRate = 1;
  let isMuted = false;
  let destroyed = false;

  const getSnapshot = (): PlayerStateSnapshot => ({
    isReady,
    isPlaying,
    currentTimeSec,
    durationSec,
    playbackRate,
    isMuted
  });

  const emit = (): void => {
    if (destroyed) {
      return;
    }
    const snapshot = getSnapshot();
    for (const listener of [...listeners]) {
      listener(snapshot);
    }
  };

  return {
    get loadedVideoId() {
      return loadedVideoId;
    },

    async loadVideo(videoId: string, startSec = 0): Promise<void> {
      if (destroyed) {
        return;
      }
      loadedVideoId = videoId;
      isReady = true;
      currentTimeSec = toSafeSeconds(startSec);
      emit();
    },

    seekTo(seconds: number): void {
      if (destroyed) {
        return;
      }
      currentTimeSec = toSafeSeconds(seconds);
      emit();
    },

    play(): void {
      if (destroyed) {
        return;
      }
      isPlaying = true;
      emit();
    },

    pause(): void {
      if (destroyed) {
        return;
      }
      isPlaying = false;
      emit();
    },

    setPlaybackRate(rate: number): void {
      if (destroyed) {
        return;
      }
      playbackRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
      emit();
    },

    setMuted(muted: boolean): void {
      if (destroyed) {
        return;
      }
      isMuted = muted;
      emit();
    },

    getCurrentTime(): number {
      return currentTimeSec;
    },

    getDuration(): number {
      return durationSec;
    },

    onStateChange(listener: (snapshot: PlayerStateSnapshot) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    destroy(): void {
      destroyed = true;
      isReady = false;
      listeners.clear();
    },

    simulateTime(sec: number): void {
      if (destroyed) {
        return;
      }
      currentTimeSec = toSafeSeconds(sec);
      emit();
    },

    simulatePlaying(playing: boolean): void {
      if (destroyed) {
        return;
      }
      isPlaying = playing;
      emit();
    },

    getSnapshot
  };
}
