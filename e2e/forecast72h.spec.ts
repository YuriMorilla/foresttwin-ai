import { expect, test } from '@playwright/test';

test('continuous72h view preserves real issuance, horizon and reliability states', async ({
  page,
}, info) => {
  test.setTimeout(60000);
  const response = await page.request.get('/forecast/live.json');
  expect(response.ok()).toBe(true);
  const snapshot = await response.json();
  await page.goto('/?view=live');
  await page.getByRole('button', { name: 'Previsão 72h', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Próximas 72 horas' }),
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
});
