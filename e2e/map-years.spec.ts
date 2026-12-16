import y2024 from '../public/study/years/ms-2024.json' with { type: 'json' };
import y2026 from '../tests/fixtures/runtime/inpe-2026.json' with { type: 'json' };
import { expect, test } from './test';

test('o seletor de ano abre 2021 a 2026, com papel no protocolo e ano corrente parcial', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?view=map&period=2025');
  const year = page.getByLabel('Ano');
  await expect(year.locator('option')).toHaveText(['2026 (até hoje)', '2025', '2024', '2023', '2022', '2021']);

  await year.selectOption('2024');
  await expect(page).toHaveURL(/view=map&period=2024/);
  await expect(page.getByRole('heading', { name: 'Histórico de 2024' })).toBeVisible();
  await expect(page.getByText(/auditado e excluído do treino e da avaliação/)).toBeVisible();
  await expect(page.getByText(`${y2024.detections.length} detecções no período`)).toBeVisible();
  const map = page.getByLabel('Mapa histórico das detecções INPE');
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  await expect(map).toHaveAttribute('data-detection-count', String(y2024.detections.length));

  await year.selectOption('2026');
  const through = y2026.coverage.through.split('-').reverse().join('/');
  await expect(page.getByRole('heading', { name: `2026 até ${through}` })).toBeVisible();
  await expect(page.getByText(/Fora do protocolo do modelo/)).toBeVisible();
  await expect(page.getByText(/ano parcial/)).toBeVisible();
  await expect(page.getByText(`${y2026.detections.length} detecções no período`)).toBeVisible();

  // Recent windows stay as buttons; picking one clears the year.
  await page.getByRole('toolbar', { name: 'Período e camadas do mapa' }).getByRole('button', { name: '7 dias', exact: true }).click();
  await expect(page).toHaveURL(/period=7d/);
  await expect(year).toHaveValue('');
});
