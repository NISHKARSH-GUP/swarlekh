import { describe, it, expect } from 'vitest';
import { matchCommand, normalise } from '../../shared/commands';
import { replaceText } from '../../shared/document';
import type { Answer } from '../../shared/types';

const ok = (s: string) => {
  const r = matchCommand(s);
  if (!r.ok) throw new Error(`no match for "${s}": ${r.reason}`);
  return r.intent;
};

describe('Hindi commands', () => {
  // Exact transcripts Sarvam Saaras (hi-IN) returned for Sarvam's Hindi voice saying each command (11 Dec 2026)
  const SAARAS: [string, object][] = [
    ['अगला प्रश्न।', { type: 'next_question' }],
    ['पिछला सवाल।', { type: 'prev_question' }],
    ['प्रश्न 2 पर जाओ।', { type: 'goto_question', n: 2 }],
    ['सवाल नंबर 3।', { type: 'goto_question', n: 3 }],
    ['प्रश्न दोहराओ।', { type: 'repeat_question' }],
    ['मेरा उत्तर पढ़ो।', { type: 'read_answer' }],
    ['वाक्य 2 पढ़ो।', { type: 'read_sentence', n: 2 }],
    ['आखरी वाक्य पढ़ो।', { type: 'read_last' }],
    ['वाक्य 3 से पढ़ो।', { type: 'read_from', n: 3 }],
    ['मिटा दो।', { type: 'scratch' }],
    ['वाक्य 2 हटाओ।', { type: 'delete_sentence', n: 2 }],
    ['आखिरी वाक्य हटाओ।', { type: 'delete_last' }],
    ['पौधा की जगह पौधे लिखो।', { type: 'replace', from: 'पौधा', to: 'पौधे' }],
    ['नया अनुच्छेद।', { type: 'new_paragraph' }],
    ['नया बिंदु।', { type: 'new_point' }],
    ['वापस करो।', { type: 'undo' }],
    ['फिर से करो।', { type: 'redo' }],
    ['कितना समय बचा है?', { type: 'time_left' }],
    ['कितने शब्द हुए?', { type: 'word_count' }],
    ['कौन से सवाल बाकी हैं?', { type: 'unanswered' }],
    ['जमा करो।', { type: 'submit' }],
    ['हाँ।', { type: 'confirm' }],
    ['रद्द करो।', { type: 'cancel' }],
    ['मदद।', { type: 'help' }],
    ['रुको।', { type: 'stop' }],
    ['पढ़ना बंद करो।', { type: 'stop' }],
    ['कृपया अगला प्रश्न।', { type: 'next_question' }],
    ['वाक्य 5 पढ़िए।', { type: 'read_sentence', n: 5 }],
    ['प्रश्न 4 खोलो।', { type: 'goto_question', n: 4 }],
    ['वाक्य 2 के बाद जोड़ो।', { type: 'add_after', n: 2 }],
    ['मैं क्या बोल सकता हूँ?', { type: 'help' }],
    // English commands in a Hindi session come back in Devanagari
    ['नेक्स्ट क्वेश्चन।', { type: 'next_question' }],
    ['स्क्रैच दैट।', { type: 'scratch' }],
    ['अंडू।', { type: 'undo' }],
    ['रीड माय आंसर।', { type: 'read_answer' }],
    ['डिलीट सेंटेंस 2।', { type: 'delete_sentence', n: 2 }],
  ];
  it.each(SAARAS)('%s', (heard, intent) => expect(ok(heard)).toEqual(intent));

  it('polite forms, ordinals and spelling variants', () => {
    expect(ok('दूसरा वाक्य पढ़ो')).toEqual({ type: 'read_sentence', n: 2 });
    expect(ok('तीसरा वाक्य हटाइए')).toEqual({ type: 'delete_sentence', n: 3 });
    expect(ok('प्रश्न तीन पर जाइए')).toEqual({ type: 'goto_question', n: 3 });
    expect(ok('पढ़ें वाक्य 2'.split(' ').reverse().join(' '))).toEqual({ type: 'read_sentence', n: 2 }); // "वाक्य 2 पढ़ें"
    expect(ok('हां')).toEqual({ type: 'confirm' });
    expect(ok('पौधे को पौधों से बदलो')).toEqual({ type: 'replace', from: 'पौधे', to: 'पौधों' });
  });

  it('nukta written either way gives the same tokens', () => {
    // precomposed ढ़ (U+095D) and ढ + combining nukta (U+0922 U+093C)
    expect(normalise('ढ़')).toEqual(normalise('ढ़'));
    expect(ok('वाक्य 2 पढ़ो')).toEqual({ type: 'read_sentence', n: 2 });
  });

  it('keeps Devanagari vowel signs (they are combining marks)', () => {
    expect(normalise('पिछला')).toEqual(['पिछला']);
  });

  it('never acts on ordinary Hindi dictation', () => {
    for (const s of ['पौधे सूर्य के प्रकाश से भोजन बनाते हैं।', 'प्रकाश संश्लेषण पत्तियों में होता है।', 'मुझे नहीं पता']) {
      expect(matchCommand(s).ok).toBe(false);
    }
  });

  it('English commands still behave as before', () => {
    expect(ok('Next question.')).toEqual({ type: 'next_question' });
    expect(ok('Delete sentence 2.')).toEqual({ type: 'delete_sentence', n: 2 });
    expect(ok('Replace leaf with leaves.')).toEqual({ type: 'replace', from: 'leaf', to: 'leaves' });
  });
});

describe('replace in Hindi answers', () => {
  const ans = (...ss: string[]): Answer => ({ questionId: 'q', sentences: ss.map((t, i) => ({ id: `s${i}`, parts: [{ pieceId: null, text: t }] })) });
  it('replaces a whole Hindi word', () => {
    const r = replaceText(ans('पौधा धूप में बढ़ता है।'), 'पौधा', 'पौधे');
    expect(r.changed).toBe(true);
    expect(r.answer.sentences[0].parts[0].text).toBe('पौधे धूप में बढ़ता है।');
  });
  it('does not match part of a word that continues with a vowel sign', () => {
    const r = replaceText(ans('पौधा धूप में बढ़ता है।'), 'पौध', 'बीज');
    expect(r.changed).toBe(false);
  });
});
