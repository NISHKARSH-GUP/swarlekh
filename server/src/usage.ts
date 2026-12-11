// Estimated spend on the server's own Sarvam key (the creator's key on a hosted copy).
// Sarvam has no balance API, so we count what we send, at Sarvam's published pay-as-you-go prices
// (docs.sarvam.ai/api/getting-started/pricing, checked 28 Nov 2026):
//   speech-to-text ₹0.49 per minute, billed per second; Bulbul v4 Flash ₹2.00 per 1,000 characters.
// Visitors' own keys are never counted here: that spend is theirs.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** A short fingerprint of the key the count belongs to (never the key itself). A new key starts a fresh count. */
export const keyFingerprint = (key: string | undefined) => (key ? createHash('sha256').update(key).digest('hex').slice(0, 12) : null);

const PRICE_STT_PER_SECOND = 0.49 / 60;
const PRICE_TTS_PER_CHAR = 2.0 / 1000;

const num = (v: string | undefined) => (v !== undefined && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
/** Balance (credits = ₹) when this server started counting; set by the owner. Unset: no estimate shown. */
const START = () => num(process.env.SARVAM_CREDITS_START);
/** Optional: stop using the server's key once the estimate falls to this many credits. Unset: no limit
 *  (the key is used until Sarvam itself reports the balance is empty with a 402). */
const FLOOR = () => num(process.env.SARVAM_CREDITS_FLOOR);

interface UsageFile {
  key?: string | null; // fingerprint of the key this count belongs to
  since: string;
  start: number | null;
  spent: number;
  exhausted: boolean; // Sarvam answered 402: the real balance is empty
  exhaustedAt?: number; // when that was last seen; checked again after RECHECK_MS (the owner may have topped up)
}
/** After a 402, the server's key is tried again this often, so a top-up brings speech back without a restart. */
const RECHECK_MS = 10 * 60_000;
const file = () => path.join(path.resolve(process.env.DATA_DIR || 'data'), 'usage.json');
let state: UsageFile = { since: new Date().toISOString(), start: null, spent: 0, exhausted: false };
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export async function loadUsage() {
  try {
    const s = JSON.parse(await fs.readFile(file(), 'utf8')) as UsageFile;
    // a new starting balance from the owner resets the count
    state = s.start === (START() ?? null) ? s : { since: new Date().toISOString(), start: START() ?? null, spent: 0, exhausted: false };
  } catch {
    state = { since: new Date().toISOString(), start: START() ?? null, spent: 0, exhausted: false };
  }
}
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    await fs.mkdir(path.dirname(file()), { recursive: true }).catch(() => undefined);
    await fs.writeFile(file(), JSON.stringify(state)).catch(() => undefined);
  }, 500);
}

export const sttCost = (seconds: number) => Math.max(0, seconds) * PRICE_STT_PER_SECOND;
export const ttsCost = (chars: number) => Math.max(0, chars) * PRICE_TTS_PER_CHAR;

/** Start a fresh count when the server's key changes (a used-up old key must not block a new one). */
export function forKey(key: string | undefined) {
  const fp = keyFingerprint(key);
  // a count saved before fingerprints existed cannot be attributed to a key, so it is not carried over
  if (fp && state.key !== fp) {
    state = { key: fp, since: new Date().toISOString(), start: START() ?? null, spent: 0, exhausted: false };
    save();
  }
}

/** May the server's key be used now? No per-visitor or daily limits; only an empty balance stops it. */
export function allowServerKey(): { ok: true } | { ok: false; reason: 'exhausted' } {
  return exhaustedNow() ? { ok: false, reason: 'exhausted' } : { ok: true };
}
function exhaustedNow() {
  const start = START();
  const floor = FLOOR();
  return state.exhausted || (start !== undefined && floor !== undefined && start - state.spent <= floor);
}

/** Record one call billed to the server's key. Called once per request actually sent (hedged duplicates included). */
export function recordServerSpend(credits: number) {
  state.spent += credits;
  save();
}
export function markExhausted() {
  state.exhausted = true;
  state.exhaustedAt = Date.now();
  save();
}
/** A request on the server's key succeeded: if it was marked used up, it is not any more. */
export function markWorking() {
  if (!state.exhausted) return;
  state.exhausted = false;
  state.exhaustedAt = undefined;
  save();
}
/** Marked used up long enough ago that one small request should check again; claiming it restarts the wait. */
export function claimRecheck(): boolean {
  if (!state.exhausted || Date.now() - (state.exhaustedAt ?? 0) < RECHECK_MS) return false;
  state.exhaustedAt = Date.now();
  save();
  return true;
}

export function usageSummary() {
  const start = START();
  return {
    estimated: true,
    since: state.since,
    spent: Math.round(state.spent * 100) / 100,
    start: start ?? null,
    left: start === undefined ? null : Math.max(0, Math.round((start - state.spent) * 100) / 100),
    exhausted: exhaustedNow(),
  };
}
