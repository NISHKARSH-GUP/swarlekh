import { describe, it, expect } from 'vitest';
import { speechChunks } from '../../web/src/speech/tts';

describe('speechChunks', () => {
  it('splits by sentence, joins very short ones, keeps every word', () => {
    const t = 'Question 1 of 3. It carries 5 marks, and you should write about 120 words. Describe the process of photosynthesis. Name the raw materials and the products.';
    const c = speechChunks(t);
    expect(c.join(' ')).toBe(t);
    expect(c.length).toBeGreaterThan(1);
    expect(c[0].startsWith('Question 1 of 3. It carries 5 marks')).toBe(true); // "Question 1 of 3." alone is too short
  });
  it('handles the danda and text with no end mark', () => {
    expect(speechChunks('यह क्रिया पत्तियों में होती है। पौधे जड़ों से पानी लेते हैं।')).toEqual(['यह क्रिया पत्तियों में होती है। पौधे जड़ों से पानी लेते हैं।']);
    expect(speechChunks('no end mark here')).toEqual(['no end mark here']);
  });
  it('never splits a number at its decimal point', () => {
    expect(speechChunks('Speed 1.25 times.')).toEqual(['Speed 1.25 times.']);
    const t = 'Take g = 9.8 metre per second squared for the whole of this question. The charge on an electron is 1.6 times 10 to the power minus 19 coulomb.';
    const c = speechChunks(t);
    expect(c.join(' ')).toBe(t);
    expect(c.every((x) => !/\d\.$/.test(x))).toBe(true);
  });
});
