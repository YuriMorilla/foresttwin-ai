// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

it('exposes only monitor and history even with legacy operational API configured', async () => {
  window.history.replaceState(null, '', '/');
  vi.stubEnv('VITE_FIREOPS_API_URL', 'https://legacy.example.test');
  render(<App />);
  expect(
    screen.getByRole('heading', { name: 'Monitor regional' }),
  ).toBeTruthy();
  expect(screen.getAllByRole('option')).toHaveLength(2);
  expect(screen.queryByRole('option', { name: /FireOps/i })).toBeNull();
  await userEvent
    .setup()
    .selectOptions(screen.getByLabelText('Modo de visualização'), 'study');
  expect(
    screen.getByRole('heading', { name: 'Histórico de detecções' }),
  ).toBeTruthy();
  expect(location.search).toBe('?view=study');
});
it('old FireOps URLs lead to monitor instead of mounting the removed workspace', () => {
  window.history.replaceState(null, '', '/?view=operations');
  render(<App />);
  expect(screen.getByLabelText('Modo de visualização')).toHaveProperty(
    'value',
    'live',
  );
  expect(screen.queryByText('Modo demonstração')).toBeNull();
});
it('retains URL history navigation between the two remaining areas', () => {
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
    screen.getByRole('heading', { name: 'Monitor regional' }),
  ).toBeTruthy();
});
