// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createDemoScenario } from '../../src/demo/scenario';
import App from '../../src/app/App';

// WebGL cannot run in jsdom; the real canvas is exercised in Playwright.
vi.mock('../../src/features/map/OperationalMapCanvas', () => ({ OperationalMapCanvas: () => null }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function httpResponse(body: unknown, status = 200) {
  vi.stubEnv('VITE_FIREOPS_API_URL', 'https://api.example.test');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
}

describe('operator journey', () => {
  it('measures header changes on window resize and cleans up when ResizeObserver is unavailable', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    vi.stubEnv('VITE_FIREOPS_API_URL', 'https://api.example.test');
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    let headerHeight = 88;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 900, headerHeight));
    const { unmount } = render(<App />);
    const workspace = screen.getByRole('main');
    expect(workspace.style.getPropertyValue('--fireops-header-height')).toBe('88px');
    headerHeight = 112;
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(workspace.style.getPropertyValue('--fireops-header-height')).toBe('112px');
    unmount();
    headerHeight = 140;
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(workspace.style.getPropertyValue('--fireops-header-height')).toBe('112px');
  });

  it('starts in explicit demo mode and opens and closes the selected plot context', async () => {
    vi.stubEnv('VITE_FIREOPS_API_URL', '');
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText('Modo demonstração')).toBeTruthy();
    expect(screen.getAllByText('Dados simulados — demonstração').length).toBeGreaterThan(0);
    await user.type(await screen.findByRole('textbox', { name: 'Pesquisar talhão' }), 'plot-02');
    await user.click(screen.getByRole('button', { name: /Talhão 02/ }));
    const panel = screen.getByRole('dialog', { name: 'Contexto do Talhão 02' });
    expect(within(panel).getByText('Detecção orbital não confirmada')).toBeTruthy();
    expect(within(panel).getByText('Validação humana necessária')).toBeTruthy();
    await user.click(within(panel).getByRole('button', { name: 'Fechar contexto' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows loading without fabricated plot data', () => {
    vi.stubEnv('VITE_FIREOPS_API_URL', 'https://api.example.test');
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    render(<App />);
    expect(screen.getByRole('status').textContent).toContain('Carregando dados operacionais');
    expect(screen.queryByRole('button', { name: /Talhão 03/ })).toBeNull();
  });

  it('distinguishes an empty response from an API failure', async () => {
    httpResponse({ ...createDemoScenario(), plots: [], detections: [], dangers: [], priorities: [], sensors: [], history: [] });
    render(<App />);
    expect(await screen.findByText(/Nenhum talhão disponível/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([{ body: {}, status: 200, message: /Resposta da API inválida/ }, { body: {}, status: 503, message: /Serviço operacional indisponível/ }])('shows a distinct HTTP error without switching to demo: $status', async ({ body, status, message }) => {
    httpResponse(body, status);
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toMatch(message);
    expect(screen.getByText('Modo API HTTP')).toBeTruthy();
    expect(screen.queryByText('Dados simulados — demonstração')).toBeNull();
    expect(screen.queryByRole('button', { name: /Talhão 03/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeTruthy();
  });

  it('retries HTTP in place and labels external data accurately', async () => {
    const user = userEvent.setup();
    httpResponse({}, 503);
    render(<App />);
    await screen.findByRole('alert');
    const external = JSON.parse(JSON.stringify(createDemoScenario()).replaceAll('simulated', 'external'));
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify(external)));
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await user.click(await screen.findByRole('button', { name: /Talhão 02/ }));
    expect(screen.queryByText('Dados simulados — demonstração')).toBeNull();
    expect(screen.getAllByText('Dados externos · via API').length).toBeGreaterThan(0);
  });

  it('identifies mixed HTTP provenance and simulated records in the plot context', async () => {
    const user = userEvent.setup();
    httpResponse({ ...createDemoScenario(), data_origin: 'external' });
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /Talhão 02/ }));
    const panel = screen.getByRole('dialog', { name: 'Contexto do Talhão 02' });
    expect(screen.getAllByText('Dados mistos — incluem simulações').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('Dados externos · via API')).toBeNull();
    expect(within(panel).getByText('Origem do talhão: simulada')).toBeTruthy();
    expect(within(panel).getByText('Origem da prioridade: simulada')).toBeTruthy();
    expect(within(panel).getByText('Origem do FireDanger: simulada')).toBeTruthy();
    expect(within(panel).getByText('Origem da estação: simulada')).toBeTruthy();
    expect(screen.getAllByText('Origem da fazenda: simulada').length).toBeGreaterThanOrEqual(2);
  });

  it('applies farm and period filters and clears stale selection', async () => {
    vi.stubEnv('VITE_FIREOPS_API_URL', '');
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: /Talhão 02/ }));
    await user.selectOptions(screen.getByLabelText('Período de observação'), '1');
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(await screen.findByRole('button', { name: /Talhão 02/ }));
    expect(within(screen.getByRole('dialog')).getByText('FireDanger: dados insuficientes')).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Fazenda'), 'demo-empty');
    expect(await screen.findByText(/Nenhum talhão disponível/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
