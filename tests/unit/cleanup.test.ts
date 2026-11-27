import { describe, it, expect } from 'vitest';
import { cleanText, splitSentences, wordCount } from '../../shared/cleanup';

describe('cleanup', () => {
  it('collapses immediate repeats without rephrasing', () => {
    expect(cleanText('the the  cell is is the unit')).toBe('the cell is the unit');
    expect(cleanText('It is. Is a cell')).toBe('It is. Is a cell');
  });
  it('splits on . ? ! and danda', () => {
    expect(splitSentences('A cell divides. Why? Because!')).toEqual(['A cell divides.', 'Why?', 'Because!']);
    expect(splitSentences('कोशिका जीवन की इकाई है। यह विभाजित होती है।')).toEqual(['कोशिका जीवन की इकाई है।', 'यह विभाजित होती है।']);
    expect(splitSentences('no terminator here')).toEqual(['no terminator here']);
  });
  it('counts words', () => expect(wordCount('One, two  three.')).toBe(3));
});
