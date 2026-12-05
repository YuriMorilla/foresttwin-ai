import { useEffect, useState } from 'react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { StudyWorkspace } from '../features/study/StudyWorkspace';
import { LiveMonitor } from '../features/live/LiveMonitor';
import { RecentWeather } from '../features/study/WeatherResults';
import { theme } from './theme';
import { WorkspaceHeader } from './WorkspaceHeader';
import './app.css';
import './polish.css';

type Mode = 'live' | 'study';
function currentMode(): Mode {
  return new URLSearchParams(window.location.search).get('view') === 'study'
    ? 'study'
    : 'live';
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
    if (value !== 'study' && value !== 'live') return;
    const url = new URL(window.location.href);
    url.searchParams.set('view', value);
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
  const selector = (
    <select
      className="app-mode-select"
      aria-label="Modo de visualização"
      value={mode}
      onChange={(event) => navigate(event.target.value)}
    >
      <option value="live">Monitor regional</option>
      <option value="study">Histórico de detecções</option>
    </select>
  );
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {mode === 'study' ? (
        <StudyWorkspace modeSelector={selector} initialDetectionId={historicalExampleId} />
      ) : (
        <main className="regional-monitor">
          <WorkspaceHeader title="Três Lagoas e região" selector={selector} />
          <LiveMonitor onOpenHistoricalExample={(id) => navigate('study', id)}>
            <RecentWeather />
          </LiveMonitor>
        </main>
      )}
    </ThemeProvider>
  );
}
