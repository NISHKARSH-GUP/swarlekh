import { test, expect } from '@playwright/test';

// The fake microphone loops one recording (two sentences, then ~30 s of silence) from browser launch; a test
// that starts mid-silence must be able to wait for the next loop.
test.setTimeout(150000);

test.beforeEach(async ({ request }) => {
  if (!process.env.BASE_URL) await request.get('http://localhost:3999/__reset');
});

// Real microphone path with a fake audio device: VAD cuts pieces at pauses → WAV → server proxy → answer.
test('walking slice: listen, pause-cut, transcribe, read back, edit by command', async ({ page }) => {
  const logs: string[] = [];
  page.on('console', (m) => logs.push(m.text()));
  await page.goto('/write?new');
  await expect(page.getByRole('button', { name: /Begin/ })).toBeVisible();
  await page.keyboard.press('Space'); // begin: intro + question
  await expect(page.getByTestId('caption')).toContainText('Question 1 of 3');
  await page.keyboard.press('Space'); // start listening
  await expect(page.getByRole('status')).toContainText('Listening');
  // two pieces separated by a 2 s pause in the fake mic audio
  await expect(page.locator('.sentences li[data-n="2"]')).toBeVisible({ timeout: 60000 });
  await page.keyboard.press('Space'); // stop
  await expect(page.getByTestId('caption')).toContainText('Stopped. You added:');
  await expect(page.locator('.sentences li[data-n="1"] .text')).toHaveText('Photosynthesis happens in the leaves.');

  // hold C → MediaRecorder clip → proxy → command matcher
  await page.keyboard.down('KeyC');
  await expect(page.getByRole('status')).toContainText('Command');
  await page.waitForTimeout(1200);
  await page.keyboard.up('KeyC');
  await expect(page.getByTestId('caption')).toHaveText('Sentence 1. Photosynthesis happens in the leaves.');

  await page.getByText('Type instead').click();
  const cmd = page.getByRole('textbox', { name: 'Command' });
  await cmd.fill('replace sun light with sunlight');
  await cmd.press('Enter');
  await expect(page.getByTestId('caption')).toContainText('Replaced "sun light" with "sunlight" in sentence 2.');
  await cmd.fill('read sentence to');
  await cmd.press('Enter');
  await expect(page.getByTestId('caption')).toHaveText('Sentence 2. It needs sunlight.');
  await cmd.fill('scratch that');
  await cmd.press('Enter');
  await expect(page.getByTestId('caption')).toContainText('Scratched:');
  await expect(page.locator('.sentences li[data-n="2"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.sentences li[data-n="2"]')).toBeVisible();

  // refresh restores exactly
  await page.reload();
  await expect(page.locator('.sentences li[data-n="2"] .text')).toHaveText('It needs sunlight.');
  // audio trail: every dictated sentence has its recording on the server
  const sid = new URL(page.url()).searchParams.get('session')!;
  await page.goto(`/supervisor/session/${sid}`);
  await expect(page.getByText('It needs sunlight.')).toBeVisible();
  const session = await (await page.request.get(`/api/sessions/${sid}`)).json();
  for (const pid of session.pieceOrder) {
    const r = await page.request.get(`/api/sessions/${sid}/audio/${pid}`);
    expect(r.status()).toBe(200);
    expect((await r.body()).subarray(0, 4).toString()).toBe('RIFF');
  }
  await page.getByRole('button', { name: 'Play the recording behind this sentence' }).first().click();
  console.log(logs.filter((l) => /error/i.test(l)).join('\n'));
});
