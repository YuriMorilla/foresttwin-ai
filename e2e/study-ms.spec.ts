import { expect, test } from './test';

test('actual INPE/IBGE export renders and filters without removed workspaces', async ({
  page,
}, testInfo) => {
  await page.goto('/?view=study');
  await expect(
    page.getByText('85 detecções no período', { exact: true }),
  ).toBeVisible();
  const map = page.getByLabel('Mapa histórico das detecções INPE');
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  await expect(map).toHaveAttribute('data-municipality-count', '5');
  await expect(map).toHaveAttribute('data-detection-count', '85');
  await expect(
    page.getByText(/A coordenada representa o centro do pixel/),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('study-desktop-observations.png'),
    fullPage: true,
  });
  await page.getByText('Lista de detecções').click();
  await page
    .getByRole('button', { name: /Selecionar detecção c2045644/ })
    .click();
  await expect(
    page.getByRole('region', { name: 'Seleção do estudo' }),
  ).toBeInViewport();
  await page
    .getByText('Origem e detalhes do registro', { exact: true })
    .click();
  await expect(page.getByText('2025-01-05T17:49:00Z')).toBeVisible();
  await expect(
    page.getByText('2026-10-16T01:14:30.760585Z', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Até (UTC)').fill('2025-01-05');
  await expect(
    page.getByText('1 detecção no período', { exact: true }),
  ).toBeVisible();
  await expect(map).toHaveAttribute('data-detection-count', '1');
  await expect(
    page.getByRole('button', { name: 'Método e resultados' }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Apresentação' })).toHaveCount(
    0,
  );
  await expect(page.getByRole('option', { name: /FireOps/ })).toHaveCount(0);
});
test('map canvas selects a municipality and mobile retains visible geography', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?view=study');
  const map = page.getByLabel('Mapa histórico das detecções INPE');
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  // The regional polygons cover the center of the fitted geographic bounds.
  await map.click({ position: { x: 195, y: 140 } });
  await expect(
    page.getByRole('region', { name: 'Seleção do estudo' }),
  ).toBeVisible();
  const mapBox = await map.boundingBox();
  const panelBox = await page
    .getByRole('complementary', { name: 'Lista de observações' })
    .boundingBox();
  expect(mapBox && panelBox).toBeTruthy();
  expect(mapBox!.height).toBeGreaterThanOrEqual(220);
  // Below 768 px the detail panel is a bottom sheet that opens on selection and
  // leaves at least the upper 40% of the screen for the map.
  expect(panelBox!.y).toBeGreaterThanOrEqual(844 * 0.4);
  await expect(page.getByRole('button', { name: 'Detalhes do recorte', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await page.screenshot({
    path: testInfo.outputPath('study-mobile.png'),
    fullPage: true,
  });
});
test('HTTP or mixed-build failure keeps study error without fictional points', async ({
  page,
}) => {
  await page.route('**/study/evaluation-2025.json', (route) =>
    route.fulfill({ status: 503, body: '{}' }),
  );
  await page.goto('/?view=study');
  await expect(page.getByRole('alert')).toContainText('Histórico indisponível');
  await expect(
    page.getByLabel('Mapa histórico das detecções INPE'),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Selecionar município/ }),
  ).toHaveCount(0);
});
