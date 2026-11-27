import type { Page } from '@playwright/test';
/** Wait for one-off entrance animations to finish (looping ones keep running), so checks see the settled page. */
export async function settled(page: Page) {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  );
}

/**
 * Playwright's Firefox build segfaults (signal 11 in the content process) while axe scans the finished demo and
 * the answer sheet; the same pages scan cleanly in Chromium and WebKit, and in Firefox outside the test runner.
 * Those two scans are skipped in Firefox only (DECISIONS #35).
 */
export const axeCrashesHere = (browserName: string) => browserName === 'firefox';
