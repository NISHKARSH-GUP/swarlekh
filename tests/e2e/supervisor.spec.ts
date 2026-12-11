import { test, expect } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { settled, axeCrashesHere } from './settle';
import { readFileSync } from 'node:fs';

let skipAxe = false;
const serious = async (page: import('@playwright/test').Page) =>
  skipAxe ? [] :
  (await settled(page), await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');

test.describe('@container', () => {
  test('supervisor: paste a paper, run a session, review, export, delete', async ({ page, browserName }) => {
    skipAxe = axeCrashesHere(browserName);
    const title = `Drill paper ${Date.now()}`;
    await page.goto('/supervisor/paper/new');
    expect(await serious(page)).toEqual([]);
    await page.getByLabel('Title').fill(title);
    await page.getByLabel('Answer language').selectOption('hi-IN');
    await page.getByLabel('Questions, one per line').fill('1. What is a cell? (2 marks, 40 words)\nDefine force | 3 | 60');
    await expect(page.getByRole('region', { name: 'Preview' })).toContainText('about 60 words');
    await page.getByRole('button', { name: 'Save paper' }).click();
    await expect(page).toHaveURL(/\/supervisor$/);
    expect(await serious(page)).toEqual([]);

    const row = page.getByRole('row').filter({ hasText: title });
    await expect(row).toContainText('Hindi');
    await row.getByRole('link', { name: /Start a session/ }).click();
    await expect(page.getByText('What is a cell?')).toBeVisible();
    await expect(page.getByLabel('Answer language')).toHaveValue('hi-IN');
    await page.getByRole('button', { name: /Begin/ }).click();
    await page.keyboard.press('Escape');
    const typed = page.getByText('Type instead');
    if (!(await page.getByRole('textbox', { name: 'Add to answer' }).isVisible())) await typed.click();
    await page.getByRole('textbox', { name: 'Add to answer' }).fill('कोशिका जीवन की इकाई है। यह विभाजित होती है।');
    await page.getByRole('textbox', { name: 'Add to answer' }).press('Enter');
    await expect(page.locator('.sentences li[data-n="2"]')).toBeVisible();
    await page.waitForTimeout(800); // debounced server sync

    await page.goto('/supervisor');
    const srow = page.getByRole('region', { name: 'Sessions' }).getByRole('row').filter({ hasText: title });
    await expect(srow).toContainText('1 of 2');
    await srow.getByRole('link', { name: /Open answer sheet/ }).click();
    await expect(page.getByText('कोशिका जीवन की इकाई है।')).toBeVisible();
    await expect(page.getByText('Not answered.')).toBeVisible();
    expect(await serious(page)).toEqual([]);

    await page.getByLabel(/Uncorrected errors/).fill('0');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
    const dl = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download benchmark (CSV)' }).click();
    const csv = readFileSync((await (await dl).path())!, 'utf8');
    expect(csv).toContain('uncorrected_errors,0');
    expect(csv).toMatch(/words_per_minute,([\d.]+)?\n/); // empty for a session under a minute

    const url = page.url();
    await page.getByRole('button', { name: 'Delete this session and its audio' }).click();
    await page.getByRole('button', { name: 'Yes, delete' }).click();
    await expect(page).toHaveURL(/\/supervisor$/);
    expect((await page.request.get(url.replace('/supervisor/session/', '/api/sessions/'))).status()).toBe(404);
  });

  test('supervisor: the exam room updates live, and the answer sheet refreshes without losing typed input', async ({ page, browserName }) => {
    const stamp = Date.now().toString(36);
    const title = `Room paper ${stamp}`;
    const paperId = `room-${stamp}`;
    await page.request.post('/api/papers', {
      data: { id: paperId, title, language: 'en-IN', durationMin: 30, extraTimeMin: 10, questions: [
        { id: 'q1', number: 1, text: 'What is a cell?', marks: 2 },
        { id: 'q2', number: 2, text: 'Define force.', marks: 3 },
        { id: 'q3', number: 3, text: 'Name two gases.', marks: 1 },
      ] },
    });
    const now = Date.now();
    const sid = `sess_room_${stamp}`;
    const done = `sess_done_${stamp}`;
    const writing = {
      id: sid, paperId, pieces: {}, submitted: false, currentQuestion: 0, createdAt: now - 60000, updatedAt: now, startedAt: now - 60000,
      answers: { q1: { questionId: 'q1', sentences: [{ id: 'a', parts: [{ pieceId: null, text: 'A cell is the unit of life.' }] }] } },
      log: [{ t: now - 5000, type: 'command', detail: 'read_sentence' }],
    };
    await page.request.put(`/api/sessions/${sid}`, { data: writing });
    await page.request.put(`/api/sessions/${done}`, {
      data: { id: done, paperId, pieces: {}, answers: {}, submitted: true, currentQuestion: 0, createdAt: now - 120000, updatedAt: now, startedAt: now - 120000, log: [{ t: now - 1000, type: 'submit' }] },
    });

    await page.goto('/supervisor');
    const room = page.getByRole('region', { name: 'Exam room (live)' });
    const row = room.getByRole('row').filter({ hasText: title });
    await expect(row).toContainText('Writing');
    await expect(row).toContainText('1 of 3'); // on question 1, and 1 of 3 answered
    await expect(row).toContainText('Command: read sentence');
    await expect(row).toContainText(/\d+ min \d+ s/); // time left, from 40 minutes in all
    await expect(room.getByRole('listitem').filter({ hasText: title })).toContainText('0 of 3 answered');
    // the count line is the only live region in the room, and the table is not inside it
    const counts = room.getByRole('status');
    await expect(counts).toHaveCount(1);
    await expect(counts).toContainText(/\d+ writing/);
    await expect(counts).toContainText(/\d+ submitted/);
    await expect(counts.getByRole('table')).toHaveCount(0);
    if (!axeCrashesHere(browserName)) {
      await settled(page);
      const axe = await new AxeBuilder({ page }).analyze();
      expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
    }

    // the candidate moves on: the row follows within one poll (every 3 s), without a reload
    const later = Date.now();
    await page.request.put(`/api/sessions/${sid}`, {
      data: { ...writing, currentQuestion: 2, updatedAt: later, log: [...writing.log, { t: later, type: 'nav', detail: '3' }] },
    });
    await expect(row).toContainText('Moved to question 3', { timeout: 8000 });
    await expect(row).toContainText('3 of 3');

    // the open answer sheet refreshes every 5 s and keeps what the supervisor is typing, and its focus
    await row.getByRole('link', { name: /Open answer sheet/ }).click();
    await expect(page.getByText('A cell is the unit of life.')).toBeVisible();
    const field = page.getByLabel(/Uncorrected errors/);
    await field.fill('4');
    await page.request.put(`/api/sessions/${sid}`, {
      data: { ...writing, currentQuestion: 2, updatedAt: Date.now() + 1, answers: { ...writing.answers,
        q3: { questionId: 'q3', sentences: [{ id: 'b', parts: [{ pieceId: null, text: 'Oxygen and nitrogen.' }] }] } } },
    });
    await expect(page.getByText('Oxygen and nitrogen.')).toBeVisible({ timeout: 10000 });
    await expect(field).toHaveValue('4');
    await expect(field).toBeFocused();

    await page.request.delete(`/api/sessions/${sid}`);
    await page.request.delete(`/api/sessions/${done}`);
  });

  test('question types: pasted paper is detected, answers are taken by the rules, the sheet shows the choice', async ({ page, browserName }) => {
    skipAxe = axeCrashesHere(browserName);
    const title = `Mixed paper ${Date.now()}`;
    await page.goto('/supervisor/paper/new');
    await page.getByLabel('Title').fill(title);
    await page.getByLabel('Questions, one per line').fill([
      '1. True or false: Light travels faster than sound. (1)',
      '2. Which gas do plants take in for photosynthesis? (1)',
      'A) Oxygen', 'B) Nitrogen', 'C) Carbon dioxide', 'D) Hydrogen',
      '3. The green pigment in leaves is called ______. [1]',
    ].join('\n'));
    const preview = page.getByRole('region', { name: 'Preview' });
    await expect(preview).toContainText('true or false');
    await expect(preview).toContainText('multiple choice');
    await expect(preview).toContainText('fill in the blank');
    await expect(preview).toContainText('Carbon dioxide');
    await page.getByRole('button', { name: 'Save paper' }).click();
    await expect(page).toHaveURL(/\/supervisor$/);
    await page.getByRole('row').filter({ hasText: title }).getByRole('link', { name: /Start a session/ }).click();

    await page.getByRole('button', { name: /Begin/ }).click();
    await page.keyboard.press('Escape');
    const caption = page.getByTestId('caption');
    if (!(await page.getByRole('textbox', { name: 'Add to answer' }).isVisible())) await page.getByText('Type instead').click();
    const typed = page.getByRole('textbox', { name: 'Add to answer' });
    await typed.fill('True.');
    await typed.press('Enter');
    await expect(page.getByTestId('objective-answer')).toContainText('True');
    expect(await serious(page)).toEqual([]);

    await page.getByRole('textbox', { name: 'Command' }).fill('next question');
    await page.getByRole('textbox', { name: 'Command' }).press('Enter');
    await expect(page.getByRole('button', { name: /Carbon dioxide/ })).toBeVisible();
    await typed.fill('Option A, carbon dioxide.');
    await typed.press('Enter');
    await expect(caption).toHaveText('You said option A, but "Carbon dioxide" is option C. Nothing was recorded. Say just one option.');
    await expect(page.getByTestId('objective-answer')).not.toContainText('Option');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Carbon dioxide/ }).click();
    await expect(page.getByRole('button', { name: /Carbon dioxide/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('objective-answer')).toContainText('Option C: Carbon dioxide');
    expect(await serious(page)).toEqual([]);
    await page.waitForTimeout(800); // debounced server sync

    await page.goto('/supervisor');
    const srow = page.getByRole('region', { name: 'Sessions' }).getByRole('row').filter({ hasText: title });
    await expect(srow).toContainText('2 of 3');
    await srow.getByRole('link', { name: /Open answer sheet/ }).click();
    await expect(page.getByText('Answer: True', { exact: false }).first()).toBeVisible();
    await expect(page.locator('.options li.chosen')).toContainText('Carbon dioxide · chosen');
    await expect(page.getByText('Record intact', { exact: false })).toBeVisible();
    expect(await serious(page)).toEqual([]);
    await page.getByRole('button', { name: 'Delete this session and its audio' }).click();
    await page.getByRole('button', { name: 'Yes, delete' }).click();
  });

  test('internal choice: OR in the paper, the student chooses one, the sheet says which to mark', async ({ page, browserName }) => {
    skipAxe = axeCrashesHere(browserName);
    const title = `Choice paper ${Date.now()}`;
    await page.goto('/supervisor/paper/new');
    await page.getByLabel('Title').fill(title);
    await page.getByLabel('Questions, one per line').fill(
      ['1. Define force. (2 marks)', '2(a). Explain why ice floats. (3 marks)', 'OR', '2(b). Explain why metals conduct heat. (3 marks)'].join('\n'),
    );
    await expect(page.getByRole('region', { name: 'Preview' })).toContainText('either this or question 3');
    await page.getByRole('button', { name: 'Save paper' }).click();
    await expect(page).toHaveURL(/\/supervisor$/);
    await page.getByRole('row').filter({ hasText: title }).getByRole('link', { name: /Start a session/ }).click();

    await page.getByRole('button', { name: /Begin/ }).click();
    await page.keyboard.press('Escape');
    if (!(await page.getByRole('textbox', { name: 'Add to answer' }).isVisible())) await page.getByText('Type instead').click();
    const typed = page.getByRole('textbox', { name: 'Add to answer' });
    const command = page.getByRole('textbox', { name: 'Command' });
    const caption = page.getByTestId('caption');
    await command.fill('go to question 2');
    await command.press('Enter');
    await expect(page.getByTestId('choice-box')).toContainText('Either this or question 3.');
    await typed.fill('Ice is less dense than water.');
    await typed.press('Enter');
    await command.fill('next question');
    await command.press('Enter');
    await expect(page.getByTestId('choice-box')).toContainText('You have already answered question 2, the other choice.');
    await typed.fill('Metals have free electrons.');
    await typed.press('Enter');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Mark this question, not question 2' }).click();
    await expect(caption).toHaveText('Question 3 will be marked, not question 2. Your answer to question 2 is kept, but will not be marked. To change this, say mark question 2.');
    await expect(page.getByTestId('choice-box')).toContainText('You chose this question to be marked.');
    await expect(page.getByRole('button', { name: /Mark this question/ })).toHaveCount(0);
    expect(await serious(page)).toEqual([]);
    await page.waitForTimeout(800); // debounced server sync

    await page.goto('/supervisor');
    const srow = page.getByRole('region', { name: 'Sessions' }).getByRole('row').filter({ hasText: title });
    await expect(srow).toContainText('1 of 2'); // the choice counts once
    await srow.getByRole('link', { name: /Open answer sheet/ }).click();
    const blocks = page.locator('.answer-block');
    await expect(blocks.nth(1).locator('.choice-line')).toContainText('Not chosen by the student. Do not mark');
    await expect(blocks.nth(1)).toContainText('Ice is less dense than water.'); // kept
    await expect(blocks.nth(2).locator('.choice-line')).toContainText('Chosen by the student to be marked.');
    await expect(page.getByText('Record intact', { exact: false })).toBeVisible();
    expect(await serious(page)).toEqual([]);
    await page.getByRole('button', { name: 'Delete this session and its audio' }).click();
    await page.getByRole('button', { name: 'Yes, delete' }).click();
  });
});
