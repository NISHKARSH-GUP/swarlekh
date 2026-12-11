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

/** A short practice paper with every question type (true or false, multiple choice, fill in the blank, written). */
export const SAMPLE_MIXED_PAPER: Paper = {
  id: 'sample-mixed',
  title: 'Sample paper: Class 10 Science, mixed question types (practice)',
  language: 'en-IN',
  durationMin: 15,
  extraTimeMin: 5,
  questions: [
    { id: 'q1', number: 1, kind: 'true_false', text: 'Light travels faster than sound.', marks: 1 },
    { id: 'q2', number: 2, kind: 'mcq', text: 'Which gas do plants take in for photosynthesis?', marks: 1, options: ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Hydrogen'] },
    { id: 'q3', number: 3, kind: 'fill_blank', text: 'The green pigment in leaves that absorbs light is called ______.', marks: 1 },
    { id: 'q4', number: 4, kind: 'mcq', text: 'Which organ pumps blood through the human body?', marks: 1, options: ['Lungs', 'Heart', 'Liver', 'Kidney'] },
    { id: 'q5', number: 5, text: 'Explain why we see lightning before we hear thunder.', marks: 3, wordLimit: 60 },
  ],
};
