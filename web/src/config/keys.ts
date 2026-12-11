// All keyboard defaults in one place. Browsers cannot capture the Fn key.
export const KEYS = {
  toggleListening: { code: 'Space', label: 'Space' },
  holdCommand: { code: 'KeyC', label: 'C' },
  scratch: { code: 'KeyX', label: 'X' },
  stopSpeech: { code: 'Escape', label: 'Esc' },
  help: { code: 'KeyH', label: 'H', alt: 'F1' },
  slower: { code: 'Minus', label: '-', alt: 'NumpadSubtract' },
  faster: { code: 'Equal', label: '=', alt: 'NumpadAdd' },
  prevQuestion: { code: 'ArrowLeft', label: '←' },
  nextQuestion: { code: 'ArrowRight', label: '→' },
} as const;

export const VAD_TUNING = {
  redemptionMs: 900, // silence that ends a piece; start here and tune with the golden set
  minSpeechMs: 300,
  preSpeechPadMs: 300,
  maxPieceMs: 25000, // forced cut, below Sarvam's 30 s REST limit
};
