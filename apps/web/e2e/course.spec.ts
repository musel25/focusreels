import { expect, test } from '@playwright/test';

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
  await expect(resume).toBeVisible();
  await expect(page.getByText('Updated outline ready', { exact: false })).toHaveCount(0);
  await resume.click();
  await page.getByRole('button', { name: 'Mark lesson done' }).click();
  await expect(page.getByText('Course complete', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Review outline' }).click();
  await expect(page.getByRole('button', { name: longTitle })).toBeVisible();
});
