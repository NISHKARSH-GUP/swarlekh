// Keyboard-only pass: every interactive element on every screen is reachable with Tab and shows a visible focus ring.
import { test, expect } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { settled } from './settle';

const SCREENS = ['/', '/demo?silent', '/write?new', '/supervisor', '/supervisor/paper/new', '/settings', '/nope'];

test.describe('@container', () => {
  for (const path of SCREENS) {
    test(`keyboard-only: ${path}`, async ({ page, browserName }) => {
      // Safari moves through links and buttons with Option+Tab unless "Press Tab to highlight each item" is on
      const TAB = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      // start from the top of the document (a click would move the start point past the first link in Firefox)
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        window.getSelection()?.removeAllRanges();
        window.scrollTo(0, 0);
      });
      const interactive = await page.locator('a[href], button:not([disabled]), input, select, textarea, summary').evaluateAll(
        (els) => els.filter((e) => (e as HTMLElement).checkVisibility()).length,
      );
      const seen = new Set<string>();
      for (let i = 0; i < interactive + 5; i++) {
        await page.keyboard.press(TAB);
        const info = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return { key: `${el.outerHTML.slice(0, 120)}@${Math.round(r.top + scrollY)},${Math.round(r.left)}`, ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 };
        });
        if (!info) continue;
        expect(info.ring, `visible focus ring on ${info.key}`).toBe(true);
        seen.add(info.key);
      }
      expect(seen.size).toBeGreaterThanOrEqual(Math.min(interactive, 1));
      expect(seen.size, 'every interactive element reachable by Tab').toBeGreaterThanOrEqual(interactive);
      await settled(page);
      const axe = await new AxeBuilder({ page }).analyze();
      expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
    });
  }

  test('student view works with the keyboard alone', async ({ page, browserName }) => {
    const TAB = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.goto('/write?new');
    await page.getByRole('button', { name: /Begin/ }).waitFor();
    await page.keyboard.press('Space'); // begin
    await expect(page.getByTestId('caption')).toContainText('Question 1 of 3');
    await page.keyboard.press('Escape'); // stop speech instantly
    await expect(page.getByRole('status')).toContainText('Idle');
    await page.keyboard.press('KeyH'); // spoken help
    await expect(page.getByTestId('caption')).toContainText('Press Space to start or stop listening');
    await page.keyboard.press('Escape');
    // reach the typed command box by Tab only, and shortcuts are off while typing in it
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press(TAB);
      if (await page.evaluate(() => (document.activeElement as HTMLElement)?.tagName === 'SUMMARY')) break;
    }
    // open "Type instead" if it is closed (with no recogniser available it is already open)
    if (!(await page.evaluate(() => (document.activeElement?.parentElement as HTMLDetailsElement | null)?.open))) await page.keyboard.press('Enter');
    await page.keyboard.press(TAB);
    await page.keyboard.type('Cells divide. Xylem carries water.'); // contains X and C: must not trigger shortcuts
    await page.keyboard.press('Enter');
    await expect(page.locator('.sentences li .text')).toHaveText(['Cells divide.', 'Xylem carries water.']);
  });

  test('the arrow keys move between questions, and say so at either end', async ({ page }) => {
    await page.goto('/write?new');
    await page.getByRole('button', { name: /Begin/ }).waitFor();
    await page.keyboard.press('ArrowRight'); // before Begin: nothing happens
    await page.keyboard.press('Space');
    await expect(page.getByTestId('caption')).toContainText('Question 1 of 3');
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('caption')).toHaveText(/There is no question before this one\./);
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('caption')).toContainText('Question 2 of 3');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('caption')).toContainText('Question 3 of 3');
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('caption')).toHaveText(/The question paper ends after this question\./);
    expect(await page.evaluate(() => (window as unknown as { swarlekh: { session: { currentQuestion: number } } }).swarlekh.session.currentQuestion)).toBe(2);
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('caption')).toContainText('Question 2 of 3');
  });

  test('moving with an arrow key from a focused option keeps keyboard focus on the page content', async ({ page }) => {
    await page.goto('/write?paper=sample-mixed&new&mock');
    await page.getByRole('button', { name: /Begin/ }).waitFor();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('caption')).toContainText('Question 1 of 5');
    await page.getByRole('button', { name: /^True/ }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('caption')).toContainText('Question 2 of 5');
    expect(await page.evaluate(() => document.activeElement?.classList.contains('question-card'))).toBe(true);
  });
});
