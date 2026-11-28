import { test, expect } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { settled, axeCrashesHere } from './settle';
import { readFileSync } from 'node:fs';

let skipAxe = false;
const serious = async (page: import('@playwright/test').Page) =>
  skipAxe ? [] :
  (await settled(page), await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');

test.describe('@container', () => {
  test('supervisor: paste a paper, run a session, review, export, delete', async ({ page, browserName }) => {
    skipAxe = axeCrashesHere(browserName);
    const title = `Drill paper ${Date.now()}`;
    await page.goto('/supervisor/paper/new');
    expect(await serious(page)).toEqual([]);
    await page.getByLabel('Title').fill(title);
    await page.getByLabel('Answer language').selectOption('hi-IN');
    await page.getByLabel('Questions, one per line').fill('1. What is a cell? (2 marks, 40 words)\nDefine force | 3 | 60');
    await expect(page.getByRole('region', { name: 'Preview' })).toContainText('about 60 words');
    await page.getByRole('button', { name: 'Save paper' }).click();
    await expect(page).toHaveURL(/\/supervisor$/);
    expect(await serious(page)).toEqual([]);

    const row = page.getByRole('row').filter({ hasText: title });
    await expect(row).toContainText('Hindi');
    await row.getByRole('link', { name: /Start a session/ }).click();
    await expect(page.getByText('What is a cell?')).toBeVisible();
    await expect(page.getByLabel('Answer language')).toHaveValue('hi-IN');
    await page.getByRole('button', { name: /Begin/ }).click();
    await page.keyboard.press('Escape');
    const typed = page.getByText('Type instead');
    if (!(await page.getByRole('textbox', { name: 'Add to answer' }).isVisible())) await typed.click();
    await page.getByRole('textbox', { name: 'Add to answer' }).fill('कोशिका जीवन की इकाई है। यह विभाजित होती है।');
    await page.getByRole('textbox', { name: 'Add to answer' }).press('Enter');
    await expect(page.locator('.sentences li[data-n="2"]')).toBeVisible();
    await page.waitForTimeout(800); // debounced server sync

    await page.goto('/supervisor');
    const srow = page.getByRole('region', { name: 'Sessions' }).getByRole('row').filter({ hasText: title });
    await expect(srow).toContainText('1 of 2');
    await srow.getByRole('link', { name: /Open answer sheet/ }).click();
    await expect(page.getByText('कोशिका जीवन की इकाई है।')).toBeVisible();
    await expect(page.getByText('Not answered.')).toBeVisible();
    expect(await serious(page)).toEqual([]);

    await page.getByLabel(/Uncorrected errors/).fill('0');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download benchmark (CSV)' }).click();
    const csv = readFileSync((await (await dl).path())!, 'utf8');
    expect(csv).toContain('uncorrected_errors,0');
    expect(csv).toMatch(/words_per_minute,([\d.]+)?\n/); // empty for a session under a minute

    const url = page.url();
    await page.getByRole('button', { name: 'Delete this session and its audio' }).click();
    await page.getByRole('button', { name: 'Yes, delete' }).click();
    await expect(page).toHaveURL(/\/supervisor$/);
    expect((await page.request.get(url.replace('/supervisor/session/', '/api/sessions/'))).status()).toBe(404);
  });
});
