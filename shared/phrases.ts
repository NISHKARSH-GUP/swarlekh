// Help text, shared so the audio pre-generation script can read it.
export const HELP_SHORT =
  'Press Space to start or stop listening. Hold C and say a command, then let go. ' +
  'X scratches the last piece. The left and right arrow keys go to the previous or next question. ' +
  'Escape stops me talking. Minus and equals make me read slower or faster. ' +
  'You can say: read my answer, read sentence 2, scratch that, delete sentence 2, replace a word with another word, ' +
  'undo, next question, time left, word count, and submit. Say "what can I say" for the full list.';

export const HELP_FULL = [
  'Navigate: next question, previous question, go to question 2, repeat the question.',
  'Review: read my answer, read sentence 2, read the last sentence, read from sentence 2, read that back, spell a word.',
  'Edit: scratch that, delete sentence 2, delete the last sentence, replace one word with another, add words to the end of sentence 2, add after sentence 2, new paragraph, new point, undo, and put it back (redo).',
  'Status: time left, word count, which questions are unanswered.',
  'Voice: faster, slower, normal speed.',
  'Choice between two questions: mark question 6 chooses which one is marked.',
  'Finish: submit, then confirm or cancel.',
  'Replace works in English and Hindi answers. Spell works in English answers only for now.',
];

/** Spoken when help is asked for in Hindi. English commands work in a Hindi session too. */
export const HELP_HI =
  'आप ये बोल सकते हैं: अगला प्रश्न, पिछला प्रश्न, प्रश्न 2 पर जाओ, प्रश्न दोहराओ। ' +
  'मेरा उत्तर पढ़ो, वाक्य 2 पढ़ो, आखिरी वाक्य पढ़ो। ' +
  'मिटा दो, वाक्य 2 हटाओ, एक शब्द की जगह दूसरा शब्द लिखो, वापस करो, फिर से करो। ' +
  'नया अनुच्छेद, नया बिंदु। कितना समय बचा है, कितने शब्द, कौन से सवाल बाकी हैं। तेज़ बोलो, धीरे बोलो। ' +
  'दो प्रश्नों में से एक चुनना हो तो: प्रश्न 6 चुनो। ' +
  'आखिर में जमा करो, फिर हां या नहीं। अंग्रेज़ी कमांड भी चलती हैं।';

/** Timer announcements (spoken exactly like this). */
export const TIMER_PHRASES = ['Half the time is left.', '10 minutes left.', '5 minutes left.', '1 minute left.'];
