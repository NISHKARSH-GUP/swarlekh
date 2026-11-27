// Hero illustration: shows the mechanism, not decoration. Speech cut at pauses → numbered sentences →
import type React from 'react';
// a misheard word corrected by a spoken command. Real text in the site's fonts; drawn with HTML/CSS and SVG.

// Bar heights for three spoken pieces (deterministic, so the drawing never changes between loads).
const PIECES = [
  [6, 10, 16, 12, 20, 14, 9, 18, 24, 15, 11, 19, 13, 8],
  [8, 14, 22, 17, 12, 21, 26, 16, 10, 18, 13],
  [7, 12, 18, 23, 15, 11, 20, 14, 9, 16, 12, 6],
];

function Waveform() {
  const bar = 4, gap = 3, pause = 26, h = 40;
  let x = 0;
  const rects: React.ReactElement[] = [];
  const ticks: number[] = [];
  PIECES.forEach((p, i) => {
    p.forEach((v, j) => {
      // --d: entrance delay; --t: speaking cycle length, varied per bar so the motion never looks mechanical
      const style = { '--d': `${(i * 14 + j) * 35}ms`, '--t': `${520 + ((j * 137 + i * 61) % 7) * 90}ms` } as React.CSSProperties;
      rects.push(<rect key={`${i}-${j}`} x={x} y={(h - v) / 2} width={bar} height={v} rx={2} className={`wf-bar wf-p${i}`} style={style} />);
      x += bar + gap;
    });
    if (i < PIECES.length - 1) {
      ticks.push(x + pause / 2 - gap / 2);
      x += pause;
    }
  });
  return (
    // equal space above and below the bars, so the bars' midline is the drawing's midline (lines up with the pill)
    <svg className="wf" viewBox={`0 -18 ${x} ${h + 36}`} aria-hidden="true">
      {rects}
      {ticks.map((t, i) => (
        <g key={i} className="wf-cut">
          <line x1={t} x2={t} y1={2} y2={h - 2} />
          <text x={t} y={h + 15} textAnchor="middle">pause</text>
        </g>
      ))}
    </svg>
  );
}

export function HeroFigure() {
  return (
    <figure
      className="hero-fig"
      role="img"
      aria-label="Illustration: speech is cut into pieces at each pause and written as numbered sentences. In sentence 2, recognition wrote “son”; the student holds C, says “Replace son with sun”, and the sentence is corrected."
    >
      <div className="hf-listen" aria-hidden="true">
        <span className="hf-pill"><span className="hf-dot" /> Listening</span>
        <Waveform />
      </div>

      <div className="hf-sheet" aria-hidden="true">
        <p className="hf-q">Question 1 · 5 marks</p>
        <ol>
          <li><span className="hf-n">1</span><span>Photosynthesis is how green plants make their own food.</span></li>
          <li className="hf-fixed">
            <span className="hf-n">2</span>
            <span>Chlorophyll absorbs light energy from the <del>son</del><ins>sun</ins>.</span>
          </li>
          <li><span className="hf-n">3</span><span>The raw materials are carbon dioxide and water.</span></li>
        </ol>
      </div>

      <div className="hf-cmd" aria-hidden="true">
        <kbd className="keycap">C</kbd>
        <span className="hf-said">“Replace son with sun.”</span>
        <span className="hf-ok">✓ Replaced in sentence 2</span>
      </div>
    </figure>
  );
}
