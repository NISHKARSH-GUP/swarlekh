// Deterministic cleanup only. Never rephrase, never add words.

/** Collapse immediately repeated words ("the the cat" → "the cat"). Case-insensitive, punctuation-aware. */
export function collapseRepeats(text: string): string {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  const norm = (w: string) => w.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  for (const w of words) {
    const prev = out[out.length - 1];
    if (prev !== undefined && !/[.?!।]$/.test(prev) && norm(prev) !== '' && norm(prev) === norm(w)) {
      // keep the later token if it carries trailing punctuation
      if (/[.?!।,;:]$/.test(w)) out[out.length - 1] = w;
      continue;
    }
    out.push(w);
  }
  return out.join(' ');
}

export function cleanText(raw: string): string {
  return collapseRepeats(raw.replace(/\s+/g, ' ').trim());
}

/**
 * Split into sentences on . ? ! and the danda (।). The terminator stays with its sentence.
 * Text with no terminator is one sentence.
 */
export function splitSentences(text: string): string[] {
  const t = cleanText(text);
  if (!t) return [];
  const parts = t.match(/[^.?!।]+(?:[.?!।]+|$)/g) ?? [t];
  return parts.map((s) => s.trim()).filter((s) => s.length > 0 && /[\p{L}\p{N}]/u.test(s));
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}
