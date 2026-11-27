// Fault drills: network cut mid-dictation, refresh mid-answer, microphone denied, key missing.
// Each drill checks that no audio or text is lost.
import { test, expect } from '@playwright/test';

// The fake microphone loops one recording (two sentences, then ~30 s of silence) from browser launch; a test
// that starts mid-silence must be able to wait for the next loop.
test.setTimeout(150000);

test.beforeEach(async ({ request }) => {
  if (!process.env.BASE_URL) await request.get('http://localhost:3999/__reset');
});

const caption = (page: import('@playwright/test').Page) => page.getByTestId('caption');

test('drill: network cut mid-dictation loses nothing', async ({ page }) => {
  await page.goto('/write?new');
  await page.getByRole('button', { name: /Begin/ }).click();
  await page.keyboard.press('Escape');
  // cut the network to recognition and audio upload before speech arrives
  let blocked = true;
  await page.route('**/api/stt', (r) => (blocked ? r.abort('internetdisconnected') : r.continue()));
  await page.route('**/api/sessions/*/audio/*', (r) => (blocked ? r.abort('internetdisconnected') : r.continue()));
  await page.keyboard.press('Space');
  await expect(page.getByText('Saved. Waiting for connection…').first()).toBeVisible({ timeout: 20000 });
  await expect(caption(page)).toContainText('Connection lost', { timeout: 15000 });
  await expect(page.getByRole('status')).toContainText('Listening'); // shown, not spoken: listening is not interrupted
  // audio is already safe in the browser while offline
  const stored = await page.evaluate(async () => {
    const db: IDBDatabase = await new Promise((res) => { const r = indexedDB.open('swarlekh', 1); r.onsuccess = () => res(r.result); });
    return new Promise<number>((res) => { const q = db.transaction('audio').objectStore('audio').count(); q.onsuccess = () => res(q.result); });
  });
  expect(stored).toBeGreaterThan(0);
  blocked = false; // connection returns
  await expect(page.locator('.sentences li[data-n="2"]')).toBeVisible({ timeout: 60000 });
  await page.keyboard.press('Space');
  await expect(caption(page)).toContainText('Stopped. You added:', { timeout: 20000 });
  await expect(caption(page)).toContainText('Connection lost', { timeout: 20000 }); // spoken once listening stops
  const texts = await page.locator('.sentences li .text').allTextContents();
  expect(texts.slice(0, 2)).toEqual(['Photosynthesis happens in the leaves.', 'It needs sun light.']);
  // every captured piece reached the server with its audio
  const sid = new URL(page.url()).searchParams.get('session')!;
  await page.waitForTimeout(1500);
  const s = await (await page.request.get(`/api/sessions/${sid}`)).json();
  for (const pid of s.pieceOrder) expect((await page.request.get(`/api/sessions/${sid}/audio/${pid}`)).status()).toBe(200);
});

test('drill: refresh mid-answer restores the exact position', async ({ page }) => {
  await page.goto('/write?new');
  await page.getByRole('button', { name: /Begin/ }).click();
  await page.keyboard.press('Escape');
  await page.getByText('Type instead').click();
  const add = page.getByRole('textbox', { name: 'Add to answer' });
  const cmd = page.getByRole('textbox', { name: 'Command' });
  await add.fill('First answer sentence.'); await add.press('Enter');
  await cmd.fill('next question'); await cmd.press('Enter');
  await expect(page.getByText('Question 2 of 3', { exact: false }).first()).toBeVisible();
  await add.fill('Mitochondria release energy. They are in every cell.'); await add.press('Enter');
  await cmd.fill('delete sentence 2'); await cmd.press('Enter');
  await expect(caption(page)).toContainText('Deleted sentence 2');
  await page.reload(); // no wait: the edit must survive an immediate refresh
  await expect(page.locator('#qhead')).toContainText('Question 2 of 3');
  await expect(page.locator('.sentences li .text')).toHaveText(['Mitochondria release energy.']);
  await page.getByRole('button', { name: /Begin/ }).click();
  await expect(caption(page)).toContainText('Welcome back');
  await page.keyboard.press('Escape');
  await page.getByText('Type instead').click();
  await page.getByRole('textbox', { name: 'Command' }).fill('undo');
  await page.getByRole('textbox', { name: 'Command' }).press('Enter'); // undo history survives the refresh too
  await expect(page.locator('.sentences li .text')).toHaveText(['Mitochondria release energy.', 'They are in every cell.']);
  await page.getByRole('textbox', { name: 'Command' }).fill('previous question');
  await page.getByRole('textbox', { name: 'Command' }).press('Enter');
  await expect(page.locator('.sentences li .text')).toHaveText(['First answer sentence.']);
});

test('drill: microphone denied is explained and typing still works', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await page.goto('/write?new');
  await page.getByRole('button', { name: /Begin/ }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await expect(caption(page)).toContainText('Microphone access was denied', { timeout: 10000 });
  await expect(page.getByText('Microphone access denied.')).toBeVisible();
  await expect(page.getByRole('status')).not.toContainText('Listening'); // it explains instead of listening
  const add = page.getByRole('textbox', { name: 'Add to answer' });
  if (!(await add.isVisible())) await page.getByText('Type instead').click();
  await add.fill('Typed after denial.'); await add.press('Enter');
  await expect(page.locator('.sentences li .text')).toHaveText(['Typed after denial.']);
});

test('drill: key missing falls back by behaviour, then to typing', async ({ page }) => {
  await page.goto('http://localhost:3101/write?new');
  await expect(page.getByText('Speech key not set.')).toBeVisible();
  await page.getByRole('button', { name: /Begin/ }).click();
  await page.keyboard.press('Escape');
  const mode = await page.evaluate(() => (window as unknown as { swarlekh: { recognition: string } }).swarlekh.recognition);
  if (mode === 'browser') {
    // this Chromium exposes SpeechRecognition but never returns text (like Brave): it must be caught by behaviour
    await page.keyboard.press('Space');
    await expect(caption(page)).toContainText('speech recognition is not working here', { timeout: 30000 });
  }
  expect(await page.evaluate(() => (window as unknown as { swarlekh: { recognition: string } }).swarlekh.recognition)).toBe('typed');
  await expect(page.getByRole('textbox', { name: 'Add to answer' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Add to answer' }).fill('Still works without a key.');
  await page.getByRole('textbox', { name: 'Add to answer' }).press('Enter');
  await expect(page.locator('.sentences li .text')).toHaveText(['Still works without a key.']);
});
