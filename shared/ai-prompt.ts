// The prompt a supervisor can give an AI assistant (ChatGPT, Claude, Gemini) to turn a question paper into
// Swarlekh's paste format. The assistant only reformats the paper; the answers never go near a language model.
export const AI_PROMPT = `Convert the attached question paper into plain text in exactly this format. Output only the questions, nothing else.

Rules:
1. One question per line. Start each line with the question number as printed, followed by a full stop, for example "4." or "1(iii)." or "15(c)(ii).".
2. Each separately answered part of a question is its own line, numbered like "2(a)." and "2(b).".
3. End each line with the marks in brackets, and the word limit if there is one, for example "(3 marks)" or "(5 marks, 120 words)".
4. Multiple choice: put each option on its own line under the question, as "A) ...", "B) ...", "C) ...", "D) ...". Do not mark the correct answer.
5. True or false questions: start the line with "True or false:".
6. Fill in the blank: write each blank as ______ (six underscores).
7. Internal choice: when the student must answer one of two questions, put a line containing only "OR" between them.
8. A passage or case that several parts refer to: include it at the start of the first part that uses it.
9. Figures, diagrams, graphs and maps: describe them fully in words inside square brackets where they appear, for example "[Figure: a ray of light enters a glass slab at 30 degrees ...]". Tables: write them row by row inside square brackets, naming each value by its column, for example "[Table: Substance: Lead, Iron. Specific heat capacity: Lead 0.031, Iron 0.115.]". A blind student will hear only your words.
10. Write mathematical and chemical expressions in words a screen reader can read aloud, for example "x squared plus 2x", "H2O".
11. Leave out instructions to candidates, section headings, page numbers, headers and footers.
12. Keep the wording of every question exactly as printed. Do not answer, shorten, simplify or reword any question.
13. If the paper is in two languages, keep only the English version.

Example of the format:
1. Which gas do plants take in for photosynthesis? (1 mark)
A) Oxygen
B) Carbon dioxide
C) Nitrogen
D) Hydrogen
2. True or false: Sound travels faster in air than in water. (1 mark)
3. The powerhouse of the cell is the ______. (1 mark)
4(a). Explain how a lever works, with an example. (3 marks, 80 words)
OR
4(b). Explain how a pulley works, with an example. (3 marks, 80 words)`;
