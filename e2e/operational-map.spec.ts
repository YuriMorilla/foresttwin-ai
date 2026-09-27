import { expect, test } from '@playwright/test';
import { createDemoScenario } from '../src/demo/scenario';

function mixedScenario() {
  const demo = createDemoScenario();
  return {
    ...demo,
    data_origin: 'external' as const,
    plots: demo.plots.map((plot, index) => index === 0 ? { ...plot, data_origin: 'external' as const } : plot),
    detections: demo.detections.map((detection, index) => index === 0 ? { ...detection, data_origin: 'external' as const } : detection),
    sensors: demo.sensors.map((sensor) => ({ ...sensor, data_origin: 'external' as const })),
  };
}

test.beforeEach(async ({ page }) => {
  await page.route('https://tiles.maps.eox.at/**', (route) => route.abort());
  await page.goto('/');
});

test('desktop operator searches, changes layers, and inspects a plot', async ({ page }, testInfo) => {
  const map = page.getByLabel('Mapa operacional de talhões e detecções orbitais não confirmadas');
  await expect(map).toBeVisible();
  await expect(page.getByText('Dados simulados — demonstração').first()).toBeVisible();
  await expect(page.getByText('Imagem de satélite indisponível')).toBeVisible();
  const notice = page.getByText('Imagem de satélite indisponível');
  const noticeBox = await notice.boundingBox();
  const hudBox = await page.getByRole('complementary', { name: 'Controles operacionais' }).boundingBox();
  expect(noticeBox).not.toBeNull();
  expect(hudBox).not.toBeNull();
  expect(noticeBox!.x).toBeGreaterThanOrEqual(hudBox!.x + hudBox!.width);

  const hud = page.getByRole('complementary', { name: 'Controles operacionais' });
  await hud.getByRole('checkbox', { name: 'Sensores' }).check();
  await expect(hud.getByRole('checkbox', { name: 'Sensores' })).toBeChecked();
  await hud.getByRole('radio', { name: 'Heatmap' }).check();
  await expect(hud.getByRole('radio', { name: 'Heatmap' })).toBeChecked();
  await hud.getByRole('textbox', { name: 'Pesquisar talhão' }).fill('plot-02');
  await expect(hud.getByRole('button', { name: /Talhão 02/ })).toBeVisible();
  await hud.getByRole('button', { name: /Talhão 02/ }).click();
  const panel = page.getByRole('dialog', { name: 'Contexto do Talhão 02' });
  await expect(panel).toBeVisible();
  await expect(panel.getByText('Detecção orbital não confirmada')).toBeVisible();
  await expect(panel.getByText('Validação humana necessária')).toBeVisible();
  await expect(map).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('desktop-operator.png'), fullPage: true });
});

test('clicking a rendered demo plot selects it on the map', async ({ page }) => {
  const map = page.getByLabel('Mapa operacional de talhões e detecções orbitais não confirmadas');
  await expect(map).toBeVisible();
  await expect(page.getByText('Imagem de satélite indisponível')).toBeVisible();
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  await map.click({ position: { x: 700, y: 410 } });
  await expect(page.getByRole('dialog', { name: 'Contexto do Talhão 03' })).toBeVisible();
});

test('HUD selection recenters a plot after the map is panned away', async ({ page }) => {
  const map = page.getByLabel('Mapa operacional de talhões e detecções orbitais não confirmadas');
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  await page.mouse.move(950, 490);
  await page.mouse.down();
  await page.mouse.move(350, 490, { steps: 8 });
  await page.mouse.up();

  const hud = page.getByRole('complementary', { name: 'Controles operacionais' });
  await hud.getByRole('textbox', { name: 'Pesquisar talhão' }).fill('plot-02');
  await hud.getByRole('button', { name: /Talhão 02/ }).click();
  const panel = page.getByRole('dialog', { name: 'Contexto do Talhão 02' });
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Fechar contexto' }).click();
  await map.click({ position: { x: 720, y: 410 } });
  await expect(page.getByRole('dialog', { name: 'Contexto do Talhão 02' })).toBeVisible();
});

test('reselecting the same HUD plot recenters it after another pan', async ({ page }) => {
  const map = page.getByLabel('Mapa operacional de talhões e detecções orbitais não confirmadas');
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  const hud = page.getByRole('complementary', { name: 'Controles operacionais' });
  await hud.getByRole('textbox', { name: 'Pesquisar talhão' }).fill('plot-02');
  const plotButton = hud.getByRole('button', { name: /Talhão 02/ });
  await plotButton.click();
  await expect(page.getByRole('dialog', { name: 'Contexto do Talhão 02' })).toBeVisible();
  await page.mouse.move(950, 490);
  await page.mouse.down();
  await page.mouse.move(350, 490, { steps: 8 });
  await page.mouse.up();
  await plotButton.click();
  await page.getByRole('button', { name: 'Fechar contexto' }).click();
  await map.click({ position: { x: 720, y: 410 } });
  await expect(page.getByRole('dialog', { name: 'Contexto do Talhão 02' })).toBeVisible();
});

test('mobile keeps an exposed map when the plot bottom sheet opens', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const map = page.getByLabel('Mapa operacional de talhões e detecções orbitais não confirmadas');
  await expect(map).toBeVisible();
  const hud = page.getByRole('complementary', { name: 'Controles operacionais' });
  await hud.getByRole('textbox', { name: 'Pesquisar talhão' }).fill('plot-02');
  await hud.getByRole('button', { name: /Talhão 02/ }).click();
  const panel = page.getByRole('dialog', { name: 'Contexto do Talhão 02' });
  await expect(panel).toBeVisible();
  const mapBox = await map.boundingBox();
  const panelBox = await panel.boundingBox();
  expect(mapBox).not.toBeNull();
  expect(panelBox).not.toBeNull();
  expect(panelBox!.y - mapBox!.y).toBeGreaterThan(120);
  const imageryCredit = page.getByText(/Imagem base:.*mosaico Sentinel-2 de 2020/);
  await expect(imageryCredit).toBeVisible();
  const creditBox = await imageryCredit.boundingBox();
  expect(creditBox).not.toBeNull();
  expect(creditBox!.y + creditBox!.height).toBeLessThanOrEqual(panelBox!.y);
  await expect(map).toHaveAttribute('data-render-ready', 'true');
  await page.screenshot({ path: testInfo.outputPath('mobile-before-map-click.png'), fullPage: true });
  await map.click({ position: { x: 280, y: 106 } });
  await expect(page.getByRole('dialog', { name: 'Contexto do Talhão 03' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('mobile-operator.png'), fullPage: true });
});

for (const width of [390, 900]) {
  test(`selected mixed-origin map keeps its provenance key visible at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('http://127.0.0.1:4174/v1/operational-map?**', (route) => route.fulfill({ json: mixedScenario() }));
    await page.goto('http://127.0.0.1:4174/');
    await expect(page.getByText('Modo API HTTP')).toBeVisible();
    await expect(page.getByText('Dados mistos — incluem simulações').first()).toBeVisible();

    const hud = page.getByRole('complementary', { name: 'Controles operacionais' });
    await hud.getByRole('button', { name: /Talhão 02/ }).click();
    const panel = page.getByRole('dialog', { name: 'Contexto do Talhão 02' });
    await expect(panel).toBeVisible();
    const key = panel.getByRole('region', { name: 'Proveniência dos símbolos no mapa' });
    await expect(key).toBeVisible();
    for (const label of ['Detecção simulada', 'Detecção externa', 'Sensor simulado', 'Sensor externo', 'Talhão simulado: contorno tracejado']) {
      await expect(key.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(key.locator('.map-origin-detection.simulated')).toHaveCSS('background-color', 'rgb(243, 127, 59)');
    await expect(key.locator('.map-origin-detection.external')).toHaveCSS('background-color', 'rgb(214, 101, 215)');
    await expect(key.locator('.map-origin-sensor.simulated')).toHaveCSS('background-color', 'rgb(125, 217, 232)');
    await expect(key.locator('.map-origin-sensor.external')).toHaveCSS('background-color', 'rgb(108, 142, 255)');
    await expect(key.locator('.map-origin-plot')).toHaveCSS('border-top-style', 'dashed');
    await expect(key.getByText('No heatmap, somente detecções externas contribuem; as simuladas continuam como pontos.')).toBeVisible();

    const panelBox = await panel.boundingBox();
    const keyBox = await key.boundingBox();
    expect(panelBox).not.toBeNull();
    expect(keyBox).not.toBeNull();
    expect(keyBox!.y).toBeGreaterThanOrEqual(panelBox!.y);
    expect(keyBox!.y + keyBox!.height).toBeLessThanOrEqual(panelBox!.y + panelBox!.height);
    const credit = page.getByText(/Imagem base:.*mosaico Sentinel-2 de 2020/);
    await expect(credit).toBeVisible();
    const creditBox = await credit.boundingBox();
    expect(creditBox).not.toBeNull();
    if (width <= 900) {
      expect(creditBox!.y + creditBox!.height).toBeLessThanOrEqual(panelBox!.y);
      const mapBox = await page.getByLabel('Mapa operacional de talhões e detecções orbitais não confirmadas').boundingBox();
      expect(mapBox).not.toBeNull();
      expect(panelBox!.y - mapBox!.y).toBeGreaterThan(120);
    } else {
      expect(creditBox!.x + creditBox!.width).toBeLessThanOrEqual(panelBox!.x);
    }
    await page.screenshot({ path: testInfo.outputPath(`mixed-selected-${width}.png`), fullPage: true });
  });
}

for (const width of [701, 900, 1050]) {
  test(`selected tablet keeps the satellite fallback message readable at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('http://127.0.0.1:4174/v1/operational-map?**', (route) => route.fulfill({ json: mixedScenario() }));
    await page.goto('http://127.0.0.1:4174/');
    const hud = page.getByRole('complementary', { name: 'Controles operacionais' });
    await hud.getByRole('button', { name: /Talhão 02/ }).click();
    const panel = page.getByRole('dialog', { name: 'Contexto do Talhão 02' });
    const key = panel.getByRole('region', { name: 'Proveniência dos símbolos no mapa' });
    await expect(key).toBeVisible();
    const notice = width <= 900 ? page.locator('.operational-map-notice') : panel.getByRole('status');
    await expect(notice).toContainText('Imagem de satélite indisponível');
    await expect(notice).toContainText('Base cartográfica simplificada ativa');
    await expect(notice).toBeVisible();
    if (width > 900) await expect(page.locator('.operational-map-notice')).toBeHidden();
    await expect(page.getByLabel('Mapa operacional de talhões e detecções orbitais não confirmadas')).toHaveAttribute('data-render-ready', 'true');

    const panelBox = await panel.boundingBox();
    const noticeBox = await notice.boundingBox();
    const keyBox = await key.boundingBox();
    const hudBox = await hud.boundingBox();
    const headerBox = await page.locator('.workspace-header').boundingBox();
    expect(panelBox).not.toBeNull();
    expect(noticeBox).not.toBeNull();
    expect(keyBox).not.toBeNull();
    expect(hudBox).not.toBeNull();
    expect(headerBox).not.toBeNull();
    expect(panelBox!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height);
    if (width <= 900) {
      expect(noticeBox!.y + noticeBox!.height).toBeLessThanOrEqual(panelBox!.y);
      expect(panelBox!.width).toBeGreaterThanOrEqual(width - 1);
    } else {
      expect(noticeBox!.x).toBeGreaterThanOrEqual(panelBox!.x);
      expect(noticeBox!.x + noticeBox!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width);
      expect(noticeBox!.y).toBeGreaterThanOrEqual(keyBox!.y + keyBox!.height);
      expect(noticeBox!.y + noticeBox!.height).toBeLessThanOrEqual(panelBox!.y + panelBox!.height);
      expect(hudBox!.x + hudBox!.width).toBeLessThanOrEqual(panelBox!.x);
    }
    await page.screenshot({ path: testInfo.outputPath(`tablet-fallback-${width}.png`), fullPage: true });
  });
}

for (const width of [701, 900, 901]) {
  test(`selected responsive map keeps usable geography and imagery credits at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('http://127.0.0.1:4174/v1/operational-map?**', (route) => route.fulfill({ json: mixedScenario() }));
    await page.goto('http://127.0.0.1:4174/');
    const hud = page.getByRole('complementary', { name: 'Controles operacionais' });
    await hud.getByRole('button', { name: /Talhão 02/ }).click();
    const panel = page.getByRole('dialog', { name: 'Contexto do Talhão 02' });
    const key = panel.getByRole('region', { name: 'Proveniência dos símbolos no mapa' });
    const map = page.getByLabel('Mapa operacional de talhões e detecções orbitais não confirmadas');
    const credits = page.locator('.operational-map-credits');
    await expect(key).toBeVisible();
    await expect(map).toHaveAttribute('data-render-ready', 'true');
    await expect(credits).toContainText('EOxCloudless');
    await expect(credits).toContainText('mosaico Sentinel-2 de 2020');
    await expect(credits).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Fazenda' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Período de observação' })).toBeVisible();

    const mapBox = await map.boundingBox();
    const panelBox = await panel.boundingBox();
    const hudBox = await hud.boundingBox();
    const creditBox = await credits.boundingBox();
    const keyBox = await key.boundingBox();
    const headerBox = await page.locator('.workspace-header').boundingBox();
    expect(mapBox && panelBox && hudBox && creditBox && keyBox && headerBox).toBeTruthy();
    expect(panelBox!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height);
    expect(keyBox!.y + keyBox!.height).toBeLessThanOrEqual(panelBox!.y + panelBox!.height);
    if (width <= 900) {
      expect(panelBox!.width).toBeGreaterThanOrEqual(width - 1);
      expect(panelBox!.y - mapBox!.y).toBeGreaterThanOrEqual(180);
      expect(panelBox!.width * (panelBox!.y - mapBox!.y)).toBeGreaterThanOrEqual(width * 180);
      expect(creditBox!.y + creditBox!.height).toBeLessThanOrEqual(panelBox!.y);
      const warning = page.locator('.operational-map-notice');
      await expect(warning).toBeVisible();
      const warningBox = await warning.boundingBox();
      expect(warningBox).not.toBeNull();
      expect(warningBox!.y + warningBox!.height).toBeLessThanOrEqual(creditBox!.y);
    } else {
      expect(panelBox!.x - hudBox!.x - hudBox!.width).toBeGreaterThanOrEqual(300);
      expect(creditBox!.x + creditBox!.width).toBeLessThanOrEqual(panelBox!.x);
      await expect(panel.getByRole('status')).toContainText('Imagem de satélite indisponível');
    }
    await page.screenshot({ path: testInfo.outputPath(`responsive-selected-${width}.png`), fullPage: true });
    if (width <= 900) {
      await map.click({ position: { x: width === 701 ? 440 : 540, y: 105 } });
      await expect(page.getByRole('dialog', { name: 'Contexto do Talhão 03' })).toBeVisible();
    }
  });
}
