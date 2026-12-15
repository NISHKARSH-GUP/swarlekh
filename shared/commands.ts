// Command matcher. Fixed vocabulary, tolerant of mishearings, never guesses on low confidence.
import { readNumber } from './numbers';

export type Intent =
  | { type: 'next_question' }
  | { type: 'prev_question' }
  | { type: 'goto_question'; n: number }
  | { type: 'repeat_question' }
  | { type: 'read_answer' }
  | { type: 'read_sentence'; n: number }
  | { type: 'read_last' }
  | { type: 'read_from'; n: number }
  | { type: 'read_back' }
  | { type: 'spell'; word: string }
  | { type: 'scratch' }
  | { type: 'delete_sentence'; n: number }
  | { type: 'delete_last' }
  /** sentence: the one named in "… in sentence 2" (0 means the last sentence); otherwise the whole answer. */
  | { type: 'replace'; from: string; to: string; sentence?: number }
  | { type: 'add_after'; n: number }
  /** Words added to the end of a sentence. sentence 0 means the last sentence. */
  | { type: 'append'; sentence: number; text: string }
  | { type: 'new_paragraph' }
  | { type: 'new_point' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'time_left' }
  | { type: 'word_count' }
  | { type: 'unanswered' }
  | { type: 'submit' }
  | { type: 'confirm' }
  | { type: 'cancel' }
  | { type: 'help' }
  | { type: 'stop' }
  | { type: 'speech_faster' }
  | { type: 'speech_slower' }
  | { type: 'speech_normal' }
  | { type: 'goto_blank'; n: number }
  /** Internal choice: which alternative is marked. Without n: the current question. */
  | { type: 'choose_question'; n?: number };

export type IntentType = Intent['type'];

export const DESTRUCTIVE: ReadonlySet<IntentType> = new Set(['scratch', 'delete_sentence', 'delete_last', 'replace']);

export type MatchResult =
  | { ok: true; intent: Intent; heard: string; confidence: number }
  | { ok: false; heard: string; reason: 'empty' | 'no_match' | 'low_confidence'; suggestion?: IntentType };

/** Slot markers in templates: {n} number, {w} one word. */
interface Template {
  intent: IntentType;
  pattern: string;
}

const T = (intent: IntentType, ...patterns: string[]): Template[] => patterns.map((pattern) => ({ intent, pattern }));

const NAV_VERBS = ['go to', 'change to', 'switch to', 'move to', 'jump to', 'skip to', 'take me to', 'change', 'switch'];

/**
 * Hindi commands, in the forms Sarvam Saaras (hi-IN) returns them: numbers as digits, "।" at the end, polite
 * verb forms mapped to one form below (SOUNDALIKES). English commands spoken in a Hindi session come back in
 * Devanagari ("नेक्स्ट क्वेश्चन") and are mapped to English words by TRANSLIT, so both work. Probed with
 * Sarvam's Hindi voice on 11 Dec 2026 (DECISIONS #39).
 */
const HI_NAV = ['पर जाओ', 'पे जाओ', 'खोलो', 'दिखाओ', 'पढ़ो'];
const HINDI: Template[] = [
  ...T('next_question', 'अगला प्रश्न', 'अगला सवाल', 'अगला', 'आगे', 'आगे बढ़ो', 'अगले प्रश्न पर जाओ', 'अगले सवाल पर जाओ'),
  ...T('prev_question', 'पिछला प्रश्न', 'पिछला सवाल', 'पिछला', 'पीछे', 'पीछे जाओ', 'पिछले प्रश्न पर जाओ', 'पिछले सवाल पर जाओ'),
  ...T('goto_question', 'प्रश्न {n}', 'सवाल {n}', '{n} प्रश्न', '{n} सवाल', ...HI_NAV.flatMap((v) => [`प्रश्न {n} ${v}`, `सवाल {n} ${v}`, `{n} प्रश्न ${v}`, `{n} सवाल ${v}`])),
  ...T('repeat_question', 'प्रश्न दोहराओ', 'सवाल दोहराओ', 'प्रश्न फिर से पढ़ो', 'सवाल फिर से पढ़ो', 'प्रश्न पढ़ो', 'सवाल पढ़ो', 'दोहराओ', 'प्रश्न क्या है', 'सवाल क्या है', 'विकल्प पढ़ो', 'विकल्प बताओ', 'विकल्प क्या हैं', 'विकल्प दोहराओ'),
  ...T('read_answer', 'मेरा उत्तर पढ़ो', 'उत्तर पढ़ो', 'मेरा जवाब पढ़ो', 'जवाब पढ़ो', 'पूरा उत्तर पढ़ो', 'पूरा जवाब पढ़ो', 'सब पढ़ो'),
  ...T('read_sentence', 'वाक्य {n} पढ़ो', '{n} वाक्य पढ़ो', 'लाइन {n} पढ़ो'),
  ...T('read_last', 'आखिरी वाक्य पढ़ो', 'अंतिम वाक्य पढ़ो', 'पिछला वाक्य पढ़ो'),
  ...T('read_from', 'वाक्य {n} से पढ़ो', '{n} वाक्य से पढ़ो'),
  ...T('read_back', 'वापस पढ़ो', 'दोबारा पढ़ो', 'मैंने क्या कहा', 'जो बोला वो पढ़ो'),
  ...T('scratch', 'मिटाओ', 'मिटा दो', 'हटाओ', 'हटा दो', 'काटो', 'काट दो', 'इसे मिटाओ', 'इसे हटाओ', 'ये मिटाओ', 'ये हटाओ'),
  ...T('delete_sentence', 'वाक्य {n} मिटाओ', 'वाक्य {n} हटाओ', 'वाक्य {n} मिटा दो', 'वाक्य {n} हटा दो', '{n} वाक्य मिटाओ', '{n} वाक्य हटाओ'),
  ...T('delete_last', 'आखिरी वाक्य मिटाओ', 'आखिरी वाक्य हटाओ', 'आखिरी वाक्य मिटा दो', 'आखिरी वाक्य हटा दो', 'अंतिम वाक्य हटाओ', 'अंतिम वाक्य मिटाओ'),
  ...T('add_after', 'वाक्य {n} के बाद जोड़ो', '{n} वाक्य के बाद जोड़ो', 'वाक्य {n} के बाद लिखो'),
  ...T('new_paragraph', 'नया अनुच्छेद', 'नया पैरा', 'नया paragraph', 'अगला अनुच्छेद'),
  ...T('new_point', 'नया बिंदु', 'अगला बिंदु', 'नया point', 'अगला point'),
  ...T('undo', 'पूर्ववत करो', 'पूर्ववत', 'पूर्ववत कर दो', 'वापस करो', 'पहले जैसा करो', 'पहले जैसा कर दो', 'वापस कर दो'),
  ...T('redo', 'फिर से करो', 'दोबारा करो', 'वापस लाओ', 'फिर से कर दो'),
  ...T('time_left', 'कितना समय बचा है', 'कितना समय बचा', 'समय कितना बचा है', 'कितना टाइम बचा है', 'बचा हुआ समय', 'समय', 'समय कितना है', 'कितना समय है', 'समय कितना'),
  ...T('word_count', 'कितने शब्द', 'कितने शब्द हुए', 'कितने शब्द हैं', 'शब्द गिनो', 'शब्द संख्या'),
  ...T('unanswered', 'कौन से प्रश्न बाकी हैं', 'कौन से सवाल बाकी हैं', 'बाकी प्रश्न', 'बाकी सवाल', 'क्या बाकी है'),
  ...T('submit', 'जमा करो', 'जमा कर दो', 'पेपर जमा करो', 'उत्तर जमा करो'),
  ...T('confirm', 'हां', 'हां जी', 'हां पक्का', 'पक्का', 'पुष्टि करो'),
  ...T('cancel', 'नहीं', 'रद्द करो', 'रद्द', 'रहने दो', 'लिखना जारी रखो'),
  ...T('help', 'मदद', 'सहायता', 'मदद करो', 'मैं क्या बोल सकता हूं', 'मैं क्या बोल सकती हूं', 'क्या बोल सकते हैं'),
  ...T('stop', 'रुको', 'रुक जाओ', 'बस', 'चुप', 'बंद करो', 'पढ़ना बंद करो'),
  ...T('speech_faster', 'तेज़ बोलो', 'तेज़ पढ़ो', 'जल्दी बोलो', 'जल्दी पढ़ो', 'और तेज़', 'तेज़'),
  ...T('speech_slower', 'धीरे बोलो', 'धीरे पढ़ो', 'और धीरे', 'धीरे', 'आराम से बोलो', 'आराम से पढ़ो'),
  ...T('choose_question', 'प्रश्न {n} चुनो', 'सवाल {n} चुनो', '{n} प्रश्न चुनो', '{n} सवाल चुनो', 'प्रश्न {n} जांचो', 'यह प्रश्न चुनो', 'यह सवाल चुनो', 'इसे चुनो', 'यही चुनो'),
  ...T('goto_blank', 'रिक्त स्थान {n}', 'खाली जगह {n}', 'रिक्त स्थान {n} भरो', 'खाली जगह {n} भरो', 'ब्लैंक {n}'),
  ...T('speech_normal', 'सामान्य गति', 'सामान्य गति से बोलो', 'सामान्य गति से पढ़ो', 'normal speed', 'नॉर्मल'),
];

/** English command words as Saaras writes them in Devanagari when the clip is sent as Hindi. */
const TRANSLIT: Record<string, string> = {
  'नेक्स्ट': 'next', 'नेक्स': 'next', 'क्वेश्चन': 'question', 'क्वेशचन': 'question', 'क्वेस्चन': 'question', 'क्वेश्चंस': 'question',
  'प्रीवियस': 'previous', 'स्क्रैच': 'scratch', 'दैट': 'that', 'अंडू': 'undo', 'अनडू': 'undo', 'अन्डू': 'undo',
  'रीडू': 'redo', 'रिडू': 'redo', 'रीड': 'read', 'माय': 'my', 'आंसर': 'answer', 'आन्सर': 'answer', 'डिलीट': 'delete',
  'सेंटेंस': 'sentence', 'सेन्टेन्स': 'sentence', 'सेंटेन्स': 'sentence', 'लास्ट': 'last', 'रिपीट': 'repeat', 'सबमिट': 'submit',
  'कन्फर्म': 'confirm', 'कंफर्म': 'confirm', 'कैंसल': 'cancel', 'कैंसिल': 'cancel', 'हेल्प': 'help', 'स्टॉप': 'stop',
  'पैराग्राफ': 'paragraph', 'न्यू': 'new', 'पॉइंट': 'point', 'पॉइन्ट': 'point', 'प्वाइंट': 'point', 'टाइम': 'time', 'लेफ्ट': 'left',
  'वर्ड': 'word', 'वर्ड्स': 'words', 'काउंट': 'count', 'स्पेल': 'spell', 'गो': 'go', 'टू': 'to', 'बैक': 'back',
  'फास्टर': 'faster', 'स्लोअर': 'slower', 'स्पीड': 'speed', 'नॉर्मल': 'normal', 'नंबर': 'number', 'संख्या': 'number',
  'मार्क': 'mark', 'चूज': 'choose', 'चूज़': 'choose', 'सेलेक्ट': 'select', 'सिलेक्ट': 'select', 'दिस': 'this', 'वन': 'one',
};

/** One spelling for Devanagari variants: precomposed or combining nukta, chandrabindu or anusvara. */
export function fold(word: string): string {
  return word.normalize('NFC').replace(/़/g, '').replace(/ँ/g, 'ं');
}

const TEMPLATES: Template[] = [
  // navigation accepts the everyday verbs people use: go, change, switch, move, jump, skip, take me
  ...T('next_question', 'next question', 'next', 'next one', 'move on', 'go forward', ...NAV_VERBS.map((v) => `${v} next question`),
    // natural phrasings heard in the live test (12 Dec 2026): refused before, all non-destructive
    'skip', 'skip this question', 'skip this one', 'skip question', 'move on to next question', 'move on to next one', 'next one please',
    ...NAV_VERBS.map((v) => `${v} next one`), 'go to next'),
  ...T('prev_question', 'previous question', 'previous', 'previous one', 'go back', 'back', ...NAV_VERBS.map((v) => `${v} previous question`)),
  ...T('goto_question', 'go back to question {n}', 'back to question {n}', 'return to question {n}', 'question {n}', 'open question {n}', 'show question {n}', 'show me question {n}', 'bring up question {n}', 'go question {n}', ...NAV_VERBS.map((v) => `${v} question {n}`),
    // second outside test (12 Dec 2026): ordinals, and "read question 3" (going to a question reads it aloud)
    '{o} question', 'open {o} question', ...NAV_VERBS.map((v) => `${v} {o} question`), 'read question {n}',
    'i want to go to question {n}', 'i want question {n}', 'i want to see question {n}'),
  ...T('repeat_question', 'repeat the question', 'repeat question', 'read the question', 'read question', 'what is the question', 'repeat',
    'read the question again', 'repeat the question again', 'what was the question', 'what is the question again', 'which question am i on', 'where am i',
    'repeat that', 'repeat it', 'say that again', 'say it again',
    // the question is read with its options, so these are the same command (13 Dec 2026)
    'read the options', 'read options', 'read all the options', 'read the options again', 'repeat the options', 'what are the options',
    'read the choices', 'what are the choices', 'tell me the options'),
  ...T('read_answer', 'read my answer', 'read the answer', 'read answer', 'read everything', 'read all', 'read it all',
    'what did i write', 'what have i written', 'what have i written so far', 'read my answer back', 'read my answer back to me', 'read me my answer'),
  ...T('read_sentence', 'read sentence {n}', 'read sentence number {n}', 'read line {n}', 'read {o} sentence', 'read {o} line'),
  ...T('read_last', 'read the last sentence', 'read last sentence', 'read the last line'),
  ...T('read_from', 'read from sentence {n}', 'read from {n}', 'read from line {n}'),
  ...T('read_back', 'read that back', 'read back', 'read that', 'read it back', 'what did i say'),
  ...T('spell', 'spell {w}', 'spell the word {w}', 'spell word {w}'),
  ...T('scratch', 'scratch that', 'scratch', 'strike that', 'delete that', 'remove that', 'scrap that', 'erase that', 'erase it', 'delete it', 'remove it'),
  ...T('delete_sentence', 'delete sentence {n}', 'delete sentence number {n}', 'remove sentence {n}', 'delete line {n}', 'delete {o} sentence', 'remove {o} sentence',
    'erase sentence {n}', 'erase line {n}', 'remove line {n}', 'scratch sentence {n}', 'strike sentence {n}', 'erase {o} sentence', 'delete {o} line', 'erase {o} line'),
  ...T('delete_last', 'delete the last sentence', 'delete last sentence', 'remove the last sentence', 'remove last sentence', 'delete the last line', 'delete last line', 'remove the last line', 'remove last line'),
  ...T('add_after', 'add after sentence {n}', 'add after {n}', 'insert after sentence {n}', 'add after line {n}'),
  ...T('new_paragraph', 'new paragraph', 'next paragraph', 'paragraph', 'new line', 'next line'),
  ...T('new_point', 'new point', 'next point', 'new bullet', 'point'),
  ...T('undo', 'undo', 'undo that', 'undo it'),
  ...T('redo', 'redo', 'redo that', 'redo it', 'put it back', 'put that back', 'bring it back'),
  ...T('time_left', 'time left', 'how much time', 'how much time is left', 'how much time left', 'what is the time left', 'time',
    'how much time do i have', 'how much time do i have left', 'how many minutes are left', 'how many minutes left', 'whats the time', 'what is the time', 'time remaining', 'how long do i have'),
  ...T('word_count', 'word count', 'how many words', 'count words', 'words', 'how many words have i written', 'how many words so far'),
  ...T('unanswered', 'which questions are unanswered', 'unanswered questions', 'unanswered', 'which are unanswered', 'what is left',
    'which questions are left', 'what questions are left', 'which questions have i not answered'),
  // submitting always asks for confirm first, so these are safe
  ...T('submit', 'submit', 'submit the paper', 'submit paper', 'submit my answers', 'finish', 'i am done',
    'submit my paper', 'submit my exam', 'submit the exam', 'im finished', 'i am finished', 'im done', 'hand in', 'hand in my paper'),
  ...T('confirm', 'confirm', 'yes confirm', 'yes', 'confirmed', 'yes submit', 'confirm submit', 'yes submit it', 'yes submit the paper', 'yes please submit'),
  ...T('cancel', 'cancel', 'no cancel', 'no', 'go back to writing', 'cancel that', 'never mind', 'dont submit', 'no dont submit', 'not yet', 'keep writing'),
  ...T('help', 'help', 'what can i say', 'commands', 'help me'),
  ...T('stop', 'stop', 'stop reading', 'quiet', 'silence'),
  ...T('speech_faster', 'faster', 'speak faster', 'read faster', 'talk faster', 'go faster', 'speed up', 'faster please', 'more faster', 'a bit faster', 'a little faster', 'speak a bit faster', 'speak a little faster'),
  ...T('speech_slower', 'slower', 'speak slower', 'read slower', 'talk slower', 'go slower', 'slow down', 'speak slowly', 'read slowly', 'a bit slower', 'a little slower', 'speak a bit slower', 'speak a little slower'),
  // internal choice: which of two alternatives is marked ("mark" as in marking, never "mark" a word)
  ...T('choose_question', 'mark question {n}', 'choose question {n}', 'select question {n}', 'pick question {n}', 'i choose question {n}', 'mark question {n} for marking',
    'mark this question', 'choose this question', 'select this question', 'mark this one', 'choose this one', 'i choose this one', 'i choose this question'),
  ...T('goto_blank', 'blank {n}', 'go to blank {n}', 'fill blank {n}', 'change blank {n}', 'answer blank {n}', 'blank number {n}'),
  ...T('speech_normal', 'normal speed', 'reset speed', 'normal pace', 'speak normally', 'read normally', 'normal speed please'),
  ...HINDI,
];

/** Words a recogniser commonly swaps for a command word. Maps heard → canonical. */
const SOUNDALIKES: Record<string, string> = {
  sentense: 'sentence', sentences: 'sentence', sentance: 'sentence', centence: 'sentence', sentenced: 'sentence',
  scratched: 'scratch', scrach: 'scratch', scratches: 'scratch', thats: 'that', dat: 'that',
  red: 'read', reed: 'read', reid: 'read', reads: 'read',
  delete: 'delete', deleted: 'delete', dilate: 'delete', delight: 'delete', deletes: 'delete',
  replays: 'replace', replaced: 'replace', places: 'replace', 'replace': 'replace',
  quest: 'question', questions: 'question', questin: 'question',
  nex: 'next', necks: 'next', text: 'next', nekst: 'next',
  undue: 'undo', andu: 'undo', undoo: 'undo', 'un-do': 'undo',
  redu: 'redo', 'ree-do': 'redo', reado: 'redo', rido: 'redo', reedo: 'redo',
  paragraphs: 'paragraph', 'para': 'paragraph',
  sumit: 'submit', summit: 'submit', submits: 'submit',
  conform: 'confirm', confirmed: 'confirm',
  ad: 'add', and: 'add', at: 'add',
  after: 'after', aftr: 'after', last: 'last', lust: 'last', lost: 'last',
  my: 'my', mai: 'my', ma: 'my',
  hell: 'help', helped: 'help', 'help.': 'help',
  spel: 'spell', spells: 'spell', spill: 'spell', spelled: 'spell', spelt: 'spell',
  // Hindi: polite and plural verb forms map to the familiar form used in the templates (keys are folded)
  'पढिए': 'पढो', 'पढें': 'पढो', 'पढिये': 'पढो', 'पढना': 'पढो', 'करिए': 'करो', 'कीजिए': 'करो', 'करें': 'करो', 'करिये': 'करो',
  'मिटाइए': 'मिटाओ', 'मिटाएं': 'मिटाओ', 'मिटाओं': 'मिटाओ', 'हटाइए': 'हटाओ', 'हटाएं': 'हटाओ', 'जाइए': 'जाओ', 'जाएं': 'जाओ', 'चलो': 'जाओ',
  'दोहराइए': 'दोहराओ', 'दोहराएं': 'दोहराओ', 'दोहराना': 'दोहराओ', 'जोडिए': 'जोडो', 'जोडें': 'जोडो', 'लिखिए': 'लिखो', 'लिखें': 'लिखो', 'चुनिए': 'चुनो', 'चुनें': 'चुनो', 'चुन': 'चुनो',
  'खोलिए': 'खोलो', 'खोलें': 'खोलो', 'दिखाइए': 'दिखाओ', 'रुकिए': 'रुको', 'रुकें': 'रुको', 'लाइए': 'लाओ', 'लाएं': 'लाओ',
  'दीजिए': 'दो', 'दें': 'दो', 'गिनिए': 'गिनो', 'बोलिए': 'बोलो', 'बोलें': 'बोलो',
  'आखरी': 'आखिरी', 'आख़िरी': 'आखिरी', 'अखिरी': 'आखिरी', 'प्रशन': 'प्रश्न', 'परश्न': 'प्रश्न', 'सवालों': 'सवाल', 'उतर': 'उत्तर', 'वाकय': 'वाक्य',
};

/** Words that may surround a command without changing it. */
const FILLER = new Set(['please', 'um', 'uh', 'umm', 'okay', 'ok', 'so', 'now', 'can', 'you', 'could', 'kindly', 'swarlekh', 'hey', 'just', 'the', 'a',
  'कृपया', 'जरा', 'अब', 'प्लीज', 'जी', 'स्वरलेख', 'अच्छा', 'ठीक', 'है']);

export function normalise(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, ' ') // keep combining marks: Devanagari vowel signs are marks
    .split(/\s+/)
    .filter(Boolean)
    .map(fold)
    .map((t) => TRANSLIT[t] ?? t);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  const d = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[n];
}

/** Score a heard word against a template literal: 1 exact, 0.85 sound-alike, 0.7 near spelling, 0 no. */
function wordScore(heard: string, lit: string): number {
  if (heard === lit) return 1;
  if (SOUNDALIKES[heard] === lit) return 0.85;
  if (lit.length >= 5 && levenshtein(heard, lit) <= 1) return 0.7;
  if (lit.length >= 8 && levenshtein(heard, lit) <= 2) return 0.65;
  return 0;
}

const ORDINAL_WORD = /^(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\d+(?:st|nd|rd|th))$/;

interface Attempt {
  intent: Intent;
  score: number;
}

function tryTemplate(tpl: Template, tokens: string[]): Attempt | null {
  const pat = tpl.pattern.split(' ').map(fold);
  let i = 0;
  let total = 0;
  let n: number | undefined;
  let w: string | undefined;
  for (const p of pat) {
    // skip fillers in the heard stream that are not literally in the pattern
    while (i < tokens.length && FILLER.has(tokens[i]) && tokens[i] !== p) i++;
    if (p === '{n}') {
      // allow an optional "number" word before the value
      if (tokens[i] === 'number' || tokens[i] === 'no') i++;
      const num = readNumber(tokens, i);
      if (!num) return null;
      n = num.value;
      i += num.consumed;
      total += num.exact ? 1 : 0.8;
      continue;
    }
    if (p === '{o}') {
      // an ordinal only ("second", "2nd"): a count ("two sentences") must never pick a sentence to delete
      if (!ORDINAL_WORD.test(tokens[i] ?? '')) return null;
      const num = readNumber(tokens, i);
      if (!num) return null;
      n = num.value;
      i += num.consumed;
      total += 1;
      continue;
    }
    if (p === '{w}') {
      if (i >= tokens.length) return null;
      let rest = tokens.slice(i);
      if (rest[0] === 'the' && rest[1] === 'word') rest = rest.slice(2);
      else if (rest[0] === 'word' && rest.length > 1) rest = rest.slice(1);
      if (rest.length === 0) return null;
      w = rest.join(' ');
      i = tokens.length;
      total += 1;
      continue;
    }
    const s = i < tokens.length ? wordScore(tokens[i], p) : 0;
    if (s === 0) return null;
    total += s;
    i++;
  }
  while (i < tokens.length && FILLER.has(tokens[i])) i++;
  if (i !== tokens.length) return null; // unexplained words → not this template
  const score = total / pat.length;
  const intent = { type: tpl.intent, ...(n !== undefined ? { n } : {}), ...(w !== undefined ? { word: w } : {}) } as Intent;
  if ('n' in intent && intent.n !== undefined && (intent.n < 1 || intent.n > 999)) return null;
  return { intent, score };
}

const REPLACE_RE = /^(?:please\s+)?(?:replace|change|replays|replaced)\s+(.+?)\s+(?:with|by|into|width|wit)\s+(.+?)$/i;
/** "change cell to tissue". Not navigation or a blank ("change to question 2", "change blank 2 to …" are other commands). */
const CHANGE_RE = /^(?:please\s+)?change\s+(.+?)\s+to\s+(.+?)$/i;
const CHANGE_NOT_TEXT = /^(?:to|the|question|blank|next|previous|speed)\b/i;
/** "change it to b" names no word in the answer: refused unless marked ("the word it", or quoted). */
const PRONOUN_SOURCE = /^(?:it|this|that|these|those|them|everything|all|this one|that one|my answer|the answer|answer|यह|ये|इसे|इसको|वह|वो|उसे|सब)$/i;
/** "change … to b" or "… to true" is an answer to a choice question, not an edit. */
const CHOICE_TARGET = /^(?:option\s+)?(?:[a-e]|true|false)$/i;
/** Hindi: "X की जगह Y लिखो" (write Y in place of X) and "X को Y से बदलो" (change X to Y). */
const REPLACE_HI = [
  /^(?:कृपया\s+)?(.+?)\s+की\s+जगह\s+(.+?)\s+(?:लिखो|लिख\s+दो|लिखिए|लिखें|करो|कर\s+दो|डालो)$/u,
  /^(?:कृपया\s+)?(.+?)\s+को\s+(.+?)\s+(?:से|में)\s+(?:बदलो|बदल\s+दो|बदलिए|बदलें)$/u,
];

/**
 * "append carbon dioxide at the end of line 1", "add oxygen to sentence 2", "add water at the end of the last
 * sentence", "वाक्य 1 के अंत में ऑक्सीजन जोड़ो". The words are kept as said; the sentence must be named.
 */
const APPEND_VERB = '(?:please\\s+)?(?:append|appends|upend|add)';
const APPEND_RE = [
  new RegExp(`^${APPEND_VERB}[\\s,]+(.+?)\\s+(?:at|to)\\s+(?:the\\s+)?end\\s+of\\s+(?:the\\s+)?(?:line|sentence)\\s+(.+)$`, 'i'),
  new RegExp(`^${APPEND_VERB}[\\s,]+(.+?)\\s+(?:at|to)\\s+(?:the\\s+)?end\\s+of\\s+(?:the\\s+)?(.+?)\\s+(?:line|sentence)$`, 'i'),
  new RegExp(`^${APPEND_VERB}[\\s,]+(.+?)\\s+to\\s+(?:the\\s+)?(?:line|sentence)\\s+(.+)$`, 'i'),
  new RegExp(`^${APPEND_VERB}[\\s,]+(.+?)\\s+to\\s+(?:the\\s+)?(.+?)\\s+(?:line|sentence)$`, 'i'),  // "…at the end of my answer": the last sentence
  new RegExp(`^${APPEND_VERB}[\\s,]+(.+?)\\s+(?:at|to)\\s+(?:the\\s+)?end\\s+of\\s+(?:my|the)\\s+(answer)$`, 'i'),
];
const APPEND_HI = /^(?:कृपया\s+)?(?:वाक्य|लाइन)\s+(.+?)\s+के\s+(?:अंत|आखिर|आख़िर)\s+में\s+(.+?)\s+(?:जोड़ो|जोडो|जोड़\s+दो|जोड\s+दो|लिखो|लिख\s+दो)$/u;

/** Which sentence "1", "number 2", "first", "second", "last" names; null if it is not exactly one. */
function sentenceRef(words: string): number | null {
  const t = normalise(words).filter((w) => w !== 'number' && w !== 'the');
  if (t.length === 1 && (t[0] === 'last' || t[0] === 'answer' || t[0] === 'आखिरी' || t[0] === 'अंतिम')) return 0;
  const num = readNumber(t, 0);
  return num && num.exact && num.consumed === t.length && num.value >= 1 && num.value <= 999 ? num.value : null;
}

function matchAppend(cleaned: string): Intent | null {
  let text: string | undefined;
  let ref: string | undefined;
  for (const re of APPEND_RE) {
    const m = cleaned.match(re);
    if (m) {
      [text, ref] = [m[1], m[2]];
      break;
    }
  }
  const hi = text ? null : cleaned.normalize('NFC').match(APPEND_HI);
  if (hi) [ref, text] = [hi[1], hi[2]];
  if (!text || !ref) return null;
  const sentence = sentenceRef(ref);
  const words = text.replace(/["“”‘’]/g, '').replace(/^(?:the\s+)?words?\s+/i, '').trim();
  if (sentence === null || !words || PRONOUN_SOURCE.test(words)) return null;
  return { type: 'append', sentence, text: words };
}

/** Thresholds. Destructive actions demand more certainty. */
export const MIN_CONFIDENCE = 0.75;
export const MIN_CONFIDENCE_DESTRUCTIVE = 0.85;

export function matchCommand(raw: string): MatchResult {
  const whole = matchOne(raw);
  if (whole.ok) return whole;
  // "Read sentence 2. Read sentence 2." or "Um. Read sentence 2.": accept only if every
  // matched segment agrees and nothing else in the clip looks like a different command.
  const segs = raw.split(/[.?!।]+/).map((s) => s.trim()).filter(Boolean);
  if (segs.length > 1) {
    const hits = segs.map(matchOne).filter((r): r is Extract<MatchResult, { ok: true }> => r.ok);
    const key = (r: Extract<MatchResult, { ok: true }>) => JSON.stringify(r.intent);
    if (hits.length && hits.every((h) => key(h) === key(hits[0]))) {
      const others = segs.filter((s) => !matchOne(s).ok && normalise(s).some((t) => !FILLER.has(t)));
      if (others.length === 0) return { ...hits[0], heard: raw.trim() };
    }
  }
  return whole;
}

function matchOne(raw: string): MatchResult {
  const heard = raw.trim();
  const tokens = normalise(heard);
  if (tokens.length === 0) return { ok: false, heard, reason: 'empty' };

  // replace X with Y: keep the user's words verbatim
  const cleaned = heard.replace(/[.?!।"“”]+$/g, '').replace(/^["“]|["”]$/g, '').trim();
  const ch = cleaned.match(CHANGE_RE);
  const rm = cleaned.match(REPLACE_RE) ?? (ch && !CHANGE_NOT_TEXT.test(ch[1]) ? ch : null) ?? REPLACE_HI.map((re) => cleaned.normalize('NFC').match(re)).find(Boolean) ?? null;
  if (rm) {
    // quotes and a leading "the word" are not part of the text ("replace the word cell with tissue")
    const bare = (x: string) => x.replace(/["“”‘’]/g, '').replace(/^(?:the\s+)?word\s+/i, '').replace(/^'|'$/g, '').trim();
    // "replace water with juice in sentence 1": the ending names the sentence; it is not part of the new words
    const where = (x: string) => {
      const m = x.match(/^(.+?)\s+(?:in|of|on)\s+(?:the\s+)?(?:(?:sentence|line)\s+(.+)|(\S+)\s+(?:sentence|line))$/i);
      const n = m ? sentenceRef(m[2] ?? m[3]) : null;
      return m && n !== null ? { text: m[1], n } : { text: x, n: undefined };
    };
    const w2 = where(rm[2]);
    const w1 = w2.n === undefined ? where(rm[1]) : { text: rm[1], n: undefined };
    const sentence = w2.n ?? w1.n;
    const from = bare(w1.text);
    const to = bare(w2.text);
    const marked = /^(?:the\s+)?word\s+|^["“‘']/i.test(rm[1].trim());
    if (!marked && PRONOUN_SOURCE.test(from)) return { ok: false, heard, reason: 'no_match' };
    if (rm === ch && CHOICE_TARGET.test(to)) return { ok: false, heard, reason: 'no_match' };
    // "replace X with X" can never be intended; the recogniser normalised a misspelling. Do nothing.
    if (from && to && from.toLowerCase() === to.toLowerCase()) return { ok: false, heard, reason: 'low_confidence', suggestion: 'spell' };
    if (from && to) return { ok: true, intent: { type: 'replace', from, to, ...(sentence !== undefined ? { sentence } : {}) }, heard, confidence: 1 };
  }

  const ap = matchAppend(cleaned);
  if (ap) return { ok: true, intent: ap, heard, confidence: 1 };

  let best: Attempt | null = null;
  for (const tpl of TEMPLATES) {
    const a = tryTemplate(tpl, tokens);
    if (a && (!best || a.score > best.score)) best = a;
  }
  if (!best) {
    return { ok: false, heard, reason: 'no_match', suggestion: guessIntent(tokens) };
  }
  // changing which answer is marked is not destructive (nothing is lost) but demands the same certainty
  const need = DESTRUCTIVE.has(best.intent.type) || best.intent.type === 'choose_question' ? MIN_CONFIDENCE_DESTRUCTIVE : MIN_CONFIDENCE;
  if (best.score < need) return { ok: false, heard, reason: 'low_confidence', suggestion: best.intent.type };
  return { ok: true, intent: best.intent, heard, confidence: best.score };
}

/** Which command an unmatched phrase was probably reaching for, from its keywords (for "Did you mean …?"). */
function guessIntent(tokens: string[]): IntentType | undefined {
  const has = (...w: string[]) => w.some((x) => tokens.includes(x));
  if (has('time', 'minutes', 'clock')) return 'time_left';
  if (has('submit', 'finished', 'finish')) return 'submit';
  if (has('cancel')) return 'cancel';
  if (has('question', 'questions') && tokens.some((t, i) => readNumber(tokens, i)?.exact && t !== 'one')) return 'goto_question';
  if (has('unanswered', 'left') && has('question', 'questions')) return 'unanswered';
  if (has('last', 'final') && has('question')) return 'goto_question'; // "last" could mean previous or final: ask for the number
  if (has('skip', 'next')) return 'next_question';
  if (has('previous', 'back') && !has('read')) return 'prev_question';
  if (has('words', 'word')) return 'word_count';
  if (has('again', 'repeat')) return 'repeat_question';
  if (has('answer', 'write', 'wrote', 'written')) return 'read_answer';
  if (has('help', 'commands')) return 'help';
  if (has('faster', 'quicker')) return 'speech_faster';
  if (has('slower', 'slowly')) return 'speech_slower';
  return undefined;
}

/** How to say each suggestible command, for "Did you mean …?" (destructive commands are never suggested). */
export const SAY_COMMAND: Partial<Record<IntentType, string>> = {
  next_question: 'next question', prev_question: 'previous question', goto_question: 'go to question, and its number',
  repeat_question: 'repeat the question', read_answer: 'read my answer', read_sentence: 'read sentence, and its number',
  read_last: 'read the last sentence', time_left: 'time left', word_count: 'word count', unanswered: 'unanswered',
  submit: 'submit', cancel: 'cancel', help: 'what can I say', speech_faster: 'faster', speech_slower: 'slower',
};

/** Key terms sent to the recogniser for command clips (Sarvam allows up to 50). */
/**
 * Key terms sent to the recogniser for command clips (Sarvam allows 50). Order matters: with "undo" listed
 * before "redo", a clear "Redo." came back as "Undo."; with "redo" first both are recognised (tested on the
 * owner's recordings, 28 Nov 2026; DECISIONS #32).
 */
export const COMMAND_KEYTERMS: string[] = [
  'redo', 'undo',
  'scratch that',
  'read sentence',
  'read my answer',
  'read the last sentence',
  'read from sentence',
  'read that back',
  'spell',
  'delete sentence',
  'delete the last sentence',
  'replace',
  'with',
  'add after sentence',
  'new paragraph',
  'new point',
  'next question',
  'put it back',
  'previous question',
  'go to question',
  'repeat the question',
  'time left',
  'word count',
  'unanswered',
  'submit',
  'confirm',
  'cancel',
  'help',
  'what can I say',
  'faster',
  'slower',
  'normal speed',
  'blank',
];

/** Key terms for command clips in a Hindi session (sent with language hi-IN). */
export const COMMAND_KEYTERMS_HI: string[] = [
  'अगला प्रश्न', 'पिछला प्रश्न', 'प्रश्न', 'सवाल', 'वाक्य', 'पढ़ो', 'मेरा उत्तर पढ़ो', 'आखिरी वाक्य', 'दोहराओ',
  'मिटा दो', 'हटाओ', 'की जगह', 'लिखो', 'बदलो', 'वापस करो', 'फिर से करो', 'नया अनुच्छेद', 'नया बिंदु', 'के बाद जोड़ो',
  'कितना समय बचा है', 'कितने शब्द', 'बाकी', 'जमा करो', 'हां', 'नहीं', 'रद्द करो', 'मदद', 'रुको', 'तेज़ बोलो', 'धीरे बोलो',
  'redo', 'undo', 'scratch that', 'read my answer', 'read sentence', 'delete sentence', 'next question', 'previous question', 'submit', 'confirm', 'cancel', 'help',
];
