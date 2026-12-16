import { closePanel, expect, openPanel, test } from './test';
import { readFile } from 'node:fs/promises';
import actual from '../tests/fixtures/runtime/inpe.json' with { type: 'json' };

test('filters, exports and reviews a detection, with navigation and mobile access', async ({
  page,
}, info) => {
  test.setTimeout(60000);
  const batch = actual.batches[0];
  const detection = {
    id: 'a'.repeat(64),
    municipality_code: '5000203',
    observed_at: batch.slot,
    available_at: batch.available_at,
    ingested_at: batch.available_at,
    satellite: 'TEST',
    latitude: -20.44,
    longitude: -52.87,
    source_url: batch.source_url,
    sha256: batch.sha256,
    data_origin: 'external',
    kind: 'orbital_unconfirmed',
  };
  let phase: 'recent' | 'expired' | 'offline' = 'recent';
  await page.route('**/runtime/inpe.json', (route) =>
    phase === 'offline' ? route.fulfill({ status: 503 }) : route.fulfill({
      json: {
        ...actual,
        detections: phase === 'expired' ? [] : [
          detection,
          { ...detection, id: 'b'.repeat(64), municipality_code: '5008305' },
        ],
      },
    }),
  );
  await page.route('**/runtime/inpe-30d.json', (route) => route.fulfill({ status: 404 }));
  await page.goto('/?view=live');
  await expect(page.getByRole('heading', { name: 'Detecções recentes', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Água Clara.*TEST/ }),
  ).toBeVisible();
  await page
    .getByRole('combobox', { name: 'Município', exact: true })
    .selectOption('5000203');
  await expect(
    page.getByLabel('Mapa regional do monitor INPE'),
  ).toHaveAttribute('data-detection-count', '1');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar CSV' }).click();
  const download = await downloading;
  const path = await download.path();
  const csv = await readFile(path!, 'utf8');
  expect(csv).toContain(detection.id);
  expect(csv).not.toContain('b'.repeat(64));
  await page.getByRole('button', { name: /Água Clara.*TEST/ }).click();
  await page.getByRole('button', { name: 'Abrir caso' }).click();
  await page.getByLabel('Responsável pelo relato').fill('Operador de teste');
  await page
    .getByLabel('Observação de campo ou motivo')
    .fill('Teste de revisão local, sem confirmação de campo.');
  await page.getByRole('button', { name: 'Registrar em verificação' }).click();
  await expect(
    page.getByText('Revisão salva neste navegador.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Fechar detecção' }).click();
  await page
    .getByRole('combobox', { name: 'Revisão local', exact: true })
    .selectOption('pending');
  await expect(page.getByRole('button', { name: /Água Clara.*TEST.*Em verificação/ })).toBeVisible();
  await page.getByRole('combobox', { name: 'Município', exact: true }).selectOption('');
  await page.getByRole('button', { name: '2025', exact: true }).click();
  await expect(page).toHaveURL(/view=map&period=2025/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Detecções recentes', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /Três Lagoas.*TEST/ }).click();
  await expect(page.getByRole('button', { name: 'Abrir caso' })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  phase = 'expired';
  await closePanel(page, 'Contexto regional');
  await page.getByRole('button', { name: 'Recarregar dados publicados' }).click();
  await expect(page.getByLabel('Mapa regional do monitor INPE')).toHaveAttribute('data-detection-count', '0');
  await page.reload();
  await openPanel(page, 'Contexto regional');
  const queue = page.getByRole('region', { name: 'Casos pendentes' });
  await queue.getByRole('button', { name: /Água Clara.*Fora da janela atual/ }).click();
  const detail = page.getByRole('region', { name: 'Revisão local da detecção' });
  await expect(detail).toContainText('Teste de revisão local');
  await detail.getByText('Evidência e horários UTC').click();
  await expect(detail.getByRole('link', { name: 'Lote original INPE' })).toHaveAttribute('href', detection.source_url);
  await expect(detail).toContainText(detection.sha256);

  phase = 'offline';
  // Offline there is no snapshot: local cases render in the page, without the side panel.
  await page.reload();
  await queue.getByRole('button', { name: /Água Clara/ }).click();
  await detail.getByLabel('Responsável pelo relato').fill('Operador de teste');
  await detail.getByLabel('Observação de campo ou motivo').fill('Revisão concluída para o teste.');
  await detail.getByLabel('Desfecho relatado').selectOption('Ocorrência relatada');
  await detail.getByRole('button', { name: 'Encerrar caso' }).click();
  await expect(queue.getByRole('button')).toHaveCount(0);
  await page.getByText('Histórico local · 1 caso', { exact: true }).click();
  await expect(page.getByRole('button', { name: /Água Clara.*Encerrada/ })).toBeVisible();
  const exportDone = page.waitForEvent('download');
  await page.getByRole('button', { name: /Exportar casos e revisões/ }).click();
  const archive = JSON.parse(await readFile((await (await exportDone).path())!, 'utf8'));
  expect(archive.cases).toHaveLength(1);
  expect(archive.cases[0]).toMatchObject({ id: detection.id, state: 'Encerrada', evidence: detection });
  expect(archive.cases[0].history.map((entry: { action: string }) => entry.action)).toEqual(['opened', 'reviewed', 'closed']);
  expect(archive.reviews[1].status).toBe('Ocorrência relatada');
  await page.screenshot({
    path: info.outputPath('review-mobile.png'),
    fullPage: true,
  });
});
