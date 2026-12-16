import context2024 from '../public/study/years/weather-2024.json' with { type: 'json' };
import context2026 from '../tests/fixtures/runtime/weather-2026.json' with { type: 'json' };
import { expect, test } from './test';

const MODEL = { era5: 'ERA5', gfs_global: 'GFS' } as const;

async function openDetection(page: import('@playwright/test').Page, id: string) {
  await page.getByText('Lista de detecções', { exact: true }).click();
  await page.getByRole('button', { name: `Selecionar detecção ${id}`, exact: true }).click();
  return page.getByRole('region', { name: 'Meteorologia da detecção' });
}

test('uma detecção de 2024 mostra clima ERA5 e silvicultura de 2023, com a fonte', async ({ page }) => {
  test.setTimeout(90_000);
  const record = context2024.records.find((r) => r.weather.status === 'available')!;
  await page.goto('/?view=map&period=2024');
  const weather = await openDetection(page, record.detection_id);
  await expect(weather.getByText('Estimativa de modelo · ERA5')).toBeVisible();
  await expect(weather.getByText(/Não comparável entre anos/)).toBeVisible();
  await expect(weather.getByLabel('Temperatura na hora da passagem')).not.toContainText('Indisponível');
  await page.getByText('Contexto de silvicultura').click();
  await expect(page.getByRole('heading', { name: 'Silvicultura · MapBiomas 2023' })).toBeVisible();
});

test('uma detecção de 2026 mostra o modelo usado e a máscara de 2025', async ({ page }) => {
  test.setTimeout(90_000);
  const record = context2026.records[context2026.records.length - 1];
  await page.goto('/?view=map&period=2026');
  const weather = await openDetection(page, record.detection_id);
  await expect(weather.getByText(`Estimativa de modelo · ${MODEL[record.weather.model as keyof typeof MODEL]}`)).toBeVisible();
  await page.getByText('Contexto de silvicultura').click();
  await expect(page.getByRole('heading', { name: 'Silvicultura · MapBiomas 2025' })).toBeVisible();
});

test('sem o arquivo de 2026 o painel diz como gerar, sem inventar valores', async ({ page }) => {
  test.setTimeout(90_000);
  await page.route('**/runtime/weather-*.json', (route) => route.fulfill({ status: 404 }));
  const record = context2026.records[0];
  await page.goto('/?view=map&period=2026');
  const weather = await openDetection(page, record.detection_id);
  await expect(weather.getByText(/ainda não foi gerado neste computador/)).toBeVisible();
  await expect(weather.getByLabel('Temperatura na hora da passagem')).toHaveCount(0);
});
