import { expect, test } from './test';

test('Decisão mostra o principal e recolhe os detalhes técnicos', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?view=decision');
  const cells = page.getByRole('region', { name: 'Risco por célula de plantio' });
  await expect(cells.getByText(/Conclusão do teste 2025:/)).toBeVisible();

  // The per-variable table stays one click away.
  const table = cells.getByRole('table', { name: /Teste 2025 por célula/ });
  await expect(table).toBeHidden();
  await cells.getByText('Teste 2025 por conjunto de variáveis').click();
  await expect(table).toBeVisible();

  // Only the five highest cells are listed.
  await expect(cells.getByRole('complementary', { name: 'Células com maior chance estimada' }).getByRole('listitem')).toHaveCount(5);

  // Assumptions are collapsed; the limitations of the value section stay visible.
  const value = page.getByRole('region', { name: 'Valor exposto e ações sob orçamento' });
  await expect(value.getByRole('table', { name: 'Premissas (editáveis)' })).toBeHidden();
  await expect(value.locator('.value-limits')).toBeVisible();
});
