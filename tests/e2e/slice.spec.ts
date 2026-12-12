import { test, expect } from './fixtures';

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

  // hold C → 16 kHz WAV clip with half a second of pre-roll → proxy → command matcher
  await page.evaluate(() => {
    const w = window as unknown as { __clips: { name: string; size: number; kind: string }[] };
    w.__clips = [];
    const orig = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (String(input).endsWith('/api/stt') && init?.body instanceof FormData) {
        const f = init.body.get('file') as File;
        w.__clips.push({ name: f.name, size: f.size, kind: String(init.body.get('kind')) });
      }
      return orig(input, init);
    };
  });
  await expect(page.getByRole('status')).toContainText('Idle', { timeout: 20000 }); // read-back finished
  await page.waitForTimeout(700); // quiet for longer than the pre-roll
  await page.keyboard.down('KeyC');
  await expect(page.getByRole('status')).toContainText('Command');
  await page.waitForTimeout(1200);
  await page.keyboard.up('KeyC');
  await expect(page.getByTestId('caption')).toHaveText('Sentence 1. Photosynthesis happens in the leaves.');
  // held 1.2 s; with 0.5 s pre-roll the clip is about 1.8 s of 16-bit 16 kHz audio (32 kB a second)
  const clips = await page.evaluate(() => (window as unknown as { __clips: { name: string; size: number; kind: string }[] }).__clips.filter((c) => c.kind === 'command'));
  expect(clips.length).toBe(1);
  expect(clips[0].name).toBe('clip.wav');
  expect(clips[0].size).toBeGreaterThan(44 + 1.6 * 32000);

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

// Hold to talk (noisy rooms): records only while Space is held, as one 16 kHz clip with pre-roll, no voice detector.
test('hold to talk: Space held records one clip; let go and it is transcribed and read back', async ({ page }) => {
  await page.goto('/write?new');
  await page.getByRole('button', { name: /Begin/ }).waitFor(); // the page has loaded and listens for keys
  await page.keyboard.press('Space'); // begin
  await expect(page.getByTestId('caption')).toContainText('Question 1 of 3');
  await page.getByLabel('Hold Space to talk (for noisy rooms)').check();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Escape'); // stop the question being read
  await page.evaluate(() => {
    const w = window as unknown as { __clips: { name: string; size: number; kind: string }[] };
    w.__clips = [];
    const orig = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (String(input).endsWith('/api/stt') && init?.body instanceof FormData) {
        const f = init.body.get('file') as File;
        w.__clips.push({ name: f.name, size: f.size, kind: String(init.body.get('kind')) });
      }
      return orig(input, init);
    };
  });
  await page.waitForTimeout(700);
  await page.keyboard.down('Space');
  await expect(page.getByRole('button', { name: /Recording… let go to stop/ })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.keyboard.up('Space');
  await expect(page.locator('.sentences li[data-n="1"] .text')).toHaveText('Photosynthesis happens in the leaves.');
  await expect(page.getByTestId('caption')).toHaveText('Stopped. You added: Photosynthesis happens in the leaves.');
  const clips = await page.evaluate(() => (window as unknown as { __clips: { name: string; size: number; kind: string }[] }).__clips);
  expect(clips.length).toBe(1);
  expect(clips[0]).toMatchObject({ name: 'clip.wav', kind: 'dictation' });
  expect(clips[0].size).toBeGreaterThan(44 + 1.8 * 32000); // 1.5 s held + pre-roll, 32 kB a second
  await expect(page.getByRole('button', { name: /Hold to talk/ })).toBeVisible();
});

// The checkbox says "Hold Space to talk". Pressing Space while it has focus must start dictation, not untick it.
test('hold to talk: Space on the focused checkbox records, and the box stays ticked', async ({ page }) => {
  await page.goto('/write?new');
  await page.getByRole('button', { name: /Begin/ }).waitFor();
  await page.keyboard.press('Space'); // begin
  await expect(page.getByTestId('caption')).toContainText('Question 1 of 3');
  const box = page.getByLabel('Hold Space to talk (for noisy rooms)');
  await box.check();
  await box.focus();
  await page.keyboard.press('Escape'); // stop the question being read
  await page.waitForTimeout(700);
  await page.keyboard.down('Space');
  await expect(page.getByRole('button', { name: /Recording… let go to stop/ })).toBeVisible();
  await page.waitForTimeout(800);
  await page.keyboard.up('Space');
  await expect(page.getByRole('button', { name: /Recording… let go to stop/ })).toBeHidden();
  await expect(box).toBeChecked();
});
