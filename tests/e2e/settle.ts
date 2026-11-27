import type { Page } from '@playwright/test';
/** Wait for one-off entrance animations to finish (looping ones keep running), so checks see the settled page. */
export async function settled(page: Page) {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  );
}
