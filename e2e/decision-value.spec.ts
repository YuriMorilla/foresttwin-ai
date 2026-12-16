import { expect, test } from './test';

test('valor exposto e ações: selo de hipótese, cenários de orçamento e recálculo com premissas editadas', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?view=decision');
  const section = page.getByRole('region', { name: 'Valor exposto e ações sob orçamento' });
  await section.getByRole('heading').first().scrollIntoViewIfNeeded();
  await expect(section).toContainText('Nenhum número desta seção é dado medido');
  await expect(section.locator('.data-badge[data-kind="hypothesis"]').first()).toBeVisible();
  await expect(section).toContainText('Checagem de calibração');
  await expect(section.getByLabel('Mapa de exposição anual estimada por célula')).toHaveAttribute('data-render-ready', 'true');

  const scenarios = section.getByRole('table', { name: /E se o orçamento mudar\?/ });
  await expect(scenarios.getByRole('row')).toHaveCount(5);
  await expect(scenarios).toContainText('Orçamento −20%');
  await expect(scenarios).toContainText('Orçamento base');

  // Every assumption shows its kind and a source or the absence of one.
  await section.getByText('Premissas e fontes (editáveis)').click();
  const assumptions = section.getByRole('table', { name: 'Premissas (editáveis)' });
  await expect(assumptions).toContainText('IBGE');
  await expect(assumptions).toContainText('doi:10.1071/WF15146');
  await expect(assumptions).toContainText('Sem referência verificada.');

  await section.getByLabel('Referência de calendário + município').check();
  await expect(section).toContainText('Checagem de calibração');

  await assumptions.getByLabel('Efetividade de Torre de observação (fração)').fill('0.02');
  await section.getByRole('button', { name: 'Recalcular no navegador' }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Mostrando o recálculo no navegador' })).toBeVisible();
  await expect(section.getByRole('table', { name: /Ações escolhidas/ })).toContainText('Ronda de prevenção');
  await section.getByRole('button', { name: 'Restaurar premissas publicadas' }).click();
  await expect(section.getByText('Mostrando o recálculo no navegador')).toHaveCount(0);

  const download = page.waitForEvent('download');
  await section.getByRole('button', { name: 'Exportar premissas (JSON)' }).click();
  expect((await download).suggestedFilename()).toBe('decision-assumptions.json');
});
