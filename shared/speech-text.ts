// Question text rewritten for the voice only: symbols and compact units spelt out, so that "cal/g°C" is heard as
// "calories per gram per degree Celsius", not "cal by GC". The stored and printed question is not changed, and
// the student's own answers never pass through here.

const UNIT: Record<string, string> = {
  cal: 'calories', kcal: 'kilocalories', J: 'joules', kJ: 'kilojoules', W: 'watts', kW: 'kilowatts', N: 'newtons',
  g: 'gram', kg: 'kilogram', mg: 'milligram', m: 'metre', cm: 'centimetre', mm: 'millimetre', km: 'kilometre',
  s: 'second', sec: 'second', min: 'minute', h: 'hour', hr: 'hour', mol: 'mole', L: 'litre', l: 'litre', ml: 'millilitre', mL: 'millilitre',
  K: 'kelvin', Pa: 'pascal', atm: 'atmosphere', V: 'volt', A: 'ampere', Hz: 'hertz', C: 'coulomb',
};
const unitWord = (u: string) => UNIT[u] ?? u;
const UNIT_RE = Object.keys(UNIT).sort((a, b) => b.length - a.length).join('|');

const MICRO: Record<string, string> = { F: 'farad', m: 'metre', A: 'ampere', s: 'second', g: 'gram', L: 'litre', C: 'coulomb', V: 'volt', W: 'watt' };
type Rewrite = string | ((...m: string[]) => string);
const SYMBOL: [RegExp, Rewrite][] = [
  [/\b([a-zA-Z])\s*[→⟶]\s*(?=[-−]?\d|∞)/gu, '$1 tends to '], // a limit: "x → 0"
  [/\s*(?:⎯+|-{2,}|—+)?\s*[→⟶]\s*/gu, ' gives '],
  [/∞/gu, ' infinity '],
  [/\s*⇌\s*/gu, ' is in equilibrium with '],
  [/\s*±\s*/gu, ' plus or minus '],
  [/\s*×\s*/gu, ' times '],
  [/\s*÷\s*/gu, ' divided by '],
  [/\s*≤\s*/gu, ' is less than or equal to '],
  [/\s*≥\s*/gu, ' is greater than or equal to '],
  [/\s*≠\s*/gu, ' is not equal to '],
  [/\s*≈\s*/gu, ' is approximately '],
  [/√\s*/gu, 'square root of '],
  [/(\d)\s*Ω/gu, '$1 ohms'],
  [/(\d)\s*[μµ]\s*(F|m|A|s|g|L|C|V|W)\b/gu, (_: string, n: string, u: string) => `${n} micro${MICRO[u]}`],
  [/[π𝜋]/gu, ' pi '],
  [/[Δ∆]/gu, ' delta '],
  [/[α𝛼]/gu, ' alpha '],
  [/[β𝛽]/gu, ' beta '],
  [/[γ𝛾]/gu, ' gamma '],
  [/[θ𝜃]/gu, ' theta '],
  [/[λ𝜆]/gu, ' lambda '],
  [/[μ𝜇]/gu, ' mu '],
  [/[ρ𝜌]/gu, ' rho '],
  [/[σ𝜎]/gu, ' sigma '],
  [/[ω𝜔]/gu, ' omega '],
  [/Ω/gu, ' ohm '],
  [/[ε𝜀𝜺]+/gu, ' epsilon '],
  [/\u25A1/gu, ' missing symbol '],
];

/** Words after a number that make "20 – 25" a range ("20 to 25 words"). */
const RANGE_AFTER = new RegExp(
  `^\\s*(?:%|per\\s*cent|words?|marks?|years?|pages?|lines?|minutes?|mins?|hours?|days?|months?|weeks?|questions?|sentences?|times|degrees|°|${UNIT_RE})(?![A-Za-z])`,
);
/** Words before a number that make "20 – 25" a range ("from 20 – 25", "pages 20 – 25", "Q. 20 – 25"). */
const RANGE_BEFORE = /(?:\bfrom|\bbetween|\bages?|\baged|\bclass(?:es)?|\bquestions?|\bq\.?|\bpages?|\bpp?\.|\blines?|\bchapters?|\bunits?|\bsections?)\s*$/i;
/** The text is a calculation: a dash between numbers there is a minus sign. */
const MATHS = /[=×+÷*<>≤≥]|\b(?:evaluate|find|calculate|simplify|solve|compute|subtract|value of|show that|prove that)\b/i;

/**
 * A dash means different things: a range ("20 – 25 words", "1990 – 2000"), a minus sign in a calculation
 * ("5 – 3 × 2", "V = ε – Ir"), or a pause in prose ("Read the passage – it is short"). Each is read as itself;
 * when the text gives no sign either way, it is read as a pause, which never changes the meaning. The true
 * minus sign (−) is always "minus".
 */
function dashes(t: string): string {
  const maths = MATHS.test(t);
  // "Q1 – Q10": a range of labelled items
  t = t.replace(/\b([A-Za-z]{1,3}\.?\s?)(\d+)\s*[–—]\s*\1(\d+)\b/g, '$1$2 to $1$3');
  // between numbers
  t = t.replace(/(\d)\s*[–—]\s*(?=\d)/g, (m, d: string, at: number, all: string) => {
    const before = all.slice(0, at + 1);
    const after = all.slice(at + m.length).replace(/^\d+(?:\.\d+)?/, '');
    const lead = before.replace(/\d+(?:\.\d+)?$/, '');
    // "Q.3 – 2 marks": a question number, then its marks
    if (/\bq\.?\s?$/i.test(lead) && /^\s*marks?\b/i.test(after)) return `${d}, `;
    const years = /(?:^|\D)\d{4}$/.test(before) && /^\d{4}(?!\d)/.test(all.slice(at + m.length));
    const range = years || RANGE_AFTER.test(after) || RANGE_BEFORE.test(lead);
    if (range) return /\bbetween\s*$/i.test(lead) ? `${d} and ` : `${d} to `;
    return maths ? `${d} minus ` : `${d}, `;
  });
  // between terms, with spaces: a minus sign only in a calculation and between short terms; otherwise a pause
  t = t.replace(/(^|\s)(\S{1,7})\s+[–—]\s+(\S{1,3})(?=[\s,.;:)]|$)/g, (m, pre: string, a: string, b: string) =>
    maths && [...a].length <= 3 ? `${pre}${a} minus ${b}` : `${pre}${a}, ${b}`,
  );
  t = t.replace(/\s+[–—]\s+/g, ', ');
  return t.replace(/\s*−\s*/g, ' minus ');
}

export function forSpeech(text: string): string {
  let t = text;
  // a unit over a unit with degrees: "cal/g°C" → "calories per gram per degree Celsius"
  t = t.replace(new RegExp(`\\b(${UNIT_RE})\\s*\\/\\s*(${UNIT_RE})\\s*°\\s*([CF])\\b`, 'g'), (_, a, b, c) => `${unitWord(a)} per ${unitWord(b)} per degree ${c === 'C' ? 'Celsius' : 'Fahrenheit'}`);
  // degrees
  t = t.replace(/\s*°\s*C\b/g, ' degrees Celsius').replace(/\s*°\s*F\b/g, ' degrees Fahrenheit').replace(/\s*°/g, ' degrees');
  // a unit over a unit: "m/s", "km/h", "J/kg" (only known units, so "and/or" is left alone)
  t = t.replace(new RegExp(`(^|[\\s(\\d])(${UNIT_RE})\\s*\\/\\s*(${UNIT_RE})(?![A-Za-z])`, 'g'), (_, pre, a, b) => `${pre}${unitWord(a)} per ${unitWord(b)}`);
  // powers written with a caret: x^2, s^-1
  t = t.replace(/\^\s*2(?!\d)/g, ' squared').replace(/\^\s*3(?!\d)/g, ' cubed').replace(/\^\s*\(?\s*([-−]?\d+)\s*\)?/g, (_, n) => ` to the power ${n.replace('−', 'minus ').replace('-', 'minus ')} `);
  t = dashes(t);
  for (const [re, word] of SYMBOL) t = t.replace(re, word as string);
  return t.replace(/\s+([,.;:?!)])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}
