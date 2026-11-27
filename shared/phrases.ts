// Help text, shared so the audio pre-generation script can read it.
export const HELP_SHORT =
  'Press Space to start or stop listening. Hold C and say a command, then let go. ' +
  'X scratches the last piece. Escape stops me talking. ' +
  'You can say: read my answer, read sentence 2, scratch that, delete sentence 2, replace a word with another word, ' +
  'undo, next question, time left, word count, and submit. Say "what can I say" for the full list.';

export const HELP_FULL = [
  'Navigate: next question, previous question, go to question 2, repeat the question.',
  'Review: read my answer, read sentence 2, read the last sentence, read from sentence 2, read that back, spell a word.',
  'Edit: scratch that, delete sentence 2, delete the last sentence, replace one word with another, add after sentence 2, new paragraph, new point, undo, and put it back (redo).',
  'Status: time left, word count, which questions are unanswered.',
  'Finish: submit, then confirm or cancel.',
  'Replace and spell work in English answers only for now.',
];

/** Timer announcements (spoken exactly like this). */
export const TIMER_PHRASES = ['Half the time is left.', '10 minutes left.', '5 minutes left.', '1 minute left.'];
