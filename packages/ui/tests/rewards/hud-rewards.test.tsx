import '@testing-library/jest-dom/vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DailyActivity, ReelSegment, StepBookmark } from '@focusreels/core';
import { ProgressHud, type ProgressHudProps } from '../../src/hud/index.js';
import {
  ActivityHeatmap,
  BookmarksDialog,
  BookmarksDrawer,
  CelebrationModal,
  playChime,
  type CelebrationModalProps
} from '../../src/rewards/index.js';

// ---------------------------------------------------------------------------
// ProgressHud
// ---------------------------------------------------------------------------

const hudProps: ProgressHudProps = {
  reelIndex: 2,
  totalReels: 10,
  reelElapsedSec: 30,
  reelDurationSec: 60,
  todayCompletedCount: 3,
  todayTargetCount: 10,
  reelsPerSet: 5,
  totalCompletedCount: 7,
  remainingSec: 150,
  streakDays: 4,
  xp: 120
};

describe('ProgressHud', () => {
  it('renders exactly three accessible progress bars', () => {
    render(<ProgressHud {...hudProps} />);

    const bars = screen.getAllByRole('progressbar');
    expect(bars).toHaveLength(3);
    expect(screen.getByRole('progressbar', { name: 'Current reel progress' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Daily goal progress' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Tutorial progress' })).toBeInTheDocument();
  });

  it('shows the current reel number, elapsed time, and bar percent', () => {
    render(<ProgressHud {...hudProps} />);

    expect(screen.getByText('Reel 3 / 10')).toBeInTheDocument();
    expect(screen.getByText('0:30 / 1:00')).toBeInTheDocument();

    const bar = screen.getByRole('progressbar', { name: 'Current reel progress' });
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
    expect(bar).toHaveAttribute('aria-valuenow', '50');
  });

  it('shows today goal text and percent', () => {
    render(<ProgressHud {...hudProps} />);

    expect(screen.getByText('3 / 10 reels today')).toBeInTheDocument();
    const bar = screen.getByRole('progressbar', { name: 'Daily goal progress' });
    expect(bar).toHaveAttribute('aria-valuenow', '30');
  });

  it('shows how many reels remain in the current micro-set', () => {
    // 7 completed with sets of 5: two reels into set two, so three remain.
    render(<ProgressHud {...hudProps} />);
    expect(screen.getByText('3 left in set')).toBeInTheDocument();
  });

  it('fills all pips and displays Set complete when a set has just been finished', () => {
    const { rerender } = render(<ProgressHud {...hudProps} totalCompletedCount={5} />);
    expect(screen.getByText('Set complete')).toBeInTheDocument();
    const pips = screen.getAllByTestId('set-pip');
    expect(pips).toHaveLength(5);
    for (const pip of pips) {
      expect(pip).toHaveAttribute('data-filled', 'true');
    }

    rerender(<ProgressHud {...hudProps} totalCompletedCount={6} />);
    expect(screen.getByText('4 left in set')).toBeInTheDocument();
    expect(screen.getAllByTestId('set-pip')[0]).toHaveAttribute('data-filled', 'true');
    expect(screen.getAllByTestId('set-pip')[1]).toHaveAttribute('data-filled', 'false');
  });

  it('shows the full tutorial count, percent, and remaining minutes', () => {
    render(<ProgressHud {...hudProps} />);

    expect(screen.getByText('7 / 10 reels')).toBeInTheDocument();
    expect(screen.getByText('70%')).toBeInTheDocument();
    expect(screen.getByText('3 min left')).toBeInTheDocument();

    const bar = screen.getByRole('progressbar', { name: 'Tutorial progress' });
    expect(bar).toHaveAttribute('aria-valuenow', '70');
  });

  it('rounds remaining time up to whole minutes', () => {
    render(<ProgressHud {...hudProps} remainingSec={61} />);
    expect(screen.getByText('2 min left')).toBeInTheDocument();
  });

  it('shows the streak badge and XP pill', () => {
    render(<ProgressHud {...hudProps} />);
    expect(screen.getByText('4-day streak')).toBeInTheDocument();
    expect(screen.getByText('120 XP')).toBeInTheDocument();
  });

  it('caps bar values at 100 percent when counts overflow', () => {
    render(
      <ProgressHud
        {...hudProps}
        reelElapsedSec={90}
        todayCompletedCount={12}
        totalCompletedCount={10}
      />
    );

    expect(screen.getByRole('progressbar', { name: 'Current reel progress' })).toHaveAttribute(
      'aria-valuenow',
      '100'
    );
    expect(screen.getByRole('progressbar', { name: 'Daily goal progress' })).toHaveAttribute(
      'aria-valuenow',
      '100'
    );
    expect(screen.getByRole('progressbar', { name: 'Tutorial progress' })).toHaveAttribute(
      'aria-valuenow',
      '100'
    );
  });
});

// ---------------------------------------------------------------------------
// playChime
// ---------------------------------------------------------------------------

interface FakeOscillator {
  type: string;
  frequency: { setValueAtTime: ReturnType<typeof vi.fn> };
  connect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

const createdOscillators: FakeOscillator[] = [];

class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};

  createOscillator(): FakeOscillator {
    const oscillator: FakeOscillator = {
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn()
    };
    createdOscillators.push(oscillator);
    return oscillator;
  }

  createGain() {
    return {
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn()
      },
      connect: vi.fn()
    };
  }

  createBiquadFilter() {
    return {
      type: 'lowpass',
      frequency: { setValueAtTime: vi.fn() },
      Q: { setValueAtTime: vi.fn() },
      connect: vi.fn()
    };
  }

  resume = vi.fn(() => Promise.resolve());
  close = vi.fn(() => Promise.resolve());
}

describe('playChime', () => {
  beforeEach(() => {
    createdOscillators.length = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not throw in jsdom, which has no AudioContext', () => {
    expect(() => playChime('reel', true)).not.toThrow();
    expect(() => playChime('set', true)).not.toThrow();
    expect(() => playChime('daily-goal', true)).not.toThrow();
  });

  it('plays nothing when disabled', () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);

    playChime('reel', false);
    playChime('set', false);
    playChime('daily-goal', false);

    expect(createdOscillators).toHaveLength(0);
  });

  it('plays one tone for reel, two for set, and three for daily-goal', () => {
    vi.stubGlobal('AudioContext', FakeAudioContext);

    playChime('reel', true);
    expect(createdOscillators).toHaveLength(1);

    createdOscillators.length = 0;
    playChime('set', true);
    expect(createdOscillators).toHaveLength(2);

    createdOscillators.length = 0;
    playChime('daily-goal', true);
    expect(createdOscillators).toHaveLength(3);
    for (const oscillator of createdOscillators) {
      expect(oscillator.start).toHaveBeenCalledTimes(1);
      expect(oscillator.stop).toHaveBeenCalledTimes(1);
    }
  });

  it('never throws when the audio context fails', () => {
    class BrokenAudioContext {
      constructor() {
        throw new Error('blocked');
      }
    }
    vi.stubGlobal('AudioContext', BrokenAudioContext);

    expect(() => playChime('daily-goal', true)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// CelebrationModal
// ---------------------------------------------------------------------------

function renderModal(overrides: Partial<CelebrationModalProps> = {}) {
  const props: CelebrationModalProps = {
    kind: 'set',
    xpEarned: 25,
    streakDays: 3,
    todayCompletedCount: 5,
    todayTargetCount: 10,
    onStopForToday: vi.fn(),
    onContinueBonus: vi.fn(),
    onDismiss: vi.fn(),
    ...overrides
  };
  const utils = render(<CelebrationModal {...props} />);
  return { ...utils, props };
}

describe('CelebrationModal', () => {
  it('renders nothing when kind is null', () => {
    renderModal({ kind: null });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders an accessible set celebration with the next-set action', () => {
    renderModal({ kind: 'set' });

    const dialog = screen.getByRole('dialog', { name: 'Set complete' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('button', { name: 'Start next set' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Stop for today' })).toBeInTheDocument();
    expect(within(dialog).getByText('+25 XP')).toBeInTheDocument();
    expect(within(dialog).getByText('3-day streak')).toBeInTheDocument();
    expect(within(dialog).getByText('5 / 10 reels')).toBeInTheDocument();
  });

  it('renders the daily-goal celebration with the default bonus action', () => {
    renderModal({ kind: 'daily-goal' });

    const dialog = screen.getByRole('dialog', { name: "Today's goal reached" });
    expect(within(dialog).getByRole('button', { name: 'Do 5 bonus reels' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Stop for today' })).toBeInTheDocument();
  });

  it('uses a custom bonus count', () => {
    renderModal({ kind: 'daily-goal', bonusCount: 3 });
    expect(screen.getByRole('button', { name: 'Do 3 bonus reels' })).toBeInTheDocument();
  });

  it('calls onStopForToday and closes', async () => {
    const user = userEvent.setup();
    const { props } = renderModal({ kind: 'daily-goal' });

    await user.click(screen.getByRole('button', { name: 'Stop for today' }));

    expect(props.onStopForToday).toHaveBeenCalledTimes(1);
    expect(props.onContinueBonus).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('calls onContinueBonus and closes', async () => {
    const user = userEvent.setup();
    const { props } = renderModal({ kind: 'set' });

    await user.click(screen.getByRole('button', { name: 'Start next set' }));

    expect(props.onContinueBonus).toHaveBeenCalledTimes(1);
    expect(props.onStopForToday).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes on Escape and calls onDismiss', async () => {
    const user = userEvent.setup();
    const { props } = renderModal({ kind: 'set' });

    await user.keyboard('{Escape}');

    expect(props.onDismiss).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows again when a new kind arrives after it was closed', () => {
    const props = {
      xpEarned: 25,
      streakDays: 3,
      todayCompletedCount: 5,
      todayTargetCount: 10,
      onStopForToday: vi.fn(),
      onContinueBonus: vi.fn(),
      onDismiss: vi.fn()
    };
    const { rerender } = render(<CelebrationModal kind="set" {...props} />);

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    rerender(<CelebrationModal kind="daily-goal" {...props} />);
    expect(screen.getByRole('dialog', { name: "Today's goal reached" })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// ActivityHeatmap
// ---------------------------------------------------------------------------

const TODAY = '2026-12-05';

function day(dateIso: string, reelsCompleted: number): DailyActivity {
  return { dateIso, reelsCompleted, minutesWatched: reelsCompleted };
}

const activityLog: Record<string, DailyActivity> = {
  '2026-11-20': day('2026-11-20', 1),
  '2026-11-21': day('2026-11-21', 2),
  '2026-11-22': day('2026-11-22', 3),
  '2026-11-23': day('2026-11-23', 1),
  '2026-12-03': day('2026-12-03', 4),
  '2026-12-04': day('2026-12-04', 6),
  '2026-12-05': day('2026-12-05', 12)
};

describe('ActivityHeatmap', () => {
  it('renders 28 day cells with labels, oldest first', () => {
    render(<ActivityHeatmap activityLog={activityLog} todayIso={TODAY} />);

    const cells = screen.getAllByTestId('heatmap-cell');
    expect(cells).toHaveLength(28);
    expect(cells[0]).toHaveAttribute('aria-label', '2026-11-08: 0 reels');
    expect(cells[27]).toHaveAttribute('aria-label', '2026-12-05: 12 reels');
    expect(cells[27]).toHaveAttribute('aria-current', 'date');
  });

  it('uses the singular unit for one reel', () => {
    render(<ActivityHeatmap activityLog={activityLog} todayIso={TODAY} />);
    expect(screen.getByRole('img', { name: '2026-11-20: 1 reel' })).toBeInTheDocument();
  });

  it('scales cell levels to the busiest day in the window', () => {
    render(<ActivityHeatmap activityLog={activityLog} todayIso={TODAY} />);

    expect(screen.getByRole('img', { name: '2026-12-05: 12 reels' })).toHaveClass('bg-accent/90');
    // 4 of 12 scales to level 2.
    expect(screen.getByRole('img', { name: '2026-12-03: 4 reels' })).toHaveClass('bg-accent/42');
    expect(screen.getByRole('img', { name: '2026-12-01: 0 reels' })).toHaveClass('bg-raised');
  });

  it('shows current streak, best streak, and total reels', () => {
    render(<ActivityHeatmap activityLog={activityLog} todayIso={TODAY} />);

    expect(screen.getByText('Current streak').nextElementSibling).toHaveTextContent(/^3$/);
    expect(screen.getByText('Best streak').nextElementSibling).toHaveTextContent(/^4$/);
    expect(screen.getByText('Total reels').nextElementSibling).toHaveTextContent(/^29$/);
  });

  it('honours a custom day count', () => {
    render(<ActivityHeatmap activityLog={activityLog} todayIso={TODAY} days={7} />);
    expect(screen.getAllByTestId('heatmap-cell')).toHaveLength(7);
  });
});

// ---------------------------------------------------------------------------
// BookmarksDrawer
// ---------------------------------------------------------------------------

const activeReel: ReelSegment = {
  id: 'reel-2',
  videoId: 'vid-1',
  index: 2,
  startSec: 60,
  endSec: 120,
  title: 'Intro to hooks',
  summary: 'useState basics',
  relevance: 'core',
  source: 'fixed'
};

function bookmark(id: string, timestampSec: number, title: string): StepBookmark {
  return {
    id,
    videoId: 'vid-1',
    reelId: 'reel-1',
    timestampSec,
    title,
    note: '',
    createdAtIso: '2026-12-05T10:00:00.000Z'
  };
}

interface HarnessProps {
  initial?: StepBookmark[];
  reel?: ReelSegment | null;
  onJump?: (bookmark: StepBookmark) => void;
}

/** Holds bookmark state so add and delete behave like the real parent. */
function DrawerHarness({ initial = [], reel = activeReel, onJump = vi.fn() }: HarnessProps) {
  const [bookmarks, setBookmarks] = useState<StepBookmark[]>(initial);
  return (
    <BookmarksDrawer
      bookmarks={bookmarks}
      activeReel={reel}
      currentTimeSec={65}
      onAddBookmark={(note) =>
        setBookmarks((previous) => [
          ...previous,
          {
            ...bookmark(`bm-${previous.length + 1}`, 65, reel?.title ?? 'Untitled'),
            reelId: reel?.id ?? '',
            note
          }
        ])
      }
      onJumpToBookmark={onJump}
      onDeleteBookmark={(id) =>
        setBookmarks((previous) => previous.filter((item) => item.id !== id))
      }
    />
  );
}

describe('BookmarksDrawer', () => {
  it('prefills the save form from the active reel and shows the timestamp', () => {
    render(<DrawerHarness />);

    expect(screen.getByText('Intro to hooks')).toBeInTheDocument();
    expect(screen.getByText('1:05')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('useState basics');
  });

  it('disables saving when there is no active reel', () => {
    render(<DrawerHarness reel={null} />);
    expect(screen.getByRole('button', { name: 'Save Step' })).toBeDisabled();
  });

  it('adds a bookmark with the typed note', async () => {
    const user = userEvent.setup();
    render(<DrawerHarness />);

    const note = screen.getByRole('textbox', { name: 'Note' });
    await user.clear(note);
    await user.type(note, 'Remember the dependency array');
    await user.click(screen.getByRole('button', { name: 'Save Step' }));

    expect(screen.getByText('Saved steps (1)')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Jump to Intro to hooks at 1:05' })
    ).toBeInTheDocument();
    expect(screen.getByText('Remember the dependency array')).toBeInTheDocument();
  });

  it('lists bookmarks sorted by timestamp', () => {
    render(
      <DrawerHarness
        initial={[bookmark('late', 200, 'Late step'), bookmark('early', 30, 'Early step')]}
      />
    );

    const jumpButtons = screen.getAllByRole('button', { name: /^Jump to / });
    expect(jumpButtons[0]).toHaveAccessibleName('Jump to Early step at 0:30');
    expect(jumpButtons[1]).toHaveAccessibleName('Jump to Late step at 3:20');
  });

  it('jumps to a bookmark when its button is clicked', async () => {
    const user = userEvent.setup();
    const onJump = vi.fn();
    const saved = bookmark('bm-a', 90, 'Checkpoint');
    render(<DrawerHarness initial={[saved]} onJump={onJump} />);

    await user.click(screen.getByRole('button', { name: 'Jump to Checkpoint at 1:30' }));

    expect(onJump).toHaveBeenCalledTimes(1);
    expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ id: 'bm-a', timestampSec: 90 }));
  });

  it('deletes a bookmark after inline confirmation and shows the empty state when none remain', async () => {
    const user = userEvent.setup();
    render(<DrawerHarness initial={[bookmark('bm-a', 90, 'Checkpoint')]} />);

    await user.click(screen.getByRole('button', { name: 'Delete bookmark Checkpoint' }));
    expect(
      screen.getByRole('button', { name: 'Jump to Checkpoint at 1:30' })
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm delete bookmark Checkpoint' }));

    expect(
      screen.queryByRole('button', { name: 'Jump to Checkpoint at 1:30' })
    ).not.toBeInTheDocument();
    expect(screen.getByText('No saved steps yet.')).toBeInTheDocument();
  });

  it('adds, jumps to, and deletes in one flow', async () => {
    const user = userEvent.setup();
    const onJump = vi.fn();
    render(<DrawerHarness onJump={onJump} />);

    await user.click(screen.getByRole('button', { name: 'Save Step' }));
    expect(screen.getByText('Saved steps (1)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Jump to Intro to hooks at 1:05' }));
    expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ timestampSec: 65 }));

    await user.click(screen.getByRole('button', { name: 'Delete bookmark Intro to hooks' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete bookmark Intro to hooks' }));
    expect(screen.getByText('Saved steps (0)')).toBeInTheDocument();
  });

  it('keeps BookmarksDialog open and traps Tab after Escape with an unsaved note draft', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <div>
        <button type="button">Outside button</button>
        <BookmarksDialog
          isOpen
          onClose={onClose}
          bookmarks={[]}
          activeReel={activeReel}
          currentTimeSec={65}
          onAddBookmark={vi.fn()}
          onJumpToBookmark={vi.fn()}
          onDeleteBookmark={vi.fn()}
        />
      </div>
    );

    const dialog = screen.getByRole('dialog', { name: 'Saved bookmarks' });
    const noteBox = within(dialog).getByRole('textbox', { name: 'Note' });
    await user.type(noteBox, ' extra unsaved thought');
    await user.keyboard('{Escape}');

    expect(onClose).not.toHaveBeenCalled();
    expect(dialog).toBeInTheDocument();
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('closes only the topmost dialog when Escape is pressed with nested dialogs open', async () => {
    const user = userEvent.setup();
    const onCloseBookmarks = vi.fn();
    const onDismissCelebration = vi.fn();

    function NestedHarness() {
      const [celebrationKind, setCelebrationKind] = useState<'set' | null>('set');
      return (
        <>
          <BookmarksDialog
            isOpen
            onClose={onCloseBookmarks}
            bookmarks={[]}
            activeReel={activeReel}
            currentTimeSec={65}
            onAddBookmark={vi.fn()}
            onJumpToBookmark={vi.fn()}
            onDeleteBookmark={vi.fn()}
          />
          <CelebrationModal
            kind={celebrationKind}
            xpEarned={25}
            streakDays={3}
            todayCompletedCount={5}
            todayTargetCount={5}
            onStopForToday={vi.fn()}
            onContinueBonus={vi.fn()}
            onDismiss={() => {
              onDismissCelebration();
              setCelebrationKind(null);
            }}
          />
        </>
      );
    }

    render(<NestedHarness />);
    expect(screen.getByRole('dialog', { name: 'Set complete' })).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Saved bookmarks' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(onDismissCelebration).toHaveBeenCalledTimes(1);
    expect(onCloseBookmarks).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Set complete' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Saved bookmarks' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(onCloseBookmarks).toHaveBeenCalledTimes(1);
  });
});
