import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { createMemoryStorageAdapter, STATE_STORAGE_KEY, type StorageAdapter } from '@focusreels/core';
import { createMockPlayerAdapter, type MockPlayerAdapter } from '@focusreels/ui';
import { App } from '../../src/App.js';

const TODAY = '2026-12-05';
const VALID_URL = 'https://youtu.be/dQw4w9WgXcQ';
const VIDEO_ID = 'dQw4w9WgXcQ';
const DEMO_TITLE = 'TypeScript for React Developers (Demo)';

type FetchStub = ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

/** A fetch stub that fails the way an offline API does. */
function offlineFetch(): FetchStub {
  return vi.fn(async () => {
    throw new TypeError('Failed to fetch');
  });
}

interface RenderOptions {
  storage?: StorageAdapter;
  fetchImpl?: FetchStub;
  courseHome?: boolean;
}

/** Renders the app with memory storage, the mock player, and a fixed date. */
function renderApp(options: RenderOptions = {}) {
  window.history.replaceState(null, '', options.courseHome ? '/' : '/?view=reels');
  const storage = options.storage ?? createMemoryStorageAdapter();
  const fetchImpl = options.fetchImpl ?? offlineFetch();
  const players: MockPlayerAdapter[] = [];
  const createPlayer = () => {
    const player = createMockPlayerAdapter();
    players.push(player);
    return player;
  };
  const utils = render(
    <App
      storageAdapter={storage}
      createPlayer={createPlayer}
      fetchImpl={fetchImpl as unknown as typeof fetch}
      todayIsoOverride={TODAY}
    />
  );
  return { ...utils, storage, fetchImpl, players };
}

async function loadDemo(user: ReturnType<typeof userEvent.setup>) {
  await user.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Load Demo' }));
  await screen.findByText('Reel 1 / 15');
}

async function openTab(user: ReturnType<typeof userEvent.setup>, name: 'Watch' | 'Plan' | 'Library') {
  await user.click(screen.getByRole('tab', { name }));
}

async function completeReels(user: ReturnType<typeof userEvent.setup>, count: number) {
  for (let step = 0; step < count; step++) {
    await user.click(screen.getByRole('button', { name: 'Complete & Next' }));
  }
}

describe('FocusReels app integration', () => {
  it('starts with course import and loads the demo in one click', async () => {
    const user = userEvent.setup();
    renderApp({ courseHome: true });

    expect(await screen.findByRole('heading', { name: 'Create a course' })).toBeInTheDocument();

    await user.click(screen.getByText('More options', { exact: true }));
    await user.click(screen.getByRole('button', { name: 'Classic reels' }));
    await loadDemo(user);

    expect(screen.getByText(DEMO_TITLE)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Create a course' })).not.toBeInTheDocument();
  });

  it('switches between the Watch, Plan and Library tabs', async () => {
    const user = userEvent.setup();
    renderApp();
    await loadDemo(user);

    await openTab(user, 'Plan');
    expect(await screen.findByRole('heading', { name: 'Study plan' })).toBeInTheDocument();
    expect(screen.getByText(/15 reels left/)).toBeInTheDocument();

    await openTab(user, 'Library');
    expect(await screen.findByRole('heading', { name: 'Your tutorials' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resume Reel #1' })).toBeInTheDocument();

    await openTab(user, 'Watch');
    expect(await screen.findByText('Reel 1 / 15')).toBeInTheDocument();
  });

  it('awards XP, updates three progress bars, and opens the celebration after a 5-reel set', async () => {
    const user = userEvent.setup();
    renderApp();
    await loadDemo(user);

    await completeReels(user, 4);
    expect(screen.getByText('40 XP')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await completeReels(user, 1);

    // 5 reels: 5 x 10 XP, plus 25 for the set and 50 for the daily goal.
    expect(await screen.findByText('125 XP')).toBeInTheDocument();
    expect(screen.getByText('Reel 6 / 15')).toBeInTheDocument();

    const bars = screen.getAllByRole('progressbar');
    expect(bars).toHaveLength(3);
    expect(screen.getByRole('progressbar', { name: 'Daily goal progress' })).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByRole('progressbar', { name: 'Tutorial progress' })).toHaveAttribute('aria-valuenow', '33');

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText("Today's goal reached")).toBeInTheDocument();
    // The celebration shows the XP of the last completion: 10 + 25 (set) + 50 (daily goal).
    expect(within(dialog).getByText('+85 XP')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Stop for today' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Study plan' })).toBeInTheDocument();
  });

  it('imports a YouTube link through the API', async () => {
    const user = userEvent.setup();
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        metadata: {
          videoId: VIDEO_ID,
          url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
          title: 'Mocked API Tutorial',
          channelTitle: 'Mock Channel',
          durationSec: 180,
          thumbnailUrl: `https://i.ytimg.com/vi/${VIDEO_ID}/hqdefault.jpg`
        },
        cues: [
          { startSec: 0, durationSec: 60, text: 'Welcome to the lesson.' },
          { startSec: 60, durationSec: 60, text: 'The core idea is simple.' },
          { startSec: 120, durationSec: 60, text: 'Here is a worked example.' }
        ],
        captionsAvailable: true,
        cached: false
      })
    );
    renderApp({ fetchImpl });

    await openTab(user, 'Library');
    await user.type(screen.getByLabelText('YouTube video link'), VALID_URL);
    await user.click(screen.getByRole('button', { name: 'Import tutorial' }));

    expect(await screen.findByText('Mocked API Tutorial')).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/video?url=${encodeURIComponent(VALID_URL)}`,
      expect.anything()
    );
    expect(screen.getByText(/Reel 1 \/ \d+/)).toBeInTheDocument();
  });

  it('falls back to a 60 minute estimate when the API is offline', async () => {
    const user = userEvent.setup();
    const fetchImpl = offlineFetch();
    renderApp({ fetchImpl });

    await openTab(user, 'Library');
    await user.type(screen.getByLabelText('YouTube video link'), VALID_URL);
    await user.click(screen.getByRole('button', { name: 'Import tutorial' }));

    expect(await screen.findByText(`YouTube video ${VIDEO_ID}`)).toBeInTheDocument();
    // 60 minutes at the default 60 second reel length.
    expect(screen.getByText('Reel 1 / 60')).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('uses the manual length and title when the API is offline', async () => {
    const user = userEvent.setup();
    renderApp({ fetchImpl: offlineFetch() });

    await openTab(user, 'Library');
    await user.type(screen.getByLabelText('YouTube video link'), VALID_URL);
    await user.type(screen.getByLabelText('Video length in minutes'), '10');
    await user.type(screen.getByLabelText('Title (optional)'), 'My Manual Title');
    await user.click(screen.getByRole('button', { name: 'Import tutorial' }));

    expect(await screen.findByText('My Manual Title')).toBeInTheDocument();
    expect(screen.getByText('Reel 1 / 10')).toBeInTheDocument();
  });

  it('adds a step bookmark and jumps back to it', async () => {
    const user = userEvent.setup();
    renderApp();
    await loadDemo(user);

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Reel 2 / 15')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Bookmarks (0)' }));
    await user.click(screen.getByRole('button', { name: 'Save Step' }));
    expect(await screen.findByRole('heading', { name: 'Saved steps (1)' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Reel 3 / 15')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Jump to What you will build/ }));
    expect(await screen.findByText('Reel 2 / 15')).toBeInTheDocument();
  });

  it('hides filler reels in Essential mode', async () => {
    const user = userEvent.setup();
    renderApp();
    await loadDemo(user);

    await user.selectOptions(screen.getByLabelText('Watch mode'), 'essential');

    expect(await screen.findByText('Reel 1 / 12')).toBeInTheDocument();
  });

  it('saves Ollama settings, runs AI analysis through the API, and keeps the key out of storage', async () => {
    const user = userEvent.setup();
    const aiReels = [
      { id: 'ai-0', videoId: 'x', index: 0, startSec: 0, endSec: 60, title: 'AI Intro', summary: 'Intro', relevance: 'core', source: 'ai' },
      { id: 'ai-1', videoId: 'x', index: 1, startSec: 60, endSec: 120, title: 'AI Small Talk', relevance: 'filler', source: 'ai' },
      { id: 'ai-2', videoId: 'x', index: 2, startSec: 120, endSec: 180, title: 'AI Wrap-up', relevance: 'example', source: 'ai' }
    ];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input) === '/api/analyze') {
        return jsonResponse({ reels: aiReels, cached: false });
      }
      throw new Error(`Unexpected request: ${String(input)}`);
    });
    const { storage } = renderApp({ fetchImpl });
    await loadDemo(user);

    await user.click(screen.getByRole('button', { name: 'AI Settings' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('AI provider'), 'ollama');
    await user.type(within(dialog).getByLabelText('Model'), 'llama3.2');
    await user.type(within(dialog).getByLabelText('API key (this session only)'), 'secret-key-123');
    await user.click(within(dialog).getByRole('button', { name: 'Save settings' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await openTab(user, 'Plan');
    await user.click(await screen.findByRole('button', { name: 'Run AI Relevance Filter' }));

    await openTab(user, 'Watch');
    expect(await screen.findByText('Reel 1 / 3')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'AI Intro' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reels' }));
    expect(screen.getByRole('button', { name: /AI Wrap-up/ })).toBeInTheDocument();

    const analyzeCall = fetchImpl.mock.calls.find(([input]) => String(input) === '/api/analyze');
    expect(analyzeCall).toBeDefined();
    const sent = JSON.parse(String(analyzeCall?.[1]?.body));
    expect(sent.videoId).toBe('FocusDemo01');
    expect(sent.cues).toHaveLength(15);
    expect(sent.aiConfig).toEqual(expect.objectContaining({ provider: 'ollama', model: 'llama3.2', apiKey: 'secret-key-123' }));

    await waitFor(async () => {
      expect(await storage.getItem(STATE_STORAGE_KEY)).not.toBeNull();
    });
    expect(await storage.getItem(STATE_STORAGE_KEY)).not.toContain('secret-key-123');
    expect(await storage.getItem(STATE_STORAGE_KEY)).toContain('"provider":"ollama"');
  });

  it('saves a Gemini configuration and shows it again when the dialog reopens', async () => {
    const user = userEvent.setup();
    const { storage } = renderApp();
    await loadDemo(user);

    await user.click(screen.getByRole('button', { name: 'AI Settings' }));
    let dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('AI provider'), 'gemini');
    await user.type(within(dialog).getByLabelText('Model'), 'gemini-2.5-flash');
    await user.click(within(dialog).getByRole('button', { name: 'Save settings' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await waitFor(async () => {
      expect(await storage.getItem(STATE_STORAGE_KEY)).toContain('"provider":"gemini"');
    });

    await user.click(screen.getByRole('button', { name: 'AI Settings' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('AI provider')).toHaveValue('gemini');
    expect(within(dialog).getByLabelText('Model')).toHaveValue('gemini-2.5-flash');
  });

  it('disables AI analysis until a provider is chosen, and opens AI settings from the Plan tab', async () => {
    const user = userEvent.setup();
    const fetchImpl = offlineFetch();
    renderApp({ fetchImpl });
    await loadDemo(user);

    await openTab(user, 'Plan');
    expect(screen.getByRole('button', { name: 'Run AI Relevance Filter' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Open AI settings' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps progress across unmount and remount with the same storage', async () => {
    const user = userEvent.setup();
    const storage = createMemoryStorageAdapter();
    const first = renderApp({ storage });
    await loadDemo(user);
    await completeReels(user, 1);
    expect(await screen.findByText('Reel 2 / 15')).toBeInTheDocument();
    expect(screen.getByText('10 XP')).toBeInTheDocument();

    await waitFor(async () => {
      expect(await storage.getItem(STATE_STORAGE_KEY)).toContain('"currentReelIndex":1');
    });
    first.unmount();

    renderApp({ storage });

    expect(await screen.findByText(DEMO_TITLE)).toBeInTheDocument();
    expect(screen.getByText('Reel 2 / 15')).toBeInTheDocument();
    expect(screen.getByText('10 XP')).toBeInTheDocument();
  });

  it('deletes a tutorial from the library after inline confirmation', async () => {
    const user = userEvent.setup();
    renderApp();
    await loadDemo(user);

    await openTab(user, 'Library');
    await user.click(screen.getByRole('button', { name: `Delete ${DEMO_TITLE}` }));
    await user.click(screen.getByRole('button', { name: `Confirm delete ${DEMO_TITLE}` }));

    expect(await screen.findByRole('heading', { name: 'No tutorials yet' })).toBeInTheDocument();
  });

  it('auto-fetches missing captions when clicking AI Split on Watch and shows completion notice', async () => {
    const user = userEvent.setup();
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith('/api/video')) {
        return new Response(
          JSON.stringify({
            metadata: {
              videoId: 'ACkcdDieQMQ',
              url: 'https://www.youtube.com/watch?v=ACkcdDieQMQ',
              title: '17 Camel Puzzle',
              durationSec: 240,
              thumbnailUrl: 'https://i.ytimg.com/vi/ACkcdDieQMQ/hqdefault.jpg'
            },
            cues: [
              { startSec: 0, durationSec: 60, text: 'Welcome everyone to this puzzle.' },
              { startSec: 60, durationSec: 180, text: 'Borrow an eighteenth camel to divide evenly.' }
            ],
            captionsAvailable: true,
            cached: false
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url === '/api/analyze') {
        return new Response(
          JSON.stringify({
            reels: [
              {
                id: 'ACkcdDieQMQ-0',
                videoId: 'ACkcdDieQMQ',
                index: 0,
                startSec: 0,
                endSec: 60,
                title: 'Intro',
                summary: 'Quick intro.',
                relevance: 'filler',
                source: 'ai'
              },
              {
                id: 'ACkcdDieQMQ-1',
                videoId: 'ACkcdDieQMQ',
                index: 1,
                startSec: 60,
                endSec: 240,
                title: 'Borrowing the 18th camel',
                summary: 'Adding one camel makes the fractions divide evenly.',
                relevance: 'core',
                source: 'ai'
              }
            ],
            cached: false
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const storage = createMemoryStorageAdapter();
    await storage.setItem(
      STATE_STORAGE_KEY,
      JSON.stringify({
        tutorials: {
          ACkcdDieQMQ: {
            metadata: {
              videoId: 'ACkcdDieQMQ',
              url: 'https://www.youtube.com/watch?v=ACkcdDieQMQ',
              title: 'YouTube video ACkcdDieQMQ',
              durationSec: 3600,
              thumbnailUrl: 'https://i.ytimg.com/vi/ACkcdDieQMQ/hqdefault.jpg'
            },
            reels: [
              {
                id: 'old-0',
                videoId: 'ACkcdDieQMQ',
                index: 0,
                startSec: 0,
                endSec: 60,
                title: 'Part 1',
                relevance: 'core',
                source: 'fixed'
              }
            ],
            planConfig: { mode: 'days', targetDays: 3, reelsPerSet: 5, startDateIso: '2026-01-01' },
            completedReelIds: [],
            currentReelIndex: 0,
            currentTimeSec: 0,
            watchMode: 'full',
            reelEndBehavior: 'auto-advance',
            bookmarks: [],
            createdAtIso: '2026-01-01T00:00:00.000Z',
            updatedAtIso: '2026-01-01T00:00:00.000Z'
          }
        },
        activeVideoId: 'ACkcdDieQMQ',
        activityLog: {},
        xp: 0,
        settings: {
          defaultSegmentSec: 60,
          overlapSec: 0,
          defaultReelsPerSet: 5,
          soundEnabled: true,
          fillerPlaybackRate: 2,
          fillerPanel: {
            enabled: false,
            videoId: 'n_Dv4JMiwK8',
            presetName: 'Subway Surfers Gameplay',
            position: 'top'
          },
          ai: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'gemma3:1b' }
        }
      })
    );

    renderApp({ storage, fetchImpl });

    await user.click(await screen.findByRole('button', { name: 'More options' }));
    const aiSplitButton = await screen.findByRole('button', { name: 'AI Split' });
    await user.click(aiSplitButton);

    expect(
      await screen.findByText(/AI split complete: 2 topics \(1 core, 0 example, 1 filler\)/)
    ).toBeInTheDocument();
    expect(screen.getByText('17 Camel Puzzle')).toBeInTheDocument();
  });
});
