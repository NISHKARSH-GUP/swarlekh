// Multiple choice by position: "the second one", "option two". Accepted only when nothing else could be meant.
import { describe, it, expect } from 'vitest';
import { readMcq } from '../../shared/objective';

const O = ['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Hydrogen'];

describe('multiple choice by position', () => {
  it.each([
    ['the second one', 1],
    ['Second.', 1],
    ['it is the third one', 2],
    ['the fourth option', 3],
    ['option two', 1],
    ['option three', 2],
    ['option 2', 1],
  ])('%s', (said, i) => expect(readMcq(said, O)).toMatchObject({ ok: true, index: i }));

  it('a negated or doubled position is refused', () => {
    expect(readMcq('not the second one', O)).toMatchObject({ ok: false, reason: 'negated' });
    expect(readMcq('second and third', O).ok).toBe(false);
  });

  it('a position past the last option is refused', () => {
    expect(readMcq('the fifth one', O).ok).toBe(false);
  });

  it('when an option itself contains the word, the position is not guessed', () => {
    expect(readMcq('the first one', ['First law', 'Second law', 'Third law']).ok).toBe(false);
  });

  it('a position with another option\'s words is refused as a conflict', () => {
    expect(readMcq('option two nitrogen', O)).toMatchObject({ ok: false, reason: 'conflict' });
  });
});

// Naming two options by their words was recorded as one ("carbon dioxide and oxygen" → C). Refused now (13 Dec 2026).
describe('two options named by their words', () => {
  it.each(['carbon dioxide and oxygen', 'oxygen and carbon dioxide', 'hydrogen carbon dioxide'])('%s is refused', (said) =>
    expect(readMcq(said, O)).toMatchObject({ ok: false, reason: 'several' }),
  );
  it('one option, with or without extra words, is still accepted', () => {
    expect(readMcq('carbon dioxide', O)).toMatchObject({ ok: true, index: 1 });
    expect(readMcq('it is carbon dioxide', O)).toMatchObject({ ok: true, index: 1 });
    expect(readMcq('carbon dioxide gas', O)).toMatchObject({ ok: true, index: 1 });
    expect(readMcq('option B carbon dioxide', O)).toMatchObject({ ok: true, index: 1 });
  });
  it('options that share words, and an option that itself names two things', () => {
    const G = ['Carbon dioxide', 'Carbon monoxide', 'Sulphur dioxide', 'Oxygen'];
    expect(readMcq('carbon dioxide', G)).toMatchObject({ ok: true, index: 0 });
    expect(readMcq('sulphur dioxide and carbon dioxide', G)).toMatchObject({ ok: false, reason: 'several' });
    const B = ['Oxygen', 'Nitrogen', 'Both oxygen and nitrogen', 'None of these'];
    expect(readMcq('both oxygen and nitrogen', B)).toMatchObject({ ok: true, index: 2 });
    expect(readMcq('oxygen', B)).toMatchObject({ ok: true, index: 0 });
    expect(readMcq('none of these', B)).toMatchObject({ ok: true, index: 3 });
  });
});
