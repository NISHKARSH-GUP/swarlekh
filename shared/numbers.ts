// Spoken-number parsing tolerant of common mishearings.

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9,
  tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15,
  sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20,
};
/** Words recognisers produce in place of a number when the slot expects one. */
const HOMOPHONES: Record<string, number> = {
  won: 1, to: 2, too: 2, tu: 2, tree: 3, free: 3, for: 4, fore: 4, foe: 4, fiv: 5,
  sex: 6, sicks: 6, ate: 8, nein: 9, tin: 10, ten: 10,
  // Hindi number words, often returned in Latin script or Devanagari
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
  'एक': 1, 'दो': 2, 'तीन': 3, 'चार': 4, 'पांच': 5, 'पाँच': 5, 'छह': 6, 'सात': 7, 'आठ': 8, 'नौ': 9, 'दस': 10,
  // Hindi ordinals ("दूसरा वाक्य पढ़ो"), folded spelling (no nukta, anusvara for chandrabindu)
  'पहला': 1, 'पहले': 1, 'पहली': 1, 'दूसरा': 2, 'दूसरे': 2, 'दूसरी': 2, 'तीसरा': 3, 'तीसरे': 3, 'तीसरी': 3,
  'चौथा': 4, 'चौथे': 4, 'चौथी': 4, 'पांचवां': 5, 'पांचवें': 5, 'पांचवीं': 5, 'पांचवा': 5, 'छठा': 6, 'छठे': 6, 'सातवां': 7, 'आठवां': 8,
  // "number" sometimes swallowed: "sentence number 2" handled by caller
};

export interface NumberMatch {
  value: number;
  consumed: number; // tokens used
  exact: boolean; // false when we relied on a homophone
}

/** Try to read a number starting at tokens[i]. */
export function readNumber(tokens: string[], i: number): NumberMatch | null {
  const t = tokens[i];
  if (t === undefined) return null;
  const digit = t.match(/^(\d+)(?:st|nd|rd|th)?$/);
  if (digit) return { value: parseInt(digit[1], 10), consumed: 1, exact: true };
  if (/^[०-९]+$/.test(t)) {
    return { value: parseInt([...t].map((c) => String(c.charCodeAt(0) - 0x966)).join(''), 10), consumed: 1, exact: true };
  }
  if (t in TENS) {
    const next = tokens[i + 1];
    const tail = next ? next.replace(/-/g, '') : '';
    if (tail && tail in UNITS && UNITS[tail] > 0 && UNITS[tail] < 10) {
      return { value: TENS[t] + UNITS[tail], consumed: 2, exact: true };
    }
    return { value: TENS[t], consumed: 1, exact: true };
  }
  const hy = t.match(/^([a-z]+)-([a-z]+)$/);
  if (hy && hy[1] in TENS && hy[2] in UNITS) return { value: TENS[hy[1]] + UNITS[hy[2]], consumed: 1, exact: true };
  if (t in UNITS) return { value: UNITS[t], consumed: 1, exact: true };
  if (t in ORDINALS) return { value: ORDINALS[t], consumed: 1, exact: true };
  if (t in HOMOPHONES) return { value: HOMOPHONES[t], consumed: 1, exact: false };
  return null;
}
