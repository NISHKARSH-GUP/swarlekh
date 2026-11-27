// Replays saved provider responses (fixtures/responses) through the real matcher. Free and repeatable.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { scoreGolden, TARGETS, type GoldenResponse } from '../../shared/golden';

const dir = 'fixtures/responses';
const clips = JSON.parse(readFileSync('fixtures/golden.json', 'utf8')).clips;
const responses: GoldenResponse[] = existsSync(dir)
  ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')))
  : [];

describe.skipIf(responses.length === 0)('golden set replay', () => {
  const s = scoreGolden(clips, responses);
  it(`command match rate ≥ ${TARGETS.commandMatchRate * 100}%`, () => expect(s.commandMatchRate).toBeGreaterThanOrEqual(TARGETS.commandMatchRate));
  it('no wrong destructive actions', () => expect(s.rows.filter((r) => r.wrongDestructive)).toEqual([]));
  it('recognition p95 under the feedback budget', () => expect(s.sttP95Ms).toBeLessThan(TARGETS.feedbackP95Ms));
});
