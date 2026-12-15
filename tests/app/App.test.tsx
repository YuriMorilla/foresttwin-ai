// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, act } from '@testing-library/react';
import App from '../../src/app/App';

vi.mock('../../src/features/live/LiveMonitor', () => ({
  LiveMonitor: () => <h1>Monitor regional</h1>,
}));
vi.mock('../../src/features/study/WeatherResults', () => ({
  RecentWeather: () => null,
}));
vi.mock('../../src/features/study/StudyWorkspace', () => ({
  StudyWorkspace: ({ modeSelector }: { modeSelector: React.ReactNode }) => (
    <main>
      {modeSelector}
      <h1>Histórico de detecções</h1>
    </main>
  ),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it('opens history by default and offers only the two presentation destinations', () => {
  window.history.replaceState(null, '', '/');
  vi.stubEnv('VITE_FIREOPS_API_URL', 'https://legacy.example.test');
  render(<App />);
  expect(
    screen.getByRole('heading', { name: 'Histórico de detecções' }),
  ).toBeTruthy();
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['Histórico', 'Laboratório']);
});
it('old FireOps URLs lead to monitor instead of mounting the removed workspace', async () => {
  window.history.replaceState(null, '', '/?view=operations');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'Monitor regional' })).toBeTruthy();
  expect(screen.queryByText('Modo demonstração')).toBeNull();
});
it('retains URL history navigation between history and the monitor', async () => {
  window.history.replaceState(null, '', '/?view=study');
  render(<App />);
  expect(
    screen.getByRole('heading', { name: 'Histórico de detecções' }),
  ).toBeTruthy();
  act(() => {
    window.history.replaceState(null, '', '/?view=live');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(
    await screen.findByRole('heading', { name: 'Monitor regional' }),
  ).toBeTruthy();
});
