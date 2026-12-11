// Symbols and units spelt out for the voice. Checked by ear on 11 Dec 2026: the rewritten text was spoken by the
// Sarvam voice and transcribed back (DECISIONS #46).
import { describe, expect, it } from 'vitest';
import { forSpeech } from '../../shared/speech-text';
import { describeQuestion } from '../../shared/describe';
import { parseQuestions } from '../../shared/paper';

describe('forSpeech', () => {
  it.each([
    ['Specific heat capacity (cal/g°C): Lead 0.031', 'Specific heat capacity (calories per gram per degree Celsius): Lead 0.031'],
    ['speed of 72 km/h and acceleration 2 m/s^2', 'speed of 72 kilometre per hour and acceleration 2 metre per second squared'],
    ['an angle of 30° at 25 °C', 'an angle of 30 degrees at 25 degrees Celsius'],
    ['thermal capacity 2.5 JK^-1 here', 'thermal capacity 2.5 JK to the power minus 1 here'],
    ['2KClO3 ⎯⎯→ 2KCl + 3O2', '2KClO3 gives 2KCl + 3O2'],
    ['5 Ω and 10 μF', '5 ohms and 10 microfarad'],
    ['V = 𝜀𝜀 – Ir', 'V = epsilon minus Ir'],
    ['ages 20 – 25 years', 'ages 20 to 25 years'],
    ['x ≥ 2, y ≠ 3, 3 × 4 ± 1', 'x is greater than or equal to 2, y is not equal to 3, 3 times 4 plus or minus 1'],
    ['the value of π and Δx', 'the value of pi and delta x'],
    ['a □ b', 'a missing symbol b'],
    // a dash is read by what it means: minus in a calculation, a range, or a pause in prose
    ['Show that 3 – 1 = 2', 'Show that 3 minus 1 = 2'],
    ['Evaluate 5 – 3 × 2.', 'Evaluate 5 minus 3 times 2.'],
    ['Answer in 20 – 25 words.', 'Answer in 20 to 25 words.'],
    ['Between 1990 – 2000 the population grew.', 'Between 1990 and 2000 the population grew.'],
    ['Q1 – Q10 carry 1 mark each.', 'Q1 to Q10 carry 1 mark each.'],
    ['Q.3 – 2 marks', 'Q.3, 2 marks'],
    ['Section B – 10 marks', 'Section B, 10 marks'],
    ['Read the passage – it is short.', 'Read the passage, it is short.'],
    ['The answer – in brief – is yes.', 'The answer, in brief, is yes.'],
    ['temperature drops to −5 °C', 'temperature drops to minus 5 degrees Celsius'],
    ['lim x → ∞ and x → 0', 'lim x tends to infinity and x tends to 0'],
  ])('%s', (input, spoken) => expect(forSpeech(input)).toBe(spoken));

  it('leaves ordinary words and slashes alone', () => {
    expect(forSpeech('Answer true and/or false. Write the name of the gas.')).toBe('Answer true and/or false. Write the name of the gas.');
  });

  it('is used when a question and its options are read aloud, without changing the question', () => {
    const qs = parseQuestions('1. Which is hotter: 30 °C or 300 K? (1 mark)\nA) 30 °C\nB) 300 K');
    expect(describeQuestion(qs, 0)).toContain('Which is hotter: 30 degrees Celsius or 300 K? Option A: 30 degrees Celsius. Option B: 300 K.');
    expect(qs[0].text).toBe('Which is hotter: 30 °C or 300 K?');
  });
});

describe('blanks written as underscores', () => {
  it.each([
    ['The Revolt of 1857 began at ____.', 'The Revolt of 1857 began at dash.'],
    ['Fill in: __ and ___ are rights.', 'Fill in: dash and dash are rights.'],
    ['The ______ Act was passed in 1919.', 'The dash Act was passed in 1919.'],
    ['Spaced _ _ _ blank', 'Spaced dash blank'],
    ['a single_underscore stays', 'a single_underscore stays'],
  ])('%s', (input, out) => expect(forSpeech(input)).toBe(out));
});

