// Key terms for dictation clips: distinctive words from the question text (Sarvam allows 50, ≤64 chars each).
const STOP = new Set(['the', 'and', 'what', 'which', 'with', 'from', 'that', 'this', 'their', 'there', 'describe', 'explain', 'name', 'where', 'when', 'about']);
export function questionKeyterms(q: string): string[] {
  const out: string[] = [];
  for (const w of q.split(/[^\p{L}\p{M}\p{N}-]+/u)) {
    const k = w.trim();
    if (k.length >= 5 && !STOP.has(k.toLowerCase()) && !out.some((o) => o.toLowerCase() === k.toLowerCase())) out.push(k.slice(0, 64));
  }
  return out.slice(0, 50);
}
