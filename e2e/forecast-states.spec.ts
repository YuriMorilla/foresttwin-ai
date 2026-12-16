import snapshot from '../tests/fixtures/runtime/forecast-live.json' with { type: 'json' };
import { expect, openPanel, test } from './test';

// The Previsão area is never empty (ADR0018): current issuance, expired issuance,
// no snapshot at all, and a failed collection each have their own state.
const ISSUED = Date.parse(snapshot.generated_at);
const MAP = 'Mapa da previsão de 72 horas por município';

async function open(page: import('@playwright/test').Page) {
  await page.goto('/?view=forecast');
  // The study bundle behind the map is large; the first test after the dev server starts compiles it.
  await expect(page.getByLabel(MAP)).toHaveAttribute('data-render-ready', 'true', { timeout: 45_000 });
  await openPanel(page, 'Previsões');
}

test('vigente: o modelo aparece, sem cartão de coleta parada', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.setFixedTime(new Date(ISSUED + 60_000));
  await open(page);
  await expect(page.getByText('5 de 5 municípios com estimativa vigente')).toBeVisible();
  await expect(page.locator('.forecast-probability')).toHaveCount(5);
  await expect(page.getByRole('region', { name: 'Coleta parada' })).toHaveCount(0);
  await expect(page.getByLabel('Legenda do mapa')).toContainText('Chance de detecção orbital em 72 h');
});

test('vencida: referência de calendário, última emissão em cinza e o cartão de coleta parada', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.setFixedTime(new Date(ISSUED + 14 * 86_400_000));
  await open(page);
  await expect(page.getByText('Nenhuma previsão vigente', { exact: false })).toBeVisible();
  await expect(page.locator('.forecast-probability')).toHaveCount(0);
  await expect(page.locator('.forecast-reference')).toHaveCount(5);
  await expect(page.getByText('Referência de calendário · sem clima').first()).toBeVisible();
  await expect(page.locator('.forecast-expired').first()).toContainText('emitida há 14 dias, vencida');
  await expect(page.getByLabel('Legenda do mapa')).toContainText('Referência de calendário · sem clima');
  const alert = page.getByRole('region', { name: 'Coleta parada' });
  await expect(alert).toContainText('A última previsão foi emitida há 14 dias e já venceu');
  await expect(alert).toContainText('Previsão: dados de há 14 dias');
  await expect(alert.getByRole('button', { name: 'Copiar o comando pnpm collect:now' })).toBeVisible();
  // Nothing was evaluated yet: the reliability block stays out of the way.
  await expect(page.getByRole('heading', { name: 'Confiabilidade acompanhada' })).toHaveCount(0);
});

test('sem snapshot: a tela explica e ainda mostra a referência de calendário', async ({ page }) => {
  test.setTimeout(60_000);
  await page.route('**/runtime/forecast-live.json', (route) => route.fulfill({ status: 404 }));
  await open(page);
  await expect(page.getByRole('region', { name: 'Coleta parada' })).toContainText('Nenhuma previsão foi publicada neste computador');
  await expect(page.locator('.forecast-reference')).toHaveCount(5);
  await expect(page.locator('.forecast-expired')).toHaveCount(0);
});

test('coleta com falha: o cartão diz qual fonte, quando e o último erro', async ({ page }) => {
  test.setTimeout(60_000);
  const failedAt = new Date(ISSUED + 13 * 86_400_000).toISOString();
  await page.route('**/runtime/collection-status.json', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        schema_version: 'foresttwin.collection-status.v1',
        jobs: { forecast: { status: 'failed', last_failure_at: failedAt, message: 'GFS_UNUSABLE: HTTP 503' } },
      }),
    }),
  );
  await page.clock.setFixedTime(new Date(ISSUED + 14 * 86_400_000));
  await open(page);
  const alert = page.getByRole('region', { name: 'Coleta parada' });
  await expect(alert).toContainText('Previsão: a última coleta falhou; dados de há 14 dias. Último erro: GFS_UNUSABLE: HTTP 503');
  await expect(alert).toContainText('Meteorologia: a última coleta falhou');
});
