// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import snapshot from '../../../public/study/ms-2025.json';
import evaluation from '../../../public/study/evaluation-2025.json';
import { StudyWorkspace } from '../../../src/features/study/StudyWorkspace';
import App from '../../../src/app/App';

// Only the WebGL boundary is replaced; real geometry and point rendering run in Playwright.
vi.mock('../../../src/features/study/StudyMap', () => ({ StudyMap: () => null }));
vi.mock('../../../src/features/map/OperationalMapCanvas', () => ({ OperationalMapCanvas: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function serve(report: unknown = evaluation, status = 200) {
  vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url.endsWith('ms-2025.json') ? snapshot : report), { status }));
}
it('shows actual historical points, filters observation dates and opens provenance', async () => {
  serve(); const user = userEvent.setup(); render(<StudyWorkspace />);
  expect(await screen.findByText('85 detecções no período')).toBeTruthy();
  expect(screen.getByText(snapshot.caveats.pixel_center)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Selecionar município Três Lagoas' }));
  expect(within(screen.getByRole('region', { name: 'Seleção do estudo' })).getByText('IBGE · malha 2023')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /Selecionar detecção c2045644/ }));
  const selection = within(screen.getByRole('region', { name: 'Seleção do estudo' }));
  expect(selection.getByText('2025-01-05T17:49:00Z')).toBeTruthy();
  expect(selection.getByText('2026-10-16T01:14:30.760585Z')).toBeTruthy();
  expect(selection.getByRole('link', { name: 'INPE Programa Queimadas' }).getAttribute('href')).toContain('dataserver-coids.inpe.br');
  await user.clear(screen.getByLabelText('Até (UTC)'));
  await user.type(screen.getByLabelText('Até (UTC)'), '2025-01-05');
  expect(screen.getByText('1 detecção no período')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Método e resultados' }));
  expect(screen.getByText('G2 não atingido')).toBeTruthy();
  expect(screen.getAllByText('Indefinido (null)').length).toBeGreaterThan(0);
  expect(screen.getAllByText('0,064887').length).toBeGreaterThan(0);
});
it('does not expose source data when either document fails validation', async () => {
  serve({}); render(<StudyWorkspace />);
  expect((await screen.findByRole('alert')).textContent).toContain('Estudo indisponível');
  expect(screen.queryByRole('button', { name: /Selecionar município/ })).toBeNull();
});
it('switches explicitly and retains the demo query and selection state', async () => {
  serve(); vi.stubEnv('VITE_FIREOPS_API_URL', '');
  const user = userEvent.setup(); render(<App />);
  await user.click(await screen.findByRole('button', { name: /Talhão 02/ }));
  await user.selectOptions(screen.getByLabelText('Modo de visualização'), 'study');
  expect(await screen.findByText('85 detecções no período')).toBeTruthy();
  await user.selectOptions(screen.getByLabelText('Modo de visualização'), 'operations');
  expect(screen.getByRole('dialog', { name: 'Contexto do Talhão 02' })).toBeTruthy();
  expect(screen.getAllByText('Dados simulados — demonstração').length).toBeGreaterThan(0);
});
