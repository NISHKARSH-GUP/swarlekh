// Scoring for the golden set. Pure: takes the manifest and saved provider responses.
import { matchCommand, DESTRUCTIVE, type Intent } from './commands';
import { cleanText } from './cleanup';

export interface GoldenClip {
  id: string;
  kind: 'command' | 'dictation';
  lang: string;
  say: string;
  expect: Intent | string | null; // null: must not match any command
  placeholder?: boolean;
  notes?: string;
}
export interface GoldenResponse {
  id: string;
  transcript: string;
  ms: number;
  source: 'synthetic' | 'human';
  recordedAt: string;
  raw?: unknown;
}

/** Fixed before measuring. Change only with a reason in docs/DECISIONS.md. */
export const TARGETS = {
  commandMatchRate: 0.9,
  wrongDestructive: 0,
  feedbackP95Ms: 3000,
};

const NUM: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
};
function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/\[pause\]/g, ' ')
    .replace(/[’'`]/g, '')
    .replace(/(\p{L})-(\p{L})/gu, '$1$2') // by-product = byproduct
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => NUM[w] ?? SPELLING[w] ?? w);
}

/** Spelling variants are not recognition errors. */
const SPELLING: Record<string, string> = { kilometres: 'kilometers', kilometre: 'kilometer', metres: 'meters', metre: 'meter', colour: 'color', centre: 'center', fibre: 'fiber', litre: 'liter', litres: 'liters' };

export function wordErrors(ref: string, hyp: string): { errors: number; words: number } {
  const r = words(ref), h = words(hyp);
  const d = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    let p = d[0];
    d[0] = i;
    for (let j = 1; j <= h.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (r[i - 1] === h[j - 1] ? 0 : 1));
      p = t;
    }
  }
  return { errors: d[h.length], words: r.length };
}

export function percentile(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

const same = (a: Intent | null, b: Intent | null) => JSON.stringify(a) === JSON.stringify(b);
/** Word slots (replace, spell) compare case-insensitively: the recogniser decides capitalisation. */
const sameLoose = (a: Intent, b: Intent) => a.type === b.type && JSON.stringify(a).toLowerCase() === JSON.stringify(b).toLowerCase();

export interface CommandRow {
  id: string;
  heard: string;
  expected: string;
  got: string;
  ok: boolean;
  wrongDestructive: boolean;
  replaceToMisheard: boolean;
}

export function scoreGolden(clips: GoldenClip[], responses: GoldenResponse[], extraFeedbackMs: number[] = []) {
  const byId = new Map(responses.map((r) => [r.id, r]));
  const rows: CommandRow[] = [];
  let enErr = 0, enWords = 0, hiErr = 0, hiWords = 0;
  const dictRows: { id: string; lang: string; wer: number; heard: string }[] = [];
  for (const c of clips) {
    const r = byId.get(c.id);
    if (!r) continue;
    if (c.kind === 'command') {
      const m = matchCommand(r.transcript);
      const got = m.ok ? m.intent : null;
      const exp = c.expect as Intent | null;
      const ok = exp === null ? got === null : got !== null && (same(got, exp) || sameLoose(got, exp));
      // A replace that targets the right word but mishears the new word is a dictation error, caught by the
      // immediate read-back; it is reported in its own row, not as a wrong destructive action (DECISIONS #12).
      const replaceToMisheard =
        !ok && got?.type === 'replace' && exp?.type === 'replace' && got.from.toLowerCase() === exp.from.toLowerCase();
      const wrongDestructive = !ok && !replaceToMisheard && got !== null && DESTRUCTIVE.has(got.type);
      rows.push({ id: c.id, heard: r.transcript, expected: exp ? JSON.stringify(exp) : 'no command', got: got ? JSON.stringify(got) : 'no match', ok, wrongDestructive, replaceToMisheard });
    } else {
      const { errors, words: n } = wordErrors(String(c.expect), cleanText(r.transcript));
      if (c.lang === 'hi-IN') (hiErr += errors), (hiWords += n);
      else (enErr += errors), (enWords += n);
      dictRows.push({ id: c.id, lang: c.lang, wer: n ? errors / n : 0, heard: r.transcript });
    }
  }
  const matched = rows.filter((r) => r.ok).length;
  const lat = responses.map((r) => r.ms).concat(extraFeedbackMs);
  const result = {
    commands: rows.length,
    commandMatchRate: rows.length ? matched / rows.length : NaN,
    wrongDestructive: rows.filter((r) => r.wrongDestructive).length,
    werEnglish: enWords ? enErr / enWords : NaN,
    werHindi: hiWords ? hiErr / hiWords : NaN,
    sttMedianMs: percentile(lat, 50),
    sttP95Ms: percentile(lat, 95),
    synthetic: responses.filter((r) => r.source === 'synthetic').length,
    human: responses.filter((r) => r.source === 'human').length,
    rows,
    dictRows,
  };
  const pct = (x: number) => (Number.isNaN(x) ? 'n/a' : `${(x * 100).toFixed(1)}%`);
  const pass = (b: boolean) => (b ? 'meets target' : '**misses target**');
  const md = [
    '# Golden-set report',
    '',
    `Generated from saved provider responses in \`fixtures/responses\` (${result.human} human clips, ${result.synthetic} synthetic stand-ins).`,
    result.synthetic ? '\n> Synthetic clips are macOS `say` voices, used to exercise the harness. They are not evidence of real-world accuracy; the human recordings are.\n' : '',
    '| Measure | Result | Target | |',
    '|---|---|---|---|',
    `| Command match rate | ${pct(result.commandMatchRate)} (${matched}/${rows.length}) | ≥ ${pct(TARGETS.commandMatchRate)} | ${pass(result.commandMatchRate >= TARGETS.commandMatchRate)} |`,
    `| Wrong destructive actions | ${result.wrongDestructive} | ${TARGETS.wrongDestructive} | ${pass(result.wrongDestructive <= TARGETS.wrongDestructive)} |`,
    `| Replace: right target, new word misheard | ${rows.filter((r) => r.replaceToMisheard).length} | (reported; read back at once, undo fixes) | |`,
    `| Dictation WER, English | ${pct(result.werEnglish)} | (reported) | |`,
    `| Dictation WER, Hindi | ${pct(result.werHindi)} | (reported) | |`,
    `| Recognition time, median | ${result.sttMedianMs} ms | | |`,
    `| Recognition time, 95th percentile | ${result.sttP95Ms} ms | < ${TARGETS.feedbackP95Ms} ms end to end | ${pass(result.sttP95Ms < TARGETS.feedbackP95Ms)} |`,
    '',
    'Recognition time is the server round trip to Sarvam. End-to-end feedback adds the pause detector (900 ms of silence for dictation; none for hold-C commands) and the first audio of the spoken reply; the in-app session log records that as `metrics.feedbackMs`.',
    '',
    '## Commands that did not match',
    '',
    rows.filter((r) => !r.ok).length
      ? '| Clip | Heard | Expected | Got |\n|---|---|---|---|\n' + rows.filter((r) => !r.ok).map((r) => `| ${r.id} | ${r.heard} | \`${r.expected}\` | \`${r.got}\` |`).join('\n')
      : 'None.',
    '',
    '## Dictation',
    '',
    '| Clip | WER | Heard |',
    '|---|---|---|',
    ...dictRows.map((d) => `| ${d.id} | ${pct(d.wer)} | ${d.heard} |`),
    '',
  ].join('\n');
  return { ...result, markdown: md };
}
