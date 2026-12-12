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
