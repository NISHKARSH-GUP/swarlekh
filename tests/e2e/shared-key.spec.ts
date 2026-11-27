// Hosted demo: speech uses the creator's key by default, metered against a budget; visitors may use their own.
import { test, expect } from '@playwright/test';

const BASE = 'http://localhost:3102';

test("creator's key: labelled, never revealed, counted, stops at an optional floor; a visitor's own key still works", async ({ page, request }) => {
  const s = await (await request.get(`${BASE}/api/settings`)).json();
  expect(s.shared).toBe(true);
  expect(s.hint).toBeNull();
  expect(JSON.stringify(s)).not.toContain('test-key');

  await page.goto(`${BASE}/settings`);
  await expect(page.getByRole('status').first()).toContainText('the creator’s key, shared for this demo');
  await expect(page.getByTestId('credits')).toContainText('about 1.00 of 1 left');
  await page.goto(`${BASE}/write?new`);
  await expect(page.getByText('Speech is using the creator’s Sarvam key')).toBeVisible();

  // spend: 60 characters of voice = 0.12 credits, which crosses the 0.9 floor
  const t = 'This sentence is exactly long enough to cross the floor ok.';
  expect((await request.post(`${BASE}/api/tts`, { data: { text: t } })).status()).toBe(200);
  const blocked = await request.post(`${BASE}/api/tts`, { data: { text: 'Again.' } });
  expect(blocked.status()).toBe(503);
  expect((await blocked.json()).error).toBe('creator_exhausted');
  expect((await (await request.get(`${BASE}/api/health`)).json()).sarvam).toBe(false);

  await page.goto(`${BASE}/settings`);
  await expect(page.getByTestId('credits')).toContainText('about 0.88 of 1 left');
  await expect(page.getByTestId('credits')).toContainText('Used up.');

  // a visitor's own key is not affected and not counted
  const own = await request.post(`${BASE}/api/tts`, { data: { text: 'Mine.' }, headers: { 'x-sarvam-key': 'sk_fake_valid_key_0001' } });
  expect(own.status()).toBe(200);
  expect((await (await request.get(`${BASE}/api/settings`)).json()).usage.spent).toBeCloseTo(0.12, 2);
});

test('no per-visitor or daily cap: one visitor can keep using a key with no floor set', async ({ request }) => {
  // the 3100 test server has a key and no floor; heavy use from one address must keep working
  const long = 'x'.repeat(2000); // 4 credits each at the published price, beyond any daily share
  for (let i = 0; i < 3; i++) expect((await request.post('http://localhost:3100/api/tts', { data: { text: long } })).status()).toBe(200);
});
