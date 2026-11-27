import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { settled } from './settle';

// Runs against whatever is on BASE_URL (CI: the docker compose container, no key, no microphone).
test.describe('@container', () => {
  test('main screen is the app and passes axe', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page).toHaveTitle(/Swarlekh/);
    await settled(page);
      const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  });

  test('writing screen works with typed input and passes axe', async ({ page, request }) => {
    const health = await (await request.get('/api/health')).json();
    await page.goto('/write?new');
    await expect(page.getByRole('button', { name: /Begin/ })).toBeVisible();
    if (!health.sarvam) await expect(page.getByText('Speech key not set.')).toBeVisible();
    await page.getByRole('button', { name: /Begin/ }).click();
    await expect(page.getByTestId('caption')).toContainText('Question 1 of 3');
    await page.keyboard.press('Escape');
    if (!(await page.getByRole('textbox', { name: 'Add to answer' }).isVisible())) await page.getByText('Type instead').click();
    await page.getByRole('textbox', { name: 'Add to answer' }).fill('Plants make food. They use sunlight.');
    await page.getByRole('textbox', { name: 'Add to answer' }).press('Enter');
    await expect(page.locator('.sentences li[data-n="2"] .text')).toHaveText('They use sunlight.');
    await page.getByRole('textbox', { name: 'Command' }).fill('delete sentence one');
    await page.getByRole('textbox', { name: 'Command' }).press('Enter');
    await expect(page.getByTestId('caption')).toContainText('Deleted sentence 1');
    await settled(page);
      const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  });

  test('custom 404 page', async ({ page }) => {
    const r = await page.goto('/definitely-not-here');
    expect(r?.status()).toBe(404);
    await expect(page.getByText('This page is not on the paper.')).toBeVisible();
  });
});
