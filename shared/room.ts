// Exam-room view: one small summary per session, so the supervisor's page can poll without fetching whole logs.
import type { LogEvent, Paper, SessionState } from './types';
import { answerWords } from './document';
import { units, unitsAnswered } from './choice';

/** No candidate activity for longer than this counts as idle. */
export const IDLE_AFTER_MS = 2 * 60 * 1000;

export type RoomStatus = 'writing' | 'idle' | 'time-up' | 'submitted';

export interface RoomSummary {
  id: string;
  paperTitle: string;
  currentQuestion: number; // 1-based
  questions: number;
  /** Questions to answer: a choice between alternatives counts once. */
  toAnswer: number;
  answered: number;
  words: number;
  submitted: boolean;
  startedAt: number | null;
  timeLeftMs: number | null; // null until the timer has started
  lastActivityMs: number; // since the candidate last did something (or since the session was created)
  lastEvent: { type: LogEvent['type']; t: number; text: string } | null;
  unmatchedCommands: number;
  status: RoomStatus;
}

// Swarlekh's own speech is not candidate activity: timer announcements must not make an idle candidate look busy.
const TOOL_EVENTS = new Set<LogEvent['type']>(['speak-start', 'speak-end', 'time-up']);

/** Plain wording for a log event, e.g. "Command: read sentence" or "Moved to question 3". */
export function describeEvent(e: LogEvent): string {
  const d = e.detail?.trim();
  switch (e.type) {
    case 'listen-start': return 'Started listening';
    case 'listen-stop': return 'Stopped listening';
    case 'piece': return d ? `Dictated a piece (${d})` : 'Dictated a piece';
    case 'answer': return d ? `Answered ${d}` : 'Answered a question';
    case 'piece-failed': return d ? `A piece could not be written down (${d}); its audio is on the answer sheet` : 'A piece could not be written down; its audio is on the answer sheet';
    case 'command': return d ? `Command: ${d.replace(/_/g, ' ')}` : 'Command';
    case 'command-unmatched': return d ? `Command not understood: “${d.length > 60 ? `${d.slice(0, 59)}…` : d}”` : 'Command not understood';
    case 'edit': return d ? `Edited: ${d.replace(/_/g, ' ')}` : 'Edited';
    case 'nav': return d ? `Moved to question ${d}` : 'Moved to another question';
    case 'submit': return 'Submitted';
    case 'choose': return d ? `Chose question ${d} to be marked` : 'Chose a question to be marked';
    case 'time-up': return 'Time ran out';
    case 'speak-start': return 'Swarlekh speaking';
    case 'speak-end': return 'Swarlekh finished speaking';
  }
}

export function roomSummary(paper: Paper | null, s: SessionState, now: number): RoomSummary {
  const qs = paper?.questions ?? [];
  let last: LogEvent | null = null;
  for (let i = s.log.length - 1; i >= 0; i--) {
    if (!TOOL_EVENTS.has(s.log[i].type)) {
      last = s.log[i];
      break;
    }
  }
  const startedAt = s.startedAt ?? null;
  const totalMs = paper ? (paper.durationMin + paper.extraTimeMin) * 60000 : null;
  const timeLeftMs = startedAt === null || totalMs === null ? null : Math.max(0, startedAt + totalMs - now);
  const lastActivityMs = Math.max(0, now - (last?.t ?? startedAt ?? s.createdAt));
  const status: RoomStatus = s.submitted
    ? 'submitted'
    : timeLeftMs === 0
      ? 'time-up'
      : lastActivityMs > IDLE_AFTER_MS
        ? 'idle'
        : 'writing';
  return {
    id: s.id,
    paperTitle: paper?.title ?? s.paperId,
    currentQuestion: s.currentQuestion + 1,
    questions: qs.length,
    toAnswer: units(qs).length,
    answered: unitsAnswered(qs, s.answers),
    words: qs.reduce((n, q) => n + (s.answers[q.id] ? answerWords(s.answers[q.id]) : 0), 0),
    submitted: s.submitted,
    startedAt,
    timeLeftMs,
    lastActivityMs,
    lastEvent: last ? { type: last.type, t: last.t, text: describeEvent(last) } : null,
    unmatchedCommands: s.log.filter((e) => e.type === 'command-unmatched').length,
    status,
  };
}

/**
 * Sessions not submitted and untouched for this long (an hour if never started) are no longer "in the room":
 * test runs and abandoned sessions from earlier days are listed apart, not as candidates writing now.
 */
export const STALE_AFTER_MS = 6 * 60 * 60 * 1000;
export const NEVER_STARTED_STALE_MS = 60 * 60 * 1000;
export const isStale = (r: Pick<RoomSummary, 'submitted' | 'startedAt' | 'lastActivityMs'>) =>
  !r.submitted && r.lastActivityMs > (r.startedAt === null ? NEVER_STARTED_STALE_MS : STALE_AFTER_MS);

/** Newest session first, by when it was created, so rows keep their place while candidates write. */
export const byNewest = (a: SessionState, b: SessionState) => b.createdAt - a.createdAt;

/** "3 writing · 1 idle · 2 submitted": only the states that occur, in a fixed order. */
export function roomCounts(rows: Pick<RoomSummary, 'status'>[]): string {
  if (!rows.length) return 'No sessions yet.';
  const order: [RoomStatus, string][] = [['writing', 'writing'], ['idle', 'idle'], ['time-up', 'time up'], ['submitted', 'submitted']];
  return order
    .map(([k, label]) => [rows.filter((r) => r.status === k).length, label] as const)
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n} ${label}`)
    .join(' · ');
}
