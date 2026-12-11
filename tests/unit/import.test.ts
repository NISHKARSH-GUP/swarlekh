// The paper importer, on synthetic papers laid out like CBSE and ICSE papers (no real paper text is copied).
import { describe, expect, it } from 'vitest';
import { importPaper, looksLikeLegacyHindi, readDuration } from '../../shared/import';
import { parseQuestions } from '../../shared/paper';
import { questionWarnings, paperWarnings } from '../../shared/review';
import { describeQuestion } from '../../shared/describe';
import { AI_PROMPT } from '../../shared/ai-prompt';

const footer = (n: number) => [`99/1/1 Page ${n} of 6 P.T.O.`, '[ ]'];

const CBSE = [
  ['Series : XYZ', 'GENERAL SCIENCE', 'Time allowed : 3 hours Maximum Marks : 20', 'Please check that this question paper contains 6 questions.',
    'General Instructions :', '(i) All questions are compulsory.', '(ii) Section A has questions 1 to 3.', ...footer(1)],
  ['SECTION A', 'Questions 1 to 3 are multiple choice questions of 1 mark each.',
    '1. Which planet is closest to the', 'Sun ? 1', '(A) Venus (B) Mercury', '(C) Earth (D) Mars',
    '2. Which of these are metals ? 1', '(i) Iron', '(ii) Sulphur', '(iii) Copper', 'Options :', '(A) (i) and (ii) (B) (i) and (iii)', '(C) (ii) only (D) (iii) only', ...footer(2)],
  ['For Questions number 3 and 4, two statements are given. Select the answer from the codes (A), (B), (C) and (D) below.',
    '(A) Both Assertion (A) and Reason (R) are true and Reason (R) is the', 'correct explanation of Assertion (A).',
    '(B) Both Assertion (A) and Reason (R) are true, but Reason (R) is not the correct explanation of Assertion (A).',
    '(C) Assertion (A) is true, but Reason (R) is false.', '(D) Assertion (A) is false, but Reason (R) is true.',
    '3. Assertion (A) : Ice floats on water.', 'Reason (R) : Ice is less dense than water. 1',
    '4. Assertion (A) : The Moon makes its own light.', 'Reason (R) : The Moon is a star. 1', ...footer(3)],
  ['SECTION B', '5. (a) Explain why the sky looks blue. 3', 'OR', '(b) Explain why sunsets look red. 3', ...footer(4)],
  ['6. Read the passage and answer the questions that follow :', 'A farmer plants two fields of wheat.',
    '(a) Name one fertiliser. 1', '(b) (i) Explain crop rotation. 2', 'OR', '(b) (ii) Explain irrigation. 2', ...footer(5)],
  ['9. Not a question: this number is out of order. 1', ...footer(6)],
];

const ICSE = [
  ['SCIENCE', '(PAPER - 1)', 'Maximum Marks: 40', 'Time allowed: One and a half hours', '1. Answers to this Paper must be written on the paper provided separately.',
    '2. Attempt all questions.', 'This Paper consists of 4 printed pages.', 'T25 999 Turn Over', '© Copyright reserved.'],
  ['SECTION A (10 Marks)', '(Attempt all questions from this Section.)', 'Question 1', 'Choose the correct answers to the questions from the given options. [2]',
    '(Do not copy the questions, write the correct answers only.)', '(i) Which of these is a vector?', '(a) mass', '(b) speed', '(c) velocity', '(d) time',
    '(ii) The unit of force is:', '(a) joule', '(b) newton', '(c) watt', '(d) pascal', 'T25 999 2'],
  ['Question 2', '(i) State Newton’s first law. [2]', '(ii) The figure shows a lever. [3]', '(a) Name the class of lever.', '(b) Give one example.', 'T25 999 3 Turn Over'],
  ['SECTION B (30 Marks)', '(Attempt any two questions from this Section.)', 'Question 3', 'Write a short essay (100 - 150 words) on any one of the following: [10]',
    '(i) A visit to a science museum.', '(ii) Why we should save water.', 'T25 999 4'],
];

describe('importPaper: CBSE layout', () => {
  const r = importPaper(CBSE);
  const qs = parseQuestions(r.text);
  it('reads the details the paper states', () => {
    expect(r.durationMin).toBe(180);
    expect(r.maxMarks).toBe(20);
    expect(r.statedCount).toBe(6);
    expect(r.title).toBe('General Science');
  });
  it('finds the main questions in order and ignores instructions, sections and footers', () => {
    expect(r.mainNumbers).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.text).not.toMatch(/Page \d|P\.T\.O|General Instructions|SECTION/);
  });
  it('splits inline options and reads trailing marks', () => {
    expect(qs[0]).toMatchObject({ number: 1, kind: 'mcq', marks: 1, text: 'Which planet is closest to the Sun ?', options: ['Venus', 'Mercury', 'Earth', 'Mars'] });
  });
  it('keeps (i)–(iii) statements inside a multiple-choice question', () => {
    expect(qs[1].text).toBe('Which of these are metals ? (i) Iron (ii) Sulphur (iii) Copper');
    expect(qs[1].options).toEqual(['(i) and (ii)', '(i) and (iii)', '(ii) only', '(iii) only']);
  });
  it('gives assertion–reason codes printed once to every question they cover, without splitting on "(A)" inside them', () => {
    for (const q of [qs[2], qs[3]]) {
      expect(q.kind).toBe('mcq');
      expect(q.options).toHaveLength(4);
      expect(q.options![0]).toBe('Both Assertion (A) and Reason (R) are true and Reason (R) is the correct explanation of Assertion (A).');
    }
  });
  it('turns OR into a choice between labelled parts', () => {
    const [a, b] = [qs[4], qs[5]];
    expect([a.label, a.marks, b.label, b.marks]).toEqual(['5(a)', 3, '5(b)', 3]);
    expect(a.choiceGroup).toBeTruthy();
    expect(b.choiceGroup).toBe(a.choiceGroup);
  });
  it('puts a passage with its first part and tells repeated part labels apart', () => {
    const six = qs.filter((q) => q.label?.startsWith('6'));
    expect(six.map((q) => q.label)).toEqual(['6(a)', '6(b)(i)', '6(b)(ii)']);
    expect(six[0].text).toMatch(/^Read the passage .* A farmer plants two fields of wheat\. Name one fertiliser\.$/);
    expect(six[1].choiceGroup).toBe(six[2].choiceGroup);
    expect(six[0].choiceGroup).toBeUndefined();
  });
  it('warns when the count differs from what the paper states', () => {
    expect(importPaper(CBSE.slice(0, 3)).warnings.join(' ')).toMatch(/says it has 6 questions/);
  });
});

describe('importPaper: ICSE layout', () => {
  const r = importPaper(ICSE);
  const qs = parseQuestions(r.text);
  it('uses "Question N" headings, not the numbered instructions', () => {
    expect(r.mainNumbers).toEqual([1, 2, 3]);
    expect(r.durationMin).toBe(90);
    expect(r.text).not.toMatch(/Answers to this Paper|Turn Over|Copyright|T25/);
  });
  it('makes each (i), (ii) a question, with (a)–(d) as options and the stem marks shared out', () => {
    expect(qs[0]).toMatchObject({ label: '1(i)', kind: 'mcq', marks: 1, text: 'Which of these is a vector?', options: ['mass', 'speed', 'velocity', 'time'] });
    expect(qs[1]).toMatchObject({ label: '1(ii)', marks: 1, options: ['joule', 'newton', 'watt', 'pascal'] });
  });
  it('keeps short (a)/(b) sub-parts inside their part, and flags the figure', () => {
    expect(qs[3]).toMatchObject({ label: '2(ii)', marks: 3, text: 'The figure shows a lever. (a) Name the class of lever. (b) Give one example.' });
    expect(questionWarnings(qs[3]).join(' ')).toMatch(/figure/);
  });
  it('treats "any one of the following" as a choice worth the full marks, with the word limit on each', () => {
    const [a, b] = [qs[4], qs[5]];
    expect([a.label, a.marks, a.wordLimit, b.label, b.marks, b.wordLimit]).toEqual(['3(i)', 10, 150, '3(ii)', 10, 150]);
    expect(a.choiceGroup).toBe(b.choiceGroup);
  });
});

describe('importPaper: files it should not guess at', () => {
  it('refuses a scanned paper', () => {
    expect(importPaper([[], ['12'], []]).warnings[0]).toMatch(/scanned/);
  });
  it('refuses a paper in a legacy Hindi font', () => {
    const kruti = 'fuEufyf[kr fo"k;ksa esa ls fdlh ,d fo"k; ij yxHkx 250 ’kCnksa esa laf{kIr';
    expect(looksLikeLegacyHindi(kruti)).toBe(true);
    expect(looksLikeLegacyHindi('Write a short composition on any one of the following topics')).toBe(false);
    const r = importPaper([Array.from({ length: 30 }, () => kruti)]);
    expect(r.text).toBe('');
    expect(r.warnings[0]).toMatch(/old font/);
  });
  it('drops Hindi lines from a bilingual paper and says so', () => {
    const r = importPaper([['1. सूर्य क्या है ? 2', '1. What is the Sun ? 2', '2. चंद्रमा', '2. What is the Moon ? 2', 'Some more English text to make the page long enough to count as text.']]);
    expect(parseQuestions(r.text).map((q) => q.text)).toEqual(['What is the Sun ?', 'What is the Moon ? Some more English text to make the page long enough to count as text.']);
    expect(r.warnings.join(' ')).toMatch(/Hindi lines were left out/);
  });
  it('reads durations in words and numbers', () => {
    expect(readDuration(['Time allowed: Two hours'])).toBe(120);
    expect(readDuration(['Time : 3 Hours'])).toBe(180);
    expect(readDuration(['Time allowed: 90 minutes'])).toBe(90);
  });
});

describe('review and the AI prompt', () => {
  it('flags unreadable symbols, short option lists and section headings', () => {
    const [q1, q2, q3] = parseQuestions('1. Solve x □ 2 = 4 (2 marks)\n2. Pick one\nA) yes\nB) no\n3. SECTION B');
    expect(questionWarnings(q1).join(' ')).toMatch(/symbols/);
    expect(questionWarnings(q2).join(' ')).toMatch(/Only 2 options/);
    expect(questionWarnings(q3).join(' ')).toMatch(/section heading/);
  });
  it('counts one question per choice when adding up marks', () => {
    const qs = parseQuestions('1. A (5 marks)\nOR\n2. B (5 marks)\n3. C (5 marks)');
    expect(paperWarnings(qs, 10)).toEqual([]);
    expect(paperWarnings(qs, 15)[0]).toMatch(/add up to 10/);
  });
  it('reads the printed label and the choice aloud', () => {
    const qs = parseQuestions('15(c)(i). Explain one thing. (2 marks)\nOR\n15(c)(ii). Explain another. (2 marks)');
    expect(describeQuestion(qs, 0)).toBe('Question 1 of 2. On the paper, question 15, part c 1. Answer either this or question 2. It carries 2 marks. Explain one thing.');
  });
  it('asks for exactly the format the parser reads', () => {
    const qs = parseQuestions(AI_PROMPT.split('Example of the format:\n')[1]);
    expect(qs.map((q) => q.kind ?? 'written')).toEqual(['mcq', 'true_false', 'fill_blank', 'written', 'written']);
    expect(qs[3]).toMatchObject({ label: '4(a)', marks: 3, wordLimit: 80 });
    expect(qs[4].choiceGroup).toBe(qs[3].choiceGroup);
  });
});

describe('review: figures and the Edit cursor', () => {
  it('flags a figure the student is pointed at, not one described or asked for', async () => {
    const flag = (t: string) => questionWarnings(parseQuestions(`1. ${t}`)[0]).some((w) => /figure/.test(w));
    expect(flag('For a lever, a graph is plotted with load on the Y-axis and effort on the X-axis. What is the slope?')).toBe(false);
    expect(flag('Draw a labelled ray diagram for a convex lens.')).toBe(false);
    expect(flag('Study the graph given below and answer.')).toBe(true);
    expect(flag('The following table shows the data.')).toBe(true);
    expect(flag('In the given figure, name the part.')).toBe(true);
    expect(flag('In the given figure [Figure: a heart with four chambers, the left ventricle marked X], name X.')).toBe(false);
  });
  it('puts the Edit cursor at the end of each question, before its marks', async () => {
    const { questionCarets } = await import('../../shared/paper');
    const b = '\n1. What is a cell? (2 marks)\n  2. Pick\nA) x\nB) y\nOR\n3. Define force | 3 | 60\r\n4. Plain';
    const at = questionCarets(b).map((c) => b.slice(c.caret - 5, c.caret));
    expect(at).toEqual(['cell?', ' Pick', 'force', 'Plain']);
  });
});
