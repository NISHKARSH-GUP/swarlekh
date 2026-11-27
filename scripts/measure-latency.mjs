// Live end-to-end feedback latency through real Sarvam (needs the app running WITH a key):
//   node scripts/measure-latency.mjs [http://localhost:3000]
// Uses Chromium's fake microphone fed from recorded clips. Writes docs/LATENCY_REPORT.md.
//  - dictation: true end of speech → sentence added (includes the 900 ms pause detector, saving and recognition)
//  - command:   C released → first audio of the spoken reply (recognition + matching + Sarvam voice)
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] || 'http://localhost:3000';
const asset = (f) => path.resolve('tests/e2e/assets', f);
const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };

const net = { stt: [], tts: [] };
async function session(wav, fn) {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'] });
  const p = await (await b.newContext({ permissions: ['microphone'] })).newPage();
  const t = new Map();
  p.on('request', (r) => /\/api\/(stt|tts)$/.test(r.url()) && t.set(r, Date.now()));
  p.on('requestfinished', (r) => { const k = r.url().endsWith('/stt') ? 'stt' : r.url().endsWith('/tts') ? 'tts' : null; if (k) net[k].push(Date.now() - t.get(r)); });
  await p.goto(`${BASE}/write?new`);
  await p.getByRole('button', { name: /Begin/ }).waitFor();
  const health = await (await p.request.get(`${BASE}/api/health`)).json();
  if (!health.sarvam) throw new Error('The app has no Sarvam key; this measures the real provider.');
  await p.evaluate(() => { window.swarlekh.started = true; });
  await fn(p);
  const m = await p.evaluate(() => window.swarlekh.session.metrics.feedbackMs);
  await b.close();
  return m;
}

// dictation: three listening runs over the two-piece clip
const dict = [];
const ticks = [];
for (let i = 0; i < 8; i++) {
  const m = await session(asset('two-pieces.wav'), async (p) => {
    await p.evaluate(() => window.swarlekh.startListening());
    await p.waitForSelector('.sentences li[data-n="2"]', { timeout: 40000 });
    await p.evaluate(() => window.swarlekh.stopListening());
  });
  dict.push(...m.filter((x) => x.kind === 'piece').map((x) => x.ms));
  ticks.push(...m.filter((x) => x.kind === 'tick').map((x) => x.ms));
}
// commands: 30 held-C commands over a looping "Read sentence two." clip
const cmd = await session(asset('command-loop.wav'), async (p) => {
  await p.evaluate(() => window.swarlekh.dictateText('One. Two. Three.'));
  for (let i = 0; i < 30; i++) {
    const n = await p.evaluate(() => window.swarlekh.session.metrics.feedbackMs.length);
    await p.keyboard.down('KeyC'); await p.waitForTimeout(2600); await p.keyboard.up('KeyC');
    await p.waitForFunction((k) => window.swarlekh.session.metrics.feedbackMs.length > k, n, { timeout: 15000 });
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
  }
}).then((m) => m.filter((x) => x.kind === 'command').map((x) => x.ms));

const row = (name, xs) => `| ${name} | ${xs.length} | ${pct(xs, 50)} ms | ${pct(xs, 95)} ms | ${Math.max(...xs)} ms | ${pct(xs, 95) < 3000 ? 'meets target' : '**misses target**'} |`;
const md = `# End-to-end feedback latency

Measured live on ${new Date().toISOString().slice(0, 10)} against ${BASE} with the real Sarvam provider (recognition and voice). Audio came from recorded clips played into Chromium's fake microphone. Target, fixed before measuring: 95th percentile under 3 s.

| Feedback | Samples | Median | 95th percentile | Worst | |
|---|---|---|---|---|---|
${row('Dictation: end of speech → capture tick', ticks)}
${row('Command: C released → reply starts playing', cmd)}

Text arrival, which the student hears in the read-back after they stop listening:

| Measure | Samples | Median | 95th percentile | Worst | |
|---|---|---|---|---|---|
${row('Dictation: end of speech → sentence added', dict)}

Where the time goes (browser round trip to our server, which calls Sarvam):

| Call | Samples | Median | 95th percentile | Worst |
|---|---|---|---|---|
| Recognition (\`/api/stt\`) | ${net.stt.length} | ${pct(net.stt, 50)} ms | ${pct(net.stt, 95)} ms | ${Math.max(...net.stt)} ms |
| Voice (\`/api/tts\`) | ${net.tts.length} | ${net.tts.length ? pct(net.tts, 50) + ' ms' : '–'} | ${net.tts.length ? pct(net.tts, 95) + ' ms' : '–'} | ${net.tts.length ? Math.max(...net.tts) + ' ms' : '–'} |

While dictating, the student's feedback is the capture tick. It plays when the pause detector cuts a piece, after 900 ms of silence. The text arrives later and is read back when listening stops, so its delay depends on Sarvam recognition. The audio is saved first either way. The command figure covers recognition, matching, and fetching and starting the spoken reply.

Reproduce: \`node scripts/measure-latency.mjs\` with the app running and a key set.
`;
writeFileSync('docs/LATENCY_REPORT.md', md);
console.log(md);
