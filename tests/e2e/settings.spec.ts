// Speech key page: a visitor pastes their own Sarvam key; it is checked, saved on their server only, never echoed back.
import { test, expect } from '@playwright/test';

const BASE = 'http://localhost:3101'; // server started with no key, pointed at the fake Sarvam

test('paste your own key: rejected if invalid, saved and used if valid, never shown, removable', async ({ page, request }) => {
  await page.goto(`${BASE}/settings`);
  await expect(page.getByRole('status')).toContainText('No key set.');

  await page.getByLabel('Paste your Sarvam API key').fill('sk_wrong_key_000000000');
  await page.getByRole('button', { name: 'Check and save' }).click();
  await expect(page.getByRole('alert')).toContainText('Sarvam rejected this key.');
  expect((await (await request.get(`${BASE}/api/health`)).json()).sarvam).toBe(false);

  await page.getByLabel('Paste your Sarvam API key').fill('sk_fake_valid_key_0001');
  await page.getByRole('button', { name: 'Check and save' }).click();
  await expect(page.getByText('Key checked with Sarvam and saved.')).toBeVisible();
  await expect(page.getByLabel('Use a different key')).toBeVisible(); // can always be changed, no restart
  await expect(page.getByRole('status').first()).toContainText('Key set (…0001), pasted here and saved on this server.');
  expect((await (await request.get(`${BASE}/api/health`)).json()).sarvam).toBe(true);
  const settings = await (await request.get(`${BASE}/api/settings`)).text();
  expect(settings).not.toContain('sk_fake_valid_key_0001'); // never sent back

  // the writing page now uses the key: no "key not set" notice
  await page.goto(`${BASE}/write?new`);
  await page.getByRole('button', { name: /Begin/ }).waitFor();
  await expect(page.getByText('Speech key not set.')).toHaveCount(0);

  // only from this computer: a request addressed to another host name is refused
  const remote = await request.post(`${BASE}/api/settings/key`, { headers: { host: 'swarlekh.example.org' }, data: { key: 'sk_fake_valid_key_0001' } });
  expect(remote.status()).toBe(403);
  const cross = await request.delete(`${BASE}/api/settings/key`, { headers: { origin: 'https://evil.example' } });
  expect(cross.status()).toBe(403);

  await page.goto(`${BASE}/settings`);
  await page.getByRole('button', { name: 'Remove key' }).click();
  await expect(page.getByText('Key removed from this server.')).toBeVisible();
  expect((await (await request.get(`${BASE}/api/health`)).json()).sarvam).toBe(false);
});
