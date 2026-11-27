import { defineConfig } from '@playwright/test';
import path from 'node:path';

const wav = path.resolve('tests/e2e/assets/two-pieces.wav');
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60000,
  workers: 1, // tests share one scripted fake recogniser
  fullyParallel: false,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:3100',
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'],
    },
    permissions: ['microphone'],
    trace: 'retain-on-failure',
  },
  webServer: process.env.BASE_URL ? undefined : [
    {
      command: 'node tests/e2e/fake-sarvam.mjs',
      port: 3999,
      env: {
        FAKE_STT: JSON.stringify(['Photosynthesis happens in the leaves.', 'It needs sun light.']),
        FAKE_STT_COMMANDS: JSON.stringify(['Read sentence one.']),
      },
      reuseExistingServer: false,
    },
    {
      // a hosted demo: the creator's key is shared and metered (tiny balance and an optional floor, so tests can use it up)
      command: 'rm -rf test-results/data-shared && node dist/server/index.js',
      port: 3102,
      env: {
        PORT: '3102', SARVAM_API_KEY: 'test-key', SARVAM_BASE_URL: 'http://localhost:3999', SARVAM_KEY_IS_SHARED: '1',
        SARVAM_CREDITS_START: '1', SARVAM_CREDITS_FLOOR: '0.9', DATA_DIR: 'test-results/data-shared', // optional floor set, to test it
      },
      reuseExistingServer: false,
    },
    {
      command: 'node dist/server/index.js',
      port: 3101, // no key: fallback drills
      env: { PORT: '3101', SARVAM_API_KEY: '', SARVAM_BASE_URL: 'http://localhost:3999', DATA_DIR: 'test-results/data-nokey' },
      reuseExistingServer: false,
    },
    {
      command: 'node dist/server/index.js',
      port: 3100,
      env: { PORT: '3100', SARVAM_API_KEY: 'test-key', SARVAM_BASE_URL: 'http://localhost:3999', DATA_DIR: 'test-results/data' },
      reuseExistingServer: false,
    },
  ],
});
