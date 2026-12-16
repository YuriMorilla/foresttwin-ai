import urban from '../public/study/urban.json' with { type: 'json' };
import { expect, test } from './test';

for (const theme of ['light', 'dark'] as const) {
  test(`plantios translúcidos só a partir do zoom legível, cidades em cinza com nome (${theme})`, async ({ page }) => {
    test.setTimeout(90_000);
    const styleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && /color expected|non-existing layer/.test(message.text())) styleErrors.push(message.text());
    });
    await page.addInitScript((value) => localStorage.setItem('foresttwin.theme', value), theme);
    await page.goto('/?view=map&period=2025');
    const map = page.getByLabel('Mapa histórico das detecções INPE');
    await expect(map).toHaveAttribute('data-render-ready', 'true');
    await expect(map).toHaveAttribute('data-urban-ready', 'true');
    const key = page.getByLabel('Legenda do mapa');
    await expect(key.getByText('Área urbana · IBGE 2019 + OSM')).toBeVisible();
    await expect(page.locator('.map-seat-label')).toHaveText(urban.seats.map((seat) => seat.name));

    await page.getByRole('toolbar', { name: 'Período e camadas do mapa' }).getByLabel('Plantios').check();
    await expect(map).toHaveAttribute('data-silviculture-ready', 'true');
    await expect(key.getByText(/Plantio · MapBiomas 2025 · ~30 m · aproxime o mapa para ver/)).toBeVisible();
    const zoomIn = page.getByRole('button', { name: 'Zoom in' });
    for (let step = 0; step < 4 && (await key.getByText(/aproxime o mapa/).count()); step += 1) {
      await zoomIn.click();
      await page.waitForTimeout(400);
    }
    await expect(key.getByText(/aproxime o mapa/)).toHaveCount(0);
    await expect(key.getByText('Plantio · MapBiomas 2025 · ~30 m', { exact: true })).toBeVisible();
    expect(styleErrors).toEqual([]);
  });
}
