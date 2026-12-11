import { test, expect } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { settled, axeCrashesHere } from './settle';

/** A small text PDF (Helvetica, one line per row) laid out like a CBSE paper. Synthetic text only. */
function makePdf(pages: string[][]): Buffer {
  const objs: string[] = [];
  const add = (s: string) => (objs.push(s), objs.length);
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pagesId = objs.length + 1 + pages.length * 2; // filled in below
  const kids: number[] = [];
  for (const lines of pages) {
    const esc = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
    const body = `BT /F1 11 Tf 14 TL 50 800 Td ${lines.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
    const content = add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  add(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const PAPER = [
  ['SCHOOL SCIENCE', 'Time allowed : 2 hours Maximum Marks : 6', 'This question paper contains 3 questions.', 'General Instructions :', '(i) All questions are compulsory.', 'Page 1 of 2'],
  ['SECTION A', '1. Which gas do plants take in ? 1', '(A) Oxygen (B) Carbon dioxide', '(C) Nitrogen (D) Helium',
    '2. (a) Explain why ice floats. 2', 'OR', '(b) Explain why metals conduct heat. 2', '3. Describe the figure of the heart given below. 3', 'Page 2 of 2'],
];

test.describe('@container', () => {
  test('new paper: upload a PDF, review the warnings, listen, save', async ({ page, browserName }) => {
    await page.goto('/supervisor/paper/new');
    await page.getByLabel('Upload the paper (PDF or Word .docx)').setInputFiles({ name: 'science.pdf', mimeType: 'application/pdf', buffer: makePdf(PAPER) });
    const status = page.getByTestId('import-status');
    await expect(status).toContainText('Found 4 questions in science.pdf');

    // details read from the paper
    await expect(page.getByLabel('Title')).toHaveValue('School Science');
    await expect(page.getByLabel('Duration (minutes)')).toHaveValue('120');

    const preview = page.getByRole('region', { name: /Preview: 4 questions, 1 to check/ });
    await expect(preview).toBeVisible();
    const items = page.locator('ol.preview > li');
    await expect(items.nth(0)).toContainText(/multiple choice/i);
    await expect(items.nth(0).locator('.preview-options li')).toHaveText(['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Helium']);
    await expect(items.nth(1)).toContainText('2(a).');
    await expect(items.nth(1)).toContainText('either this or question 3');
    await expect(items.nth(3)).toContainText('Describe it in words');
    await expect(preview.getByRole('button', { name: 'Listen to question 1 as the student hears it' })).toBeVisible();

    // Edit puts the cursor at the end of that question's text, before its marks; a description clears the warning
    await preview.getByRole('button', { name: 'Edit question 4 in the questions box' }).click();
    const box = page.getByLabel('Questions, one per line');
    await expect(box).toBeFocused();
    const before = await box.evaluate((t: HTMLTextAreaElement) => t.value.slice(0, t.selectionStart));
    expect(before.endsWith('Describe the figure of the heart given below.')).toBe(true);
    await page.keyboard.type(' [Figure: a heart with four chambers]');
    await expect(items.nth(3)).not.toContainText('Describe it in words');
    await expect(items.nth(3)).toContainText('3 marks');
    await expect(page.getByRole('region', { name: /Preview: 4 questions$/ })).toBeVisible();

    if (!axeCrashesHere(browserName)) {
      await settled(page);
      const v = (await new AxeBuilder({ page }).analyze()).violations.filter((x) => x.impact === 'serious' || x.impact === 'critical');
      expect(v).toEqual([]);
    }

    await page.getByRole('button', { name: 'Save paper' }).click();
    await expect(page).toHaveURL(/\/supervisor$/);
    await expect(page.getByRole('row').filter({ hasText: 'School Science' }).first()).toBeVisible();
  });

  test('new paper: a file with no text is refused with a reason, and the AI prompt can be shown', async ({ page }) => {
    await page.goto('/supervisor/paper/new');
    await page.getByLabel('Upload the paper (PDF or Word .docx)').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: makePdf([[], []]) });
    await expect(page.getByTestId('import-status')).toContainText('probably a scanned image');
    await expect(page.getByLabel('Questions, one per line')).toHaveValue('');
    await page.getByText('Or use an AI assistant').click();
    await expect(page.getByText('Confidential papers:')).toBeVisible();
    await page.getByText('Show the prompt').click();
    await expect(page.locator('.prompt-text')).toContainText('Keep the wording of every question exactly as printed');
  });
});
