// Rebuild text lines from PDF text items (as PDF.js gives them): group by baseline, order left to right, and put
// a space where there is a visible gap. Shared so the browser and the bulk check use the same logic.
export interface TextItemLike {
  str: string;
  transform: number[]; // [a, b, c, d, x, y]
  width: number;
  height?: number;
}

export function pageLines(items: TextItemLike[]): string[] {
  const rows: { y: number; h: number; parts: { x: number; end: number; s: string }[] }[] = [];
  for (const it of items) {
    if (!it.str) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    const h = Math.abs(it.transform[3]) || it.height || 10;
    // same line if the baselines are within a third of the text height (superscripts stay on their line)
    let row = rows.find((r) => Math.abs(r.y - y) <= Math.max(2, Math.min(r.h, h) * 0.35));
    if (!row) rows.push((row = { y, h, parts: [] }));
    row.parts.push({ x, end: x + it.width, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y); // top of the page first
  return rows
    .map((r) => {
      r.parts.sort((a, b) => a.x - b.x);
      let out = '';
      let lastEnd = -Infinity;
      for (const p of r.parts) {
        const gap = p.x - lastEnd;
        if (out && gap > r.h * 0.15 && !out.endsWith(' ') && !p.s.startsWith(' ')) out += ' ';
        out += p.s;
        lastEnd = Math.max(lastEnd, p.end);
      }
      return out.replace(/\s+/g, ' ').trim();
    })
    .filter(Boolean);
}
