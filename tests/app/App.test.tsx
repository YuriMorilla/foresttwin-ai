// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, act, within } from '@testing-library/react';
import App from '../../src/app/App';

vi.mock('../../src/features/live/LiveMonitor', () => ({
  LiveMonitor: ({ windowHours }: { windowHours: number }) => <h1>Detecções recentes {windowHours}h</h1>,
}));
vi.mock('../../src/features/study/WeatherResults', () => ({
  RecentWeather: () => null,
}));
vi.mock('../../src/features/study/StudyWorkspace', () => ({
  StudyWorkspace: ({ initialDetectionId }: { initialDetectionId: string | null }) => (
    <main><h1>Histórico de 2025</h1>{initialDetectionId && <p>exemplo {initialDetectionId}</p>}</main>
  ),
}));
vi.mock('../../src/features/forecast/ForecastArea', () => ({
  ForecastArea: () => <h1>Previsão</h1>,
}));
vi.mock('../../src/features/decision/DecisionArea', () => ({
  DecisionArea: () => <h1>Decisão</h1>,
}));
beforeEach(() => {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens the map on 2025 and offers the three areas in the header', () => {
  window.history.replaceState(null, '', '/');
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Histórico de 2025' })).toBeTruthy();
  const nav = screen.getByRole('navigation', { name: 'Áreas da apresentação' });
  expect(within(nav).getAllByRole('link').map((link) => link.textContent)).toEqual(['Mapa', 'Previsão', 'Decisão']);
  expect(within(nav).getByRole('link', { name: 'Mapa' }).getAttribute('aria-current')).toBe('page');
  expect(window.location.search).toBe('?view=map&period=2025');
});

it.each([
  ['/?view=study', 'Histórico de 2025', '?view=map&period=2025'],
  ['/?view=live', 'Detecções recentes 168h', '?view=map&period=7d'],
  ['/?view=operations', 'Detecções recentes 168h', '?view=map&period=7d'],
  ['/?view=twin', 'Decisão', '?view=decision'],
  ['/?view=forecast', 'Previsão', '?view=forecast'],
])('redirects %s to the new area', async (path, heading, search) => {
  window.history.replaceState(null, '', path);
  render(<App />);
  expect(await screen.findByRole('heading', { name: heading })).toBeTruthy();
  expect(window.location.search).toBe(search);
  expect(screen.queryByText('Modo demonstração')).toBeNull();
});

it('keeps the historical example link from old history URLs', () => {
  window.history.replaceState(null, '', '/?view=study&detection=abc&example=historical');
  render(<App />);
  expect(screen.getByText('exemplo abc')).toBeTruthy();
  expect(window.location.search).toBe('?view=map&period=2025&detection=abc&example=historical');
});

it('changes period from the toolbar and follows browser history', async () => {
  window.history.replaceState(null, '', '/?view=map&period=2025');
  render(<App />);
  act(() => screen.getByRole('button', { name: '30 dias' }).click());
  expect(await screen.findByRole('heading', { name: 'Detecções recentes 720h' })).toBeTruthy();
  expect(window.location.search).toBe('?view=map&period=30d');
  act(() => {
    window.history.replaceState(null, '', '/?view=map&period=2025');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(await screen.findByRole('heading', { name: 'Histórico de 2025' })).toBeTruthy();
});
