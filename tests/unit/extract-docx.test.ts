import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { extractPages, docxLines } from '../../web/src/import/extract';

// Smallest zip a reader needs: local headers + central directory + end record (CRCs left at 0; we don't check them).
function zip(entries: { name: string; data: string; store?: boolean }[]): Uint8Array<ArrayBuffer> {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const raw = Buffer.from(e.data);
    const body = e.store ? raw : deflateRawSync(raw);
    const method = e.store ? 0 : 8;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, body);
    centrals.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const p = (body: string, num?: [number, number]) =>
  `<w:p><w:pPr>${num ? `<w:numPr><w:ilvl w:val="${num[1]}"/><w:numId w:val="${num[0]}"/></w:numPr>` : ''}<w:jc w:val="left"/></w:pPr>${body}</w:p>`;
const r = (text: string) => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;

const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>
${p(r('Sample Test Paper'))}
${p(r('Time: 1 hour') + '<w:r><w:tab/></w:r>' + r('Marks: 20'))}
${p('')}
${p(r('Name the three ') + r('primary colours &amp; mix two.'), [5, 0])}
${p(r('Define a prime number.'), [5, 0])}
${p(r('Give one example.'), [5, 1])}
${p(r('Give another example.'), [5, 1])}
${p(r('Explain why.'), [5, 2])}
${p(r('Draw a triangle.'), [5, 0])}
${p(r('Label its sides.'), [5, 1])}
${p(r('First line') + '<w:r><w:br/></w:r>' + r('second line'))}
<w:tbl><w:tr>
<w:tc><w:tcPr><w:tcW w:w="100"/></w:tcPr>${p(r('Column A'))}${p(r('apple'))}</w:tc>
<w:tc>${p(r('Column B'))}</w:tc>
</w:tr></w:tbl>
${p('<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:txbxContent>' + p(r('Box text')) + '</w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent>' + p(r('Box text')) + '</w:txbxContent></mc:Fallback></mc:AlternateContent></w:r>')}
<w:p><w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:t>kept</w:t></w:r></w:p>
<w:sectPr/></w:body></w:document>`;

const expected = [
  'Sample Test Paper',
  'Time: 1 hour Marks: 20',
  '1. Name the three primary colours & mix two.',
  '2. Define a prime number.',
  '(a) Give one example.',
  '(b) Give another example.',
  '(i) Explain why.',
  '3. Draw a triangle.',
  '(a) Label its sides.',
  'First line',
  'second line',
  'Column A',
  'apple',
  'Column B',
  'Box text',
  'kept',
];

const docx = (store = false) =>
  zip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'word/document.xml', data: documentXml, store },
    { name: 'word/styles.xml', data: '<w:styles/>' },
  ]);

describe('extractPages: Word .docx', () => {
  it('reads paragraphs, numbering, tabs, line breaks and tables (deflated entry)', async () => {
    expect(await docxLines(docx())).toEqual(expected);
  });
  it('reads a stored (uncompressed) entry', async () => {
    expect(await docxLines(docx(true))).toEqual(expected);
  });
  it('returns one page for a .docx File, by extension or MIME type', async () => {
    const bytes = docx();
    expect(await extractPages(new File([bytes], 'paper.DOCX'))).toEqual([expected]);
    const typed = new File([bytes], 'upload', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    expect(await extractPages(typed)).toEqual([expected]);
  });
  it('keeps separate lists counting separately', async () => {
    const xml = `<w:document ${W}><w:body>${p(r('A'), [1, 0])}${p(r('B'), [2, 0])}${p(r('C'), [1, 0])}</w:body></w:document>`;
    expect(await docxLines(zip([{ name: 'word/document.xml', data: xml }]))).toEqual(['1. A', '1. B', '2. C']);
  });
  it('rejects old .doc and other types with a plain message', async () => {
    await expect(extractPages(new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], 'paper.doc'))).rejects.toThrow(/not supported/);
    await expect(extractPages(new File(['hello'], 'notes.txt', { type: 'text/plain' }))).rejects.toThrow(/not supported/);
  });
  it('rejects a .docx that is not a zip', async () => {
    await expect(extractPages(new File(['not a zip'], 'paper.docx'))).rejects.toThrow(/could not be read/);
  });
});
