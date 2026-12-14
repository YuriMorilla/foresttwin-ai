import { expect, it } from 'vitest';
import { generateScenario, HOUR, START } from '../../../src/features/twin/scenario';
import { evaluateTwin } from '../../../src/features/twin/waterState';

it('replays the same measurements across 72 hours and hides future arrivals', () => {
  const rows = generateScenario();
  expect(generateScenario()).toEqual(rows);
  const frame = evaluateTwin(rows, START + 24 * HOUR);
  expect(frame.event).toBeNull();
  expect(frame.points.map(({ state }) => state)).toEqual(['before', 'before', 'before']);
  expect(frame.readings.every((row) => row.availableAt <= START + 24 * HOUR)).toBe(true);
  expect(rows.every((row) => row.data_origin === 'simulated')).toBe(true);
  expect(rows.at(-1)?.measuredAt).toBe(START + 72 * HOUR);
});

it('distinguishes a responsive probe, a fresh flat probe, and a stale probe', () => {
  const frame = evaluateTwin(generateScenario(), START + 36 * HOUR);
  expect(frame.points.map(({ state }) => state)).toEqual(['expected', 'inspect', 'stale']);
  expect(frame.points[1].moisture?.measuredAt).toBe(START + 35 * HOUR);
  expect(frame.points[2].moisture?.measuredAt).toBe(START + 23 * HOUR);
  expect(frame.points[2].moisture?.value).toBeGreaterThan(0);
});

it('waits for the response window and derives the result from the measurements', () => {
  const rows = generateScenario();
  expect(evaluateTwin(rows, START + 27 * HOUR).points[1].state).toBe('waiting');
  const changed = rows.map((row) => row.point === 'B' && row.variable === 'moisture'
    && row.measuredAt >= START + 24 * HOUR ? { ...row, value: row.value + 6 } : row);
  expect(evaluateTwin(changed, START + 36 * HOUR).points[1].state).toBe('expected');
  const dry = rows.filter((row) => row.variable !== 'rain');
  expect(evaluateTwin(dry, START + 36 * HOUR).points[1].state).toBe('before');
});
