import { expect, test } from './test';

test('registro de ocorrências exporta CSV e avisa que não entra no treino', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/?view=decision');
  const register = page.getByRole('region', { name: 'Registro de ocorrências de campo' });
  await register.getByRole('heading').first().scrollIntoViewIfNeeded();
  await expect(register).toContainText('não entram no treino de nenhum modelo');
  await register.getByLabel('Data').fill('2025-08-10');
  await register.getByLabel('Latitude').fill('-20.7785');
  await register.getByLabel('Longitude').fill('-51.6787');
  await register.getByLabel('Município').fill('Três Lagoas');
  await register.getByLabel('Área (ha)').fill('2,5');
  await register.getByLabel('Fonte do relato').fill('Brigada própria');
  await register.getByRole('button', { name: 'Registrar ocorrência' }).click();
  const table = register.getByRole('table', { name: 'Ocorrências de campo registradas' });
  await expect(table.getByRole('row')).toHaveCount(2);

  const download = page.waitForEvent('download');
  await register.getByRole('button', { name: 'Exportar CSV' }).click();
  const csv = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of csv) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  expect(text).toContain('data,latitude,longitude,municipio,causa,area_ha,fonte');
  expect(text).toContain('2025-08-10');
});

test('Previsão mostra o model card e a calibração por split', async ({ page }) => {
  await page.goto('/?view=forecast');
  await page.getByText('Ficha do modelo e calibração', { exact: true }).click();
  const card = page.getByRole('region', { name: 'Ficha do modelo' });
  await card.getByRole('heading', { name: 'Ficha do modelo' }).scrollIntoViewIfNeeded();
  for (const title of ['Finalidade', 'Dados', 'Limites', 'Onde falha']) {
    await expect(card.getByRole('term').filter({ hasText: new RegExp(`^${title}$`) })).toBeVisible();
  }
  await expect(card.getByRole('img', { name: /^Calibração, / })).toHaveCount(3);
});

test('reprodução de 2025 mostra a véspera ao lado do observado', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/?view=decision');
  const replay = page.getByRole('region', { name: 'Reproduzir um dia de 2025' });
  await replay.getByText('Reproduzir um dia de 2025').click();
  await replay.getByRole('heading').first().scrollIntoViewIfNeeded();
  await replay.getByLabel('Data', { exact: true }).fill('2025-08-08');
  await expect(replay).toContainText('08/08/2025');
  await expect(replay.getByLabel(/Mapa da reprodução/)).toHaveAttribute('data-render-ready', 'true');
});

test('relatório por área e período sai em PDF com a limitação escrita', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'page.pdf só no Chromium');
  test.setTimeout(60_000);
  await page.goto('/?view=decision');
  const launcher = page.getByRole('region', { name: 'Relatório em PDF' });
  await launcher.getByRole('heading').scrollIntoViewIfNeeded();
  await launcher.getByLabel('Área').selectOption({ label: 'Três Lagoas' });
  await launcher.getByRole('link', { name: 'Abrir relatório' }).click();
  await expect(page).toHaveURL(/view=report&area=5008305&from=2025-08-01&to=2025-08-31/);
  const report = page.getByRole('article', { name: 'Relatório de risco' });
  await expect(report.getByRole('heading', { name: 'Três Lagoas', level: 1 })).toBeVisible();
  await expect(report.getByLabel('Limitação do modelo')).toContainText('não incêndio confirmado');
  await expect(report).toContainText('detecção no período');
  await expect(report).toContainText('Valor estimado em pé');
  await expect(report).toContainText('Valores e efetividade são estimativa/hipótese, não dado.');

  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Salvar como PDF' })).toBeHidden();
  const pdf = await page.pdf({ format: 'A4' });
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.length).toBeGreaterThan(10_000);
});
