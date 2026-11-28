// Shared test fixture: keep test browsers silent.
// Chromium is muted with --mute-audio and Firefox with media.volume_scale (playwright.config.ts). WebKit has no
// such switch, so there the page's audio is muted from inside. That rerouting of Web Audio must NOT be used in
// Chromium or Firefox: it stopped the voice-activity detector from hearing the fake microphone (DECISIONS #37).
import { test as base, expect } from '@playwright/test';

export const test = base.extend({
  page: async ({ page, browserName }, use) => {
    if (browserName === 'webkit') await page.addInitScript(() => {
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
