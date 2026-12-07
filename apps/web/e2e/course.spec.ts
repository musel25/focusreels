import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'America/Tijuana' });

test('builds a course and keeps the next action readable at 320 px', async ({ page }) => {
  const videoId = 'AbCdEf12345';
  const url = 'https://www.youtube.com/watch?v=' + videoId;
  const longTitle = 'Inspect the join results, explain which rows match, and check for omitted values before you export the query';
  const job = {
    id: 'course-example', status: 'ready', stage: 'complete', processed: 1, total: 1,
    outline: {
      title: 'SQL course',
      videos: [{ videoId, url, title: 'SQL', durationSec: 180, thumbnailUrl: '' }],
      modules: [{
        id: 'joins', title: 'Combine data',
        lessons: [{ id: 'inspect', videoId, title: longTitle, startSec: 0, endSec: 180 }]
      }],
      unavailable: [], duplicateCount: 0, basic: false
    }
  };
  await page.setViewportSize({ width: 320, height: 820 });
  await page.route('**/api/courses/jobs**', (route) => route.fulfill({ json: job }));
  await page.goto('/?mockPlayer=1');
  await page.getByLabel('YouTube video or playlist link').fill(url);
  await page.getByRole('button', { name: 'Build course' }).click();
  await expect(page.getByRole('button', { name: 'Start SQL course' })).toBeVisible();
  await page.getByRole('button', { name: 'View plan for SQL course' }).click();
  await page.getByRole('button', { name: 'Adjust plan' }).click();
  await page.getByText('Finish by a date', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Finish by a date' })).toBeChecked();
  await expect(page.getByText(/min per day to finish/)).toBeVisible();
  await page.getByRole('button', { name: 'Save pace' }).click();
  await page.getByRole('button', { name: 'Resume ' + longTitle }).click();
  await expect(page.getByRole('heading', { name: longTitle })).toBeFocused();
  await page.getByRole('button', { name: 'Back to course' }).click();
  const resume = page.getByRole('button', { name: 'Resume ' + longTitle });
  await expect(resume).toBeVisible();
  expect(await resume.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.reload();
  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(resume).toBeVisible();
  await expect(page.getByText('Updated outline ready', { exact: false })).toHaveCount(0);
  await resume.click();
  await page.getByRole('button', { name: 'Mark lesson done' }).click();
  await expect(page.getByText('Course complete', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Review outline' }).click();
  await expect(page.getByRole('button', { name: longTitle })).toBeVisible();
});

test('previews and seeks within a lesson at 320 px without moving progress', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/?mockPlayer=1');
  await page.getByRole('button', { name: 'Try a sample course' }).click();
  await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
  const slider = page.getByRole('slider', { name: 'Lesson timeline' });
  await expect(slider).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuemax', '75.54');
  await expect(page.getByText(/Stop for today/)).toHaveCount(0);
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2);
  await expect(page.getByTestId('timeline-preview')).toContainText('1:15');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await page.mouse.up();
  await expect(page.getByRole('heading', { name: 'Choose columns with SELECT' })).toBeVisible();
  await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBeGreaterThan(55);
  await expect(slider).toBeFocused();
  await expect(page.getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute('aria-valuenow', '0');
  await expect(page.getByRole('progressbar', { name: "Today's study" })).toHaveAttribute('aria-valuenow', '0');

  await page.getByRole('tab', { name: 'Library' }).click();
  await page.getByRole('button', { name: /^(Start|Continue) Read data with SQL$/ }).click();
  await expect(page.getByRole('heading', { name: 'Choose columns with SELECT' })).toBeVisible();
});

test('aligns the outline to the video and retains it in browser full screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?mockPlayer=1');
  await page.getByRole('button', { name: 'Try a sample course' }).click();
  await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
  const video = page.locator('[data-lesson-video]');
  const outline = page.getByRole('complementary', { name: 'Course outline' });
  const confirmAlignment = async () => {
    const [videoBox, outlineBox] = await Promise.all([video.boundingBox(), outline.boundingBox()]);
    expect(videoBox).not.toBeNull();
    expect(outlineBox!.x).toBeGreaterThanOrEqual(videoBox!.x + videoBox!.width);
    expect(Math.abs(outlineBox!.y - videoBox!.y)).toBeLessThan(2);
  };
  await confirmAlignment();

  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
  expect(await page.evaluate(() => document.fullscreenElement?.getAttribute('aria-label'))).toBe('Lesson study');
  await confirmAlignment();
  await expect(page.getByRole('group', { name: 'Study progress' })).toBeVisible();
  await outline.getByRole('button', { name: /^Limit results and find distinct values/ }).click();
  await expect(page.getByRole('heading', { name: 'Limit results and find distinct values' })).toBeVisible();
  expect(await page.evaluate(() => document.fullscreenElement?.contains(document.querySelector('[data-lesson-video]')))).toBe(true);
  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
});

test('lets a narrow-screen learner scroll to the outline in the fallback full-screen view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.addInitScript(() => Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', { value: undefined }));
  await page.goto('/?mockPlayer=1');
  await page.getByRole('button', { name: 'Try a sample course' }).click();
  await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
  await page.getByRole('button', { name: 'Full screen', exact: true }).click();
  const study = page.getByRole('dialog', { name: 'Lesson study' });
  const outline = study.getByRole('complementary', { name: 'Course outline' });
  await expect(study.getByRole('slider', { name: 'Lesson timeline' })).toBeVisible();
  await outline.scrollIntoViewIfNeeded();
  await expect(outline.getByRole('button', { name: /^Choose columns with SELECT/ })).toBeInViewport();
  expect(await study.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  expect(await study.evaluate((node) => node.scrollWidth)).toBe(390);
  await page.keyboard.press('Escape');
  await expect(study).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Full screen', exact: true })).toBeVisible();
});

test.describe('touch timeline', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('seeks within the active lesson and keeps playback paused', async ({ page }) => {
    await page.goto('/?mockPlayer=1');
    await page.getByRole('button', { name: 'Try a sample course' }).click();
    await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
    const slider = page.getByRole('slider', { name: 'Lesson timeline' });
    const box = (await slider.boundingBox())!;
    await slider.tap({ position: { x: box.width * 0.4, y: box.height / 2 } });
    await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBeGreaterThan(29);
    await expect(page.getByRole('heading', { name: 'Choose columns with SELECT' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play lesson' })).toBeEnabled();
    await expect(page.getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute('aria-valuenow', '0');
  });
});

test('shows each new milestone in order and lets the learner keep going', async ({ page }) => {
  await page.goto('/?mockPlayer=1');
  await page.getByRole('button', { name: 'Try a sample course' }).click();
  await page.getByRole('button', { name: 'Adjust plan' }).click();
  await page.getByLabel('Daily minutes').fill('5');
  await page.getByRole('button', { name: 'Save pace' }).click();
  await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
  await expect(page.getByText(/Stop for today/)).toHaveCount(0);
  const mark = page.getByRole('button', { name: 'Mark lesson done' });
  const undo = page.getByRole('button', { name: 'Undo mark done' });
  const next = page.getByRole('button', { name: /^Next lesson/ });
  const feedback = page.locator('[data-milestone]');

  await mark.click();
  await expect(undo).toBeFocused();
  await expect(feedback).toHaveAttribute('data-milestone', 'lesson');
  await expect(feedback).toHaveAttribute('data-motion', 'on');
  await undo.click();
  await expect(mark).toBeFocused();
  await expect(feedback).toHaveCount(0);
  await mark.click();
  await next.click();
  await mark.click();
  await expect(feedback).toHaveAttribute('data-milestone', 'module');
  await expect(feedback.getByRole('status')).toContainText('Select data');
  await expect(page.getByRole('progressbar', { name: "Today's study" })).toHaveAttribute('aria-valuetext', '3 min 12 sec of 4 min 36 sec');
  await next.click();
  await expect(page.getByText('Stop for today 1:23')).toBeVisible();
  await mark.click();
  await expect(feedback).toHaveAttribute('data-milestone', 'day');
  await expect(feedback.getByRole('status')).toContainText('Today’s plan complete');
  await expect(feedback.getByRole('status')).toContainText('4 min 36 sec of planned video complete');
  await expect(page.getByRole('button', { name: 'Done for today' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep going' }).click();
  await expect(page.getByRole('heading', { name: 'Identify the source table with FROM' })).toBeVisible();
  await mark.click();
  await expect(feedback).toHaveAttribute('data-milestone', 'course');
  await expect(feedback.getByRole('status')).toContainText('Course complete');
  await expect(page.getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute('aria-valuenow', '100');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('keeps completed lessons readable when reduced motion is on', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?mockPlayer=1');
  await page.getByRole('button', { name: 'Try a sample course' }).click();
  await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
  await page.getByRole('button', { name: 'Mark lesson done' }).click();
  const milestone = page.locator('[data-milestone="lesson"]');
  await expect(milestone.getByRole('status')).toContainText('Lesson complete');
  await expect(milestone).toHaveAttribute('data-motion', 'off');
  expect(await milestone.evaluate((node) => node.getAnimations({ subtree: true }).length)).toBe(0);
  await page.getByRole('button', { name: 'Back to course' }).click();
  await page.getByRole('button', { name: /^Choose columns with SELECT/ }).click();
  await expect(milestone).toHaveAttribute('data-motion', 'off');
});

test('stores folders and progress through drag, reload, archive, and restore', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-07T06:15:00.000Z'));
  await page.goto('/?mockPlayer=1');
  await page.getByRole('button', { name: 'Try a sample course' }).click();
  await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
  await page.getByRole('button', { name: 'Mark lesson done' }).click();
  await page.getByRole('tab', { name: 'Library' }).click();
  const original = page.getByRole('article', { name: 'Read data with SQL' });
  await expect(original.getByText('Studied Dec 6')).toBeVisible();
  await page.getByRole('button', { name: 'New folder' }).click();
  await page.getByLabel('Folder name').fill('Analytics');
  await page.getByRole('button', { name: 'Create folder' }).click();
  const folders = page.getByRole('navigation', { name: 'Course folders' });
  const folder = folders.getByRole('button', { name: /Analytics/ });
  await folders.getByRole('button', { name: /Unfiled courses/ }).click();
  await original.getByTitle('Drag to move to a folder').dragTo(folder);
  await expect(original).toHaveCount(0);
  await page.reload();
  await folder.click();
  await expect(original).toBeVisible();
  await expect(original.getByRole('progressbar', { name: 'Read data with SQL progress' })).toHaveAttribute('aria-valuenow', '76');
  await expect(original.getByRole('progressbar', { name: "Today's study" })).toHaveAttribute('aria-valuetext', '1 min 15 sec of 6 min 13 sec');
  await original.locator('summary').click();
  await original.getByLabel('Course name').fill('SQL notebook');
  await original.getByRole('button', { name: 'Save details' }).click();
  const course = page.getByRole('article', { name: 'SQL notebook' });
  await course.getByRole('button', { name: 'Archive course' }).click();
  await page.reload();
  await folder.click();
  await expect(page.getByRole('button', { name: 'Continue SQL notebook' })).toHaveCount(0);
  await page.getByText('Archived (1)', { exact: true }).click();
  await page.getByRole('button', { name: /Restore SQL notebook/ }).click();
  const search = page.getByRole('searchbox', { name: 'Search courses' });
  await search.fill('analytics');
  await expect(course).toBeVisible();
  await expect(course.getByRole('progressbar', { name: 'SQL notebook progress' })).toHaveAttribute('aria-valuenow', '76');
  await course.getByRole('button', { name: 'Continue SQL notebook' }).click();
  await expect(page.getByRole('heading', { name: 'Limit results and find distinct values' })).toBeVisible();
});

test('offers recovery for a paused import and lists the recovered course without setup', async ({ page }) => {
  const videoId = 'AbCdEf12345';
  const url = 'https://www.youtube.com/watch?v=' + videoId;
  const paused = {
    id: 'recover-course', title: 'SQL practice', status: 'paused', stage: 'analysis', processed: 0, total: 1,
    reason: 'needs-sign-in', message: 'Sign in to ChatGPT and retry the import. You can also use a basic outline.'
  };
  const ready = {
    id: paused.id, title: paused.title, status: 'ready', stage: 'complete', processed: 1, total: 1,
    outline: {
      title: paused.title, basic: true, duplicateCount: 0, unavailable: [],
      videos: [{ videoId, url, title: 'SQL', durationSec: 60, thumbnailUrl: '' }],
      modules: [{ id: 'practice', title: 'Practice', lessons: [{ id: 'filter', videoId, title: 'Filter results', startSec: 0, endSec: 60 }] }]
    }
  };
  let recovered = false;
  await page.route('**/api/courses/jobs**', (route) => {
    if (route.request().url().endsWith('/retry')) {
      expect(route.request().postDataJSON()).toEqual({ basic: true });
      recovered = true;
      return route.fulfill({ json: ready });
    }
    return route.fulfill({ json: recovered ? ready : paused });
  });
  await page.goto('/?mockPlayer=1');
  await page.getByLabel('YouTube video or playlist link').fill(url);
  await page.getByRole('button', { name: 'Build course' }).click();
  const attention = page.getByRole('region', { name: 'Needs attention' });
  await expect(attention.getByRole('heading', { name: paused.title })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Building', exact: true })).toHaveCount(0);
  await attention.getByRole('button', { name: /Review import|Open import/i }).click();
  await page.getByRole('button', { name: 'Build basic outline' }).click();
  await expect(attention).toHaveCount(0);
  await page.getByRole('button', { name: 'Start SQL practice' }).click();
  await expect(page.getByRole('heading', { name: 'Filter results' })).toBeVisible();
});

test('starts a playlist while another video is building and bounds the timeline by lesson', async ({ page }) => {
  const firstId = 'AbCdEf12345';
  const secondId = '12345AbCdEf';
  const url = `https://www.youtube.com/watch?v=${firstId}&list=PLcourse`;
  const job = {
    id: 'playlist-example', status: 'ready', stage: 'complete', processed: 2, total: 2,
    outline: {
      title: 'SQL playlist',
      videos: [
        { videoId: firstId, url, title: 'Read data', durationSec: 120, thumbnailUrl: '' },
        { videoId: secondId, url: `https://youtu.be/${secondId}`, title: 'Filter data', durationSec: 80, thumbnailUrl: '' }
      ],
      modules: [
        { id: 'read', title: 'Read data', lessons: [
          { id: 'select-columns', videoId: firstId, title: 'Select columns', startSec: 0, endSec: 60 },
          { id: 'limit-rows', videoId: firstId, title: 'Limit rows', startSec: 60, endSec: 120 }
        ] },
        { id: 'filter', title: 'Filter data', lessons: [
          { id: 'filter-rows', videoId: secondId, title: 'Filter rows', startSec: 0, endSec: 80 }
        ] }
      ],
      unavailable: [], duplicateCount: 0, basic: false
    }
  };
  let fullOutlineReady = false;
  const partial = {
    ...job, status: 'running', stage: 'analysis', processed: 1,
    outline: { ...job.outline, videos: job.outline.videos.slice(0, 1), modules: job.outline.modules.slice(0, 1) }
  };
  await page.route('**/api/courses/jobs**', (route) => route.fulfill({ json: fullOutlineReady ? job : partial }));
  await page.goto('/?mockPlayer=1');
  await page.getByLabel('YouTube video or playlist link').fill(url);
  await expect(page.getByRole('button', { name: 'Build from video' })).toBeVisible();
  const creating = page.waitForRequest((request) => request.url().endsWith('/api/courses/jobs') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Use full playlist' }).click();
  expect((await creating).postDataJSON()).toEqual({ url, scope: 'playlist' });
  await expect(page.getByRole('button', { name: 'Start SQL playlist' })).toBeVisible();
  await page.getByRole('tab', { name: 'Plan' }).click();
  await page.getByRole('button', { name: 'Adjust plan' }).click();
  await page.getByLabel('Daily minutes').fill('1');
  await page.getByRole('button', { name: 'Save pace' }).click();
  await page.getByRole('button', { name: 'Resume Select columns' }).click();
  const slider = page.getByRole('slider', { name: 'Lesson timeline' });
  await expect(slider).toHaveAttribute('aria-valuemax', '60');
  await expect(page.getByText('Stop for today 1:00')).toBeVisible();
  await page.getByRole('button', { name: 'Play lesson' }).click();
  await slider.press('ArrowRight');
  await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuenow', '10');
  await expect(page.getByRole('button', { name: 'Pause lesson' })).toBeEnabled();
  await slider.press('End');
  await expect(page.getByRole('heading', { name: 'Select columns' })).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuenow', '60');
  await expect(page.getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute('aria-valuenow', '0');

  fullOutlineReady = true;
  await page.locator('summary').filter({ hasText: 'Filter data' }).click();
  await page.getByRole('button', { name: /^Filter rows/ }).click();
  await expect(slider).toHaveAttribute('aria-valuemax', '80');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await expect(page.getByRole('button', { name: 'Play lesson' })).toBeEnabled();
});
