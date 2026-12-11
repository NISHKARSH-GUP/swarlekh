// Turn an uploaded question paper (PDF or Word .docx) into text lines, page by page, for the paper importer.
// PDF.js is loaded only when a PDF is chosen, and its worker is bundled with the app (no CDN: exam centres may be offline).
// Word files are unzipped and read here, with no extra library.
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { pageLines, type TextItemLike } from '../../../shared/pdf-lines';

const PDF_MIME = 'application/pdf';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** For the file input's accept attribute. */
export const ACCEPT = `.pdf,.docx,${PDF_MIME},${DOCX_MIME}`;

const UNSUPPORTED = 'This file type is not supported. Save it as PDF or .docx and try again.';

/** Lines per page; a Word document comes back as one "page". */
export async function extractPages(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase();
  if (file.type === PDF_MIME || name.endsWith('.pdf')) return pdfPages(new Uint8Array(await file.arrayBuffer()));
  if (file.type === DOCX_MIME || name.endsWith('.docx')) return [await docxLines(new Uint8Array(await file.arrayBuffer()))];
  throw new Error(UNSUPPORTED); // includes old binary .doc
}

// ---- PDF ----

async function pdfPages(data: Uint8Array): Promise<string[][]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  // only text is needed, so fonts are never turned into web fonts
  const task = pdfjs.getDocument({ data, disableFontFace: true });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    const n = (e as { name?: string })?.name;
    void task.destroy();
    if (n === 'PasswordException') throw new Error('This PDF is protected by a password. Save a copy without the password and try again.');
    throw new Error('This PDF could not be read. It may be damaged. Save it again as PDF and try again.');
  }
  try {
    const pages: string[][] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      // marked-content markers have no 'str'; keep only real text items
      pages.push(pageLines(content.items.filter((it): it is TextItemLike & typeof it => 'str' in it)));
      page.cleanup();
    }
    return pages;
  } catch {
    throw new Error('This PDF could not be read. It may be damaged. Save it again as PDF and try again.');
  } finally {
    void task.destroy(); // PDF.js 6: the loading task owns the document and its worker
  }
}

// ---- Word .docx ----

const DOCX_UNREADABLE = 'This Word file could not be read. It may be damaged, or be an old .doc file. Save it as .docx or PDF and try again.';

/** Lines of a .docx (exported for tests). */
export async function docxLines(bytes: Uint8Array): Promise<string[]> {
  const xml = await zipEntry(bytes, 'word/document.xml');
  if (xml === null) throw new Error(DOCX_UNREADABLE);
  return paragraphLines(typeof DOMParser !== 'undefined' ? domEvents(xml) : regexEvents(xml));
}

// Minimal zip reader: End Of Central Directory -> central directory -> the one entry we want.
async function zipEntry(b: Uint8Array, want: string): Promise<string | null> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  // EOCD is 22 bytes plus a comment of at most 65535
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(DOCX_UNREADABLE);
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count && p + 46 <= b.length; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== want) continue;
    // sizes come from the central directory, so data descriptors don't matter; the local header has its own name/extra lengths
    if (v.getUint32(local, true) !== 0x04034b50) throw new Error(DOCX_UNREADABLE);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = b.slice(start, start + size);
    if (method === 0) return dec.decode(raw);
    if (method !== 8) throw new Error(DOCX_UNREADABLE);
    try {
      const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return dec.decode(await new Response(stream).arrayBuffer());
    } catch {
      throw new Error(DOCX_UNREADABLE);
    }
  }
  return null;
}

// Both XML readers emit the same small event stream, so the line logic is shared.
type Ev =
  | { t: 'p' } // paragraph start
  | { t: 'num'; numId: string; ilvl: number }
  | { t: 'text'; s: string }
  | { t: 'br' }
  | { t: 'end' }; // paragraph end

function domEvents(xml: string): Ev[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error(DOCX_UNREADABLE);
  const out: Ev[] = [];
  const walk = (el: Element) => {
    for (const c of Array.from(el.children)) {
      switch (c.localName) {
        case 'p': {
          out.push({ t: 'p' });
          walk(c);
          out.push({ t: 'end' });
          break;
        }
        case 'pPr': {
          // direct numPr only (a pPrChange holds the old, tracked-change properties)
          const numPr = Array.from(c.children).find((x) => x.localName === 'numPr');
          if (numPr) {
            const val = (name: string) => Array.from(numPr.children).find((x) => x.localName === name)?.getAttribute('w:val') ?? null;
            out.push({ t: 'num', numId: val('numId') ?? '0', ilvl: Number(val('ilvl') ?? 0) || 0 });
          }
          break;
        }
        case 't': out.push({ t: 'text', s: c.textContent ?? '' }); break;
        case 'tab': out.push({ t: 'text', s: ' ' }); break;
        case 'br': case 'cr': out.push({ t: 'br' }); break;
        // formatting, deleted text, field codes, and the duplicate fallback copy of text boxes
        case 'rPr': case 'sectPr': case 'del': case 'instrText': case 'Fallback': break;
        default: walk(c);
      }
    }
  };
  walk(doc.documentElement);
  return out;
}

// Fallback for Node (tests): a flat tag scan. document.xml is machine-written, so this is enough.
function regexEvents(xml: string): Ev[] {
  const out: Ev[] = [];
  const re = /<(\/?)([A-Za-z]+):([A-Za-z]+)\b([^>]*?)(\/?)>|([^<]+)/g;
  const attr = (a: string) => /w:val="([^"]*)"/.exec(a)?.[1] ?? null;
  let inText = false;
  let skip = 0; // depth inside pPrChange / del / mc:Fallback
  let num: { numId: string; ilvl: number } | null = null;
  let inNumPr = false;
  for (let m: RegExpExecArray | null; (m = re.exec(xml)); ) {
    const [, close, ns, tag, attrs, self, text] = m;
    if (text !== undefined) {
      if (inText && !skip) out.push({ t: 'text', s: decodeEntities(text) });
      continue;
    }
    if (ns === 'mc' ? tag === 'Fallback' : ns === 'w' && (tag === 'pPrChange' || tag === 'del')) {
      if (!self) skip += close ? -1 : 1;
      continue;
    }
    if (skip || ns !== 'w') continue;
    if (close) {
      if (tag === 't') inText = false;
      else if (tag === 'p') out.push({ t: 'end' });
      else if (tag === 'numPr') {
        inNumPr = false;
        if (num) out.push({ t: 'num', ...num });
      }
      continue;
    }
    switch (tag) {
      case 'p': out.push({ t: 'p' }); if (self) out.push({ t: 'end' }); break;
      case 't': inText = !self; break;
      case 'tab': out.push({ t: 'text', s: ' ' }); break;
      case 'br': case 'cr': out.push({ t: 'br' }); break;
      case 'numPr': inNumPr = !self; num = { numId: '0', ilvl: 0 }; break;
      case 'numId': if (inNumPr && num) num.numId = attr(attrs) ?? '0'; break;
      case 'ilvl': if (inNumPr && num) num.ilvl = Number(attr(attrs) ?? 0) || 0; break;
    }
  }
  return out;
}

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
      : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e]);
}

// Paragraph events -> lines. Automatic numbers aren't in the XML, so they're rebuilt:
// level 0 "1.", level 1 "(a)", level 2+ "(i)"; a shallower item restarts the deeper counters of the same list.
function paragraphLines(evs: Ev[]): string[] {
  const lines: string[] = [];
  const counters = new Map<string, number[]>();
  let cur: string[] | null = null; // segments of the open paragraph, split at line breaks
  let prefix = '';
  const flush = () => {
    if (!cur) return;
    cur.forEach((seg, i) => {
      const line = (i === 0 && prefix ? `${prefix} ${seg}` : seg).replace(/\s+/g, ' ').trim();
      if (line && line !== prefix) lines.push(line);
    });
    cur = null;
    prefix = '';
  };
  for (const e of evs) {
    if (e.t === 'p') { flush(); cur = ['']; }
    else if (e.t === 'end') flush();
    else if (!cur) continue; // text outside a paragraph
    else if (e.t === 'text') cur[cur.length - 1] += e.s;
    else if (e.t === 'br') cur.push('');
    else if (e.t === 'num' && e.numId !== '0') {
      const c = counters.get(e.numId) ?? [];
      c[e.ilvl] = (c[e.ilvl] ?? 0) + 1;
      c.length = e.ilvl + 1; // reset deeper levels
      counters.set(e.numId, c);
      prefix = label(e.ilvl, c[e.ilvl]);
    }
  }
  flush();
  return lines;
}

function label(ilvl: number, n: number): string {
  if (ilvl === 0) return `${n}.`;
  if (ilvl === 1) return `(${alpha(n)})`;
  return `(${roman(n)})`;
}

function alpha(n: number): string {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + ((n - 1) % 26)) + s;
  return s;
}

function roman(n: number): string {
  const table: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let s = '';
  for (const [v, r] of table) for (; n >= v; n -= v) s += r;
  return s;
}
