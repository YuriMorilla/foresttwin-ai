// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DetectionWeather } from '../../../src/features/weather/DetectionWeather';

// Deterministic fixtures, never published; complete 25-hour model-shaped context.
const detectionFixture = {
  id: 'test-point',
  latitude: -20,
  longitude: -52,
  observed_at: '2025-08-02T12:47:00Z',
};
function weatherFixture() {
  return {
    schema_version: 'foresttwin.detection-weather.v1',
    data_origin: 'external',
    kind: 'model_estimate',
    model: 'gfs_global',
    generated_at: '2026-12-02T00:00:00Z',
    records: [
      {
        detection_id: detectionFixture.id,
        latitude: -20,
        longitude: -52,
        observed_at: detectionFixture.observed_at,
        hour_at: '2025-08-02T12:00:00Z',
        status: 'available',
        source_url:
          'https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=-20&longitude=-52&start_date=2025-08-01&end_date=2025-08-02&models=gfs_global&timezone=UTC&wind_speed_unit=kmh',
        sha256: 'a'.repeat(64),
        retrieved_at: '2026-12-01T23:00:00Z',
        grid_latitude: -20.01,
        grid_longitude: -52.02,
        error: null,
        series: Array.from({ length: 25 }, (_, index) => ({
          at: new Date(Date.UTC(2025, 7, 1, 12 + index)).toISOString(),
          temperature_c: 20 + index / 2,
          humidity_pct: 80 - index,
          wind_kmh: 12,
          wind_direction_deg: 90,
          precipitation_mm: 0.5,
        })),
      },
    ],
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('shows model context for the selected passage, accessible history and complete CSV', async () => {
  vi.stubGlobal(
    'fetch',
    async () => new Response(JSON.stringify(weatherFixture())),
  );
  render(<DetectionWeather detection={detectionFixture} />);
  const region = screen.getByRole('region', {
    name: 'Meteorologia da detecção',
  });
  expect(await within(region).findByText('32,0 °C')).toBeTruthy();
  expect(within(region).getByText('12,0 mm')).toBeTruthy();
  expect(
    within(region).getByRole('img', { name: /Temperatura e umidade/ }),
  ).toBeTruthy();
  expect(
    within(region).getByText(/Estimativa GFS em célula de grade próxima/),
  ).toBeTruthy();
  expect(within(region).getAllByText(/12:47/).length).toBeGreaterThan(0);
  expect(
    within(region).getByRole('button', { name: /Baixar CSV meteorológico/ }),
  ).toBeTruthy();
});

it('never displays the previous point while a new point loads, even if the old request finishes last', async () => {
  let releaseOld!: (response: Response) => void;
  let releaseNew!: (response: Response) => void;
  let count = 0;
  vi.stubGlobal(
    'fetch',
    (url: string) =>
      // Live (runtime) contexts are not published here; the race is on the historical file.
      url === '/runtime/detection-weather.json'
        ? Promise.resolve(new Response('', { status: 404 }))
        : new Promise<Response>((resolve) => {
            if (++count === 1) releaseOld = resolve;
            else releaseNew = resolve;
          }),
  );
  const { rerender } = render(
    <DetectionWeather detection={detectionFixture} />,
  );
  rerender(
    <DetectionWeather detection={{ ...detectionFixture, id: 'new-point' }} />,
  );
  expect(screen.queryByText('32,0 °C')).toBeNull();
  await act(async () => {
    releaseNew(
      new Response(JSON.stringify({ ...weatherFixture(), records: [] })),
    );
  });
  expect(
    await screen.findByText(/Aguardando coleta para esta detecção/),
  ).toBeTruthy();
  await act(async () => {
    releaseOld(new Response(JSON.stringify(weatherFixture())));
  });
  expect(screen.queryByText('32,0 °C')).toBeNull();
});

it('keeps rain unknown when one hour is absent', async () => {
  const fixture = weatherFixture();
  fixture.records[0].status = 'partial';
  fixture.records[0].series[3].precipitation_mm = null as unknown as number;
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(fixture)));
  render(<DetectionWeather detection={detectionFixture} />);
  await screen.findByText('32,0 °C');
  expect(
    screen.getByLabelText('Chuva nas 24 horas anteriores').textContent,
  ).toContain('Indisponível');
  expect(screen.queryByText('0,0 mm')).toBeNull();
});

it('recovers explicitly from snapshot failures without blocking the selected detection', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
  const user = userEvent.setup();
  render(<DetectionWeather detection={detectionFixture} />);
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Meteorologia indisponível',
  );
  vi.stubGlobal(
    'fetch',
    async () => new Response(JSON.stringify(weatherFixture())),
  );
  await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  await waitFor(() => expect(screen.getByText('32,0 °C')).toBeTruthy());
});

it('removes already displayed values immediately when selecting another point', async () => {
  vi.stubGlobal(
    'fetch',
    async () => new Response(JSON.stringify(weatherFixture())),
  );
  const { rerender } = render(
    <DetectionWeather detection={detectionFixture} />,
  );
  await screen.findByText('32,0 °C');
  vi.stubGlobal('fetch', () => new Promise<Response>(() => {}));
  rerender(
    <DetectionWeather detection={{ ...detectionFixture, id: 'other-point' }} />,
  );
  expect(screen.queryByText('32,0 °C')).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('Carregando');
});

it('rechecks pending records and displays weather when the collector publishes the selected point', async () => {
  vi.useFakeTimers();
  let published = false;
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(
        JSON.stringify(
          published ? weatherFixture() : { ...weatherFixture(), records: [] },
        ),
      ),
  );
  render(<DetectionWeather detection={detectionFixture} />);
  await act(async () => {});
  expect(screen.getByRole('status').textContent).toContain('Aguardando coleta');
  published = true;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(120_000);
  });
  expect(screen.getByText('32,0 °C')).toBeTruthy();
});

it('rejects a snapshot with a forged source without showing its values', async () => {
  const fixture = weatherFixture();
  fixture.records[0].source_url = 'not a URL';
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(fixture)));
  render(<DetectionWeather detection={detectionFixture} />);
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Meteorologia indisponível',
  );
  expect(screen.queryByText('32,0 °C')).toBeNull();
});

it('shows a provider failure with provenance and a retry instead of measurement cards', async () => {
  const fixture = weatherFixture();
  fixture.records[0] = {
    ...fixture.records[0],
    status: 'unavailable',
    series: [],
    error: 'Provider returned no data' as unknown as null,
  };
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(fixture)));
  render(<DetectionWeather detection={detectionFixture} />);
  expect(
    await screen.findByText(
      'Dados meteorológicos indisponíveis nesta passagem',
    ),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy();
  expect(screen.getByText('Fonte e rastreabilidade')).toBeTruthy();
  expect(screen.queryByText('0,0 mm')).toBeNull();
  expect(screen.queryByLabelText('Temperatura na hora da passagem')).toBeNull();
});
