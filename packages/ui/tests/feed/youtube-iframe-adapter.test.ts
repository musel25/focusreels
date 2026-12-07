import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerStateSnapshot } from '@focusreels/core';
import { YouTubeIFramePlayerAdapter } from '../../src/feed/youtube-iframe-adapter.js';

interface FakeOptions {
  events?: {
    onReady?: () => void;
    onStateChange?: (event: { data: number }) => void;
  };
}

const PLAYING = 1;
const PAUSED = 2;
const BUFFERING = 3;

/** Minimal stand-in for YT.Player that records calls. */
class FakePlayer {
  static instances: FakePlayer[] = [];

  readonly calls: string[] = [];
  readonly loads: Array<{ videoId: string; startSeconds?: number }> = [];
  readonly cues: Array<{ videoId: string; startSeconds?: number }> = [];
  readonly seeks: number[] = [];
  time = 0;
  rate = 1;
  muted = false;
  destroyed = false;
  private readonly options: FakeOptions;

  constructor(_element: HTMLElement, options: FakeOptions) {
    this.options = options;
    FakePlayer.instances.push(this);
    queueMicrotask(() => this.options.events?.onReady?.());
  }

  loadVideoById(options: { videoId: string; startSeconds?: number }) {
    this.calls.push('loadVideoById');
    this.loads.push(options);
  }
  cueVideoById(options: { videoId: string; startSeconds?: number }) {
    this.calls.push('cueVideoById');
    this.cues.push(options);
  }
  seekTo(seconds: number) {
    this.calls.push('seekTo');
    this.seeks.push(seconds);
    this.time = seconds;
  }
  playVideo() {
    this.calls.push('playVideo');
    this.reportState(PLAYING);
  }
  pauseVideo() {
    this.calls.push('pauseVideo');
    this.reportState(PAUSED);
  }
  reportState(state: number) {
    this.options.events?.onStateChange?.({ data: state });
  }
  setPlaybackRate(rate: number) {
    this.rate = rate;
  }
  getPlaybackRate() {
    return this.rate;
  }
  mute() {
    this.muted = true;
  }
  unMute() {
    this.muted = false;
  }
  isMuted() {
    return this.muted;
  }
  getCurrentTime() {
    return this.time;
  }
  getDuration() {
    return 300;
  }
  destroy() {
    this.destroyed = true;
  }
}

function installFakeYT() {
  window.YT = {
    Player: FakePlayer as unknown as NonNullable<Window['YT']>['Player']
  };
}

describe('YouTubeIFramePlayerAdapter', () => {
  let container: HTMLElement;

  beforeEach(() => {
    FakePlayer.instances = [];
    installFakeYT();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    delete window.YT;
    container.remove();
    vi.useRealTimers();
  });

  it('creates one player and uses seekTo when the reel changes within the same video', async () => {
    const adapter = new YouTubeIFramePlayerAdapter(container);

    await adapter.loadVideo('abcdefghijk', 10);
    await adapter.loadVideo('abcdefghijk', 50);

    expect(FakePlayer.instances).toHaveLength(1);
    expect(FakePlayer.instances[0]?.loads).toEqual([]);
    expect(FakePlayer.instances[0]?.seeks).toEqual([50]);
    adapter.destroy();
  });

  it('loads a different video into the existing player with loadVideoById', async () => {
    const adapter = new YouTubeIFramePlayerAdapter(container);
    await adapter.loadVideo('abcdefghijk', 0);

    await adapter.loadVideo('zyxwvutsrqp', 5);

    expect(FakePlayer.instances).toHaveLength(1);
    expect(FakePlayer.instances[0]?.loads).toEqual([{ videoId: 'zyxwvutsrqp', startSeconds: 5 }]);
    adapter.destroy();
  });

  it('keeps a paused course seek paused and emits the requested position', async () => {
    const adapter = new YouTubeIFramePlayerAdapter(container, { nativeControls: true });
    const listener = vi.fn<(snapshot: PlayerStateSnapshot) => void>();
    adapter.onStateChange(listener);
    await adapter.loadVideo('abcdefghijk', 0);
    const player = FakePlayer.instances[0]!;

    adapter.seekTo(80.5);

    expect(player.seeks).toEqual([80.5]);
    expect(player.calls).not.toContain('playVideo');
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ currentTimeSec: 80.5, isPlaying: false }));
    adapter.destroy();
  });

  it('seeks within one course video and cues a different video', async () => {
    const adapter = new YouTubeIFramePlayerAdapter(container, { nativeControls: true });
    await adapter.loadVideo('abcdefghijk', 0);
    const player = FakePlayer.instances[0]!;
    adapter.play();
    await adapter.loadVideo('abcdefghijk', 55);
    expect(player.seeks).toEqual([55]);
    expect(player.cues).toEqual([]);
    expect(player.calls).not.toContain('pauseVideo');
    await adapter.loadVideo('zyxwvutsrqp', 5);
    expect(player.cues).toEqual([{ videoId: 'zyxwvutsrqp', startSeconds: 5 }]);
    expect(FakePlayer.instances).toHaveLength(1);
    adapter.destroy();
  });

  it('does not pause a second seek while the first one buffers', async () => {
    const adapter = new YouTubeIFramePlayerAdapter(container, { nativeControls: true });
    const listener = vi.fn<(snapshot: PlayerStateSnapshot) => void>();
    adapter.onStateChange(listener);
    await adapter.loadVideo('abcdefghijk', 0);
    const player = FakePlayer.instances[0]!;
    adapter.play();
    adapter.seekTo(5);
    player.reportState(BUFFERING);

    adapter.seekTo(10);

    expect(player.seeks).toEqual([5, 10]);
    expect(player.calls).not.toContain('pauseVideo');
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({ currentTimeSec: 10, isPlaying: false, isBuffering: true }));
    adapter.destroy();
  });

  it('polls snapshots every 200 ms while playing and stops when paused', async () => {
    vi.useFakeTimers();
    const adapter = new YouTubeIFramePlayerAdapter(container);
    await adapter.loadVideo('abcdefghijk', 0);
    const listener = vi.fn<(snapshot: PlayerStateSnapshot) => void>();
    adapter.onStateChange(listener);

    adapter.play();
    const afterPlay = listener.mock.calls.length;
    vi.advanceTimersByTime(600);
    expect(listener.mock.calls.length - afterPlay).toBe(3);
    expect(listener.mock.calls.at(-1)?.[0].isPlaying).toBe(true);

    adapter.pause();
    const afterPause = listener.mock.calls.length;
    vi.advanceTimersByTime(1000);
    expect(listener.mock.calls.length).toBe(afterPause);
    expect(listener.mock.calls.at(-1)?.[0].isPlaying).toBe(false);
    adapter.destroy();
  });

  it('applies the playback rate and reports it in snapshots', async () => {
    const adapter = new YouTubeIFramePlayerAdapter(container);
    await adapter.loadVideo('abcdefghijk', 0);
    const listener = vi.fn<(snapshot: PlayerStateSnapshot) => void>();
    adapter.onStateChange(listener);

    adapter.setPlaybackRate(2);

    expect(FakePlayer.instances[0]?.rate).toBe(2);
    expect(listener.mock.calls.at(-1)?.[0].playbackRate).toBe(2);
    adapter.destroy();
  });

  it('stops polling, destroys the player and removes its mount on destroy', async () => {
    vi.useFakeTimers();
    const adapter = new YouTubeIFramePlayerAdapter(container);
    await adapter.loadVideo('abcdefghijk', 0);
    const listener = vi.fn<(snapshot: PlayerStateSnapshot) => void>();
    adapter.onStateChange(listener);
    adapter.play();

    adapter.destroy();
    const callsAfterDestroy = listener.mock.calls.length;
    vi.advanceTimersByTime(1000);

    expect(FakePlayer.instances[0]?.destroyed).toBe(true);
    expect(listener.mock.calls.length).toBe(callsAfterDestroy);
    expect(container.childElementCount).toBe(0);
  });

  it('loads the IFrame API script only once when YT is not yet available', async () => {
    delete window.YT;
    const appended = vi.spyOn(document.head, 'appendChild');

    const first = new YouTubeIFramePlayerAdapter(container);
    const secondContainer = document.createElement('div');
    document.body.appendChild(secondContainer);
    const second = new YouTubeIFramePlayerAdapter(secondContainer);

    const pending = Promise.all([first.loadVideo('abcdefghijk', 0), second.loadVideo('zyxwvutsrqp', 0)]);
    installFakeYT();
    window.onYouTubeIframeAPIReady?.();
    await pending;

    const scripts = appended.mock.calls
      .map(([node]) => node)
      .filter((node): node is HTMLScriptElement => node instanceof HTMLScriptElement);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.src).toBe('https://www.youtube.com/iframe_api');
    first.destroy();
    second.destroy();
    secondContainer.remove();
    appended.mockRestore();
  });
});
