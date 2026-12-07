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
  await page.getByText('Finish by a date', { exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Finish by a date' })).toBeChecked();
  await expect(page.getByText(/min per day to finish/)).toBeVisible();
  await page.getByRole('button', { name: 'Start first lesson' }).click();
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

test('previews and seeks across lessons at 320 px without moving progress', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/?mockPlayer=1');
  await page.getByRole('button', { name: 'Try a sample course' }).click();
  await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
  const slider = page.getByRole('slider', { name: 'Video timeline' });
  await expect(slider).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuemax', '373');
  await expect(page.getByText(/Stop for today/)).toHaveCount(0);
  const box = (await slider.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2);
  await expect(page.getByTestId('timeline-preview')).toContainText('Identify the source table with FROM');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await page.mouse.up();
  await expect(page.getByRole('heading', { name: 'Identify the source table with FROM' })).toBeVisible();
  await expect(slider).toBeFocused();
  await expect(page.getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute('aria-valuenow', '0');
  await expect(page.getByRole('progressbar', { name: "Today's study" })).toHaveAttribute('aria-valuenow', '0');

  await page.getByRole('tab', { name: 'Library' }).click();
  await page.getByRole('button', { name: /^(Start|Continue) Read data with SQL$/ }).click();
  await expect(page.getByRole('heading', { name: 'Choose columns with SELECT' })).toBeVisible();
});

test.describe('touch timeline', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('opens the tapped lesson and keeps playback paused', async ({ page }) => {
    await page.goto('/?mockPlayer=1');
    await page.getByRole('button', { name: 'Try a sample course' }).click();
    await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
    const slider = page.getByRole('slider', { name: 'Video timeline' });
    const box = (await slider.boundingBox())!;
    await slider.tap({ position: { x: box.width * 0.4, y: box.height / 2 } });
    await expect(page.getByRole('heading', { name: 'Limit results and find distinct values' })).toBeVisible();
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
  await expect(page.getByText('Stop for today 4:35')).toBeVisible();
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
  await expect(page.getByRole('progressbar', { name: "Today's study" })).toHaveAttribute('aria-valuemax', '5');
  await next.click();
  await mark.click();
  await expect(feedback).toHaveAttribute('data-milestone', 'day');
  await expect(feedback.getByRole('status')).toContainText('Today’s plan complete');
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

test('stores a course name, collection, and credit through archive and restore', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-07T06:15:00.000Z'));
  await page.goto('/?mockPlayer=1');
  await page.getByRole('button', { name: 'Try a sample course' }).click();
  await page.getByRole('button', { name: 'Resume Choose columns with SELECT' }).click();
  await page.getByRole('button', { name: 'Mark lesson done' }).click();
  await page.getByRole('tab', { name: 'Library' }).click();
  const original = page.getByRole('article', { name: 'Read data with SQL' });
  await expect(original.getByText('Studied Dec 6')).toBeVisible();
  await original.locator('summary').click();
  await original.getByLabel('Course name').fill('SQL notebook');
  await original.getByLabel('Collection name').fill('Analytics');
  await original.getByRole('button', { name: 'Save details' }).click();
  const course = page.getByRole('article', { name: 'SQL notebook' });
  await expect(course.getByText('Analytics', { exact: true })).toBeVisible();
  await course.getByRole('button', { name: 'Archive course' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Continue SQL notebook' })).toHaveCount(0);
  await page.getByText('Archived (1)', { exact: true }).click();
  await page.getByRole('button', { name: /Restore SQL notebook/ }).click();
  const search = page.getByRole('searchbox', { name: 'Search courses' });
  await search.fill('analytics');
  await expect(course).toBeVisible();
  await expect(course.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '76');
  await course.getByRole('button', { name: 'Continue SQL notebook' }).click();
  await expect(page.getByRole('heading', { name: 'Limit results and find distinct values' })).toBeVisible();
});

test('uses the whole playlist and updates the timeline per source video', async ({ page }) => {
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
  await page.route('**/api/courses/jobs**', (route) => route.fulfill({ json: job }));
  await page.goto('/?mockPlayer=1');
  await page.getByLabel('YouTube video or playlist link').fill(url);
  await expect(page.getByRole('button', { name: 'Build from video' })).toBeVisible();
  const creating = page.waitForRequest((request) => request.url().endsWith('/api/courses/jobs') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Use full playlist' }).click();
  expect((await creating).postDataJSON()).toEqual({ url, scope: 'playlist' });
  await page.getByLabel('Daily minutes').fill('1');
  await page.getByRole('button', { name: 'Start first lesson' }).click();
  const slider = page.getByRole('slider', { name: 'Video timeline' });
  await expect(slider).toHaveAttribute('aria-valuemax', '120');
  await expect(page.getByText('Stop for today 1:00')).toBeVisible();
  await page.getByRole('button', { name: 'Play lesson' }).click();
  await slider.press('ArrowRight');
  await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuenow', '10');
  await slider.press('End');
  await expect(page.getByRole('heading', { name: 'Limit rows' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause lesson' })).toBeEnabled();
  await expect(page.getByRole('progressbar', { name: 'Course progress' })).toHaveAttribute('aria-valuenow', '0');

  await page.locator('summary').filter({ hasText: 'Filter data' }).click();
  await page.getByRole('button', { name: /^Filter rows/ }).click();
  await expect(slider).toHaveAttribute('aria-valuemax', '80');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await expect(page.getByRole('button', { name: 'Play lesson' })).toBeEnabled();
});
