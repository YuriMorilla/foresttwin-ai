import { expect, test } from '@playwright/test';

test('actual INPE/IBGE export renders, filters and preserves demo state', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Talhão 02/ }).click();
  await page.getByLabel('Modo de visualização').selectOption('study');
  await expect(page.getByText('85 detecções no período', { exact: true })).toBeVisible();
  const map = page.getByLabel('Mapa regional do estudo MS');
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  await expect(map).toHaveAttribute('data-municipality-count', '5');
  await expect(map).toHaveAttribute('data-detection-count', '85');
  await expect(page.getByText(/A coordenada representa o centro do pixel/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('study-desktop-observations.png'), fullPage: true });
  await page.getByText('Inspecionar 85 detecções não confirmadas').click();
  await page.getByRole('button', { name: /Selecionar detecção c2045644/ }).click();
  await expect(page.getByRole('region', { name: 'Seleção do estudo' })).toBeInViewport();
  await expect(page.getByText('2025-01-05T17:49:00Z')).toBeVisible();
  await expect(page.getByText('2026-10-16T01:14:30.760585Z', { exact: true })).toBeVisible();
  await page.getByLabel('Até (UTC)').fill('2025-01-05');
  await expect(page.getByText('1 detecção no período', { exact: true })).toBeVisible();
  await expect(map).toHaveAttribute('data-detection-count', '1');
  await page.getByRole('button', { name: 'Método e resultados' }).click();
  await expect(page.getByText('G2 não atingido')).toBeVisible();
  await expect(page.getByRole('row', { name: /Precisão orçamento top 5 Indefinido/ })).toContainText('Indefinido (null)');
  await page.screenshot({ path: testInfo.outputPath('study-desktop.png'), fullPage: true });
  await page.getByLabel('Modo de visualização').selectOption('operations');
  await expect(page.getByRole('dialog', { name: 'Contexto do Talhão 02' })).toBeVisible();
  await expect(page.getByText('Dados simulados — demonstração').first()).toBeVisible();
});
test('map canvas selects a municipality and mobile retains visible geography', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByLabel('Modo de visualização').selectOption('study');
  const map = page.getByLabel('Mapa regional do estudo MS');
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  // The regional polygons cover the center of the fitted geographic bounds.
  await map.click({ position: { x: 195, y: 140 } });
  await expect(page.getByRole('region', { name: 'Seleção do estudo' })).toBeVisible();
  const mapBox = await map.boundingBox();
  const panelBox = await page.getByRole('complementary', { name: 'Contexto regional' }).boundingBox();
  expect(mapBox && panelBox).toBeTruthy();
  expect(mapBox!.height).toBeGreaterThanOrEqual(220);
  expect(panelBox!.y).toBeGreaterThanOrEqual(mapBox!.y + mapBox!.height - 1);
  await page.screenshot({ path: testInfo.outputPath('study-mobile.png'), fullPage: true });
});
test('HTTP or mixed-build failure keeps study error without fictional points', async ({ page }) => {
  await page.route('**/study/evaluation-2025.json', (route) => route.fulfill({ status: 503, body: '{}' }));
  await page.goto('/');
  await page.getByLabel('Modo de visualização').selectOption('study');
  await expect(page.getByRole('alert')).toContainText('Estudo indisponível');
  await expect(page.getByLabel('Mapa regional do estudo MS')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Selecionar município/ })).toHaveCount(0);
});
