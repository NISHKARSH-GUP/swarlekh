// Record Swarlekh's lines in the scripted demo with the Sarvam voice, once.
//   npm run audio:demo            (needs SARVAM_API_KEY; records only clips not already recorded)
//   npm run audio:demo -- --dry   (lists what would be recorded and how many characters; no API calls)
// The demo runs offline with a fixed clock, so it always says the same sentences. Output: web/public/audio/demo.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { SAMPLE_PAPER } from '../shared/sample-paper';
import { collectDemoSpeech } from '../web/src/demo/demo';
import { speechChunks, chunkLang, clipKey } from '../web/src/speech/tts';

try {
  process.loadEnvFile?.('.env');
} catch {
  /* optional */
}
process.env.HEDGE_MS = '0'; // one request per clip: never pay twice when recording

const dry = process.argv.includes('--dry');
const OUT = path.resolve('web/public/audio/demo');
const phrases: Record<string, string> = JSON.parse(await fs.readFile('web/public/audio/phrases/manifest.json', 'utf8'));

const said = await collectDemoSpeech(SAMPLE_PAPER);
const needed = new Map<string, { text: string; lang: ReturnType<typeof chunkLang> }>();
for (const { text, lang } of said) {
  if (phrases[clipKey(text, lang)]) continue; // already recorded as a whole phrase
  for (const c of speechChunks(text)) {
    const l = chunkLang(c, lang);
    const k = clipKey(c, l);
    if (!phrases[k]) needed.set(k, { text: c, lang: l });
  }
}
const chars = [...needed.values()].reduce((n, c) => n + c.text.length, 0);
console.log(`${said.length} spoken lines in the demo → ${needed.size} clips to record, ${chars} characters`);
if (dry) {
  for (const c of needed.values()) console.log(`  [${c.lang}] ${c.text}`);
  process.exit(0);
}

const { sarvamTts, TTS_VOICE_ID } = await import('../server/src/sarvam');
await fs.mkdir(OUT, { recursive: true });
const manifest: Record<string, string> = {};
let recorded = 0;
for (const [k, c] of needed) {
  const file = `${createHash('sha1').update(`${TTS_VOICE_ID}|${k}`).digest('hex').slice(0, 12)}.mp3`;
  try {
    await fs.access(path.join(OUT, file));
  } catch {
    await fs.writeFile(path.join(OUT, file), await sarvamTts(c.text, c.lang, 1));
    recorded++;
    process.stdout.write('.');
  }
  manifest[k] = file;
}
await fs.writeFile(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
const keep = new Set([...Object.values(manifest), 'manifest.json']);
for (const f of await fs.readdir(OUT)) if (!keep.has(f)) await fs.rm(path.join(OUT, f));
console.log(`\n${recorded} new clips recorded, ${needed.size} in ${OUT}`);
