// Speech key page.
import { test, expect } from '@playwright/test';

const BASE = 'http://localhost:3101'; // server started with no key, pointed at the fake Sarvam

test('own key in this tab: checked, used for speech, never stored on the server, gone in a new tab', async ({ page, context, browser }) => {
  await page.goto(`${BASE}/settings`);
  await expect(page.getByRole('status').first()).toContainText('No key.');

  await page.getByLabel('Your Sarvam API key').fill('sk_wrong_key_000000000');
  await page.getByRole('button', { name: 'Check and use in this tab' }).click();
  await expect(page.getByRole('alert')).toContainText('Sarvam rejected this key.');

  await page.getByLabel('Your Sarvam API key').fill('sk_fake_valid_key_0001');
  await page.getByRole('button', { name: 'Check and use in this tab' }).click();
  await expect(page.getByText('Key checked with Sarvam and kept in this tab.')).toBeVisible();
  await expect(page.getByRole('status').first()).toContainText('your key in this tab (…0001)');
  // the server has no key of its own; nothing was saved there
  expect((await (await page.request.get(`${BASE}/api/health`)).json()).sarvam).toBe(false);
  expect(await page.evaluate(() => document.cookie)).toBe('');

  // the writing page uses the tab's key: speech requests carry it, and Sarvam answers
  const sent: (string | undefined)[] = [];
  page.on('request', (r) => r.url().endsWith('/api/tts') && sent.push(r.headers()['x-sarvam-key']));
  await page.goto(`${BASE}/write?new`);
  await page.getByRole('button', { name: /Begin/ }).waitFor();
  await expect(page.getByText('Speech key not set.')).toHaveCount(0);
  await page.getByRole('button', { name: /Begin/ }).click();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(sent.every((k) => k === 'sk_fake_valid_key_0001')).toBe(true);

  // a new tab (new session) does not have it
  const other = await (await browser.newContext()).newPage();
  await other.goto(`${BASE}/settings`);
  await expect(other.getByRole('status').first()).toContainText('No key.');

  await page.goto(`${BASE}/settings`);
  await page.getByRole('button', { name: 'Remove it now' }).click();
  await expect(page.getByRole('status').first()).toContainText('No key.');
  void context;
});

test('save a key on this server: localhost only, used at once, removable', async ({ page, request }) => {
  await page.goto(`${BASE}/settings`);
  await page.getByLabel('Key to save on this server').fill('sk_fake_valid_key_0001');
  await page.getByRole('button', { name: 'Check and save on server' }).click();
  await expect(page.getByText('saved on this server. It is in use now.')).toBeVisible();
  await expect(page.getByRole('status').first()).toContainText('saved on this server (…0001)');
  expect((await (await request.get(`${BASE}/api/health`)).json()).sarvam).toBe(true);
  expect(await (await request.get(`${BASE}/api/settings`)).text()).not.toContain('sk_fake_valid_key_0001');

  const remote = await request.post(`${BASE}/api/settings/key`, { headers: { host: 'swarlekh.example.org' }, data: { key: 'sk_fake_valid_key_0001' } });
  expect(remote.status()).toBe(403);
  const cross = await request.delete(`${BASE}/api/settings/key`, { headers: { origin: 'https://evil.example' } });
  expect(cross.status()).toBe(403);

  await page.getByRole('button', { name: 'Remove saved key' }).click();
  await expect(page.getByText('Key removed from this server.')).toBeVisible();
  expect((await (await request.get(`${BASE}/api/health`)).json()).sarvam).toBe(false);
});
