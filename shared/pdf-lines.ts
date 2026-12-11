// Rebuild text lines from PDF text items (as PDF.js gives them): group by baseline, order left to right, and put
// a space where there is a visible gap. Shared so the browser and the bulk check use the same logic.
//
// Two details matter for question papers:
// - Small raised or lowered text (superscripts and subscripts) joins the word it is printed next to, instead of
//   becoming a line of its own: "°C", "JK^-1", "H2O".
// - A wide gap (table cells, marks printed at the right margin) becomes a tab, so tables can be found later
//   (shared/import.ts). Everything else treats a tab as a space.
export interface TextItemLike {
  str: string;
  transform: number[]; // [a, b, c, d, x, y]
  width: number;
  height?: number;
}

/** A gap wider than this many text heights separates cells. Word gaps, even in justified text, are far smaller. */
export const CELL_GAP = 1.5;

interface Part {
  x: number;
  end: number;
  s: string;
  script?: 'sup' | 'sub';
}
interface Row {
  y: number;
  h: number;
  parts: Part[];
}

const heightOf = (it: TextItemLike) => Math.abs(it.transform[3]) || it.height || 10;

export function pageLines(items: TextItemLike[]): string[] {
  const live = items.filter((it) => it.str && it.str.trim());
  if (!live.length) return [];
  // the body text size: the most common height
  const counts = new Map<number, number>();
  for (const it of live) {
    const h = Math.round(heightOf(it));
    counts.set(h, (counts.get(h) ?? 0) + it.str.length);
  }
  const body = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  const small = (it: TextItemLike) => heightOf(it) < body * 0.8 && it.str.trim().length <= 4;

  const rows: Row[] = [];
  const place = (it: TextItemLike) => {
    const x = it.transform[4];
    const y = it.transform[5];
    const h = heightOf(it);
    // same line if the baselines are within a third of the text height
    let row = rows.find((r) => Math.abs(r.y - y) <= Math.max(2, Math.min(r.h, h) * 0.35));
    if (!row) rows.push((row = { y, h, parts: [] }));
    row.parts.push({ x, end: x + it.width, s: it.str });
  };
  for (const it of live) if (!small(it)) place(it);

  // small text: attach to the row it sits beside, raised (superscript) or lowered (subscript)
  for (const it of live) {
    if (!small(it)) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    const end = x + it.width;
    const host = rows.find((r) => {
      const dy = y - r.y;
      if (dy > r.h * 0.75 || dy < -r.h * 0.5) return false;
      return r.parts.some((p) => Math.abs(p.end - x) <= r.h * 0.5 || Math.abs(end - p.x) <= r.h * 0.5);
    });
    if (!host) {
      place(it);
      continue;
    }
    const dy = y - host.y;
    host.parts.push({ x, end, s: it.str.trim(), script: dy > host.h * 0.1 ? 'sup' : dy < -host.h * 0.1 ? 'sub' : undefined });
  }

  rows.sort((a, b) => b.y - a.y); // top of the page first
  return rows
    .map((r) => {
      r.parts.sort((a, b) => a.x - b.x);
      let out = '';
      let lastEnd = -Infinity;
      for (const p of r.parts) {
        const gap = p.x - lastEnd;
        let s = p.s;
        if (p.script === 'sup') s = /^[o0º∘]$/.test(s) ? '°' : /^[-+−]?\d+$/.test(s) ? `^${s.replace('−', '-')}` : s;
        if (p.script) {
          out = out.replace(/\s+$/, '') + s; // scripts join the word they belong to
        } else {
          if (out && gap > r.h * CELL_GAP) out = out.replace(/\s+$/, '') + '\t';
          else if (out && gap > r.h * 0.15 && !/\s$/.test(out) && !/^\s/.test(s)) out += ' ';
          out += s;
        }
        lastEnd = Math.max(lastEnd, p.end);
      }
      return out
        .replace(/[^\S\t]+/g, ' ')
        .replace(/ ?\t ?/g, '\t')
        .trim();
    })
    .filter(Boolean);
}
