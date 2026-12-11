// Pre-generate the voice for fixed phrases (help, errors, timer, common replies) with Sarvam, once.
//   npm run audio:pregen      (needs SARVAM_API_KEY in .env)
// Output: web/public/audio/phrases/*.mp3 + manifest.json, committed. The app plays a file only when
// the spoken text matches exactly; anything else falls back to live speech, so drift is harmless.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { sarvamTts, TTS_VOICE_ID } from '../server/src/sarvam';
import { HELP_SHORT, HELP_FULL, HELP_HI, TIMER_PHRASES } from '../shared/phrases';

try {
  process.loadEnvFile?.('.env');
} catch {
  /* optional */
}

const OUT = path.resolve('web/public/audio/phrases');
const SOURCES = ['web/src/engine/engine.ts', 'web/src/engine/boot.ts'];

async function fixedStrings(): Promise<string[]> {
  const found = new Set<string>([HELP_SHORT, HELP_FULL.join(' '), ...TIMER_PHRASES]);
  for (const f of SOURCES) {
    const src = await fs.readFile(f, 'utf8');
    // complete sentences in plain quotes, with no interpolation
    for (const m of src.matchAll(/(['"])([A-Z][^'"`$\n]{4,}[.?])\1/g)) found.add(m[2]);
  }
  return [...found].filter((t) => !t.startsWith('Sentence ') && t.length <= 2500);
}

// the voice is part of the file name, so changing the voice regenerates every phrase
const id = (text: string, lang = 'en-IN') => createHash('sha1').update(`${TTS_VOICE_ID}|${lang}|${text}`).digest('hex').slice(0, 12);

const phrases = await fixedStrings();
await fs.mkdir(OUT, { recursive: true });
const manifest: Record<string, string> = {};
for (const text of phrases) {
  const file = `${id(text)}.mp3`;
  const dest = path.join(OUT, file);
  try {
    await fs.access(dest);
  } catch {
    await fs.writeFile(dest, await sarvamTts(text, 'en-IN', 1));
    process.stdout.write('.');
  }
  manifest[text] = file;
}
// Hindi help, in the Hindi voice; keyed like PrerecordedTts expects for non-English text ("hi-IN|…")
for (const [lang, text] of [['hi-IN', HELP_HI]] as const) {
  const file = `${id(text, lang)}.mp3`;
  const dest = path.join(OUT, file);
  try {
    await fs.access(dest);
  } catch {
    await fs.writeFile(dest, await sarvamTts(text, lang, 1));
    process.stdout.write('.');
  }
  manifest[`${lang}|${text}`] = file;
}
await fs.writeFile(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
// drop files from an earlier voice
const keep = new Set([...Object.values(manifest), 'manifest.json']);
for (const f of await fs.readdir(OUT)) if (!keep.has(f)) await fs.rm(path.join(OUT, f));
console.log(`\n${phrases.length} phrases in ${OUT}`);
