import { describe, it, expect } from 'vitest';
import { readTrueFalse, readMcq, fillSentence, answerText, isAnswered, detectKind, blankWords } from '../../shared/objective';
import { parseQuestions } from '../../shared/paper';
import type { Question } from '../../shared/types';

const OPTS = ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Hydrogen'];

describe('true or false', () => {
  it.each([
    ['True.', 'true'], ['False.', 'false'], ['It is true.', 'true'], ['The statement is false.', 'false'],
    ['सही।', 'true'], ['गलत।', 'false'], ['ट्रू।', 'true'], ['यह कथन गलत है।', 'false'],
  ])('%s → %s', (heard, value) => expect(readTrueFalse(heard)).toEqual({ ok: true, value }));

  it('refuses anything that is not plainly one answer', () => {
    expect(readTrueFalse('Not true.')).toEqual({ ok: false, reason: 'extra' });
    expect(readTrueFalse('True or false?')).toEqual({ ok: false, reason: 'both' });
    expect(readTrueFalse('True. No, false.')).toEqual({ ok: false, reason: 'both' });
    expect(readTrueFalse('True because light is faster.')).toEqual({ ok: false, reason: 'extra' });
    expect(readTrueFalse('2।')).toEqual({ ok: false, reason: 'none' }); // Saaras once wrote ट्रू as 2
  });
});

describe('multiple choice', () => {
  it.each([
    ['Option A.', 0, 'letter'], ['Option D.', 3, 'letter'], ['B.', 1, 'letter'], ['C.', 2, 'letter'],
    ['The answer is option C.', 2, 'letter'], ['Option B, Nitrogen.', 1, 'both'], ['Carbon dioxide.', 2, 'words'],
    ['विकल्प ख।', 1, 'letter'], ['विकल्प घ।', 3, 'letter'], ['ऑप्शन बी।', 1, 'letter'], ['उत्तर है विकल्प ख।', 1, 'letter'],
    ['option see', 2, 'letter'], ['Option B, nitrogen gas.', 1, 'both'],
  ])('%s → option %i', (heard, index, via) => expect(readMcq(heard, OPTS)).toEqual({ ok: true, index, via }));

  it("refuses a letter with another option's words (the student's example: option A, then D's answer)", () => {
    expect(readMcq('Option A, Hydrogen.', OPTS)).toEqual({ ok: false, reason: 'conflict', said: 0, matches: 3 });
    expect(readMcq('option b carbon dioxide', OPTS)).toEqual({ ok: false, reason: 'conflict', said: 1, matches: 2 });
  });
  it('refuses two letters, words that are not the option, and mishearings', () => {
    expect(readMcq('Option A or option B.', OPTS)).toMatchObject({ ok: false, reason: 'several' });
    expect(readMcq('Option A. No, option C.', OPTS)).toMatchObject({ ok: false, reason: 'several' });
    expect(readMcq('Option B because plants need it.', OPTS)).toMatchObject({ ok: false, reason: 'extra' });
    expect(readMcq('Of.', OPTS)).toMatchObject({ ok: false, reason: 'none' }); // how one voice's bare "A" came back
    expect(readMcq('Option F.', OPTS)).toMatchObject({ ok: false });
    expect(readMcq('Carbon.', ['Carbon dioxide', 'Carbon monoxide', 'Oxygen', 'Ozone'])).toMatchObject({ ok: false });
  });
  it('options that contain letters still match by words', () => {
    const o = ['Only A', 'Only B', 'Both A and B', 'Neither A nor B'];
    expect(readMcq('Option C.', o)).toEqual({ ok: true, index: 2, via: 'letter' });
    expect(readMcq('Option C, both A and B.', o)).toEqual({ ok: true, index: 2, via: 'both' });
  });
});

describe('fill in the blank', () => {
  const q: Question = { id: 'q', number: 1, text: 'Plants make food by ______ using ______.', marks: 2, kind: 'fill_blank' };
  it('reads blanks aloud and fills them in', () => {
    expect(fillSentence(q)).toBe('Plants make food by blank 1 using blank 2.');
    expect(fillSentence(q, ['photosynthesis'])).toBe('Plants make food by photosynthesis using blank 2.');
    expect(answerText(q, { questionId: 'q', sentences: [], blanks: ['photosynthesis', 'sunlight'] })).toBe('Plants make food by photosynthesis using sunlight.');
    expect(blankWords('Photosynthesis.')).toBe('Photosynthesis');
  });
  it('answered only when a blank has words', () => {
    expect(isAnswered(q, { questionId: 'q', sentences: [], blanks: ['', ''] })).toBe(false);
    expect(isAnswered(q, { questionId: 'q', sentences: [], blanks: ['x'] })).toBe(true);
  });
});

describe('pasting a paper with mixed question types', () => {
  it('detects the type from the text', () => {
    const qs = parseQuestions([
      '1. Describe photosynthesis. (5 marks, 120 words)',
      '2. True or false: Sound travels faster than light. (1 mark)',
      '3. Which gas do plants take in for photosynthesis? (1)',
      'A) Oxygen',
      'B) Nitrogen',
      'C) Carbon dioxide',
      'D) Hydrogen',
      '4. Plants make food by ______. [1]',
      '5. The Sun is a star (T/F)',
    ].join('\n'));
    expect(qs.map((q) => q.kind ?? 'written')).toEqual(['written', 'true_false', 'mcq', 'fill_blank', 'true_false']);
    expect(qs[1]).toMatchObject({ text: 'Sound travels faster than light.', marks: 1 });
    expect(qs[2]).toMatchObject({ text: 'Which gas do plants take in for photosynthesis?', marks: 1, options: OPTS });
    expect(qs[3]).toMatchObject({ number: 4, text: 'Plants make food by ______.' });
    expect(qs[4]).toMatchObject({ text: 'The Sun is a star' });
    expect(detectKind('Define a cell.').kind).toBe('written');
  });
});
