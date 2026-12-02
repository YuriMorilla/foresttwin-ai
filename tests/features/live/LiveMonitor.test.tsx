// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LiveMonitor } from '../../../src/features/live/LiveMonitor';
import { liveSchema, liveStatus } from '../../../src/features/live/liveSchema';
import actual from '../../../public/live/inpe.json';
vi.mock('../../../src/features/study/StudyMap', () => ({ StudyMap: () => null }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });
it('validates actual export and distinguishes stale coverage', () => {
  const value = liveSchema.parse(actual);
  expect(liveStatus(value, Date.parse(value.as_of))).toBe(value.gaps.length ? 'Cobertura parcial' : 'Coleta atualizada');
  expect(liveStatus(value, Date.parse(value.as_of) + 21 * 60_000)).toBe('Coleta desatualizada');
  expect(liveSchema.safeParse({ ...actual, expected_batches: 1 }).success).toBe(false);
  const futureBatch = { ...actual.batches[0], available_at: '2099-01-01T00:00:00Z' };
  expect(liveSchema.safeParse({ ...actual, batches: [futureBatch, ...actual.batches.slice(1)] }).success).toBe(false);
  const oldWindow = { ...value, as_of: new Date(Date.parse(value.as_of) + 3600_000).toISOString() };
  expect(liveStatus(oldWindow, Date.parse(oldWindow.as_of))).toBe('Coleta desatualizada');
});
it('shows stale and failed fetching explicitly', async () => {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(actual)));
  const user = userEvent.setup();
  render(<LiveMonitor />);
  await user.click(await screen.findByRole('button', { name: 'Coleta e fontes' }));
  expect(await screen.findByText(/Última execução da coleta/)).toBeTruthy();
  vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
  await user.click(screen.getByRole('button', { name: 'Consultar atualização' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Falha ao consultar');
});
it('preserves local operator reports and exports only with an explicit action', async () => {
  const batch = actual.batches[0];
  const id = 'a'.repeat(64);
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ...actual, detections: [{
    id, municipality_code: '5000203', observed_at: batch.slot, available_at: batch.available_at,
    ingested_at: batch.available_at, satellite: 'TEST', latitude: -20, longitude: -52,
    source_url: batch.source_url, sha256: batch.sha256, data_origin: 'external', kind: 'orbital_unconfirmed',
  }] })));
  const user = userEvent.setup(); render(<LiveMonitor />);
  await user.click(await screen.findByRole('button', { name: /TEST/ }));
  await user.type(screen.getByLabelText('Responsável pelo relato'), 'Operador A');
  await user.type(screen.getByLabelText('Observação de campo ou motivo'), 'Verificação por rádio solicitada');
  await user.click(screen.getByRole('button', { name: 'Registrar revisão local' }));
  await user.click(screen.getByText('Diário local · 1 registros'));
  expect(screen.getByRole('button', { name: 'Exportar 1 revisões locais' })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem('foresttwin-local-reviews-v1')!)).toHaveLength(1);
});

