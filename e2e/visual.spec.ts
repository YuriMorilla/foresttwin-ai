import { expect, test } from './test';

// Reference screenshots of the three areas (the map in two periods), light and
// dark, desktop and phone. Fonts and WebGL rasterize differently per OS, so each
// platform keeps its own baselines (-win32.png, -linux.png). CI compares the
// Linux set and uploads it as the `visual-linux` artifact; refresh the Windows
// set locally with `pnpm test:visual --update-snapshots`.
const AREAS = [
  ['mapa-2025', 'view=map&period=2025', 'Mapa histórico das detecções INPE'],
  ['mapa-7d', 'view=map&period=7d', 'Mapa regional do monitor INPE'],
  ['previsao', 'view=forecast', 'Mapa da previsão de 72 horas por município'],
  ['decisao', 'view=decision', 'Mapa de risco por célula de plantio'],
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
        await page.goto(`/?${view}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        // Generous wait: the first test after the dev server starts compiles the study bundle.
        await expect(page.getByLabel(mapLabel)).toHaveAttribute('data-render-ready', 'true', { timeout: 45_000 });
        if (name === 'decisao') await expect(page.getByRole('heading', { name: 'Telemetria simulada' })).toBeVisible();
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
