// Session summary for supervisors and the benchmark export. Derived only from the session log.
import type { Paper, SessionState } from './types';
import { answerWords } from './document';
import { percentile } from './golden';
import { units, unitsAnswered } from './choice';

const CORRECTIONS = new Set(['scratch', 'delete_sentence', 'delete_last', 'replace', 'append', 'undo', 'redo']);

export interface SessionSummary {
  totalMs: number;
  dictatingMs: number;
  reviewingEditingMs: number;
  editingShare: number; // 0..1, share of active time not spent dictating
  words: number;
  wordsPerMinute: number | null; // null when the session is too short to measure (under a minute)
  pieces: number;
  commands: number;
  corrections: number;
  unmatchedCommands: number;
  questionsAnswered: number;
  questions: number;
  feedbackMedianMs: number | null;
  feedbackP95Ms: number | null;
  uncorrectedErrors: number | null; // entered by a person after reading the sheet
}

export function summarise(paper: Paper, s: SessionState): SessionSummary {
  const submitAt = s.log.find((e) => e.type === 'submit')?.t;
  // activity after submitting is refused (nothing changes), so it is not counted as pieces, commands or corrections
  const log = submitAt === undefined ? s.log : s.log.filter((e) => e.t <= submitAt);
  const start = s.startedAt ?? log[0]?.t ?? s.createdAt;
  const end = submitAt ?? log[log.length - 1]?.t ?? start;
  let dictating = 0;
  let openAt: number | null = null;
  for (const e of log) {
    if (e.type === 'listen-start') openAt = e.t;
    if (e.type === 'listen-stop' && openAt !== null) {
      dictating += e.t - openAt;
      openAt = null;
    }
  }
  if (openAt !== null) dictating += end - openAt;
  const totalMs = Math.max(0, end - start);
  const words = paper.questions.reduce((n, q) => n + (s.answers[q.id] ? answerWords(s.answers[q.id]) : 0), 0);
  // spoken/audible feedback: command replies and the capture tick (text arrival is tracked separately)
  const fb = (s.metrics?.feedbackMs ?? []).filter((m) => m.kind !== 'piece').map((m) => m.ms);
  return {
    totalMs,
    dictatingMs: dictating,
    reviewingEditingMs: Math.max(0, totalMs - dictating),
    editingShare: totalMs ? Math.max(0, totalMs - dictating) / totalMs : 0,
    words,
    wordsPerMinute: totalMs >= 60000 ? Math.round((words / (totalMs / 60000)) * 10) / 10 : null,
    pieces: log.filter((e) => e.type === 'piece' || e.type === 'answer').length,
    commands: log.filter((e) => e.type === 'command').length,
    corrections: log.filter((e) => e.type === 'command' && CORRECTIONS.has(e.detail ?? '')).length,
    unmatchedCommands: log.filter((e) => e.type === 'command-unmatched').length,
    // a choice between alternatives counts once
    questionsAnswered: unitsAnswered(paper.questions, s.answers),
    questions: units(paper.questions).length,
    feedbackMedianMs: fb.length ? percentile(fb, 50) : null,
    feedbackP95Ms: fb.length ? percentile(fb, 95) : null,
    uncorrectedErrors: s.review?.uncorrectedErrors ?? null,
  };
}

export function summaryCsv(paper: Paper, s: SessionState): string {
  const m = summarise(paper, s);
  const rows: [string, string | number][] = [
    ['session', s.id],
    ['paper', paper.title],
    ['time_taken_s', Math.round(m.totalMs / 1000)],
    ['dictating_s', Math.round(m.dictatingMs / 1000)],
    ['reviewing_editing_s', Math.round(m.reviewingEditingMs / 1000)],
    ['share_time_editing', m.editingShare.toFixed(3)],
    ['words', m.words],
    ['words_per_minute', m.wordsPerMinute ?? ''],
    ['corrections', m.corrections],
    ['unmatched_commands', m.unmatchedCommands],
    ['uncorrected_errors', m.uncorrectedErrors ?? ''],
    ['feedback_median_ms', m.feedbackMedianMs ?? ''],
    ['feedback_p95_ms', m.feedbackP95Ms ?? ''],
  ];
  return 'measure,value\n' + rows.map(([k, v]) => `${k},${csvValue(v)}`).join('\n') + '\n';
}

/** RFC 4180 quoting (commas, quotes, line breaks), and a leading = + - @ made inert for spreadsheets. */
export function csvValue(v: string | number): string {
  let t = String(v);
  if (typeof v === 'string' && /^[=+\-@]/.test(t)) t = `'${t}`;
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export const fmtDuration = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
};
