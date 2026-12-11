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
/** A short algebraic term: "x", "5x", "AB", "(1", "x)", "TΔS", "2.5", or a power or angle ("squared", "degrees"). */
function isTerm(tok: string, maths: boolean): boolean {
  const core = tok.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '');
  // a symbol the PDF lost, or a modulus bar ("| a | – | b |"), in a calculation
  if (!core) return maths && /[□|]/.test(tok);
  // "minus" here is a negative number already read ("5 – (–3)")
  if (/^(?:squared|cubed|degrees|sin|cos|tan|cot|sec|cosec|log|ln|exp|minus)$/.test(core)) return true;
  // chemistry: an element with a small letter ("Cl", "Na") or a formula ("CH3", "NH2") is not algebra
  // (in a calculation "Ir" is current times resistance: "V = ε – Ir")
  if ((!maths && /^[A-Z][a-z]$/.test(core)) || (/^(?:[A-Z][a-z]?\d*){2,}$/.test(core) && /\d/.test(core))) return false;
  if ([...core].length > (maths ? 10 : 6)) return false;
  // digits, or a bracketed or operated expression: "5x", "2.5", "√3", "B(A+C)", "P(A□/B)"
  if (/[\d()+*/^²³√π]/.test(core)) return /^[\p{L}\d.\/()+*^²³′'–□√π]+$/u.test(core);
  if (maths && /^[\p{L}\d]+(?:–[\p{L}\d]+)+$/u.test(core)) return true; // "e–y": a power written with a dash
  if (!/^\p{L}+$/u.test(core)) return false;
  const n = [...core].length;
  // one letter, or capitals and Greek letters ("AB", "TΔS"); in a calculation any short letters ("Ir")
  return n === 1 || (n <= 3 && (maths || /^[\p{Lu}\u0370-\u03FF]+$/u.test(core)));
}

function dashes(t: string): string {
  const maths = MATHS.test(t);
  // a short text that is one expression and nothing else ("3x – 11", "A – B", "√3 – 1", a single option): a
  // calculation even with no other sign of one. Prose ("C – C bond", "UK – USA") and lists ("A – 1, B – 2") are not.
  const words = t.trim().split(/\s+/).filter((w) => !/^[–—]$/.test(w));
  // (chemical formulas such as "CH3 – NH2" are bonds, not subtraction)
  const formula = (w: string) => /^(?:[A-Z][a-z]?\d*){2,}$/.test(w.replace(/[^\p{L}\d]/gu, '')) && /\d/.test(w);
  // (numbers alone, "100 – 200", are a class interval or range; "C – 1", "(a) – (iii)" pair items in a match list)
  // ("C – 1", "(a) – (iii)", "(क) – (ii)": a capital or bracketed letter against a number or a bracketed numeral)
  const pair = /^(?:[A-Z]|\([A-Za-z\u0900-\u097F]\)|[\u0900-\u097F])\s*[–—]\s*(?:\d+|\((?:\d+|[ivx]+)\))\.?$/.test(t.trim());
  // a word with a letter (or √, π) must touch the dash: "400 – 700 nm" and "pH 6.5 – 7.5" are ranges, not sums
  const lettered = /[\p{L}√π]\S*\s+[–—]|[–—]\s+\S*[\p{L}√π]/u.test(t);
  // acronyms and element symbols only ("UK – USA", "AC – DC", "C – Cl") are names or bonds, not algebra
  const element = (w: string) => /^[A-Z][a-z]$/.test(w.replace(/[^\p{L}]/gu, ''));
  const onlyNames = words.every((w) => /^\d+$/.test(w) || (/^\p{L}+$/u.test(w) && [...w].length >= 2));
  const alone = !maths && !pair && lettered && !onlyNames && /[–—]/.test(t) && !t.includes(',') && words.length <= 8 && words.every((w) => isTerm(w, true) && !formula(w) && !element(w));
  const calc = maths || alone;
  // program code: "b – = 2" (b -= 2), "p – –" (p--); only in code (a statement ends with ";")
  if (/;/.test(t)) t = t.replace(/\b([A-Za-z_]\w*)\s*[–—]\s*[–—](?![\p{L}\d])/gu, '$1 minus minus').replace(/\b([A-Za-z_]\w*)\s*[–—]\s*=(?!=)/g, '$1 minus equals');
  // "Q1 – Q10": a range of labelled items
  // (a capital label: "a14 – a8 = 24" is terms of a sequence, read as a subtraction below)
  t = t.replace(/\b([A-Z][A-Za-z]{0,2}\.?\s?)(\d+)\s*[–—]\s*\1(\d+)\b/g, '$1$2 to $1$3');
  // between numbers
  t = t.replace(/(\d)\s*[–—]\s*(?=\d)/g, (m, d: string, at: number, all: string) => {
    const before = all.slice(0, at + 1);
    const after = all.slice(at + m.length).replace(/^\d+(?:\.\d+)?/, '');
    const lead = before.replace(/\d+(?:\.\d+)?$/, '');
    // "Q.3 – 2 marks": a question number, then its marks
    if (/\bq\.?\s?$/i.test(lead) && /^\s*marks?\b/i.test(after)) return `${d}, `;
    const next = all.slice(at + m.length);
    const years = /(?:^|\D)\d{4}$/.test(before) && /^\d{4}(?!\d)/.test(next);
    // "2024 – 25", "2019–20": a year and the next year's last two digits (a financial or academic year)
    const shortYear = /(?:^|\D)(?:19|20)\d{2}$/.test(before) && /^\d{2}(?!\d)/.test(next) &&
      Number(next.slice(0, 2)) === (Number(before.slice(-2)) + 1) % 100;
    // "Rs 500 – 600", "₹ 50 – 60": an amount range
    // (not in a calculation: "Calculate the loss: ₹ 1200 – 950" is a subtraction)
    const money = !maths && /(?:\brs\.?|₹|\binr|\$)\s*$/i.test(lead);
    const range = years || shortYear || money || RANGE_AFTER.test(after) || RANGE_BEFORE.test(lead);
    if (range) return /\bbetween\s*$/i.test(lead) ? `${d} and ` : `${d} to `;
    if (maths) return `${d} minus `;
    // otherwise the term rule below decides ("7 – 3x" alone is a calculation; "won 3 – 2" is a pause)
    return /\s[–—]\s/.test(m) ? m : `${d}, `;
  });
  // a dash in front of a number after "=", "(", "{", "[" or a comma, or at the start: a negative number
  t = t.replace(/(^|[=({\[,]\s*)[–—]\s*(?=\d)/g, '$1minus ');
  if (maths) {
    // in a calculation, also before a single letter or a bracket ("r = – j + 3k"), and glued on ("–i – j")
    t = t.replace(/(^|[=({\[,]\s*)[–—]\s*(?=[\p{L}(](?![\p{L}]))/gu, '$1minus ');
    // (only a single letter, a number or a bracket: "–OH group" and "butan –2–ol" are chemistry, not minus)
    t = t.replace(/(^|\s)[–—](?=(?:\d+(?:\.\d+)?|\p{L}|\()(?![\p{L}\d–—]))/gu, '$1minus ');
  }
  // between terms with spaces: a minus sign when both sides look algebraic ("3x – 11", "A squared – B squared",
  // "1/(1 – x)"), also in a single option with no other sign of a calculation; otherwise a pause.
  // The right-hand term is only looked at, so "a – b – c" reads every dash.
  t = t.replace(/(\S+)\s+[–—]\s+(?=(\S+)(.*))/g, (m, a: string, b: string, rest: string, at: number, all: string) => {
    const lead = all.slice(0, at);
    const label = /\b(?:section|part|unit|chapter|set|class|question|q\.?)\s*$/i.test(lead) || /^\s*(?:marks?|words?)\b/i.test(rest);
    return !label && calc && isTerm(a, calc) && isTerm(b, calc) ? `${a} minus ` : `${a}, `;
  });
  t = t.replace(/\s+[–—]\s+/g, ', ');
  return t.replace(/\s*−\s*/g, ' minus ');
}

export function forSpeech(text: string): string {
  // a blank written as underscores ("The capital of India is ____.", "_ _ _") is spoken as "dash", not "underscore
  // underscore …" (fill-in-the-blank questions name their blanks separately, in describe.ts)
  let t = text.replace(/_(?:\s?_)+/g, ' dash ');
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
