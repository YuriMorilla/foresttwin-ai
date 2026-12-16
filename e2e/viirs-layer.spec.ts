import viirs from '../tests/fixtures/runtime/firms-viirs.json' with { type: 'json' };
import { expect, test } from './test';

const toolbar = (page: import('@playwright/test').Page) => page.getByRole('toolbar', { name: 'Período e camadas do mapa' });

test('a camada VIIRS (NASA FIRMS) aparece nos períodos recentes, separada do INPE', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.setFixedTime(new Date(Date.parse(viirs.as_of) + 60_000));
  await page.goto('/?view=map&period=7d');
  const layer = toolbar(page).getByLabel('VIIRS (NASA)');
  await expect(layer).toBeChecked();
  await expect(toolbar(page).getByText('VIIRS cobre só os últimos 5 dias.')).toBeVisible();
  const count = viirs.detections.length;
  await expect(page.getByText(`VIIRS 375 m · NASA FIRMS · ${count} ${count === 1 ? 'foco' : 'focos'}`)).toBeVisible();

  await layer.uncheck();
  await expect(page.getByText(/VIIRS 375 m · NASA FIRMS/)).toHaveCount(0);

  // A closed year has no VIIRS: the switch is off and says why.
  await page.getByLabel('Ano').selectOption('2025');
  await expect(toolbar(page).getByLabel('VIIRS (NASA)')).toBeDisabled();
  await expect(toolbar(page).getByText(/VIIRS só nos períodos recentes/)).toBeVisible();
});

test('sem arquivo VIIRS publicado, a barra explica como coletar', async ({ page }) => {
  await page.route('**/runtime/firms-viirs.json', (route) => route.fulfill({ status: 404 }));
  await page.goto('/?view=map&period=24h');
  await expect(toolbar(page).getByText(/VIIRS não publicado: rode pnpm collect:viirs/)).toBeVisible();
});
