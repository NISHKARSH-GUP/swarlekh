// Shared test fixture: browsers other than Chromium play page audio through the speakers even when headless,
// so every page is muted before any script runs (media elements and Web Audio).
import { test as base, expect } from '@playwright/test';

export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      const mute = (el: HTMLMediaElement) => {
        el.muted = true;
        el.volume = 0;
      };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        mute(this);
        return play.call(this);
      };
      const Ctx = window.AudioContext;
      if (Ctx) {
        // route Web Audio through a silent gain node
        const connect = AudioNode.prototype.connect as (...a: unknown[]) => unknown;
        AudioNode.prototype.connect = function (this: AudioNode, dest: unknown, ...rest: unknown[]) {
          if (dest instanceof AudioDestinationNode) {
            const ctx = this.context as AudioContext & { __mute?: GainNode };
            if (!ctx.__mute) {
              ctx.__mute = ctx.createGain();
              ctx.__mute.gain.value = 0;
              connect.call(ctx.__mute, dest);
            }
            return connect.call(this, ctx.__mute, ...rest);
          }
          return connect.call(this, dest, ...rest);
        } as typeof AudioNode.prototype.connect;
      }
    });
    await use(page);
  },
});
export { expect };
