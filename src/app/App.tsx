import { lazy, Suspense, useEffect, useState, type MouseEvent } from 'react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { StudyWorkspace } from '../features/study/StudyWorkspace';
import { RecentWeather } from '../features/study/WeatherResults';
import { theme } from './theme';
import { WorkspaceHeader } from './WorkspaceHeader';
import './app.css';
import './polish.css';

const LiveMonitor = lazy(() => import('../features/live/LiveMonitor')
  .then(({ LiveMonitor }) => ({ default: LiveMonitor })));
const TwinWorkspace = lazy(() => import('../features/twin/TwinWorkspace')
  .then(({ TwinWorkspace }) => ({ default: TwinWorkspace })));

type Mode = 'live' | 'study' | 'twin' | 'forecast';
function currentMode(): Mode {
  const view = new URLSearchParams(window.location.search).get('view');
  if (view === null) return 'study';
  return view === 'study' || view === 'twin' || view === 'forecast' ? view : 'live';
}
export default function App() {
  const [mode, setMode] = useState<Mode>(currentMode);
  useEffect(() => {
    function sync() {
      const next = currentMode();
      const url = new URL(window.location.href);
      if (
        url.searchParams.has('view') &&
        url.searchParams.get('view') !== next
      ) {
        url.searchParams.set('view', next);
        window.history.replaceState(null, '', url);
      }
      setHistoricalExampleId(
        next === 'study' && url.searchParams.get('example') === 'historical'
          ? url.searchParams.get('detection')
          : null,
      );
      setMode(next);
    }
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  const [historicalExampleId, setHistoricalExampleId] = useState<string | null>(null);
  function navigate(value: string, detectionId?: string) {
    if (value !== 'study' && value !== 'live' && value !== 'twin') return;
    const url = new URL(window.location.href);
    url.searchParams.set('view', value);
    url.hash = '';
    if (value === 'study' && detectionId) {
      url.searchParams.set('detection', detectionId);
      url.searchParams.set('example', 'historical');
    } else {
      url.searchParams.delete('detection');
      url.searchParams.delete('example');
    }
    window.history.pushState(null, '', url);
    setHistoricalExampleId(value === 'study' && detectionId ? detectionId : null);
    setMode(value);
  }
  useEffect(() => {
    window.dispatchEvent(new Event('resize'));
  }, [mode]);
  function follow(event: MouseEvent<HTMLAnchorElement>, destination: 'study' | 'twin') {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (destination !== mode) navigate(destination);
  }
  const selector = <nav className="app-presentation-nav" aria-label="Áreas da apresentação">
    <a href="?view=study" aria-current={mode === 'study' ? 'page' : undefined} onClick={(e) => follow(e, 'study')}>Histórico</a>
    <a href="?view=twin" aria-current={mode === 'twin' ? 'page' : undefined} onClick={(e) => follow(e, 'twin')}>Laboratório</a>
  </nav>;
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {mode === 'study' ? (
        <StudyWorkspace modeSelector={selector} initialDetectionId={historicalExampleId} />
      ) : mode === 'twin' ? (
        <Suspense fallback={<p role="status">Carregando laboratório…</p>}>
          <TwinWorkspace modeSelector={selector} />
        </Suspense>
      ) : (
        <main className="regional-monitor">
          <WorkspaceHeader title={mode === 'forecast' ? 'Previsão · modo técnico' : 'Monitor · modo técnico'} selector={selector} />
          <Suspense fallback={<p role="status">Carregando monitor…</p>}>
            <LiveMonitor key={mode} initialTab={mode === 'forecast' ? 'forecast' : 'detections'} onOpenHistoricalExample={(id) => navigate('study', id)}>
              <RecentWeather />
            </LiveMonitor>
          </Suspense>
        </main>
      )}
    </ThemeProvider>
  );
}
