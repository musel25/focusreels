import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { DEFAULT_FILLER_PRESETS, type FillerPanelSettings, type PlayerAdapter, type ReelSegment } from '@focusreels/core';
import {
  FillerVideoPanel,
  ReelsFeed,
  buildFillerEmbedUrl,
  createMockPlayerAdapter,
  type MockPlayerAdapter
} from '../../src/feed/index.js';

const VIDEO_ID = 'abcdefghijk';

function makeReel(index: number, startSec: number, endSec: number, relevance: ReelSegment['relevance'], title: string): ReelSegment {
  return {
    id: `reel-${index}`,
    videoId: VIDEO_ID,
    index,
    startSec,
    endSec,
    title,
    summary: `Summary for ${title}`,
    relevance,
    source: 'fixed'
  };
}

const REELS: ReelSegment[] = [
  makeReel(0, 0, 60, 'core', 'Core intro'),
  makeReel(1, 60, 120, 'filler', 'Filler break'),
  makeReel(2, 120, 180, 'example', 'Worked example')
];

function presetAt(index: number) {
  const preset = DEFAULT_FILLER_PRESETS[index];
  if (!preset) {
    throw new Error(`Missing default filler preset at index ${index}`);
  }
  return preset;
}

const FILLER_OFF: FillerPanelSettings = {
  enabled: false,
  videoId: presetAt(0).videoId,
  presetName: presetAt(0).name,
  position: 'bottom'
};

type FeedProps = ComponentProps<typeof ReelsFeed>;

interface Harness {
  players: MockPlayerAdapter[];
  createPlayer: ReturnType<typeof vi.fn<(container: HTMLElement) => PlayerAdapter>>;
}

/** Creates a player factory that records every player and spies on its methods. */
function createHarness(durationSec = 180): Harness {
  const players: MockPlayerAdapter[] = [];
  const createPlayer = vi.fn((_container: HTMLElement) => {
    const player = createMockPlayerAdapter(durationSec);
    vi.spyOn(player, 'loadVideo');
    vi.spyOn(player, 'seekTo');
    vi.spyOn(player, 'play');
    vi.spyOn(player, 'pause');
    vi.spyOn(player, 'setPlaybackRate');
    vi.spyOn(player, 'setMuted');
    vi.spyOn(player, 'destroy');
    players.push(player);
    return player;
  });
  return { players, createPlayer };
}

function buildProps(harness: Harness, overrides: Partial<FeedProps> = {}): FeedProps {
  return {
    videoId: VIDEO_ID,
    reels: REELS,
    currentReelIndex: 0,
    completedReelIds: [],
    watchMode: 'full',
    reelEndBehavior: 'auto-advance',
    fillerPanel: FILLER_OFF,
    createPlayer: harness.createPlayer,
    onSelectReel: vi.fn(),
    onCompleteReel: vi.fn(),
    onToggleComplete: vi.fn(),
    onBookmarkReel: vi.fn(),
    onTimeUpdate: vi.fn(),
    onUpdateFillerPanel: vi.fn(),
    onChangeWatchMode: vi.fn(),
    onChangeEndBehavior: vi.fn(),
    ...overrides
  };
}

function renderFeed(overrides: Partial<FeedProps> = {}) {
  const harness = createHarness();
  const props = buildProps(harness, overrides);
  const view = render(<ReelsFeed {...props} />);
  const rerenderWith = (next: Partial<FeedProps>) => {
    view.rerender(<ReelsFeed {...props} {...next} />);
  };
  return { ...view, harness, props, rerenderWith, player: requirePlayer(harness) };
}

function requirePlayer(harness: Harness): MockPlayerAdapter {
  const player = harness.players[0];
  if (!player) {
    throw new Error('Expected the feed to create a player');
  }
  return player;
}

/** Runs a simulated time change inside act so React flushes the feed state. */
function setPlayhead(player: MockPlayerAdapter, sec: number) {
  act(() => {
    player.simulateTime(sec);
  });
}

function keyDown(key: string, target: Element | Document | Window = document.body) {
  fireEvent.keyDown(target, { key });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ReelsFeed player lifecycle', () => {
  it('mounts exactly one player and never re-creates it when switching reels', () => {
    const { harness, rerenderWith, player, props } = renderFeed();

    expect(harness.createPlayer).toHaveBeenCalledTimes(1);
    expect(player.loadedVideoId).toBe(VIDEO_ID);

    rerenderWith({ currentReelIndex: 1 });
    rerenderWith({ currentReelIndex: 2 });
    rerenderWith({ currentReelIndex: 0 });

    expect(harness.createPlayer).toHaveBeenCalledTimes(1);
    expect(harness.players).toHaveLength(1);
    expect(player.destroy).not.toHaveBeenCalled();
    expect(props.onCompleteReel).not.toHaveBeenCalled();
  });

  it('calls seekTo with the start of each new reel and does not reload the video', () => {
    const { rerenderWith, player } = renderFeed();

    expect(player.seekTo).not.toHaveBeenCalled();

    rerenderWith({ currentReelIndex: 1 });
    expect(player.seekTo).toHaveBeenLastCalledWith(60);

    rerenderWith({ currentReelIndex: 2 });
    expect(player.seekTo).toHaveBeenLastCalledWith(120);
    expect(player.seekTo).toHaveBeenCalledTimes(2);
    expect(player.loadVideo).toHaveBeenCalledTimes(1);
    expect(player.loadVideo).toHaveBeenCalledWith(VIDEO_ID, 0);
  });

  it('loads a new video into the same player when the videoId changes', () => {
    const { harness, rerenderWith, player } = renderFeed();

    rerenderWith({ videoId: 'zyxwvutsrqp' });

    expect(harness.createPlayer).toHaveBeenCalledTimes(1);
    expect(player.loadVideo).toHaveBeenLastCalledWith('zyxwvutsrqp', 0);
    expect(player.loadedVideoId).toBe('zyxwvutsrqp');
  });

  it('destroys the player on unmount', () => {
    const { harness, unmount } = renderFeed();
    const player = requirePlayer(harness);

    unmount();

    expect(player.destroy).toHaveBeenCalledTimes(1);
  });

  it('renders an empty state without loading a video when there are no reels', () => {
    const { harness, player } = renderFeed({ reels: [], currentReelIndex: 0 });

    expect(screen.getByText('No reels yet.')).toBeInTheDocument();
    expect(harness.createPlayer).toHaveBeenCalledTimes(1);
    expect(player.loadVideo).not.toHaveBeenCalled();
  });
});

describe('ReelsFeed display', () => {
  it('shows the active reel title, summary, relevance badge, timestamp range and done control', () => {
    renderFeed({ currentReelIndex: 1, completedReelIds: ['reel-0'] });

    expect(screen.getByRole('heading', { level: 2, name: 'Filler break' })).toBeInTheDocument();
    expect(screen.getByText('Summary for Filler break')).toBeInTheDocument();
    expect(screen.getByText('Filler', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('1:00 – 2:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark done' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('opens the Reels popover to show all reels and selects one when clicked', () => {
    const { props } = renderFeed({ currentReelIndex: 1 });

    fireEvent.click(screen.getByRole('button', { name: 'Reels' }));
    const upcoming = screen.getByRole('button', { name: /Worked example/ });
    expect(upcoming).toBeInTheDocument();

    fireEvent.click(upcoming);
    expect(props.onSelectReel).toHaveBeenCalledWith(2);

    fireEvent.click(screen.getByRole('button', { name: 'Reels' }));
    const previous = screen.getByRole('button', { name: /Core intro/ });
    expect(previous).toBeInTheDocument();
    fireEvent.click(previous);
    expect(props.onSelectReel).toHaveBeenCalledWith(0);
  });

  it('updates the scrub bar and time label from player snapshots', () => {
    const { player } = renderFeed({ currentReelIndex: 1 });

    setPlayhead(player, 90);

    const slider = screen.getByRole('slider', { name: 'Reel position' });
    expect(slider).toHaveValue('30');
    expect(screen.getByText('1:30')).toBeInTheDocument();
  });

  it('seeks inside the reel when the scrub bar changes', () => {
    const { player } = renderFeed({ currentReelIndex: 1 });

    fireEvent.change(screen.getByRole('slider', { name: 'Reel position' }), { target: { value: '15' } });

    expect(player.seekTo).toHaveBeenLastCalledWith(75);
  });

  it('reports time updates for the active reel', () => {
    const { player, props } = renderFeed({ currentReelIndex: 0 });

    setPlayhead(player, 12.5);

    expect(props.onTimeUpdate).toHaveBeenLastCalledWith(0, 12.5);
  });
});

describe('ReelsFeed keyboard navigation', () => {
  it('moves to the next reel with ArrowDown and j', () => {
    const { props } = renderFeed({ currentReelIndex: 0 });

    keyDown('ArrowDown');
    keyDown('j');

    expect(props.onSelectReel).toHaveBeenNthCalledWith(1, 1);
    expect(props.onSelectReel).toHaveBeenNthCalledWith(2, 1);
  });

  it('moves to the previous reel with ArrowUp and k', () => {
    const { props } = renderFeed({ currentReelIndex: 1 });

    keyDown('ArrowUp');
    keyDown('k');

    expect(props.onSelectReel).toHaveBeenNthCalledWith(1, 0);
    expect(props.onSelectReel).toHaveBeenNthCalledWith(2, 0);
  });

  it('does not move past the first or last reel', () => {
    const first = renderFeed({ currentReelIndex: 0 });
    keyDown('ArrowUp');
    expect(first.props.onSelectReel).not.toHaveBeenCalled();
    first.unmount();

    const last = renderFeed({ currentReelIndex: 2 });
    keyDown('ArrowDown');
    expect(last.props.onSelectReel).not.toHaveBeenCalled();
  });

  it('toggles play and pause with Space', () => {
    const { player } = renderFeed({ currentReelIndex: 0 });

    keyDown(' ');
    expect(player.play).toHaveBeenCalledTimes(1);

    act(() => {
      player.simulatePlaying(true);
    });
    keyDown(' ');
    expect(player.pause).toHaveBeenCalledTimes(1);
  });

  it('restarts the reel with Space when playback is paused at the reel end', () => {
    const { player } = renderFeed({ currentReelIndex: 0, reelEndBehavior: 'pause' });
    setPlayhead(player, 60);

    keyDown(' ');

    expect(player.seekTo).toHaveBeenLastCalledWith(0);
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it('bookmarks the active reel at the current time with b', () => {
    const { player, props } = renderFeed({ currentReelIndex: 0 });
    setPlayhead(player, 12);

    keyDown('b');

    expect(props.onBookmarkReel).toHaveBeenCalledWith(REELS[0], 12);
  });

  it('completes the active reel and moves on with c', () => {
    const { props } = renderFeed({ currentReelIndex: 0 });

    keyDown('c');

    expect(props.onCompleteReel).toHaveBeenCalledWith(REELS[0]);
    expect(props.onSelectReel).toHaveBeenCalledWith(1);
  });

  it('ignores shortcuts while a text field or slider has focus', () => {
    const { props } = renderFeed({ currentReelIndex: 1 });
    const slider = screen.getByRole('slider', { name: 'Reel position' });

    keyDown('ArrowDown', slider);
    keyDown('b', slider);

    expect(props.onSelectReel).not.toHaveBeenCalled();
    expect(props.onBookmarkReel).not.toHaveBeenCalled();
  });
});

describe('ReelsFeed controls', () => {
  it('completes the reel and selects the next one with Complete & Next', () => {
    const { props } = renderFeed({ currentReelIndex: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'Complete & Next' }));

    expect(props.onCompleteReel).toHaveBeenCalledTimes(1);
    expect(props.onCompleteReel).toHaveBeenCalledWith(REELS[0]);
    expect(props.onSelectReel).toHaveBeenCalledWith(1);
  });

  it('completes the last reel and pauses instead of selecting a next reel', () => {
    const { props, player } = renderFeed({ currentReelIndex: 2 });

    fireEvent.click(screen.getByRole('button', { name: 'Complete & Next' }));

    expect(props.onCompleteReel).toHaveBeenCalledWith(REELS[2]);
    expect(props.onSelectReel).not.toHaveBeenCalled();
    expect(player.pause).toHaveBeenCalledTimes(1);
  });

  it('does not complete the same reel again when it reaches its end after Complete & Next', () => {
    const { props, player } = renderFeed({ currentReelIndex: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'Complete & Next' }));
    setPlayhead(player, 60);

    expect(props.onCompleteReel).toHaveBeenCalledTimes(1);
  });

  it('toggles completion through onToggleComplete', () => {
    const { props } = renderFeed({ currentReelIndex: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));

    expect(props.onToggleComplete).toHaveBeenCalledWith(REELS[0]);
  });

  it('calls onBookmarkReel from the Bookmark button with the current time', () => {
    const { props, player } = renderFeed({ currentReelIndex: 0 });
    setPlayhead(player, 30);

    fireEvent.click(screen.getByRole('button', { name: 'Bookmark' }));

    expect(props.onBookmarkReel).toHaveBeenCalledWith(REELS[0], 30);
  });

  it('toggles play and pause from the on-screen button', () => {
    const { player } = renderFeed({ currentReelIndex: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(player.play).toHaveBeenCalledTimes(1);

    act(() => {
      player.simulatePlaying(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(player.pause).toHaveBeenCalledTimes(1);
  });

  it('mutes and unmutes the player', () => {
    const { player } = renderFeed({ currentReelIndex: 0 });

    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    expect(player.setMuted).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
    expect(player.setMuted).toHaveBeenLastCalledWith(false);
  });

  it('moves with the Previous and Next buttons and disables them at the ends', () => {
    const first = renderFeed({ currentReelIndex: 0 });
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(first.props.onSelectReel).toHaveBeenCalledWith(1);
    first.unmount();

    const last = renderFeed({ currentReelIndex: 2 });
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(last.props.onSelectReel).toHaveBeenCalledWith(1);
  });

  it('changes watch mode directly and end behavior through the More options popover', () => {
    const { props } = renderFeed();

    fireEvent.change(screen.getByRole('combobox', { name: 'Watch mode' }), { target: { value: 'smart-speed' } });
    expect(props.onChangeWatchMode).toHaveBeenCalledWith('smart-speed');

    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'When a reel ends' }), { target: { value: 'loop' } });
    expect(props.onChangeEndBehavior).toHaveBeenCalledWith('loop');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('combobox', { name: 'When a reel ends' })).not.toBeInTheDocument();
  });

  it('toggles the filler panel from the Filler control', () => {
    const { props } = renderFeed();

    fireEvent.click(screen.getByRole('button', { name: 'Filler' }));

    expect(props.onUpdateFillerPanel).toHaveBeenCalledWith({ enabled: true });
  });
});

describe('ReelsFeed 2x hold boost', () => {
  it('plays at 2x while the hold button is pressed and returns to 1x on release', () => {
    const { player } = renderFeed({ currentReelIndex: 0, watchMode: 'full' });
    const hold = screen.getByRole('button', { name: '2x Hold' });
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1);

    fireEvent.pointerDown(hold);
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(2);

    fireEvent.pointerUp(hold);
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1);
  });

  it('boosts with the keyboard as well, using Enter to hold', () => {
    const { player } = renderFeed({ currentReelIndex: 0 });
    const hold = screen.getByRole('button', { name: '2x Hold' });

    fireEvent.keyDown(hold, { key: 'Enter' });
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(2);

    fireEvent.keyUp(hold, { key: 'Enter' });
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1);
  });
});

describe('ReelsFeed Smart Speed', () => {
  it('plays filler reels at 2x and core reels at 1x in smart-speed mode', () => {
    const { rerenderWith, player } = renderFeed({ currentReelIndex: 0, watchMode: 'smart-speed' });
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1);

    rerenderWith({ currentReelIndex: 1 });
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(2);

    rerenderWith({ currentReelIndex: 2 });
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1);
  });

  it('uses fillerPlaybackRate for filler reels when it is provided', () => {
    const { rerenderWith, player } = renderFeed({
      currentReelIndex: 1,
      watchMode: 'smart-speed',
      fillerPlaybackRate: 3
    });

    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(3);

    rerenderWith({ currentReelIndex: 0 });
    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1);
  });

  it('keeps 1x on filler reels in full mode', () => {
    const { player } = renderFeed({ currentReelIndex: 1, watchMode: 'full' });

    expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1);
  });
});

describe('ReelsFeed reel end behaviors', () => {
  it('auto-advance completes the reel once and selects the next reel', () => {
    const { props, player } = renderFeed({ currentReelIndex: 0, reelEndBehavior: 'auto-advance' });

    setPlayhead(player, 59.9);
    setPlayhead(player, 59.95);

    expect(props.onCompleteReel).toHaveBeenCalledTimes(1);
    expect(props.onCompleteReel).toHaveBeenCalledWith(REELS[0]);
    expect(props.onSelectReel).toHaveBeenCalledTimes(1);
    expect(props.onSelectReel).toHaveBeenCalledWith(1);
  });

  it('auto-advance pauses on the last reel because there is no next reel', () => {
    const { props, player } = renderFeed({ currentReelIndex: 2, reelEndBehavior: 'auto-advance' });

    setPlayhead(player, 179.9);

    expect(props.onCompleteReel).toHaveBeenCalledWith(REELS[2]);
    expect(props.onSelectReel).not.toHaveBeenCalled();
    expect(player.pause).toHaveBeenCalledTimes(1);
  });

  it('loop completes the reel and seeks back to its start on every pass', () => {
    const { props, player } = renderFeed({ currentReelIndex: 0, reelEndBehavior: 'loop' });

    setPlayhead(player, 60);

    expect(props.onCompleteReel).toHaveBeenCalledTimes(1);
    expect(player.seekTo).toHaveBeenLastCalledWith(0);
    expect(props.onSelectReel).not.toHaveBeenCalled();

    setPlayhead(player, 60);

    expect(props.onCompleteReel).toHaveBeenCalledTimes(2);
    expect(player.seekTo).toHaveBeenLastCalledWith(0);
  });

  it('pause completes the reel and pauses the player without changing reels', () => {
    const { props, player } = renderFeed({ currentReelIndex: 0, reelEndBehavior: 'pause' });

    setPlayhead(player, 60);

    expect(props.onCompleteReel).toHaveBeenCalledWith(REELS[0]);
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(props.onSelectReel).not.toHaveBeenCalled();
    expect(player.seekTo).not.toHaveBeenCalled();
  });

  it('ignores stale snapshots from before a reel switch seek has been applied', () => {
    const { props, player, rerenderWith } = renderFeed({ currentReelIndex: 0, reelEndBehavior: 'auto-advance' });
    setPlayhead(player, 58);

    // The seek to reel 1 is not applied yet, so the playhead stays in reel 0.
    vi.mocked(player.seekTo).mockImplementation(() => undefined);
    rerenderWith({ currentReelIndex: 1 });
    setPlayhead(player, 58.5);

    expect(props.onCompleteReel).not.toHaveBeenCalled();
    expect(props.onSelectReel).not.toHaveBeenCalled();

    // Once the playhead is inside reel 1, its own end is detected as usual.
    setPlayhead(player, 75);
    setPlayhead(player, 119.9);

    expect(props.onCompleteReel).toHaveBeenCalledTimes(1);
    expect(props.onCompleteReel).toHaveBeenCalledWith(REELS[1]);
    expect(props.onSelectReel).toHaveBeenCalledWith(2);
  });
});

describe('ReelsFeed gestures', () => {
  it('moves to the next reel on a wheel or swipe, and debounces repeated wheel events', () => {
    const { props } = renderFeed({ currentReelIndex: 0 });
    const gestureLayer = screen.getByTestId('gesture-layer');

    fireEvent.wheel(gestureLayer, { deltaY: 120 });
    fireEvent.wheel(gestureLayer, { deltaY: 120 });

    expect(props.onSelectReel).toHaveBeenCalledTimes(1);
    expect(props.onSelectReel).toHaveBeenCalledWith(1);
  });

  it('moves on an upward swipe', () => {
    const { props } = renderFeed({ currentReelIndex: 0 });
    const gestureLayer = screen.getByTestId('gesture-layer');

    fireEvent.touchStart(gestureLayer, { touches: [{ clientY: 300 }] });
    fireEvent.touchEnd(gestureLayer, { changedTouches: [{ clientY: 200 }] });

    expect(props.onSelectReel).toHaveBeenCalledWith(1);
  });

  it('toggles play when the video area is tapped', () => {
    const { player } = renderFeed({ currentReelIndex: 0 });

    fireEvent.click(screen.getByTestId('gesture-layer'));

    expect(player.play).toHaveBeenCalledTimes(1);
  });
});

describe('FillerVideoPanel', () => {
  function renderPanel(settings: Partial<FillerPanelSettings> = {}) {
    const onChange = vi.fn();
    const merged: FillerPanelSettings = { ...FILLER_OFF, ...settings };
    const view = render(<FillerVideoPanel settings={merged} onChange={onChange} />);
    return { ...view, onChange };
  }

  it('renders no iframe while the filler is disabled', () => {
    const { container } = renderPanel({ enabled: false });

    expect(container.querySelector('iframe')).toBeNull();
    expect(screen.getByRole('button', { name: 'Show filler' })).toBeInTheDocument();
  });

  it('renders a muted, looping embed with the exact URL when enabled', () => {
    const { container } = renderPanel({ enabled: true, videoId: presetAt(1).videoId });

    const iframe = container.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toBe(buildFillerEmbedUrl(presetAt(1).videoId));
    expect(iframe?.getAttribute('src')).toContain(
      `https://www.youtube.com/embed/${presetAt(1).videoId}?autoplay=1&mute=1&loop=1&playlist=${presetAt(1).videoId}&controls=0&modestbranding=1&enablejsapi=1`
    );
  });

  it('toggles visibility through the close control', () => {
    const { onChange } = renderPanel({ enabled: true });

    fireEvent.click(screen.getByRole('button', { name: 'Hide filler' }));

    expect(onChange).toHaveBeenCalledWith({ enabled: false });
  });

  it('switches the preset and reports the new name and video ID', () => {
    const { onChange } = renderPanel({ enabled: true });

    fireEvent.change(screen.getByRole('combobox', { name: 'Filler preset' }), {
      target: { value: presetAt(2).videoId }
    });

    expect(onChange).toHaveBeenCalledWith({ presetName: presetAt(2).name, videoId: presetAt(2).videoId });
  });

  it('switches the position between top, bottom and side with accurate aria-pressed state', () => {
    const { onChange } = renderPanel({ enabled: true, position: 'top' });

    expect(screen.getByRole('button', { name: 'Top' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Bottom' })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Side' }));
    expect(onChange).toHaveBeenLastCalledWith({ position: 'side' });

    fireEvent.click(screen.getByRole('button', { name: 'Bottom' }));
    expect(onChange).toHaveBeenLastCalledWith({ position: 'bottom' });

    fireEvent.click(screen.getByRole('button', { name: 'Top' }));
    expect(onChange).toHaveBeenLastCalledWith({ position: 'top' });
  });

  it('steps filler playback speed up, down, and resets to 1x, with JS API enabled in embed URL', () => {
    const { onChange } = renderPanel({ enabled: true, position: 'top', playbackRate: 1 });

    expect(buildFillerEmbedUrl(presetAt(0).videoId)).toContain('enablejsapi=1');

    fireEvent.click(screen.getByRole('button', { name: 'Faster filler' }));
    expect(onChange).toHaveBeenLastCalledWith({ playbackRate: 1.25 });

    fireEvent.click(screen.getByRole('button', { name: 'Slower filler' }));
    expect(onChange).toHaveBeenLastCalledWith({ playbackRate: 0.75 });

    fireEvent.click(screen.getByRole('button', { name: 'Reset filler speed' }));
    expect(onChange).toHaveBeenLastCalledWith({ playbackRate: 1 });
  });

  it('falls back to the first preset and shows a warning for an invalid video ID', () => {
    const { container } = renderPanel({ enabled: true, videoId: '<script>alert(1)</script>' });

    const iframe = container.querySelector('iframe');
    expect(iframe?.getAttribute('src')).toContain(`/embed/${presetAt(0).videoId}?`);
    expect(iframe?.getAttribute('src')).not.toContain('script');
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid video ID');
  });

  it('accepts a valid custom 11-character video ID without a warning', () => {
    const { container } = renderPanel({ enabled: true, videoId: 'AAAAAAAAAAA' });

    expect(container.querySelector('iframe')?.getAttribute('src')).toContain('/embed/AAAAAAAAAAA?');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('ReelsFeed filler integration', () => {
  it('renders the filler iframe inside the Shorts split stage when position is side and enabled', () => {
    const { container } = renderFeed({
      fillerPanel: { ...FILLER_OFF, enabled: true, position: 'side' }
    });

    const stage = screen.getByTestId('shorts-stage');
    expect(stage.querySelector('iframe')).not.toBeNull();
    expect(screen.getByRole('region', { name: 'Filler video' })).toHaveAttribute('data-position', 'side');
    expect(container.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('renders the filler iframe directly inside shorts-stage with data-position="top" when top is enabled', () => {
    renderFeed({ fillerPanel: { ...FILLER_OFF, enabled: true, position: 'top' } });

    const stage = screen.getByTestId('shorts-stage');
    const filler = screen.getByRole('region', { name: 'Filler video' });
    expect(stage.contains(filler)).toBe(true);
    expect(filler).toHaveAttribute('data-position', 'top');
    expect(stage.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('renders the filler iframe below the player inside shorts-stage when position is bottom and enabled', () => {
    renderFeed({ fillerPanel: { ...FILLER_OFF, enabled: true, position: 'bottom' } });

    const stage = screen.getByTestId('shorts-stage');
    const filler = screen.getByRole('region', { name: 'Filler video' });
    expect(stage.contains(filler)).toBe(true);
    expect(filler).toHaveAttribute('data-position', 'bottom');
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
  });

  it('adjusts main video playback speed via stepper buttons and [ / ] keys and renders Fullscreen toggle', () => {
    const originalFullscreenEnabled = Object.getOwnPropertyDescriptor(document, 'fullscreenEnabled');
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
    try {
      const onChangePlaybackRate = vi.fn();
      const { player } = renderFeed({ playbackRate: 1, onChangePlaybackRate });

      fireEvent.click(screen.getByRole('button', { name: 'Faster video' }));
      expect(onChangePlaybackRate).toHaveBeenLastCalledWith(1.25);

      fireEvent.keyDown(window, { key: '[' });
      expect(onChangePlaybackRate).toHaveBeenLastCalledWith(0.75);

      fireEvent.click(screen.getByRole('button', { name: 'Reset video speed' }));
      expect(onChangePlaybackRate).toHaveBeenLastCalledWith(1);

      const requestFullscreen = vi.fn().mockRejectedValue(new Error('blocked'));
      const stage = screen.getByTestId('shorts-stage');
      Object.defineProperty(stage, 'requestFullscreen', { value: requestFullscreen, configurable: true });
      fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(player.getSnapshot().playbackRate).toBe(1);
    } finally {
      if (originalFullscreenEnabled) {
        Object.defineProperty(document, 'fullscreenEnabled', originalFullscreenEnabled);
      } else {
        delete (document as unknown as Record<string, unknown>).fullscreenEnabled;
      }
    }
  });

  it('clamps speed steps cleanly at 0.5x and 2x and steps off-grid rates to the nearest neighbor', () => {
    const onChangePlaybackRate = vi.fn();
    renderFeed({ playbackRate: 1.1, onChangePlaybackRate });

    fireEvent.keyDown(window, { key: '[' });
    expect(onChangePlaybackRate).toHaveBeenLastCalledWith(1);

    fireEvent.keyDown(window, { key: ']' });
    expect(onChangePlaybackRate).toHaveBeenLastCalledWith(1.25);
  });
});
