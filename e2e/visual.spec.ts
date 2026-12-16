import { expect, test } from './test';

// Reference screenshots of the four areas, light and dark, desktop and phone.
// Baselines are rendered on Windows (fonts and WebGL rasterize differently per
// OS), so CI skips the @visual tag; run `pnpm test:visual` locally and
// `pnpm test:visual --update-snapshots` after an intended visual change.
const AREAS = [
  ['historico', 'study', 'Mapa histórico das detecções INPE'],
  ['monitor', 'live', 'Mapa regional do monitor INPE'],
  ['previsao', 'forecast', 'Mapa regional do monitor INPE'],
  ['laboratorio', 'twin', null],
] as const;
const VIEWPORTS = [
  [1440, 900],
  [390, 844],
] as const;

for (const theme of ['light', 'dark'] as const) {
  for (const [width, height] of VIEWPORTS) {
    for (const [name, view, mapLabel] of AREAS) {
      test(`${name} ${width}px ${theme} @visual`, async ({ page }) => {
        test.setTimeout(60_000);
        // One hour after the fixture collection: source freshness is stable.
        await page.clock.setFixedTime(new Date('2026-12-02T23:40:00Z'));
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height });
        await page.goto(`/?view=${view}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        if (mapLabel) await expect(page.getByLabel(mapLabel)).toHaveAttribute('data-render-ready', 'true');
        else await expect(page.getByRole('heading', { name: 'Telemetria simulada' })).toBeVisible();
        await expect(page.getByRole('status', { name: /Carregando/ })).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(`${name}-${width}-${theme}.png`, {
          animations: 'disabled',
          caret: 'hide',
          maxDiffPixelRatio: 0.02,
        });
      });
    }
  }
}
