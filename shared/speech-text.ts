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
  [/\s*(?:⎯+|-{2,}|—+)?\s*[→⟶]\s*/gu, ' gives '],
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
  for (const [re, word] of SYMBOL) t = t.replace(re, word as string);
  // a dash: "20 – 25" is a range; between short terms, as in "ε – Ir", it is a minus sign
  t = t.replace(/(\d)\s*[–—]\s*(\d)/g, '$1 to $2').replace(/(^|\s)(\S{1,7})\s+[–−]\s+(\S{1,3})(?=[\s,.;:)]|$)/g, '$1$2 minus $3');
  return t.replace(/\s+([,.;:?!)])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}
