import type { Paper } from './types';

// Placeholder questions until the real past-paper questions are supplied.
export const SAMPLE_PAPER: Paper = {
  id: 'sample-science',
  title: 'Sample paper: Class 10 Science (practice)',
  language: 'en-IN',
  durationMin: 30,
  extraTimeMin: 10,
  questions: [
    { id: 'q1', number: 1, text: 'Describe the process of photosynthesis. Name the raw materials and the products.', marks: 5, wordLimit: 120 },
    { id: 'q2', number: 2, text: 'What is the function of the mitochondria in a cell?', marks: 3, wordLimit: 60 },
    { id: 'q3', number: 3, text: 'Explain why we see lightning before we hear thunder.', marks: 3, wordLimit: 60 },
  ],
};
