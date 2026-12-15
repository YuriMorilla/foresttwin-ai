import { closePanel, expect, test } from './test';
import { readFile } from 'node:fs/promises';
import context from '../public/weather/detections.json' with { type: 'json' };
import live from '../tests/fixtures/runtime/inpe.json' with { type: 'json' };

const point = context.records.find((record) =>
  record.detection_id.startsWith('c2045644'),
)!;
const decimal = (value: number | null) =>
  value!.toLocaleString('pt-BR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

test('historical point opens its real GFS context from a marker and exports the matching hours', async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  await page.goto('/?view=study');
  await expect(
    page.getByRole('heading', { name: 'Histórico de 2025' }),
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Áreas da apresentação' }).getByRole('link'),
  ).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Apresentação' })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole('button', { name: 'Método e resultados' }),
  ).toHaveCount(0);
  const map = page.getByLabel('Mapa histórico das detecções INPE');
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  await page.getByText('Lista de detecções').click();
  await page
    .getByRole('button', { name: `Selecionar detecção ${point.detection_id}` })
    .click();
  const weather = page.getByRole('region', {
    name: 'Meteorologia da detecção',
  });
  await expect(
    weather.getByLabel('Temperatura na hora da passagem'),
  ).toContainText(`${decimal(point.series.at(-1)!.temperature_c)} °C`);
  await expect(
    weather.getByLabel('Umidade relativa na hora da passagem'),
  ).toContainText(`${decimal(point.series.at(-1)!.humidity_pct)} %`);
  await page.getByRole('button', { name: 'Fechar seleção' }).click();
  await expect(weather).toHaveCount(0);
  // Selecting the list centers the real marker; closing the panel preserves the map camera.
  const canvas = map.locator('canvas');
  const box = await canvas.boundingBox();
  await canvas.click({ position: { x: box!.width / 2, y: box!.height / 2 } });
  await expect(
    weather.getByRole('heading', { name: 'Meteorologia na passagem' }),
  ).toBeVisible();
  await expect(
    weather.getByLabel('Temperatura na hora da passagem'),
  ).toContainText(`${decimal(point.series.at(-1)!.temperature_c)} °C`);
  await weather.getByText('Fonte e rastreabilidade', { exact: true }).click();
  await expect(
    weather.getByRole('link', { name: 'Open-Meteo · NOAA GFS' }),
  ).toHaveAttribute('href', point.source_url);
  await expect(weather.getByText(point.sha256!, { exact: true })).toBeVisible();
  const downloading = page.waitForEvent('download');
  await weather
    .getByRole('button', { name: 'Baixar CSV meteorológico' })
    .click();
  const path = await (await downloading).path();
  const csv = await readFile(path!, 'utf8');
  expect(csv.trim().split(/\r?\n/)).toHaveLength(26);
  expect(csv).toContain(point.detection_id);
  expect(csv).toContain(point.observed_at);
  expect(csv).toContain('model_estimate');
  expect(csv).toContain(point.sha256);
  await weather
    .getByRole('heading', { name: 'Meteorologia na passagem' })
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('point-weather-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Fechar seleção' }).click();
  await closePanel(page, 'Detalhes do recorte');
  const mobileBox = await canvas.boundingBox();
  await canvas.click({
    position: { x: mobileBox!.width / 2, y: mobileBox!.height / 2 },
  });
  await expect(
    weather.getByLabel('Temperatura na hora da passagem'),
  ).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(map).toBeVisible();
  await page.screenshot({ path: info.outputPath('point-weather-mobile.png') });
});

test('weather failure leaves historical points usable and removed FireOps URLs return to monitor', async ({
  page,
}) => {
  await page.goto('/?view=operations');
  await expect(page.getByRole('heading', { name: 'Detecções recentes', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/view=map&period=7d/);
  await page.route('**/weather/detections.json', (route) =>
    route.fulfill({ status: 503, body: '{}' }),
  );
  await page.getByRole('button', { name: '2025', exact: true }).click();
  await page.getByText('Lista de detecções').click();
  await page
    .getByRole('button', { name: `Selecionar detecção ${point.detection_id}` })
    .click();
  await expect(
    page
      .getByRole('region', { name: 'Meteorologia da detecção' })
      .getByRole('alert'),
  ).toContainText('Meteorologia indisponível');
  await expect(
    page.getByLabel('Mapa histórico das detecções INPE'),
  ).toHaveAttribute('data-detection-count', '85');
  await expect(
    page.getByRole('button', { name: 'Fechar seleção' }),
  ).toBeVisible();
});

test('regional monitor refuses historical weather for a different passage of the same point ID', async ({
  page,
}) => {
  const batch = live.batches[0];
  const liveId = 'a'.repeat(64);
  await page.route('**/runtime/inpe.json', (route) =>
    route.fulfill({
      json: {
        ...live,
        detections: [
          {
            id: liveId,
            latitude: point.latitude,
            longitude: point.longitude,
            observed_at: batch.slot,
            available_at: batch.available_at,
            ingested_at: batch.available_at,
            municipality_code: '5000203',
            satellite: 'TEST',
            source_url: batch.source_url,
            sha256: batch.sha256,
            data_origin: 'external',
            kind: 'orbital_unconfirmed',
          },
        ],
      },
    }),
  );
  await page.route('**/runtime/inpe-30d.json', (route) => route.fulfill({ status: 404 }));
  // Only test data is adapted to the monitor's recent slot; source weather remains the real historical point.
  await page.route('**/weather/detections.json', (route) =>
    route.fulfill({
      json: {
        ...context,
        records: context.records.map((record) =>
          record.detection_id === point.detection_id
            ? { ...record, detection_id: liveId }
            : record,
        ),
      },
    }),
  );
  await page.goto('/?view=live');
  await page.getByRole('button', { name: /Água Clara.*TEST/ }).click();
  await expect(
    page.getByRole('region', { name: 'Meteorologia da detecção' }),
  ).toContainText('Aguardando coleta para esta detecção');
  await expect(
    page.getByLabel('Mapa regional do monitor INPE'),
  ).toHaveAttribute('data-detection-count', '1');
});
