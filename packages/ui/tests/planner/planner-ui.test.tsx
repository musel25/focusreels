import { useState, type ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import {
  createDefaultSettings,
  createStudyPlan,
  type ReelSegment,
  type StudyPlan,
  type StudyPlanConfig,
  type TutorialRecord
} from '@focusreels/core';
import {
  AISettingsModal,
  ImportTutorialWizard,
  StudyPlanPanel,
  TutorialLibrary
} from '../../src/planner/index.js';

const TODAY = '2026-12-05';
const VIDEO_ID = 'dQw4w9WgXcQ';
const VALID_URL = `https://youtu.be/${VIDEO_ID}`;

/** Builds `count` consecutive reels, each `durationSec` long. */
function makeReels(videoId: string, count: number, durationSec = 60): ReelSegment[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${videoId}-${index}`,
    videoId,
    index,
    startSec: index * durationSec,
    endSec: (index + 1) * durationSec,
    title: `Reel ${index + 1}`,
    relevance: 'core' as const,
    source: 'fixed' as const
  }));
}

function makeTutorial(
  videoId: string,
  title: string,
  reels: ReelSegment[],
  overrides: Partial<TutorialRecord> = {}
): TutorialRecord {
  return {
    metadata: {
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title,
      channelTitle: 'Test Channel',
      durationSec: reels.length * 60,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
    },
    reels,
    planConfig: { mode: 'days', targetDays: 3, reelsPerSet: 5, startDateIso: TODAY },
    completedReelIds: [],
    currentReelIndex: 0,
    currentTimeSec: 0,
    watchMode: 'full',
    reelEndBehavior: 'auto-advance',
    bookmarks: [],
    createdAtIso: `${TODAY}T00:00:00.000Z`,
    updatedAtIso: `${TODAY}T00:00:00.000Z`,
    ...overrides
  };
}

// ---------------------------------------------------------------------------
// ImportTutorialWizard
// ---------------------------------------------------------------------------

describe('ImportTutorialWizard', () => {
  it('rejects an invalid URL and does not call onImport', async () => {
    const user = userEvent.setup();
    const onImport = vi.fn();
    render(<ImportTutorialWizard onImport={onImport} />);

    const input = screen.getByLabelText('YouTube video link');
    await user.type(input, 'https://example.com/not-a-video');

    expect(screen.getByText(/That is not a YouTube video link/)).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');

    await user.click(screen.getByRole('button', { name: 'Import tutorial' }));
    expect(onImport).not.toHaveBeenCalled();
  });

  it('asks for a link when submitted empty', async () => {
    const user = userEvent.setup();
    const onImport = vi.fn();
    render(<ImportTutorialWizard onImport={onImport} />);

    await user.click(screen.getByRole('button', { name: 'Import tutorial' }));

    expect(screen.getByText('Paste a YouTube video link to start.')).toBeInTheDocument();
    expect(onImport).not.toHaveBeenCalled();
  });

  it('accepts a valid YouTube URL and submits the parsed videoId with default plan config', async () => {
    const user = userEvent.setup();
    const onImport = vi.fn();
    render(<ImportTutorialWizard onImport={onImport} />);

    await user.type(screen.getByLabelText('YouTube video link'), VALID_URL);
    expect(screen.getByLabelText('YouTube video link')).toHaveAttribute('aria-invalid', 'false');

    await user.click(screen.getByRole('button', { name: 'Import tutorial' }));

    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onImport).toHaveBeenCalledWith({
      url: VALID_URL,
      videoId: VIDEO_ID,
      segmentSec: 60,
      overlapSec: 0,
      planMode: 'days',
      targetDays: 3,
      minutesPerDay: 20,
      reelsPerSet: 5
    });
  });

  it('submits chosen segment, overlap, minutes mode, reels per set, and manual duration', async () => {
    const user = userEvent.setup();
    const onImport = vi.fn();
    render(<ImportTutorialWizard onImport={onImport} />);

    await user.type(screen.getByLabelText('YouTube video link'), VALID_URL);
    await user.click(screen.getByText('Preferences'));
    await user.click(screen.getByRole('radio', { name: '90s' }));
    await user.click(screen.getByRole('checkbox', { name: 'Overlap reels by 2s' }));
    await user.click(screen.getByRole('radio', { name: 'Minutes per day' }));
    await user.clear(screen.getByLabelText('Minutes each day'));
    await user.type(screen.getByLabelText('Minutes each day'), '25');
    await user.click(screen.getByRole('radio', { name: '10 reels' }));

    await user.click(
      screen.getByText('Manual duration (if video metadata is unavailable)')
    );
    await user.type(screen.getByLabelText('Video length in minutes'), '30');
    await user.type(screen.getByLabelText('Title (optional)'), 'Intro');

    await user.click(screen.getByRole('button', { name: 'Import tutorial' }));

    expect(onImport).toHaveBeenCalledWith({
      url: VALID_URL,
      videoId: VIDEO_ID,
      segmentSec: 90,
      overlapSec: 2,
      planMode: 'minutes-per-day',
      targetDays: 3,
      minutesPerDay: 25,
      reelsPerSet: 10,
      fallbackDurationMin: 30,
      fallbackTitle: 'Intro'
    });
  });

  it('shows a live preview of reel count and daily quota from a manual duration', async () => {
    const user = userEvent.setup();
    render(<ImportTutorialWizard onImport={vi.fn()} />);

    expect(screen.getByRole('status')).toHaveTextContent('Enter the video length to see a plan preview.');

    await user.click(
      screen.getByText('Manual duration (if video metadata is unavailable)')
    );
    await user.type(screen.getByLabelText('Video length in minutes'), '30');

    // 30 min at 60s per reel is 30 reels. Finish in 3 days is 10 reels per day.
    expect(screen.getByRole('status')).toHaveTextContent(
      'Preview: 30 reels (60s each). Daily quota: 10 reels over 3 days.'
    );
  });

  it('uses the known duration for the preview in minutes-per-day mode', async () => {
    const user = userEvent.setup();
    render(<ImportTutorialWizard onImport={vi.fn()} knownDurationSec={1800} />);

    await user.click(screen.getByText('Preferences'));
    await user.click(screen.getByRole('radio', { name: 'Minutes per day' }));

    // 20 minutes per day at 60s per reel is 20 reels per day, so 30 reels need 2 days.
    expect(screen.getByRole('status')).toHaveTextContent(
      'Preview: 30 reels (60s each). Daily quota: 20 reels over 2 days.'
    );
  });

  it('disables submit while loading and shows the error message', () => {
    render(
      <ImportTutorialWizard onImport={vi.fn()} isLoading error="Could not load this video." />
    );

    expect(screen.getByRole('button', { name: 'Importing…' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load this video.');
  });
});

// ---------------------------------------------------------------------------
// StudyPlanPanel
// ---------------------------------------------------------------------------

interface PanelFixture {
  tutorial: TutorialRecord;
  plan: StudyPlan;
}

/**
 * Ten 60-second reels, two days, two reels per set.
 * Today holds reels 0-4. Reel 0 is already complete.
 */
function makePanelFixture(options: { fillerIndexes?: number[] } = {}): PanelFixture {
  const reels = makeReels(VIDEO_ID, 10).map((reel, index) =>
    options.fillerIndexes?.includes(index) ? { ...reel, relevance: 'filler' as const } : reel
  );
  const config: StudyPlanConfig = {
    mode: 'days',
    targetDays: 2,
    reelsPerSet: 2,
    startDateIso: TODAY
  };
  const plan = createStudyPlan({
    videoId: VIDEO_ID,
    reels,
    completedReelIds: [],
    config,
    todayIso: TODAY
  });
  const tutorial = makeTutorial(VIDEO_ID, 'Intro to Algebra', reels, {
    planConfig: config,
    completedReelIds: [`${VIDEO_ID}-0`]
  });
  return { tutorial, plan };
}

function renderPanel(
  fixture: PanelFixture,
  overrides: Partial<ComponentProps<typeof StudyPlanPanel>> = {}
) {
  const handlers = {
    onReplan: vi.fn(),
    onChangeWatchMode: vi.fn(),
    onRunAIAnalysis: vi.fn(),
    onOpenAISettings: vi.fn(),
    onJumpToReel: vi.fn()
  };
  render(
    <StudyPlanPanel
      tutorial={fixture.tutorial}
      plan={fixture.plan}
      todayIso={TODAY}
      {...handlers}
      {...overrides}
    />
  );
  return handlers;
}

describe('StudyPlanPanel', () => {
  it("renders today's mission summary and upcoming days without overdue wording", () => {
    renderPanel(makePanelFixture());

    expect(screen.getByText('Today: 5 reels · about 5 min')).toBeInTheDocument();
    expect(screen.getByText('Done so far: 1 of 5')).toBeInTheDocument();
    expect(screen.getByText(/Day 2/)).toBeInTheDocument();
    expect(screen.queryByText(/overdue|behind|missed|late/i)).not.toBeInTheDocument();
  });

  it('renders micro-sets and jumps to the first open reel of a set', async () => {
    const user = userEvent.setup();
    const handlers = renderPanel(makePanelFixture());

    expect(screen.getByText('Set 1')).toBeInTheDocument();
    expect(screen.getByText('1/2 done')).toBeInTheDocument();
    expect(screen.getByText('Set 3')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start set 1' }));
    // Reel 0 is complete, so set 1 resumes at reel index 1.
    expect(handlers.onJumpToReel).toHaveBeenCalledWith(1);
  });

  it('replans from today with the new day count', async () => {
    const user = userEvent.setup();
    const handlers = renderPanel(makePanelFixture());

    const daysInput = screen.getByRole('spinbutton', { name: 'Days to finish' });
    await user.clear(daysInput);
    await user.type(daysInput, '4');
    await user.click(screen.getByRole('button', { name: 'Replan from today' }));

    expect(handlers.onReplan).toHaveBeenCalledTimes(1);
    expect(handlers.onReplan).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'days', targetDays: 4, startDateIso: TODAY, reelsPerSet: 2 })
    );
  });

  it('rejects an invalid replan value without calling onReplan', async () => {
    const user = userEvent.setup();
    const handlers = renderPanel(makePanelFixture());

    const daysInput = screen.getByRole('spinbutton', { name: 'Days to finish' });
    await user.clear(daysInput);
    await user.click(screen.getByRole('button', { name: 'Replan from today' }));

    expect(handlers.onReplan).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a number of days');
  });

  it('switches watch modes', async () => {
    const user = userEvent.setup();
    const handlers = renderPanel(makePanelFixture());

    await user.click(screen.getByRole('radio', { name: 'Essential' }));
    expect(handlers.onChangeWatchMode).toHaveBeenLastCalledWith('essential');

    await user.click(screen.getByRole('radio', { name: 'Smart Speed' }));
    expect(handlers.onChangeWatchMode).toHaveBeenLastCalledWith('smart-speed');
  });

  it('shows reel counts and AI time-saved estimates from the relevance breakdown', () => {
    // Reels 1 and 2 are filler: 120 seconds in total.
    // Smart Speed at 2x saves 60 seconds (1.0 min). Essential saves all 120 seconds (2.0 min).
    renderPanel(makePanelFixture({ fillerIndexes: [1, 2] }));

    expect(screen.getByText('Core reels: 8')).toBeInTheDocument();
    expect(screen.getByText('Example reels: 0')).toBeInTheDocument();
    expect(screen.getByText('Filler reels: 2')).toBeInTheDocument();
    expect(screen.getByText(/Smart Speed saves about 1\.0 min/)).toBeInTheDocument();
    expect(screen.getByText(/Essential saves about 2\.0 min/)).toBeInTheDocument();
  });

  it('triggers AI analysis from the run button', async () => {
    const user = userEvent.setup();
    const handlers = renderPanel(makePanelFixture());

    await user.click(screen.getByRole('button', { name: 'Run AI Relevance Filter' }));

    expect(handlers.onRunAIAnalysis).toHaveBeenCalledTimes(1);
  });

  it('shows a loading state while AI analysis runs', () => {
    renderPanel(makePanelFixture(), { isAnalyzingAI: true });

    const button = screen.getByRole('button', { name: 'Running AI filter…' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });

  it('disables the AI button and links to AI settings when no provider is set', async () => {
    const user = userEvent.setup();
    const handlers = renderPanel(makePanelFixture(), { aiAvailable: false });

    expect(screen.getByRole('button', { name: 'Run AI Relevance Filter' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Open AI settings' }));

    expect(handlers.onOpenAISettings).toHaveBeenCalledTimes(1);
    expect(handlers.onRunAIAnalysis).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// TutorialLibrary
// ---------------------------------------------------------------------------

describe('TutorialLibrary', () => {
  const algebra = makeTutorial('vid-a', 'Intro to Algebra', makeReels('vid-a', 4), {
    completedReelIds: ['vid-a-0'],
    currentReelIndex: 2
  });
  const git = makeTutorial('vid-b', 'Git Basics', makeReels('vid-b', 2), {
    completedReelIds: ['vid-b-0', 'vid-b-1']
  });

  it('renders an empty state when no tutorials are saved', () => {
    render(
      <TutorialLibrary
        tutorials={[]}
        activeVideoId={null}
        onSelectTutorial={vi.fn()}
        onDeleteTutorial={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'No tutorials yet' })).toBeInTheDocument();
  });

  it('renders cards with progress percentages and remaining time', () => {
    render(
      <TutorialLibrary
        tutorials={[algebra, git]}
        activeVideoId={null}
        onSelectTutorial={vi.fn()}
        onDeleteTutorial={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Intro to Algebra' })).toBeInTheDocument();
    expect(screen.getByText('25% complete')).toBeInTheDocument();
    expect(screen.getByText('100% complete')).toBeInTheDocument();
    expect(
      screen.getByRole('progressbar', { name: 'Intro to Algebra progress' })
    ).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByText('3 min left')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resume Reel #3' })).toBeInTheDocument();
  });

  it('marks the active tutorial as playing', () => {
    render(
      <TutorialLibrary
        tutorials={[algebra, git]}
        activeVideoId="vid-b"
        onSelectTutorial={vi.fn()}
        onDeleteTutorial={vi.fn()}
      />
    );

    expect(screen.getAllByText('Now playing')).toHaveLength(1);
  });

  it('calls onSelectTutorial when resuming and requires inline confirmation before deleting', async () => {
    const user = userEvent.setup();
    const onSelectTutorial = vi.fn();
    const onDeleteTutorial = vi.fn();
    render(
      <TutorialLibrary
        tutorials={[algebra, git]}
        activeVideoId={null}
        onSelectTutorial={onSelectTutorial}
        onDeleteTutorial={onDeleteTutorial}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Resume Reel #3' }));
    expect(onSelectTutorial).toHaveBeenCalledWith('vid-a');

    await user.click(screen.getByRole('button', { name: 'Delete Git Basics' }));
    expect(onDeleteTutorial).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onDeleteTutorial).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete Git Basics' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete Git Basics' }));
    expect(onDeleteTutorial).toHaveBeenCalledWith('vid-b');
    expect(onSelectTutorial).toHaveBeenCalledTimes(1);
  });

  it('moves focus to the empty-state heading after deleting the last tutorial', async () => {
    const user = userEvent.setup();

    function SingleTutorialHarness() {
      const [items, setItems] = useState([git]);
      return (
        <TutorialLibrary
          tutorials={items}
          activeVideoId={null}
          onSelectTutorial={vi.fn()}
          onDeleteTutorial={(id) => setItems((prev) => prev.filter((item) => item.metadata.videoId !== id))}
        />
      );
    }

    render(<SingleTutorialHarness />);
    await user.click(screen.getByRole('button', { name: 'Delete Git Basics' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete Git Basics' }));

    const emptyHeading = await screen.findByRole('heading', { name: 'No tutorials yet' });
    await waitFor(() => {
      expect(document.activeElement).toBe(emptyHeading);
    });
  });
});

// ---------------------------------------------------------------------------
// AISettingsModal
// ---------------------------------------------------------------------------

describe('AISettingsModal', () => {
  function renderModal(isOpen = true) {
    const handlers = { onSave: vi.fn(), onClose: vi.fn() };
    render(
      <AISettingsModal
        isOpen={isOpen}
        settings={createDefaultSettings()}
        {...handlers}
      />
    );
    return handlers;
  }

  it('renders nothing while closed', () => {
    renderModal(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders an accessible modal dialog with the session key note', async () => {
    const user = userEvent.setup();
    renderModal();

    const dialog = screen.getByRole('dialog', { name: 'AI settings' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    // The key field appears only after a provider is chosen, and the note sits beside it.
    await user.selectOptions(screen.getByLabelText('AI provider'), 'gemini');
    expect(
      screen.getByText(
        'API keys stay in memory for this session and are never saved to localStorage.'
      )
    ).toBeInTheDocument();
  });

  it('shows provider fields only for providers that use them', async () => {
    const user = userEvent.setup();
    renderModal();
    const provider = screen.getByLabelText('AI provider');

    // None: no provider fields.
    expect(screen.queryByLabelText('Base URL')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Model')).not.toBeInTheDocument();

    await user.selectOptions(provider, 'openai-compatible');
    expect(screen.getByLabelText('Base URL')).toBeInTheDocument();
    expect(screen.getByLabelText('Model')).toBeInTheDocument();
    expect(screen.getByLabelText(/API key/)).toHaveAttribute('type', 'password');

    await user.selectOptions(provider, 'gemini');
    expect(screen.queryByLabelText('Base URL')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Model')).toBeInTheDocument();

    await user.selectOptions(provider, 'ollama');
    expect(screen.getByLabelText('Base URL')).toBeInTheDocument();

    await user.selectOptions(provider, 'none');
    expect(screen.queryByLabelText('Model')).not.toBeInTheDocument();
  });

  it('saves the updated settings', async () => {
    const user = userEvent.setup();
    const handlers = renderModal();

    await user.selectOptions(screen.getByLabelText('AI provider'), 'ollama');
    await user.type(screen.getByLabelText('Base URL'), 'http://localhost:11434');
    await user.type(screen.getByLabelText('Model'), 'llama3.2');
    await user.type(screen.getByLabelText(/API key/), 'secret-key');
    await user.click(screen.getByRole('radio', { name: '2.5x' }));
    await user.click(screen.getByRole('switch'));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(handlers.onSave).toHaveBeenCalledTimes(1);
    expect(handlers.onSave).toHaveBeenCalledWith({
      fillerPlaybackRate: 2.5,
      soundEnabled: false,
      ai: {
        provider: 'ollama',
        baseUrl: 'http://localhost:11434',
        model: 'llama3.2',
        apiKey: 'secret-key'
      }
    });
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const handlers = renderModal();

    await user.keyboard('{Escape}');

    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(handlers.onSave).not.toHaveBeenCalled();
  });

  it('closes from the Cancel button without saving', async () => {
    const user = userEvent.setup();
    const handlers = renderModal();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(handlers.onSave).not.toHaveBeenCalled();
  });
});

describe('StudyPlanPanel re-split & topics form', () => {
  it('validates invalid length, renders live preview, submits request, and fires one-shot focus callback', async () => {
    const user = userEvent.setup();
    const onApplyResplit = vi.fn();
    const onResplitFocused = vi.fn();
    const onPreviewResplit = vi.fn(() => ({
      reelsBefore: 10,
      reelsAfter: 5,
      completedBefore: 3,
      completedAfter: 1,
      frozenCount: 0,
      reopenedCount: 2,
      bookmarkCount: 1,
      bookmarksRemapped: 1,
      resumeReelNumber: 2,
      resumeTimeSec: 180
    }));

    const tutorial = makeTutorial('vid12345678', 'Test Tutorial', makeReels('vid12345678', 10));
    const plan = createStudyPlan({
      videoId: tutorial.metadata.videoId,
      reels: tutorial.reels,
      completedReelIds: tutorial.completedReelIds,
      config: tutorial.planConfig,
      todayIso: TODAY
    });

    render(
      <StudyPlanPanel
        tutorial={tutorial}
        plan={plan}
        todayIso={TODAY}
        onReplan={vi.fn()}
        onChangeWatchMode={vi.fn()}
        onRunAIAnalysis={vi.fn()}
        onOpenAISettings={vi.fn()}
        onJumpToReel={vi.fn()}
        onPreviewResplit={onPreviewResplit}
        onApplyResplit={onApplyResplit}
        focusResplitOnMount
        onResplitFocused={onResplitFocused}
      />
    );

    expect(onResplitFocused).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Preview: 10 → 5 reels/)).toBeInTheDocument();

    const lengthInput = screen.getByLabelText('Length (seconds)');
    await user.clear(lengthInput);
    await user.type(lengthInput, '5');
    await user.click(screen.getByRole('button', { name: 'Apply new split' }));

    expect(screen.getByRole('alert')).toHaveTextContent(/15 to 600/);
    expect(lengthInput).toHaveAttribute('aria-invalid', 'true');
    expect(onApplyResplit).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '2m' }));
    await user.click(screen.getByRole('button', { name: 'Apply new split' }));

    expect(onApplyResplit).toHaveBeenCalledWith({
      mode: 'resplit-all',
      segmentConfig: { strategy: 'auto', targetSegmentSec: 120, overlapSec: 0 },
      resetProgress: false
    });
  });
});
