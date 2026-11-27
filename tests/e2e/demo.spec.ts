import { test, expect } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { settled, axeCrashesHere } from './settle';

test.describe('@container', () => {
  test('demo runs to the end with no key and no microphone, and catches a recognition error', async ({ page, context, browserName }) => {
    await context.clearPermissions(); // no microphone permission at all
    const said: string[] = [];
    await page.exposeFunction('__caption', (t: string) => said.push(t));
    await page.goto('/demo?silent');
    await page.getByRole('button', { name: 'Play the demo' }).click();
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid=caption]')!;
      new MutationObserver(() => (window as unknown as { __caption: (t: string) => void }).__caption(el.textContent ?? '')).observe(el, { childList: true, characterData: true, subtree: true });
    });
    await expect(page.getByText('Demo finished.')).toBeVisible({ timeout: 45000 });

    const texts = await page.locator('.sentences li .text').allTextContents();
    expect(texts).toEqual([
      'Photosynthesis is how green plants make their own food.',
      'Chlorophyll absorbs light energy from the sun.',
      'The raw materials are carbon dioxide and water.',
    ]);
    // the error was read back, then fixed, then the false start scratched
    expect(said.some((t) => t.includes('from the son.'))).toBe(true);
    expect(said.some((t) => t.startsWith('Replaced "son" with "sun" in sentence 2.'))).toBe(true);
    expect(said.some((t) => t.startsWith('Scratched: I think, no wait.'))).toBe(true);
    expect(said.some((t) => t.startsWith('Submitted.'))).toBe(true);
    // nothing was saved
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
    if (axeCrashesHere(browserName)) return;
    await settled(page);
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  });
});
