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
vi.mock('../../../src/features/map/OperationalMapCanvas', () => ({
  OperationalMapCanvas: () => null,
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
