import { expect, test } from '@playwright/test';
import actual from '../public/live/inpe.json' with { type: 'json' };
import history from '../public/study/ms-2025.json' with { type: 'json' };
import { recentWindowFixture } from '../tests/fixtures/recentWindow';

test('24h/7d/30d share map, list and CSV selection; empty state opens a historical example', async ({ page }) => {
  test.setTimeout(60_000);
  const recent = recentWindowFixture();
  await page.route('**/live/inpe.json', (route) => route.fulfill({ json: actual }));
  await page.route('**/live/inpe-30d.json', (route) => route.fulfill({ json: recent }));
  await page.goto('/');
  const map = page.getByLabel('Mapa regional do monitor INPE');
  const windowSelect = page.getByRole('combobox', { name: 'Passagem do satélite' });
  await expect(windowSelect).toHaveValue('168');
  await expect(map).toHaveAttribute('data-detection-count', '1');
  await expect(page.getByRole('button', { name: /AQUA_M-T/ })).toBeVisible();
  await expect(page.getByText(/1 detecção na seleção/)).toBeVisible();
  const csvDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar CSV' }).click();
  const path = await (await csvDownload).path();
  const { readFile } = await import('node:fs/promises');
  expect(await readFile(path!, 'utf8')).toContain(recent.detections[0].id);

  await windowSelect.selectOption('24');
  await expect(map).toHaveAttribute('data-detection-count', '0');
  await expect(page.getByRole('heading', { name: 'Nenhuma detecção nos lotes obtidos, cobertura parcial' })).toBeVisible();
  await expect(page.getByRole('button', { name: /AQUA_M-T/ })).toHaveCount(0);
  await windowSelect.selectOption('720');
  await expect(map).toHaveAttribute('data-detection-count', '1');
  await expect(page.getByRole('button', { name: /AQUA_M-T/ })).toBeVisible();
  await windowSelect.selectOption('24');
  await expect(map).toHaveAttribute('data-detection-count', '0');
  await page.getByRole('button', { name: 'Ver uma detecção no histórico' }).click();
  await expect(page).toHaveURL(/view=study/);
  await expect(page.getByText('Exemplo histórico real · detecção orbital INPE de 2025 · não incluída no monitor recente.')).toBeVisible();
  await expect(page.getByText('Detecção orbital não confirmada')).toBeVisible();
  expect(recent.detections[0].id).not.toBe(history.detections[0].id);
});
