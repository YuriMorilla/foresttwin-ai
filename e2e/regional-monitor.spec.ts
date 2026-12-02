import { expect, test } from '@playwright/test';

test('regional monitor loads public sources and history keeps silviculture controls', async ({
  page,
}, info) => {
  test.setTimeout(60000);
  await page.goto('/');
  await page.getByLabel('Modo de visualização').selectOption('live');
  await expect(
    page.getByRole('heading', { name: 'Monitor regional', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Meteorologia', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Condições meteorológicas' }),
  ).toBeVisible();
  await expect(
    page.getByText('Meteorologia · 5/5 pontos atualizados'),
  ).toBeVisible();
  await expect(page.locator('.weather-card')).toHaveCount(5);
  await expect(
    page
      .locator('.weather-card')
      .filter({ hasText: 'Três Lagoas' })
      .getByText('°C', { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByLabel('Mapa regional do monitor INPE'),
  ).toHaveAttribute('data-silviculture-ready', 'true', { timeout: 30000 });
  await page.screenshot({
    path: info.outputPath('weather-real.png'),
    fullPage: true,
  });
  await expect(
    page.getByRole('heading', { name: 'Estações INMET' }),
  ).toBeVisible();
  await expect(
    page.getByText('Três Lagoas · Indisponível', { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Detecções', exact: true }).click();
  await page.getByText('Diário local · 0 registros', { exact: true }).click();
  await expect(
    page.getByRole('button', { name: /Exportar.*revisões locais/ }),
  ).toBeDisabled();
  await expect(
    page.getByLabel('Mapa regional do monitor INPE'),
  ).toHaveAttribute('data-render-ready', 'true');
  await expect(
    page.getByLabel('Mapa regional do monitor INPE'),
  ).toHaveAttribute('data-silviculture-ready', 'true', { timeout: 30000 });
  await page.screenshot({
    path: info.outputPath('regional-monitor.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath('regional-monitor-mobile.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel('Modo de visualização').selectOption('study');
  const silviculture = page.getByRole('checkbox', {
    name: /Silvicultura · MapBiomas/,
  });
  await expect(silviculture).toBeEnabled({ timeout: 30000 });
  await silviculture.uncheck();
  await expect(silviculture).not.toBeChecked();
  await silviculture.check();
  await expect(
    page.getByLabel('Mapa histórico das detecções INPE'),
  ).toHaveAttribute('data-silviculture-ready', 'true', { timeout: 30000 });
  await page.screenshot({
    path: info.outputPath('silviculture.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(silviculture).toBeVisible();
  await silviculture.uncheck();
  await expect(silviculture).not.toBeChecked();
  await silviculture.check();
  await page.screenshot({
    path: info.outputPath('silviculture-mobile.png'),
    fullPage: true,
  });
});
