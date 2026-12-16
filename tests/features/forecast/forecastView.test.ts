import { describe, expect, it } from 'vitest';
import { forecastView, viewChoropleth, type CalendarReference } from '../../../src/features/forecast/forecastView';

const H = 3600_000;
const T0 = Date.parse('2026-12-02T02:09:54Z');
const MUNICIPALITIES = [
  { code: '5008305', name: 'Três Lagoas' },
  { code: '5000203', name: 'Água Clara' },
];
const CALENDAR: CalendarReference = {
  modelVersion: 'gfs-reference-72h-v1',
  version: 'train-month-laplace-v1',
  monthProbabilities: { '12': 0.11, '1': 0.24 },
};

function row(code: string, name: string, asOf: number, probability: number | null) {
  return {
    id: `${code}-${asOf}`,
    municipality_code: code,
    municipality_name: name,
    as_of: new Date(asOf).toISOString(),
    horizon_end: new Date(asOf + 72 * H).toISOString(),
    status: probability === null ? ('abstained' as const) : ('issued' as const),
    probability,
    baseline_probability: probability === null ? null : 0.11,
  };
}
const ROWS = [
  row('5008305', 'Três Lagoas', T0 - 2 * H, 0.2),
  row('5008305', 'Três Lagoas', T0, 0.23),
  row('5000203', 'Água Clara', T0, 0.15),
];

describe('forecastView', () => {
  it('waits while nothing has answered yet', () => {
    expect(forecastView({ rows: null, missing: false, error: false, clock: T0, municipalities: MUNICIPALITIES, calendar: CALENDAR }).state).toBe('loading');
  });

  it('shows the model while an issuance is current', () => {
    const view = forecastView({ rows: ROWS, missing: false, error: false, clock: T0 + H, municipalities: MUNICIPALITIES, calendar: CALENDAR });
    expect(view.state).toBe('current');
    expect(view.municipalities[0]).toMatchObject({ code: '5008305', shown: { kind: 'model', probability: 0.23 }, last: null });
  });

  it('falls back to the calendar and greys out the last issuance once every horizon has ended', () => {
    const clock = T0 + 14 * 24 * H;
    const view = forecastView({ rows: ROWS, missing: false, error: false, clock, municipalities: MUNICIPALITIES, calendar: CALENDAR });
    expect(view.state).toBe('expired');
    expect(view.municipalities[0].shown).toEqual({ kind: 'calendar', probability: 0.11 });
    // The latest issuance of that municipality, not an older one.
    expect(view.municipalities[0].last).toMatchObject({ probability: 0.23, asOf: ROWS[1].as_of, age: 'há 14 dias' });
    expect(view.lastIssuedAt).toBe(ROWS[1].as_of);
  });

  it('uses the UTC month of the clock, like the live baseline', () => {
    const view = forecastView({ rows: [], missing: false, error: false, clock: Date.parse('2027-01-01T01:00:00Z'), municipalities: MUNICIPALITIES, calendar: CALENDAR });
    expect(view.municipalities[0].shown).toEqual({ kind: 'calendar', probability: 0.24 });
  });

  it('still shows the calendar reference when no snapshot was ever published', () => {
    const view = forecastView({ rows: null, missing: true, error: false, clock: T0, municipalities: MUNICIPALITIES, calendar: CALENDAR });
    expect(view.state).toBe('missing');
    expect(view.municipalities.map((m) => m.shown)).toEqual([
      { kind: 'calendar', probability: 0.11 },
      { kind: 'calendar', probability: 0.11 },
    ]);
    expect(view.municipalities.every((m) => m.last === null)).toBe(true);
  });

  it('keeps the calendar reference after a failed read, and null (never zero) without the model file', () => {
    expect(forecastView({ rows: null, missing: false, error: true, clock: T0, municipalities: MUNICIPALITIES, calendar: CALENDAR }).state).toBe('error');
    const view = forecastView({ rows: null, missing: false, error: true, clock: T0, municipalities: MUNICIPALITIES, calendar: null });
    expect(view.municipalities[0].shown).toEqual({ kind: 'calendar', probability: null });
  });

  it('reports a current abstention as such, with the calendar beside it', () => {
    const rows = [row('5008305', 'Três Lagoas', T0, null)];
    const view = forecastView({ rows, missing: false, error: false, clock: T0 + H, municipalities: MUNICIPALITIES, calendar: CALENDAR });
    expect(view.municipalities[0].shown).toMatchObject({ kind: 'abstained', calendar: 0.11 });
    expect(view.municipalities[1].shown).toEqual({ kind: 'calendar', probability: 0.11 });
  });
});

describe('viewChoropleth', () => {
  it('colours the model when current and labels the calendar fallback otherwise', () => {
    const current = forecastView({ rows: ROWS, missing: false, error: false, clock: T0 + H, municipalities: MUNICIPALITIES, calendar: CALENDAR });
    expect(viewChoropleth(current).title).toBe('Chance de detecção orbital em 72 h');
    expect(viewChoropleth(current).levels['5008305']).toBe(4);
    const expired = forecastView({ rows: ROWS, missing: false, error: false, clock: T0 + 20 * 24 * H, municipalities: MUNICIPALITIES, calendar: CALENDAR });
    const map = viewChoropleth(expired);
    expect(map.title).toBe('Referência de calendário · sem clima');
    expect(map.levels).toEqual({ '5008305': 3, '5000203': 3 });
  });

  it('leaves the map neutral when there is no number at all', () => {
    const view = forecastView({ rows: null, missing: true, error: false, clock: T0, municipalities: MUNICIPALITIES, calendar: null });
    expect(viewChoropleth(view).levels).toEqual({});
  });
});
