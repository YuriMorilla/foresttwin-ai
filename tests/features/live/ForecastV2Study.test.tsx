// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ForecastV2Study, V2_EVALUATION_URL } from '../../../src/features/live/ForecastV2Study';

const verdict = (name: string) => ({
  verdict: name,
  test_ap: 0.19,
  test_brier: 0.058,
  ap_delta_95: [-0.02, 0.01],
  brier_delta_95: [-0.001, 0.002],
});
const evaluation = {
  schema_version: 'foresttwin.forecast-evaluation.v2',
  model_version: 'gfs-reference-72h-v2',
  status: 'exploratory_retrospective_shadow',
  metrics: { test: { calendar: { ap: 0.192, brier: 0.0585 } } },
  conclusion: {
    operationally_validated: false,
    test_already_examined: true,
    beats_calendar: [],
    verdicts: {
      drought: verdict('not_distinguishable_from_calendar'),
      weather: verdict('partial'),
      full: verdict('not_distinguishable_from_calendar'),
    },
    text: 'Nenhum conjunto de features supera calendário + município no teste 2025.',
  },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows the honest v2 conclusion and per-set intervals', async () => {
  const fetch = vi.fn(async () => Response.json(evaluation));
  vi.stubGlobal('fetch', fetch);
  render(<ForecastV2Study />);
  expect(await screen.findByText(/Nenhum conjunto de features supera/)).toBeTruthy();
  expect(fetch).toHaveBeenCalledWith(V2_EVALUATION_URL, expect.anything());
  expect(screen.getByText('Calendário + seca')).toBeTruthy();
  expect(screen.getAllByText('-0.0200 a 0.0100')).toHaveLength(3);
  expect(screen.getByText('Ganho só em uma métrica')).toBeTruthy();
  expect(screen.getByText(/sombra, não usado/)).toBeTruthy();
});

it('rejects an evaluation that claims operational validation', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        ...evaluation,
        conclusion: { ...evaluation.conclusion, operationally_validated: true },
      }),
    ),
  );
  render(<ForecastV2Study />);
  expect((await screen.findByRole('alert')).textContent).toBe('Avaliação da v2 indisponível.');
});

it('accepts the published v2 evaluation and its conclusion matches the verdicts', async () => {
  const { readFile } = await import('node:fs/promises');
  const { v2EvaluationSchema } = await import('../../../src/features/live/ForecastV2Study');
  const published = v2EvaluationSchema.parse(
    JSON.parse(await readFile('public/forecast/v2/evaluation.json', 'utf8')),
  );
  const winners = Object.entries(published.conclusion.verdicts)
    .filter(([, value]) => value.verdict === 'beats_calendar')
    .map(([name]) => name);
  expect(published.conclusion.beats_calendar).toEqual(winners);
  if (winners.length === 0) expect(published.conclusion.text).toMatch(/^Nenhum conjunto/);
});
