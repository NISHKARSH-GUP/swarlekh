// Deterministic cleanup only. Never rephrase, never add words.

/**
 * Collapse immediately repeated words ("the the cat" → "the cat"). Case-insensitive, punctuation-aware.
 * Repeats that are real language are kept: English "had had", "that that", "very very", and a word said twice
 * in Hindi and other Indian languages ("धीरे धीरे", "बार बार", "अलग अलग"); a third repeat is still removed.
 */
const KEEP_TWICE = new Set(['had', 'that', 'very', 'bye', 'no', 'so', 'really', 'again']);
export function collapseRepeats(text: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  const norm = (w: string) => w.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  let run = 1; // how many times the last word has been said in a row
  for (const w of words) {
    const prev = out[out.length - 1];
    const same = prev !== undefined && !/[.?!।]$/.test(prev) && norm(prev) !== '' && norm(prev) === norm(w);
    if (same) {
      const twiceOk = KEEP_TWICE.has(norm(w)) || /[^\u0000-\u024F]/.test(norm(w));
      if (twiceOk && run === 1) {
        run = 2;
        out.push(w);
        continue;
      }
      run++;
      // keep the later token if it carries trailing punctuation
      if (/[.?!।,;:]$/.test(w)) out[out.length - 1] = w;
      continue;
    }
    run = 1;
    out.push(w);
  }
  return out.join(' ');
}

/** Standalone hesitation sounds only. Real words are never removed. */
const FILLERS = /(^|[\s,])(?:um+|uh+|umm+|uhh+|erm+|hmm+)(?=[\s,.?!]|$)[,]?/gi;

export function dropFillers(text: string): string {
  return text.replace(FILLERS, '$1').replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/\s+/g, ' ').replace(/^,\s*/, '').trim();
}

export function cleanText(raw: string): string {
  return collapseRepeats(dropFillers(raw.replace(/\s+/g, ' ').trim()));
}

/**
 * Split into sentences on . ? ! and the danda (।). The terminator stays with its sentence.
 * Text with no terminator is one sentence.
 */
const DOT = '\u2024'; // stands in for a point that does not end a sentence, while splitting
export function splitSentences(text: string): string[] {
  const t = cleanText(text);
  if (!t) return [];
  // a point that does not end a sentence: a decimal ("2.5", "9.8") or an abbreviation ("e.g.", "Dr.")
  const kept = t
    .replace(/(\d)\.(?=\d)/g, `$1${DOT}`)
    .replace(/\b(?:e\.g|i\.e|a\.m|p\.m|viz|etc(?=\.\s+\p{Ll})|Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|vs|Fig|Eq|No(?=\.\s*\d)|cf)\.(?=\s*[\p{Ll}\d(,]|\s+\p{Lu}\p{Ll})/gu, (m) =>
      m.replace(/\./g, DOT),
    )
    .replace(/\b(e|i)\.(?=(g|e)\.)/gi, `$1${DOT}`);
  const parts = kept.match(/[^.?!।]+(?:[.?!।]+|$)/g) ?? [kept];
  return parts.map((s) => s.trim().replaceAll(DOT, '.')).filter((s) => s.length > 0 && /[\p{L}\p{N}]/u.test(s));
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}
