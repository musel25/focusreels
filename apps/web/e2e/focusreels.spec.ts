import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * End-to-end journeys for FocusReels.
 *
 * Every test opens the classic reels route with the deterministic mock player. No
 * YouTube embed loads. The app origin is the only origin that may load. Import and
 * AI calls use `page.route` mocks, so no test reaches a real API.
 */

// The production build registers a service worker. Block it so cached responses
// cannot bypass the route mocks or leak state between steps.
test.use({ serviceWorkers: 'block' });

const APP_PATH = '/?mockPlayer=1&view=reels';
/** Fixed local time so "today" (and every plan date) is the same on every run. */
const FIXED_NOW = new Date(2026, 11, 5, 12, 0, 0);
/** localStorage key used by `createWebLocalStorageAdapter` (see `STATE_STORAGE_KEY` in core). */
const STORAGE_KEY = 'focusreels:state:v1';
const DEMO_VIDEO_ID = 'FocusDemo01';
const DEMO_REEL_COUNT = 15;
const DEMO_FIRST_REEL_TITLE = 'Welcome and channel reminder';
const DEMO_SECOND_REEL_TITLE = 'What you will build';
const DEMO_THIRD_REEL_TITLE = 'Create the project with Vite';

const IMPORT_VIDEO_ID = 'dQw4w9WgXcQ';
const IMPORT_URL = `https://youtu.be/${IMPORT_VIDEO_ID}`;
const IMPORT_TITLE = 'Mocked Import Tutorial';
const API_KEY_VALUE = 'session-test-key-7731';

interface StoredBookmark {
  reelId: string;
  title: string;
  note: string;
}

interface StoredTutorial {
  completedReelIds: string[];
  bookmarks: StoredBookmark[];
  currentReelIndex: number;
  watchMode: string;
}

interface StoredState {
  xp: number;
  activityLog: Record<string, { reelsCompleted: number }>;
  settings: { ai: { provider: string; model?: string; apiKey?: string } };
  tutorials: Record<string, StoredTutorial>;
}

interface AnalyzeRequestBody {
  videoId: string;
  cues: unknown[];
  targetSegmentSec: number;
  aiConfig: { provider: string; model?: string; apiKey?: string };
}

interface ApiCalls {
  video: string[];
  analyze: AnalyzeRequestBody[];
}

const VIDEO_RESPONSE = {
  metadata: {
    videoId: IMPORT_VIDEO_ID,
    url: `https://www.youtube.com/watch?v=${IMPORT_VIDEO_ID}`,
    title: IMPORT_TITLE,
    channelTitle: 'Mock Channel',
    durationSec: 300,
    thumbnailUrl: '/icon.svg'
  },
  cues: [0, 60, 120, 180, 240].map((startSec, index) => ({
    startSec,
    durationSec: 60,
    text: `Lesson part ${index + 1} explains concept ${index + 1}.`
  })),
  captionsAvailable: true,
  cached: false
};

const AI_REELS = [
  {
    id: `${IMPORT_VIDEO_ID}-ai-0`,
    videoId: IMPORT_VIDEO_ID,
    index: 0,
    startSec: 0,
    endSec: 120,
    title: 'Core setup steps',
    summary: 'The steps that the lesson depends on.',
    relevance: 'core',
    source: 'ai'
  },
  {
    id: `${IMPORT_VIDEO_ID}-ai-1`,
    videoId: IMPORT_VIDEO_ID,
    index: 1,
    startSec: 120,
    endSec: 180,
    title: 'Channel housekeeping',
    summary: 'Greeting and reminders.',
    relevance: 'filler',
    source: 'ai'
  },
  {
    id: `${IMPORT_VIDEO_ID}-ai-2`,
    videoId: IMPORT_VIDEO_ID,
    index: 2,
    startSec: 180,
    endSec: 300,
    title: 'Worked example',
    summary: 'A short example of the concept.',
    relevance: 'example',
    source: 'ai'
  }
];

test.beforeEach(async ({ page, baseURL }) => {
  // Freeze the clock. Timers keep running, so the app behaves normally.
  await page.clock.setFixedTime(FIXED_NOW);
  const appOrigin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
  // Abort every request that leaves the app origin, so no test depends on the network.
  await page.route((url) => url.origin !== appOrigin, (route) => route.abort());
});

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

async function openApp(page: Page): Promise<void> {
  await page.goto(APP_PATH);
  await expect(page.getByRole('heading', { level: 1, name: 'FocusReels', exact: true })).toBeVisible();
}

function header(page: Page): Locator {
  return page.getByRole('banner');
}

function progressPanel(page: Page): Locator {
  return page.getByRole('region', { name: 'Study progress' });
}

function reelsFeed(page: Page): Locator {
  return page.getByRole('region', { name: 'Reels feed' });
}

function studyPlan(page: Page): Locator {
  return page.getByRole('region', { name: 'Study plan' });
}

function aiSection(page: Page): Locator {
  return page.getByRole('region', { name: 'AI relevance filter' });
}

async function selectTab(page: Page, name: 'Watch' | 'Plan' | 'Library'): Promise<void> {
  await page.getByRole('tab', { name, exact: true }).click();
  await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
}

async function loadDemo(page: Page): Promise<void> {
  await header(page).getByRole('button', { name: 'Load Demo', exact: true }).click();
  await expect(progressPanel(page).getByText(`Reel 1 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();
}

/** Completes the active reel with the keyboard shortcut `c`. */
async function completeWithKey(page: Page): Promise<void> {
  await page.keyboard.press('c');
}

async function completeWithButton(page: Page): Promise<void> {
  await reelsFeed(page).getByRole('button', { name: 'Complete & Next', exact: true }).click();
}

async function readStoredState(page: Page): Promise<StoredState | null> {
  return page.evaluate((key) => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? null : (JSON.parse(raw) as StoredState);
    } catch {
      return null;
    }
  }, STORAGE_KEY);
}

/** Mocks the import and AI endpoints. Each call is recorded for assertions. */
async function mockApi(
  page: Page,
  overrides: { videoStatus?: number; videoBody?: unknown; analyzeStatus?: number; analyzeBody?: unknown } = {}
): Promise<ApiCalls> {
  const calls: ApiCalls = { video: [], analyze: [] };
  await page.route('**/api/video*', async (route) => {
    calls.video.push(route.request().url());
    await route.fulfill({
      status: overrides.videoStatus ?? 200,
      json: overrides.videoBody ?? VIDEO_RESPONSE
    });
  });
  await page.route('**/api/analyze', async (route) => {
    calls.analyze.push(route.request().postDataJSON() as AnalyzeRequestBody);
    await route.fulfill({
      status: overrides.analyzeStatus ?? 200,
      json: overrides.analyzeBody ?? { reels: AI_REELS, cached: false }
    });
  });
  return calls;
}

async function importFromLibrary(page: Page, url: string): Promise<void> {
  await selectTab(page, 'Library');
  const form = page.getByRole('form', { name: 'Import a YouTube tutorial' });
  await form.getByLabel('YouTube video link', { exact: true }).fill(url);
  await form.getByRole('button', { name: 'Import tutorial', exact: true }).click();
}

async function configureAiProvider(
  page: Page,
  settings: { provider: string; model: string; apiKey: string }
): Promise<void> {
  await header(page).getByRole('button', { name: 'AI Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'AI settings' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('AI provider', { exact: true }).selectOption({ label: settings.provider });
  await dialog.getByLabel('Model', { exact: true }).fill(settings.model);
  await dialog.getByLabel('API key (this session only)', { exact: true }).fill(settings.apiKey);
  await dialog.getByRole('button', { name: 'Save settings', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const tablist = document.querySelector<HTMLElement>('[role="tablist"]');
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      tabScrollWidth: tablist?.scrollWidth ?? 0,
      tabClientWidth: tablist?.clientWidth ?? 0
    };
  });
  expect(metrics.scrollWidth, 'page must not scroll sideways').toBeLessThanOrEqual(metrics.innerWidth + 1);
  expect(metrics.tabScrollWidth, 'tab bar must not overflow').toBeLessThanOrEqual(metrics.tabClientWidth + 1);
}

async function expectInsideViewport(page: Page, locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('Element has no bounding box.');
  }
  const width = page.viewportSize()?.width ?? 0;
  expect(box.x, 'element starts inside the viewport').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, 'element ends inside the viewport').toBeLessThanOrEqual(width + 1);
}

// -----------------------------------------------------------------------------
// Journey 1: demo tutorial and reels flow
// -----------------------------------------------------------------------------

test.describe('Journey 1: demo tutorial and reels flow', () => {
  test('loads the demo, completes a daily goal, and dismisses the celebration', async ({ page }) => {
    await openApp(page);
    await expect(page.getByRole('heading', { name: 'Nothing to watch yet', exact: true })).toBeVisible();

    await loadDemo(page);

    const progress = progressPanel(page);
    await expect(page.getByRole('progressbar')).toHaveCount(3);
    await expect(page.getByRole('heading', { level: 2, name: DEMO_FIRST_REEL_TITLE, exact: true })).toBeVisible();
    await expect(reelsFeed(page).getByRole('article').getByText('Filler', { exact: true })).toBeVisible();
    await expect(progress.getByText('0 XP', { exact: true })).toBeVisible();
    await expect(progress.getByText('0 / 5 reels today', { exact: true })).toBeVisible();

    // Reel 1 completes with the button. Reels 2 to 4 complete with the keyboard.
    await completeWithButton(page);
    await expect(progress.getByText(`Reel 2 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();
    await expect(progress.getByText('10 XP', { exact: true })).toBeVisible();
    await expect(progress.getByText('1 / 5 reels today', { exact: true })).toBeVisible();

    for (let done = 2; done <= 4; done += 1) {
      await completeWithKey(page);
      await expect(progress.getByText(`Reel ${done + 1} / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();
      await expect(progress.getByText(`${done * 10} XP`, { exact: true })).toBeVisible();
    }
    await expect(progress.getByText('4 / 15 reels', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // The fifth reel completes the daily goal. The goal takes priority over the set message.
    await completeWithKey(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: "Today's goal reached", exact: true })).toBeVisible();
    await expect(dialog.getByText('+85 XP', { exact: true })).toBeVisible();
    await expect(dialog.getByText('5 / 5 reels', { exact: true })).toBeVisible();

    await expect(progress.getByText('125 XP', { exact: true })).toBeVisible();
    await expect(progress.getByText('5 / 5 reels today', { exact: true })).toBeVisible();
    await expect(progress.getByText('5 / 15 reels', { exact: true })).toBeVisible();
    await expect(progress.getByText('33%', { exact: true })).toBeVisible();

    await dialog.getByRole('button', { name: 'Do 5 bonus reels', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(progress.getByText(`Reel 6 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();
  });

  test('shows the set celebration when the daily goal is not reached', async ({ page }) => {
    await openApp(page);
    await loadDemo(page);

    // One day for 15 reels makes the daily goal 15, so five reels finish a set only.
    await selectTab(page, 'Plan');
    const plan = studyPlan(page);
    await plan.getByLabel('Days to finish', { exact: true }).fill('1');
    await plan.getByRole('button', { name: 'Replan from today', exact: true }).click();
    await expect(plan.getByText(/^Today: 15 reels/)).toBeVisible();

    await selectTab(page, 'Watch');
    for (let nextReel = 2; nextReel <= 6; nextReel += 1) {
      await completeWithKey(page);
      await expect(progressPanel(page).getByText(`Reel ${nextReel} / 15`, { exact: true })).toBeVisible();
    }

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Set complete', exact: true })).toBeVisible();
    await expect(dialog.getByText('+35 XP', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Start next set', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(progressPanel(page).getByText('75 XP', { exact: true })).toBeVisible();
  });
});

// -----------------------------------------------------------------------------
// Journey 2: bookmarks and reload persistence
// -----------------------------------------------------------------------------

test.describe('Journey 2: bookmarks and reload persistence', () => {
  test('keeps XP, completed reels, reel position, and bookmarks after reload', async ({ page }) => {
    await openApp(page);
    await loadDemo(page);

    await completeWithButton(page);
    await completeWithKey(page);
    const progress = progressPanel(page);
    await expect(progress.getByText(`Reel 3 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();

    const bookmarksToggle = page.getByRole('button', { name: 'Bookmarks (0)', exact: true });
    await bookmarksToggle.click();
    await expect(bookmarksToggle).toHaveAttribute('aria-expanded', 'true');

    const drawer = page.getByRole('region', { name: 'Step bookmarks' });
    await drawer.getByLabel('Note', { exact: true }).fill('Remember the react-ts template');
    await drawer.getByRole('button', { name: 'Save Step', exact: true }).click();
    await expect(drawer.getByRole('heading', { name: 'Saved steps (1)', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bookmarks (1)', exact: true })).toBeVisible();

    // Wait until the app has written the new state to localStorage before reloading.
    await expect
      .poll(async () => (await readStoredState(page))?.tutorials[DEMO_VIDEO_ID]?.bookmarks.length)
      .toBe(1);
    await expect.poll(async () => (await readStoredState(page))?.xp).toBe(20);

    await page.reload();

    await expect(progressPanel(page).getByText(`Reel 3 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();
    await expect(progressPanel(page).getByText('20 XP', { exact: true })).toBeVisible();
    await expect(progressPanel(page).getByText('2 / 15 reels', { exact: true })).toBeVisible();

    const restoredToggle = page.getByRole('button', { name: 'Bookmarks (1)', exact: true });
    await expect(restoredToggle).toBeVisible();
    await restoredToggle.click();
    const restoredDrawer = page.getByRole('region', { name: 'Step bookmarks' });
    await expect(restoredDrawer.getByRole('heading', { name: 'Saved steps (1)', exact: true })).toBeVisible();
    await expect(restoredDrawer.getByText('Remember the react-ts template', { exact: true })).toBeVisible();
    await expect(
      restoredDrawer.getByRole('button', { name: new RegExp(`^Jump to ${DEMO_THIRD_REEL_TITLE} at`) })
    ).toBeVisible();

    const stored = await readStoredState(page);
    const tutorial = stored?.tutorials[DEMO_VIDEO_ID];
    expect(tutorial?.completedReelIds).toHaveLength(2);
    expect(tutorial?.currentReelIndex).toBe(2);
    expect(tutorial?.bookmarks[0]?.title).toBe(DEMO_THIRD_REEL_TITLE);
    expect(stored?.xp).toBe(20);
  });

  test('jumps back to a saved bookmark from the drawer', async ({ page }) => {
    await openApp(page);
    await loadDemo(page);

    await completeWithButton(page);
    await completeWithKey(page);
    const toggle = page.getByRole('button', { name: 'Bookmarks (0)', exact: true });
    await toggle.click();
    const drawer = page.getByRole('region', { name: 'Step bookmarks' });
    await drawer.getByRole('button', { name: 'Save Step', exact: true }).click();
    await expect(drawer.getByRole('heading', { name: 'Saved steps (1)', exact: true })).toBeVisible();

    // Close the slide-over dialog with Escape, move forward, then reopen and jump back.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Saved bookmarks' })).toHaveCount(0);
    await completeWithKey(page);
    await expect(progressPanel(page).getByText(`Reel 4 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Bookmarks (1)', exact: true }).click();
    await drawer.getByRole('button', { name: new RegExp(`^Jump to ${DEMO_THIRD_REEL_TITLE} at`) }).click();
    await expect(progressPanel(page).getByText(`Reel 3 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();
  });
});

// -----------------------------------------------------------------------------
// Journey 3: multi-day study planner and watch modes
// -----------------------------------------------------------------------------

test.describe('Journey 3: study planner and watch modes', () => {
  test("renders today's mission, micro-sets, breakdown, and the 28-day heatmap", async ({ page }) => {
    await openApp(page);
    await loadDemo(page);
    await selectTab(page, 'Plan');

    const plan = studyPlan(page);
    await expect(plan.getByText(/^Today: 5 reels/)).toBeVisible();
    await expect(plan.getByText('Done so far: 0 of 5', { exact: true })).toBeVisible();
    await expect(plan.getByRole('button', { name: 'Start set 1', exact: true })).toBeEnabled();
    await expect(plan.getByText('Day 2 ·', { exact: false }).first()).toBeVisible();

    await expect(plan.getByText('Core reels: 9', { exact: true })).toBeVisible();
    await expect(plan.getByText('Example reels: 3', { exact: true })).toBeVisible();
    await expect(plan.getByText('Filler reels: 3', { exact: true })).toBeVisible();

    const heatmap = page.getByRole('region', { name: 'Activity heatmap' });
    await expect(heatmap.getByRole('img')).toHaveCount(28);
    await expect(heatmap.locator('[aria-current="date"]')).toHaveCount(1);
  });

  test('replans the study schedule and opens the first open reel from a set', async ({ page }) => {
    await openApp(page);
    await loadDemo(page);

    await completeWithButton(page);
    await completeWithKey(page);

    // Today's mission counts only the reels that are still open, so set 1 starts at reel 3.
    await selectTab(page, 'Plan');
    const plan = studyPlan(page);
    await expect(plan.getByText('Done so far: 0 of 5', { exact: true })).toBeVisible();
    await expect(plan.getByText('0/5 done', { exact: true })).toBeVisible();
    await plan.getByRole('button', { name: 'Start set 1', exact: true }).click();
    await expect(progressPanel(page).getByText(`Reel 3 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();

    await selectTab(page, 'Plan');
    await studyPlan(page).getByLabel('Days to finish', { exact: true }).fill('5');
    await studyPlan(page).getByRole('button', { name: 'Replan from today', exact: true }).click();
    await expect(studyPlan(page).getByText(/^Today: 3 reels/)).toBeVisible();
  });

  test('Essential mode hides filler reels in the Watch tab', async ({ page }) => {
    await openApp(page);
    await loadDemo(page);

    await selectTab(page, 'Plan');
    // The radio inputs are visually hidden under the sticky header, so click their labels.
    await studyPlan(page).getByText('Essential', { exact: true }).click();
    await expect(studyPlan(page).getByRole('radio', { name: 'Essential', exact: true })).toBeChecked();

    await selectTab(page, 'Watch');
    const progress = progressPanel(page);
    await expect(progress.getByText('Reel 1 / 12', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: DEMO_SECOND_REEL_TITLE, exact: true })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Watch mode', exact: true })).toHaveValue('essential');

    // Filler reels are hidden from the feed and the rail.
    await expect(page.getByText(DEMO_FIRST_REEL_TITLE, { exact: true })).toHaveCount(0);
    await expect(page.getByText('Sponsor break', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Quick aside about my setup', { exact: true })).toHaveCount(0);
  });

  test('Smart Speed keeps every reel visible and marks filler reels in the feed', async ({ page }) => {
    await openApp(page);
    await loadDemo(page);

    await selectTab(page, 'Plan');
    await studyPlan(page).getByText('Smart Speed', { exact: true }).click();
    await expect(studyPlan(page).getByRole('radio', { name: 'Smart Speed', exact: true })).toBeChecked();
    await expect(studyPlan(page).getByText(/^Smart Speed saves about/)).toBeVisible();

    await selectTab(page, 'Watch');
    await expect(page.getByRole('combobox', { name: 'Watch mode', exact: true })).toHaveValue('smart-speed');
    await expect(progressPanel(page).getByText(`Reel 1 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: DEMO_FIRST_REEL_TITLE, exact: true })).toBeVisible();
    await expect(reelsFeed(page).getByRole('article').getByText('Filler', { exact: true })).toBeVisible();
  });
});

// -----------------------------------------------------------------------------
// Journey 4: import a YouTube URL and run the AI filter (mocked API)
// -----------------------------------------------------------------------------

test.describe('Journey 4: import and AI relevance filter', () => {
  test('imports a URL with live preview, configures AI settings, and applies the AI reels', async ({ page }) => {
    const api = await mockApi(page);
    await openApp(page);

    await selectTab(page, 'Library');
    const form = page.getByRole('form', { name: 'Import a YouTube tutorial' });
    await form.getByLabel('YouTube video link', { exact: true }).fill(IMPORT_URL);
    // Live metadata preview populates automatically after URL entry and is reused on submit.
    await expect(form.getByRole('status')).toHaveText(/Preview: 5 reels \(60s each\)/);
    await form.getByRole('button', { name: 'Import tutorial', exact: true }).click();

    await expect(header(page).getByText(IMPORT_TITLE, { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Watch', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(progressPanel(page).getByText(/^Reel 1 \/ \d+$/)).toBeVisible();
    expect(api.video).toHaveLength(1);
    expect(api.video[0]).toContain(`url=${encodeURIComponent(IMPORT_URL)}`);

    await selectTab(page, 'Plan');
    const runButton = aiSection(page).getByRole('button', { name: 'Run AI Relevance Filter', exact: true });
    await expect(runButton).toBeDisabled();

    await configureAiProvider(page, { provider: 'Gemini', model: 'gemini-test-model', apiKey: API_KEY_VALUE });
    await expect(runButton).toBeEnabled();
    await runButton.click();

    await expect(studyPlan(page).getByText('Core reels: 1', { exact: true })).toBeVisible();
    await expect(studyPlan(page).getByText('Example reels: 1', { exact: true })).toBeVisible();
    await expect(studyPlan(page).getByText('Filler reels: 1', { exact: true })).toBeVisible();
    await expect(aiSection(page).getByRole('alert')).toHaveCount(0);

    expect(api.analyze).toHaveLength(1);
    const body = api.analyze[0];
    expect(body?.videoId).toBe(IMPORT_VIDEO_ID);
    expect(body?.cues).toHaveLength(5);
    expect(body?.targetSegmentSec).toBe(60);
    expect(body?.aiConfig.provider).toBe('gemini');
    expect(body?.aiConfig.model).toBe('gemini-test-model');
    expect(body?.aiConfig.apiKey).toBe(API_KEY_VALUE);

    // The API key stays out of persisted storage.
    await expect.poll(async () => (await readStoredState(page))?.settings.ai.provider).toBe('gemini');
    const stored = await readStoredState(page);
    expect(stored?.settings.ai.apiKey).toBeUndefined();
    expect(JSON.stringify(stored)).not.toContain(API_KEY_VALUE);
  });

  test('shows the AI provider error message and stays usable', async ({ page }) => {
    await mockApi(page, {
      analyzeStatus: 502,
      analyzeBody: { error: 'Gemini quota exceeded for this key.' }
    });
    await openApp(page);
    await importFromLibrary(page, IMPORT_URL);
    await expect(header(page).getByText(IMPORT_TITLE, { exact: true })).toBeVisible();

    await configureAiProvider(page, { provider: 'Gemini', model: 'gemini-test-model', apiKey: API_KEY_VALUE });
    await selectTab(page, 'Plan');
    await aiSection(page).getByRole('button', { name: 'Run AI Relevance Filter', exact: true }).click();

    await expect(aiSection(page).getByRole('alert')).toHaveText('Gemini quota exceeded for this key.');
    await expect(aiSection(page).getByRole('button', { name: 'Run AI Relevance Filter', exact: true })).toBeEnabled();
  });

  test('falls back to a manual length when the video API is offline', async ({ page }) => {
    const api = await mockApi(page, { videoStatus: 502, videoBody: { error: 'Upstream unavailable.' } });
    await openApp(page);

    await selectTab(page, 'Library');
    const form = page.getByRole('form', { name: 'Import a YouTube tutorial' });
    await form.getByLabel('YouTube video link', { exact: true }).fill(IMPORT_URL);
    await form.getByText('Manual duration (if video metadata is unavailable)', { exact: true }).click();
    await form.getByLabel('Video length in minutes', { exact: true }).fill('5');
    await expect(form.getByRole('status')).toHaveText(/Preview: 5 reels \(60s each\)/);
    await form.getByRole('button', { name: 'Import tutorial', exact: true }).click();

    await expect(header(page).getByText(`YouTube video ${IMPORT_VIDEO_ID}`, { exact: true })).toBeVisible();
    await expect(progressPanel(page).getByText('Reel 1 / 5', { exact: true })).toBeVisible();
    expect(api.video).toHaveLength(1);

    await configureAiProvider(page, { provider: 'Gemini', model: 'gemini-test-model', apiKey: API_KEY_VALUE });
    await selectTab(page, 'Plan');
    await aiSection(page).getByRole('button', { name: 'Run AI Relevance Filter', exact: true }).click();

    await expect(aiSection(page).getByRole('alert')).toHaveText(
      'This video has no captions, so the AI filter cannot run. Import the video again.'
    );
    expect(api.analyze).toHaveLength(0);
  });

  test('rejects a link that is not YouTube without calling the API', async ({ page }) => {
    const api = await mockApi(page);
    await openApp(page);

    await selectTab(page, 'Library');
    const form = page.getByRole('form', { name: 'Import a YouTube tutorial' });
    await form.getByLabel('YouTube video link', { exact: true }).fill('https://example.com/not-a-video');
    await expect(form.getByText(/That is not a YouTube video link/)).toBeVisible();
    await form.getByRole('button', { name: 'Import tutorial', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'No tutorials yet' })).toBeVisible();
    expect(api.video).toHaveLength(0);
  });
});

// -----------------------------------------------------------------------------
// Journey 5: mobile viewport (390x844)
// -----------------------------------------------------------------------------

test.describe('Journey 5: mobile viewport 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('has no horizontal overflow on Watch, Plan, and Library', async ({ page }) => {
    await openApp(page);
    expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
    await expectNoHorizontalOverflow(page);

    await loadDemo(page);
    await expectNoHorizontalOverflow(page);

    await selectTab(page, 'Plan');
    await expect(studyPlan(page)).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await selectTab(page, 'Library');
    await expect(page.getByRole('form', { name: 'Import a YouTube tutorial' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('keeps the main controls visible and tappable', async ({ page }) => {
    await openApp(page);
    await loadDemo(page);

    const tabs = page.getByRole('tablist');
    await expectInsideViewport(page, tabs.getByRole('tab', { name: 'Plan', exact: true }));
    await expectInsideViewport(page, header(page).getByRole('button', { name: 'AI Settings', exact: true }));
    await expectInsideViewport(page, reelsFeed(page).getByRole('button', { name: 'Complete & Next', exact: true }));
    await expectInsideViewport(page, page.getByRole('combobox', { name: 'Watch mode', exact: true }));
    await expectInsideViewport(page, page.getByRole('button', { name: 'Bookmarks (0)', exact: true }));

    await reelsFeed(page).getByRole('button', { name: 'Complete & Next', exact: true }).tap();
    await expect(progressPanel(page).getByText(`Reel 2 / ${DEMO_REEL_COUNT}`, { exact: true })).toBeVisible();
    await expect(progressPanel(page).getByText('10 XP', { exact: true })).toBeVisible();

    await reelsFeed(page).getByRole('button', { name: 'Play', exact: true }).tap();
    await expect(reelsFeed(page).getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await reelsFeed(page).getByRole('button', { name: 'Pause', exact: true }).tap();
    await expect(reelsFeed(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible();

    await expectNoHorizontalOverflow(page);
  });
});

// -----------------------------------------------------------------------------
// Journey 6: Desktop YouTube Shorts theater stage dominance
// -----------------------------------------------------------------------------

test.describe('Journey 6: desktop Shorts theater stage', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('makes the video stage the centerpiece and embeds zero-seam top filler directly above it', async ({ page }) => {
    await openApp(page);
    await loadDemo(page);

    const videoStage = page.getByTestId('video-stage');
    await expect(videoStage).toBeVisible();
    const box = await videoStage.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width, 'video stage dominates desktop width').toBeGreaterThanOrEqual(1050);
    expect(box!.height, 'video stage leverages viewport height').toBeGreaterThanOrEqual(580);
    expect(box!.y + box!.height, 'video stage fits cleanly above the fold').toBeLessThanOrEqual(860);

    // Verify simple video speed stepper and fullscreen button right on Watch.
    await reelsFeed(page).getByRole('button', { name: 'Faster video' }).click();
    await expect(reelsFeed(page).getByRole('button', { name: 'Reset video speed' })).toHaveText('1.25x');
    await expect(reelsFeed(page).getByRole('button', { name: 'Fullscreen' })).toBeVisible();

    // Toggle split-screen filler and confirm it embeds directly ON TOP of video-stage with 0px gap.
    await reelsFeed(page).getByRole('button', { name: 'Filler', exact: true }).click();
    const shortsStage = page.getByTestId('shorts-stage');
    const fillerRegion = shortsStage.getByRole('region', { name: 'Filler video' });
    await expect(fillerRegion).toBeVisible();
    await expect(fillerRegion).toHaveAttribute('data-position', 'top');

    // Hover the filler video to reveal its quiet overlay controls, then verify the speed stepper.
    await fillerRegion.hover();
    await fillerRegion.getByRole('button', { name: 'Faster filler' }).click();
    await expect(fillerRegion.getByRole('button', { name: 'Reset filler speed' })).toHaveText('1.25x');

    const fillerBox = await fillerRegion.boundingBox();
    const videoWithFillerBox = await videoStage.boundingBox();
    const stageBox = await shortsStage.boundingBox();
    expect(fillerBox).not.toBeNull();
    expect(videoWithFillerBox).not.toBeNull();
    expect(stageBox).not.toBeNull();
    expect(fillerBox!.y, 'filler sits above the tutorial video').toBeLessThan(videoWithFillerBox!.y);
    expect(
      Math.abs(videoWithFillerBox!.y - (fillerBox!.y + fillerBox!.height)),
      'zero seam between filler and tutorial video'
    ).toBeLessThanOrEqual(1);
    expect(videoWithFillerBox!.width, 'tutorial video stays wide even with filler on').toBeGreaterThanOrEqual(900);
    expect(stageBox!.y + stageBox!.height, 'split-screen stage fits comfortably in viewport').toBeLessThanOrEqual(900);
  });

  test('keeps the video stage and utility bar above the fold on 1280x720 laptops', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openApp(page);
    await loadDemo(page);

    const videoStage = page.getByTestId('video-stage');
    const utilityControl = reelsFeed(page).getByRole('button', { name: 'More options', exact: true });
    await expect(videoStage).toBeVisible();
    await expect(utilityControl).toBeVisible();

    const videoBox = await videoStage.boundingBox();
    const utilityBox = await utilityControl.boundingBox();
    expect(videoBox).not.toBeNull();
    expect(utilityBox).not.toBeNull();
    expect(videoBox!.width, 'video dominates 1280px width').toBeGreaterThanOrEqual(900);
    expect(utilityBox!.y + utilityBox!.height, 'utility bar fits inside 720px height').toBeLessThanOrEqual(720);
  });
});

// -----------------------------------------------------------------------------
// Journey 7: Re-splitting an existing tutorial & topic-based splitting
// -----------------------------------------------------------------------------

test.describe('Journey 7: re-split and topic-based segmentation', () => {
  test('re-splits an imported tutorial after watching reels without losing progress, bookmarks, or XP', async ({
    page
  }) => {
    await openApp(page);
    await loadDemo(page);

    // Complete 3 reels and save a bookmark on reel 2.
    await reelsFeed(page).getByRole('button', { name: 'Complete & Next', exact: true }).click();
    await reelsFeed(page).getByRole('button', { name: 'Bookmark', exact: true }).click();
    await reelsFeed(page).getByRole('button', { name: 'Complete & Next', exact: true }).click();
    await reelsFeed(page).getByRole('button', { name: 'Complete & Next', exact: true }).click();

    await expect(progressPanel(page).getByText('30 XP', { exact: true })).toBeVisible();

    // Open Re-split from the Watch More options popover.
    await reelsFeed(page).getByRole('button', { name: 'More options', exact: true }).click();
    await reelsFeed(page).getByRole('button', { name: 'Re-split', exact: true }).click();
    const resplitForm = page.getByRole('form', { name: 'Reel split & topics' });
    await expect(resplitForm).toBeVisible();

    // Switch to Fixed length 2m (120s) and verify live preview + apply.
    await resplitForm.getByText('Fixed length', { exact: true }).click();
    await resplitForm.getByRole('button', { name: '2m', exact: true }).click();
    await expect(resplitForm.getByText(/Preview: 15 → \d+ reels/)).toBeVisible();
    await resplitForm.getByRole('button', { name: 'Apply new split' }).click();
    await expect(resplitForm.getByText(/Progress and XP preserved/)).toBeVisible();

    // Return to Watch: XP, completed progress, and bookmark are preserved and reel count changed.
    await page.getByRole('tab', { name: 'Watch' }).click();
    await expect(progressPanel(page).getByText('30 XP', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bookmarks (1)' })).toBeVisible();
    await expect(progressPanel(page).getByText(/Reel \d+ \/ 8/)).toBeVisible();
    await expect(progressPanel(page).getByText('1 / 8 reels', { exact: true })).toBeVisible();

    // Switch to Topics (concepts) mode and verify it applies cleanly.
    await reelsFeed(page).getByRole('button', { name: 'More options', exact: true }).click();
    await reelsFeed(page).getByRole('button', { name: 'Re-split', exact: true }).click();
    await resplitForm.getByText('Topics (concepts)', { exact: true }).click();
    await resplitForm.getByRole('button', { name: 'Apply new split' }).click();
    await expect(resplitForm.getByText(/Progress and XP preserved/)).toBeVisible();
  });
});
