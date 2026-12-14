import { expect, test } from '@playwright/test';

test('continuous72h view preserves real issuance, horizon and reliability states', async ({
  page,
}, info) => {
  test.setTimeout(60000);
  const response = await page.request.get('/forecast/live.json');
  expect(response.ok()).toBe(true);
  const snapshot = await response.json();
  await page.clock.setFixedTime(new Date(Date.parse(snapshot.generated_at) + 1000));
  await page.goto('/?view=forecast');
  await expect(
    page.getByRole('heading', { name: 'Previsão experimental de 72 horas' }),
  ).toBeVisible();
  await expect(page.locator('.forecast-card')).toHaveCount(5);
  await expect(
    page.getByText(/Previsões indisponíveis ou contrato inválido/),
  ).toHaveCount(0);
  expect(snapshot.forecasts).toHaveLength(5);
  for (const row of snapshot.forecasts) {
    expect(Date.parse(row.horizon_end) - Date.parse(row.as_of)).toBe(
      72 * 3600000,
    );
    if (row.status === 'abstained') expect(row.probability).toBeNull();
    else expect(row.probability).toBeGreaterThanOrEqual(0);
  }
  await expect(
    page.getByRole('heading', { name: 'Confiabilidade acompanhada' }),
  ).toBeAttached();
  if (snapshot.model) {
    await page
      .getByText('Teste histórico da confiabilidade', { exact: true })
      .click();
    await expect(
      page.getByRole('row', { name: /Meteo \+ INPE recente/ }),
    ).toBeVisible();
    await expect(
      page.getByText(
        'A avaliação publicada pertence a outra versão de modelo.',
      ),
    ).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Localizar' }).first().click();
  await expect(
    page.getByRole('button', { name: 'Previsão 72h', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({
    path: info.outputPath('forecast-desktop.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath('forecast-mobile.png'),
    fullPage: true,
  });
  const lastHorizon = Math.max(...snapshot.forecasts.map((row: { horizon_end: string }) => Date.parse(row.horizon_end)));
  await page.clock.setFixedTime(new Date(lastHorizon));
  await page.reload();
  await expect(page.getByText('Nenhuma previsão vigente')).toBeVisible();
  await expect(page.locator('.forecast-probability')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Confiabilidade acompanhada' })).toBeVisible();
});
