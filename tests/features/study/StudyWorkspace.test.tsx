// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import snapshot from '../../../public/study/ms-2025.json';
import evaluation from '../../../public/study/evaluation-2025.json';
import { StudyWorkspace } from '../../../src/features/study/StudyWorkspace';

// Only the WebGL boundary is replaced; real geometry and point rendering run in Playwright.
vi.mock('../../../src/features/study/StudyMap', () => ({
  StudyMap: () => null,
}));
beforeEach(() => {
  window.history.replaceState(null, '', '/?view=operations');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function serve(report: unknown = evaluation, status = 200) {
  vi.stubGlobal(
    'fetch',
    async (url: string) =>
      new Response(
        JSON.stringify(
          url.endsWith('ms-2025.json')
            ? snapshot
            : url.endsWith('detections.json')
              ? {
                  schema_version: 'foresttwin.detection-weather.v1',
                  data_origin: 'external',
                  kind: 'model_estimate',
                  model: 'gfs_global',
                  generated_at: '2026-12-02T00:00:00Z',
                  records: [],
                }
              : report,
        ),
        { status },
      ),
  );
}
it('shows actual historical points, filters observation dates and opens provenance', async () => {
  serve();
  const user = userEvent.setup();
  render(<StudyWorkspace />);
  expect(await screen.findByText('85 detecções no período')).toBeTruthy();
  expect(screen.getByText(snapshot.caveats.pixel_center)).toBeTruthy();
  await user.click(screen.getByText('Distribuição mensal e recorte por município'));
  await user.click(
    screen.getByRole('button', { name: 'Selecionar município Três Lagoas' }),
  );
  expect(
    within(screen.getByRole('region', { name: 'Seleção do estudo' })).getByText(
      /39 detecções no recorte · limites municipais IBGE 2023/,
    ),
  ).toBeTruthy();
  expect(screen.getByText('39 detecções no período')).toBeTruthy();
  await user.click(
    screen.getByRole('button', { name: 'Restaurar recorte completo' }),
  );
  await user.click(
    screen.getByText('Lista de detecções'),
  );
  await user.click(
    screen.getByRole('button', { name: /Selecionar detecção c2045644/ }),
  );
  const selection = within(
    screen.getByRole('region', { name: 'Seleção do estudo' }),
  );
  expect(
    selection.getByRole('region', { name: 'Meteorologia da detecção' }),
  ).toBeTruthy();
  await user.click(selection.getByText('Origem e detalhes do registro'));
  expect(selection.getByText('2025-01-05T17:49:00Z')).toBeTruthy();
  expect(selection.getByText('2026-10-16T01:14:30.760585Z')).toBeTruthy();
  expect(
    selection
      .getByRole('link', { name: 'INPE Programa Queimadas' })
      .getAttribute('href'),
  ).toContain('dataserver-coids.inpe.br');
  await user.clear(screen.getByLabelText('Até (UTC)'));
  await user.type(screen.getByLabelText('Até (UTC)'), '2025-01-05');
  expect(screen.getByText('1 detecção no período')).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Método e resultados' }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: 'Apresentação' })).toBeNull();
  expect(
    screen.queryByRole('region', { name: 'Meteorologia da detecção' }),
  ).toBeNull();
});
it('does not expose source data when either document fails validation', async () => {
  serve({});
  render(<StudyWorkspace />);
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Histórico indisponível',
  );
  expect(
    screen.queryByRole('button', { name: /Selecionar município/ }),
  ).toBeNull();
});

it('shows another year with its role, coverage, file provenance and its own context state', async () => {
  const { default: y2024 } = await import('../../../public/study/years/ms-2024.json');
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('weather-')
      ? new Response('', { status: 404 })
      : new Response(JSON.stringify(url.endsWith('ms-2025.json') ? snapshot : url.endsWith('ms-2024.json') ? y2024 : evaluation)));
  const user = userEvent.setup();
  render(<StudyWorkspace year="2024" />);
  expect(await screen.findByText(`${y2024.detections.length} detecções no período`)).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Histórico de 2024' })).toBeTruthy();
  expect(screen.getByText(/auditado e excluído do treino e da avaliação/)).toBeTruthy();
  await user.click(screen.getByText('Lista de detecções'));
  await user.click(screen.getAllByRole('button', { name: /^Selecionar detecção / })[0]);
  const selection = screen.getByRole('region', { name: 'Seleção do estudo' });
  within(selection).getByRole('region', { name: 'Meteorologia da detecção' });
  expect(await within(selection).findByText('O contexto de 2024 não foi publicado.')).toBeTruthy();
  await user.click(within(selection).getByText('Origem e detalhes do registro'));
  expect(within(selection).getByText(/arquivo anual de 2024/)).toBeTruthy();
});

it('says the current year is not published instead of showing an empty map as data', async () => {
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('inpe-2026.json') ? new Response('', { status: 404 }) : new Response(JSON.stringify(url.endsWith('ms-2025.json') ? snapshot : evaluation)));
  render(<StudyWorkspace year="2026" />);
  expect(await screen.findByText(/2026 ainda não foi coletado/)).toBeTruthy();
  expect(screen.getByText('pnpm collect:year')).toBeTruthy();
});
