import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

for (const width of [320, 390, 1440]) {
  test(`apresentação abre no Histórico e mantém recorte, CSV e navegação a ${width}px`, async ({ page }) => {
    test.setTimeout(60_000);
    let requestedMask = false;
    await page.route('**/silviculture/mask.topojson', (route) => {
      requestedMask = true;
      return route.fulfill({ status: 503 });
    });
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await expect(page).toHaveTitle('ForestTwin AI');
    await expect(page.getByRole('heading', { name: 'Histórico de 2025' })).toBeVisible();
    await expect(page.getByText('85 detecções no período', { exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Áreas da apresentação' }).getByRole('link')).toHaveText(['Histórico', 'Laboratório']);
    await page.getByLabel('Até (UTC)').fill('2025-01-05');
    const map = page.getByLabel('Mapa histórico das detecções INPE');
    await expect(map).toHaveAttribute('data-detection-count', '1');
    await expect(page.getByText('1 detecção no período', { exact: true })).toBeVisible();
    await page.getByText('Lista de detecções', { exact: true }).click();
    await page.getByRole('button', { name: /Selecionar detecção/ }).click();
    const detail = page.getByRole('region', { name: 'Seleção do estudo' });
    await expect(detail).toContainText('Detecção orbital não confirmada');
    await expect(detail).toContainText('Validade do modelo');
    await detail.getByText('Origem e detalhes do registro').click();
    await expect(detail.getByText(/Arquivo obtido para o estudo/)).toBeVisible();
    expect(requestedMask).toBe(false);
    await page.getByRole('checkbox', { name: /Silvicultura/ }).check();
    await expect(page.getByText(/MapBiomas 2025 · indisponível/)).toBeVisible();
    await expect(map).toHaveAttribute('data-detection-count', '1');
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Exportar CSV' }).click();
    const csv = await readFile((await (await pending).path())!, 'utf8');
    expect(csv.trim().split(/\r?\n/)).toHaveLength(2);
    expect(csv).toContain('2025-01-05T17:49:00Z');
    expect(await page.evaluate(() => document.querySelector('main')!.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('link', { name: 'Laboratório', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Telemetria simulada' })).toBeVisible();
    await page.getByRole('button', { name: 'Chuva recebida' }).click();
    await expect(page.getByText(/Chuva do cenário: 18 mm/)).toBeVisible();
    await page.getByRole('button', { name: 'Comparar respostas' }).click();
    await expect(page.getByRole('region', { name: 'Sonda 02' })).toContainText('Verificar sonda e solo');
    await expect(page.getByRole('region', { name: 'Sonda 03' })).toContainText('Sem dados recentes');
    await page.getByRole('button', { name: 'Antes da chuva' }).click();
    await expect(page.getByText('Nenhum evento de chuva disponível neste horário.')).toBeVisible();
    await page.getByRole('link', { name: 'Ir para vistorias de pegamento' }).press('Enter');
    const heading = page.getByRole('heading', { name: 'Vistorias de pegamento' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await page.getByRole('button', { name: 'Registros deste navegador' }).click();
    const form = page.getByRole('form', { name: /Registrar vistoria/ });
    await form.getByLabel('Data da observação').fill('2026-02-01');
    await form.getByLabel('Responsável').fill('Equipe de teste');
    await form.getByLabel('Amostra ou percurso').fill('A-01');
    await form.getByLabel('Cobertura observada').fill('Fileira 1');
    await form.getByLabel('Mudas inspecionadas').fill('40');
    await form.getByLabel('Mudas vivas').fill('0');
    await expect(form.getByLabel('Mudas vivas')).toBeInViewport();
    await form.getByRole('button', { name: 'Salvar vistoria' }).click();
    await expect(form.getByRole('status')).toContainText('Vistoria salva');
    await expect(page.getByRole('region', { name: 'Evidências da zona A' })).toContainText('0 de 40 · 0%');
    expect(await page.evaluate(() => document.querySelector('main')!.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('a âncora direta recebe foco após carregar, inclusive na recarga', async ({ page }) => {
  await page.goto('/?view=twin#twin-inspections');
  const heading = page.getByRole('heading', { name: 'Vistorias de pegamento' });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await page.reload();
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Cenário simulado' })).toBeFocused();
});
