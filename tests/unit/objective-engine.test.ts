// Objective questions through the engine: reading, answering by voice or buttons, refusals, review and undo.
import { describe, it, expect } from 'vitest';
import { Engine } from '../../web/src/engine/engine';
import { MockStt } from '../../web/src/speech/stt';
import { SilentTts } from '../../web/src/speech/tts';
import { ServerSync } from '../../web/src/engine/persist';
import { SAMPLE_MIXED_PAPER } from '../../shared/sample-paper';
import { verifyAudit } from '../../shared/audit';

function make(paper = SAMPLE_MIXED_PAPER) {
  return new Engine({
    paper,
    session: { id: 'obj', paperId: paper.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false },
    stt: new MockStt(), tts: new SilentTts(0), capture: null, sync: new ServerSync(false), ephemeral: true,
  });
}
const said = (e: Engine) => e.captions.at(-1)!.text;
const go = async (e: Engine, n: number) => e.runCommandText(`go to question ${n}`);

describe('objective questions in the engine', () => {
  it('reads each type in its own way', () => {
    const e = make();
    expect(e.describeQuestion(0)).toBe('Question 1 of 5. True or false. It carries 1 mark. Light travels faster than sound. Press Space and say true or false.');
    expect(e.describeQuestion(1)).toBe('Question 2 of 5. Multiple choice. It carries 1 mark. Which gas do plants take in for photosynthesis? Option A: Oxygen. Option B: Nitrogen. Option C: Carbon dioxide. Option D: Hydrogen. Press Space and say the option, for example option A.');
    expect(e.describeQuestion(2)).toBe('Question 3 of 5. Fill in the blank. It carries 1 mark. The green pigment in leaves that absorbs light is called blank. Press Space and say the word.');
    expect(e.describeQuestion(4)).toMatch(/^Question 5 of 5\. It carries 3 marks, and you should write about 60 words\./);
  });

  it('true or false: records one clear answer, refuses anything else, and can change', async () => {
    const e = make();
    await e.dictateText('Not true.');
    expect(said(e)).toBe('I heard "Not true". Nothing was recorded. Say just true, or just false.');
    expect(e.answer.choice).toBeUndefined();
    await e.dictateText('True.');
    expect(said(e)).toBe('Recorded: true.');
    await e.dictateText('False.');
    expect(said(e)).toBe('Changed to false.');
    expect(e.answer.choice).toBe('false');
    expect(e.answer.sentences).toEqual([]); // never written into the answer as text
  });

  it("multiple choice: the student's example is refused, with the reason; a clear answer is recorded", async () => {
    const e = make();
    await go(e, 2);
    await e.dictateText('Option A, carbon dioxide.');
    expect(said(e)).toBe('You said option A, but "Carbon dioxide" is option C. Nothing was recorded. Say just one option.');
    expect(e.answer.choice).toBeUndefined();
    await e.dictateText('Option A or option C.');
    expect(said(e)).toMatch(/^I heard more than one option/);
    await e.dictateText('Option C, carbon dioxide.');
    expect(said(e)).toBe('Recorded: option C, Carbon dioxide.');
    await e.runCommandText('read my answer');
    expect(said(e)).toBe('Your answer: Option C: Carbon dioxide');
    await e.runCommandText('scratch that');
    expect(said(e)).toBe('Removed: Option C: Carbon dioxide. Say undo to bring it back.');
    expect(e.answer.choice).toBeUndefined();
    await e.runCommandText('undo');
    expect(e.answer.choice).toBe('C');
  });

  it('buttons go through the same rules', async () => {
    const e = make();
    await go(e, 4);
    await e.choose('B');
    expect(said(e)).toBe('Recorded: option B, Heart.');
    expect(e.answer.choice).toBe('B');
  });

  it('fill in the blank: words go in without the full stop and the sentence is read back', async () => {
    const e = make();
    await go(e, 3);
    await e.dictateText('Chlorophyll.');
    expect(said(e)).toBe('Recorded: Chlorophyll. It now reads: The green pigment in leaves that absorbs light is called Chlorophyll.');
    await e.runCommandText('replace chlorophyll with chloroplast');
    expect(said(e)).toMatch(/^That works in written answers/);
  });

  it('several blanks: in order, then a chosen one; full blanks are never overwritten silently', async () => {
    const paper = { ...SAMPLE_MIXED_PAPER, questions: [{ id: 'b', number: 1, kind: 'fill_blank' as const, text: 'Plants make ______ from ______.', marks: 2 }] };
    const e = make(paper);
    await e.dictateText('food');
    expect(said(e)).toBe('Blank 1: food. Next, blank 2.');
    await e.dictateText('sunlight');
    expect(said(e)).toBe('Blank 2: sunlight. It now reads: Plants make food from sunlight.');
    await e.dictateText('water');
    expect(said(e)).toMatch(/^All the blanks are filled\. Nothing was changed\./);
    await e.runCommandText('blank 2');
    expect(said(e)).toBe('Blank 2. Press Space and say the words.');
    await e.dictateText('carbon dioxide and water.');
    expect(e.answer.blanks).toEqual(['food', 'carbon dioxide and water']);
    await e.runCommandText('blank 3');
    expect(said(e)).toBe('There is no blank 3. This question has 2 blanks.');
  });

  it('counts objective answers as answered, and the answer record covers them', async () => {
    const e = make();
    await e.dictateText('True.');
    await go(e, 2);
    await e.dictateText('Option C.');
    await e.runCommandText('which questions are unanswered');
    expect(said(e)).toBe('Unanswered: questions 3, 4, 5.');
    const before = verifyAudit(SAMPLE_MIXED_PAPER.questions.map((q) => q.id), e.session);
    expect(before.ok).toBe(true);
    e.session.answers.q2 = { ...e.session.answers.q2, choice: 'A' }; // edited behind the engine's back
    expect(verifyAudit(SAMPLE_MIXED_PAPER.questions.map((q) => q.id), e.session).ok).toBe(false);
  });
});
