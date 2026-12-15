// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LiveMonitor } from '../../../src/features/live/LiveMonitor';
import { liveSchema, liveStatus } from '../../../src/features/live/liveSchema';
import actual from '../../fixtures/runtime/inpe.json';
import { recentWindowFixture } from '../../fixtures/recentWindow';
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
  expect(await screen.findByText(/INPE · Dados desatualizados/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Dados indisponíveis ou desatualizados' })).toBeTruthy();
  await user.click(await screen.findByRole('button', { name: 'Coleta e fontes' }));
  expect(await screen.findByText(/Último lote válido obtido/)).toBeTruthy();
  vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
  await user.click(screen.getByRole('button', { name: 'Recarregar dados publicados' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Falha ao consultar');
});

const legacyKey = 'foresttwin-local-reviews-v1';
const sampleBatch = actual.batches[0];
// Synthetic detection used exclusively to exercise the browser journal.
const fixtureDetection = {
  id: 'a'.repeat(64), municipality_code: '5000203', satellite: 'TEST',
  observed_at: sampleBatch.slot, available_at: sampleBatch.available_at,
  ingested_at: sampleBatch.available_at, latitude: -20, longitude: -52,
  source_url: sampleBatch.source_url, sha256: sampleBatch.sha256,
  data_origin: 'external', kind: 'orbital_unconfirmed',
};
it('keeps a case pending across refresh, reload and INPE outage, and closes it explicitly', async () => {
  const user = userEvent.setup();
  let available = true;
  let rows = [fixtureDetection];
  vi.stubGlobal('fetch', async (url: string) =>
    url === '/runtime/inpe.json' && available
      ? Response.json({ ...actual, detections: rows })
      : new Response(null, { status: 503 }),
  );
  const monitor = render(<LiveMonitor />);
  await user.click(await screen.findByRole('button', { name: /TEST/ }));
  await user.click(screen.getByRole('button', { name: 'Abrir caso' }));
  await user.type(screen.getByLabelText('Responsável pelo relato'), 'Operador A');
  await user.type(screen.getByLabelText('Observação de campo ou motivo'), 'Equipe em contato.');
  await user.selectOptions(screen.getByLabelText('Desfecho relatado'), 'Ocorrência relatada');
  await user.click(screen.getByRole('button', { name: 'Registrar em verificação' }));
  expect(within(screen.getByRole('region', { name: 'Casos pendentes' })).getByText('Em verificação')).toBeTruthy();
  rows = [];
  await user.click(screen.getByRole('button', { name: 'Recarregar dados publicados' }));
  expect(await screen.findByText(/0 pontos na seleção/)).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'Revisão local da detecção' })).getByText(/Fora da janela atual/)).toBeTruthy();
  monitor.unmount();
  available = false;
  render(<LiveMonitor />);
  const pending = await screen.findByRole('region', { name: 'Casos pendentes' });
  await user.click(within(pending).getByRole('button', { name: /Água Clara/ }));
  const detail = within(screen.getByRole('region', { name: 'Revisão local da detecção' }));
  expect(detail.getByText(/Equipe em contato/)).toBeTruthy();
  expect(detail.getByRole('link', { name: 'Lote original INPE', hidden: true }).getAttribute('href')).toBe(sampleBatch.source_url);
  expect(detail.getByText(new RegExp(sampleBatch.sha256))).toBeTruthy();
  expect(detail.getByText(/-20.00000, -52.00000/)).toBeTruthy();
  expect(await detail.findByText('Meteorologia indisponível')).toBeTruthy();
  await user.click(detail.getByRole('button', { name: 'Encerrar caso' }));
  expect(within(pending).getAllByRole('button')).toHaveLength(1);
  await user.type(detail.getByLabelText('Responsável pelo relato'), 'Operador B');
  await user.type(detail.getByLabelText('Observação de campo ou motivo'), 'Consulta concluída.');
  await user.click(detail.getByRole('button', { name: 'Encerrar caso' }));
  expect(within(pending).queryByRole('button')).toBeNull();
  expect(detail.getByText(/Consulta concluída/)).toBeTruthy();
  expect(detail.getByText(/Equipe em contato/)).toBeTruthy();
  await user.click(screen.getByText(/Histórico local ·/));
  expect(screen.getByRole('button', { name: /Água Clara.*Encerrada/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Exportar.*revisões locais/ })).toBeTruthy();
});

it('preserves legacy outcome and missing evidence during offline review', async () => {
  const user = userEvent.setup();
  const legacy = JSON.stringify([{ detection_id: 'b'.repeat(64), at: '2025-01-01T12:00:00Z', actor: 'Operador antigo', note: 'Relato histórico de teste', status: 'Ocorrência relatada' }]);
  localStorage.setItem(legacyKey, legacy);
  vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }));
  render(<LiveMonitor />);
  const queue = await screen.findByRole('region', { name: 'Casos pendentes' });
  await user.click(within(queue).getByRole('button'));
  const detail = within(screen.getByRole('region', { name: 'Revisão local da detecção' }));
  expect(detail.getByText(/Relato histórico de teste/)).toBeTruthy();
  expect(detail.getByText(/registro antigo.*coordenadas/i)).toBeTruthy();
  expect(detail.getByText(/Meteorologia indisponível/i)).toBeTruthy();
  expect(detail.queryByRole('link', { name: /INPE/ })).toBeNull();
  expect(localStorage.getItem(legacyKey)).toBe(legacy);
});

it('follows the period chosen in the map toolbar and falls back to the intact 24h snapshot when the longer artifact is invalid', async () => {
  const user = userEvent.setup();
  const fixture = recentWindowFixture();
  vi.stubGlobal('fetch', async (url: string) =>
    url === '/runtime/inpe-30d.json' ? Response.json(fixture) : Response.json(actual),
  );
  const view = render(<LiveMonitor windowHours={168} />);
  expect(await screen.findByRole('button', { name: /AQUA_M-T/ })).toBeTruthy();
  expect(screen.getByText('1 ponto na seleção · 7 dias')).toBeTruthy();
  expect(screen.queryByRole('combobox', { name: 'Passagem do satélite' })).toBeNull();
  view.rerender(<LiveMonitor windowHours={24} />);
  expect(screen.queryByRole('button', { name: /AQUA_M-T/ })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Nenhuma detecção nos lotes obtidos, cobertura parcial' })).toBeTruthy();

  view.rerender(<LiveMonitor windowHours={720} />);
  vi.stubGlobal('fetch', async (url: string) =>
    url === '/runtime/inpe-30d.json' ? Response.json({ invalid: true }) : Response.json(actual),
  );
  await user.click(screen.getByRole('button', { name: 'Recarregar dados publicados' }));
  await screen.findByText(/Recorte recente de 7\/30 dias indisponível/);
  expect(screen.getByText(/Exibindo somente o snapshot de até 24h/)).toBeTruthy();
  expect(screen.getByText(/ponto(s)? na seleção · 24h/)).toBeTruthy();
});

it('explains a snapshot that was never published instead of reporting a failure', async () => {
  // Dev servers and SPA hosts answer a missing JSON file with the HTML shell.
  vi.stubGlobal('fetch', async (url: string) =>
    url.startsWith('/runtime/')
      ? new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
      : new Response(null, { status: 404 }),
  );
  render(<LiveMonitor />);
  expect(await screen.findByRole('heading', { name: 'Nenhum snapshot do monitor publicado' })).toBeTruthy();
  expect(screen.getByText(/ausência de arquivo não significa ausência de fogo/)).toBeTruthy();
  expect(screen.queryByText(/Falha ao consultar ou validar o monitor/)).toBeNull();
});

it('keeps an invalid published snapshot as an explicit failure', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ invalid: true }));
  render(<LiveMonitor />);
  expect((await screen.findByRole('alert')).textContent).toContain('Falha ao consultar');
  expect(screen.queryByText('Nenhum snapshot do monitor publicado')).toBeNull();
});
