import { lazy, Suspense, useEffect, useState } from 'react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { StudyWorkspace } from '../features/study/StudyWorkspace';
import { RecentWeather } from '../features/study/WeatherResults';
import { theme } from './theme';
import { AppHeader, type Area } from './AppHeader';
import { PageSkeleton } from './Skeletons';
import { ToastProvider } from './ui/Toast';
import '@fontsource-variable/inter';
import './tokens.css';
import './app.css';

const LiveMonitor = lazy(() => import('../features/live/LiveMonitor')
  .then(({ LiveMonitor }) => ({ default: LiveMonitor })));
const TwinWorkspace = lazy(() => import('../features/twin/TwinWorkspace')
  .then(({ TwinWorkspace }) => ({ default: TwinWorkspace })));

type Mode = Area;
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
  function navigate(value: Mode, detectionId?: string) {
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
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <ToastProvider>
      <div className="app-shell">
        <AppHeader area={mode} onNavigate={(area) => navigate(area)} />
        <div className="app-main">
          {mode === 'study' ? (
            <StudyWorkspace initialDetectionId={historicalExampleId} />
          ) : mode === 'twin' ? (
            <Suspense fallback={<PageSkeleton label="Carregando laboratório…" />}>
              <TwinWorkspace />
            </Suspense>
          ) : (
            <main className="regional-monitor">
              <Suspense fallback={<PageSkeleton label="Carregando monitor…" />}>
                <LiveMonitor key={mode} initialTab={mode === 'forecast' ? 'forecast' : 'detections'} onOpenHistoricalExample={(id) => navigate('study', id)}>
                  <RecentWeather />
                </LiveMonitor>
              </Suspense>
            </main>
          )}
        </div>
      </div>
      </ToastProvider>
    </ThemeProvider>
  );
}
