import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import actual from '../public/live/inpe.json' with { type: 'json' };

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
  await page.route('**/live/inpe.json', (route) =>
    route.fulfill({
      json: {
        ...actual,
        detections: [
          detection,
          { ...detection, id: 'b'.repeat(64), municipality_code: '5008305' },
        ],
      },
    }),
  );
  await page.goto('/');
  await expect(page.getByLabel('Modo de visualização')).toHaveValue('live');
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
  await page.getByLabel('Responsável pelo relato').fill('Operador de teste');
  await page
    .getByLabel('Observação de campo ou motivo')
    .fill('Teste de revisão local, sem confirmação de campo.');
  await page.getByRole('button', { name: 'Registrar revisão local' }).click();
  await expect(
    page.getByText('Revisão salva neste navegador.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Fechar detecção' }).click();
  await page
    .getByRole('combobox', { name: 'Revisão local', exact: true })
    .selectOption('pending');
  await expect(
    page.getByText('Nenhuma detecção com estes filtros', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(
    page.getByRole('button', { name: /Água Clara.*Revisada/ }),
  ).toBeVisible();
  await page.getByLabel('Modo de visualização').selectOption('study');
  await expect(page).toHaveURL(/view=study/);
  await page.goBack();
  await expect(page.getByLabel('Modo de visualização')).toHaveValue('live');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /Três Lagoas.*TEST/ }).click();
  await expect(page.getByLabel('Responsável pelo relato')).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath('review-mobile.png'),
    fullPage: true,
  });
});
