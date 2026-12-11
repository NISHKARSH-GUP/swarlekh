// Rebuilding lines and tables from PDF text positions (synthetic items, laid out like a printed paper).
import { describe, expect, it } from 'vitest';
import { pageLines, type TextItemLike } from '../../shared/pdf-lines';
import { rebuildTables, importPaper } from '../../shared/import';
import { parseQuestions } from '../../shared/paper';
import { questionWarnings } from '../../shared/review';

/** A text item at (x, y) with height h; width is about half the height per character. */
const item = (str: string, x: number, y: number, h = 12, w = str.length * h * 0.5): TextItemLike => ({ str, transform: [h, 0, 0, h, x, y], width: w });

describe('pageLines', () => {
  it('joins superscripts and subscripts to their word: degrees, powers, formulae', () => {
    const lines = pageLines([
      item('capacity (cal/g', 100, 600, 12, 80), item('o', 180, 604, 8, 4), item('C)', 184, 600, 12, 12),
      item('thermal capacity 2.5 JK', 100, 570, 12, 130), item('-1', 230, 575, 8, 8),
      item('Water is H', 100, 540, 12, 60), item('2', 160, 536, 8, 4), item('O and carbon dioxide is CO', 164, 540, 12, 150), item('2', 314, 536, 8, 4),
      // body text so that 12 is the common size
      item('This is ordinary body text on the page to set the size.', 100, 500, 12, 300),
    ]);
    expect(lines.slice(0, 3)).toEqual(['capacity (cal/g°C)', 'thermal capacity 2.5 JK^-1', 'Water is H2O and carbon dioxide is CO2']);
  });
  it('marks wide gaps (table cells) with a tab and keeps word gaps as spaces', () => {
    const lines = pageLines([item('Substance', 148, 626, 12, 52), item('Lead', 254, 626, 12, 24), item('Aluminium', 305, 626, 12, 55), item('the', 100, 600, 12, 17), item('highest', 120, 600, 12, 37)]);
    expect(lines).toEqual(['Substance\tLead\tAluminium', 'the highest']);
  });
});

describe('rebuildTables', () => {
  it('reads a table with a heading row by naming each value, and puts a wrapped row label back together', () => {
    // as the physics paper prints it: the row label wraps above and below the row of numbers
    const r = rebuildTables(['Which one heats up most?', 'Substance\tLead\tAluminium\tCopper', 'Specific heat', '0.031\t0.21\t0.095', 'capacity (cal/g°C)', '(a) Lead']);
    expect(r.count).toBe(1);
    expect(r.lines).toEqual([
      'Which one heats up most?',
      '[Table: Substance: Lead, Aluminium, Copper. Specific heat capacity (cal/g°C): Lead 0.031, Aluminium 0.21, Copper 0.095.]',
      '(a) Lead',
    ]);
  });
  it('reads a table without a heading row as printed, row by row', () => {
    const r = rebuildTables(['P\tThigmotropism\tTouch', 'Q\tGeotropism\tWater', 'R\tPhototropism\tLight']);
    expect(r.lines).toEqual(['[Table: Row 1: P, Thigmotropism, Touch. Row 2: Q, Geotropism, Water. Row 3: R, Phototropism, Light.]']);
  });
  it('names columns in a record table', () => {
    const r = rebuildTables(['ID\tName\tCity\tPercentage', '101\tRohan\tDelhi\t76.50', '102\tNeha\tMumbai\t74.00']);
    expect(r.lines[0]).toBe('[Table: ID: Name, City, Percentage. 101: Name Rohan, City Delhi, Percentage 76.50. 102: Name Neha, City Mumbai, Percentage 74.00.]');
  });
  it('marks a table it cannot read cleanly instead of guessing, and the review asks for it to be rewritten', () => {
    const r = rebuildTables(['Liabilities\tAmount\tAssets\tAmount', 'Capital\t( )\tStock\t5,000', 'Creditors\t2,000\tCash']);
    expect(r.count).toBe(0);
    expect(r.unclear).toBe(1);
    expect(r.lines[0]).toMatch(/^\[Unreadable table: Liabilities, Amount/);
    const [q] = parseQuestions(`1. Prepare the balance sheet. ${r.lines[0]} (4 marks)`);
    expect(questionWarnings(q).join(' ')).toMatch(/could not be read reliably/);
  });
  it('marks a two-column table instead of pairing its columns, which may be separate lists to match', () => {
    const r = rebuildTables(['Match the following.', 'Lungs\tPumps blood', 'Heart\tFilters blood', 'Kidney\tExchange gases', '(a) Name one organ.\t[1]']);
    expect(r).toEqual({
      lines: ['Match the following.', '[Unreadable table: Lungs | Pumps blood. Heart | Filters blood. Kidney | Exchange gases]', '(a) Name one organ.\t[1]'],
      count: 0,
      unclear: 1,
    });
  });
  it('does not take two lines with marks, or a pair of options, for a two-column table', () => {
    const keep = ['(i) State Ohm\'s law.\t[2]', '(ii) Define power.\t[2]', '(iii) Define work.\t[2]', '(A) Venus\t(B) Mercury'];
    expect(rebuildTables(keep).lines).toEqual(keep);
  });
  it('leaves question lines, option lines and maths alone', () => {
    const keep = ['(i)\tState the law of floating bodies.\t[2]', '(A) Venus\t(B) Mercury\t(C) Mars\t(D) Earth', '1 \u25A1 x\t1\t1', '2\t0\t1'];
    expect(rebuildTables(keep)).toEqual({ lines: keep, count: 0, unclear: 0 });
  });
  it('is reported by the importer, and a rebuilt table counts as described', () => {
    const r = importPaper([['1. Which metal heats up most? Study the table given below. 1', 'Metal\tLead\tIron\tCopper', 'Specific heat\t0.031\t0.115\t0.095', '(A) Lead (B) Iron', '(C) Copper (D) None', '2. Name one metal that is a liquid. 1', 'More text so the page has enough characters in it to count as a text page.']]);
    expect(r.warnings.join(' ')).toMatch(/1 table was rebuilt as text/);
    const [q] = parseQuestions(r.text);
    expect(q.text).toContain('[Table: Metal: Lead, Iron, Copper. Specific heat: Lead 0.031, Iron 0.115, Copper 0.095.]');
    expect(q.options).toHaveLength(4);
    expect(questionWarnings(q).some((w) => /figure/.test(w))).toBe(false);
  });
});
