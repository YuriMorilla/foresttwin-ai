import { expect, test } from './test';

test('o Mapa junta períodos e camadas; Decisão mantém o selo de simulado visível', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/?view=map&period=7d');
  const toolbar = page.getByRole('toolbar', { name: 'Período e camadas do mapa' });
  const legend = page.getByLabel('Legenda do mapa');
  await expect(page.getByLabel('Mapa regional do monitor INPE')).toHaveAttribute('data-render-ready', 'true');
  // The weather layer is a model estimate at the municipal seats, not a station reading.
  await expect(legend).toContainText('Clima · estimativa GFS nas sedes');
  await toolbar.getByRole('checkbox', { name: 'Clima' }).uncheck();
  await expect(legend).not.toContainText('Clima');
  await toolbar.getByRole('checkbox', { name: 'Detecções' }).uncheck();
  await expect(legend).not.toContainText('Detecções de calor');

  await toolbar.getByLabel('Ano').selectOption('2025');
  await expect(page).toHaveURL(/view=map&period=2025/);
  await expect(page.getByRole('heading', { name: 'Histórico de 2025' })).toBeVisible();
  const weather = toolbar.getByRole('checkbox', { name: 'Clima' });
  await expect(weather).toBeDisabled();
  await expect(toolbar).toContainText('Clima só nos períodos recentes');
  // Layer choices carry over between periods.
  await expect(toolbar.getByRole('checkbox', { name: 'Detecções' })).not.toBeChecked();

  await page.goBack();
  await expect(page).toHaveURL(/period=7d/);
  await expect(page.getByRole('heading', { name: 'Detecções recentes', exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Decisão', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Decisão', level: 1 })).toBeVisible();
  await expect(page.getByText('Prioridades aqui são apoio à decisão, não ordens operacionais.')).toBeVisible();
  // The cell study is published. The exported set (landscape, ADR0016) needs no INPE window, so the
  // fixture issue estimates every cell even though the detection snapshot is missing.
  await expect(page.getByText(/Conclusão do teste 2025:/)).toBeVisible();
  await expect(page.getByText(/Nenhum conjunto de variáveis .* supera calendário \+ município/)).toBeVisible();
  await page.getByText('Teste 2025 por conjunto de variáveis').click();
  await expect(page.getByRole('table', { name: /Teste 2025 por célula/ }).getByRole('row')).toHaveCount(7);
  await expect(page.getByText(/12\.009 de 12\.009 células com estimativa/)).toBeVisible();
  await expect(page.getByText('Este ranking não superou o calendário no teste; trate-o como ordenação experimental.')).toBeVisible();
  await expect(page.getByLabel('Mapa de risco por célula de plantio')).toHaveAttribute('data-cell-count', '12009');
  await page.getByRole('heading', { name: 'Vistorias de pegamento' }).scrollIntoViewIfNeeded();
  await expect(page.locator('.twin-sticky-badge')).toBeInViewport();
  await expect(page.locator('.twin-sticky-badge')).toContainText('simulado');
});
