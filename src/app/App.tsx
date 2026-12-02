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
      setMode(next);
    }
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  function navigate(value: string) {
    if (value !== 'study' && value !== 'live') return;
    const url = new URL(window.location.href);
    url.searchParams.set('view', value);
    window.history.pushState(null, '', url);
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
        <StudyWorkspace modeSelector={selector} />
      ) : (
        <main className="regional-monitor">
          <WorkspaceHeader title="Três Lagoas e região" selector={selector} />
          <LiveMonitor>
            <RecentWeather />
          </LiveMonitor>
        </main>
      )}
    </ThemeProvider>
  );
}
