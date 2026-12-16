import { lazy, Suspense, useEffect, useState } from 'react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { MapArea } from '../features/map/MapArea';
import { theme } from './theme';
import { AppHeader } from './AppHeader';
import { PageSkeleton } from './Skeletons';
import { ToastProvider } from './ui/Toast';
import { parseRoute, routeSearch, type Area, type Period } from './routes';
import '@fontsource-variable/inter';
import './tokens.css';
import './app.css';

const ForecastArea = lazy(() => import('../features/forecast/ForecastArea')
  .then(({ ForecastArea }) => ({ default: ForecastArea })));
const ReportView = lazy(() => import('../features/report/ReportView')
  .then(({ ReportView }) => ({ default: ReportView })));
const DecisionArea = lazy(() => import('../features/decision/DecisionArea')
  .then(({ DecisionArea }) => ({ default: DecisionArea })));

type State = { area: Area; period: Period; example: string | null };

function readLocation(): State {
  const route = parseRoute(window.location.search);
  const canonical = routeSearch(window.location.search, route);
  if (route.legacy || window.location.search !== canonical) {
    // Old links (?view=study|live|twin) keep working and land on the new area.
    const url = new URL(window.location.href);
    url.search = canonical;
    window.history.replaceState(null, '', url);
  }
  const params = new URLSearchParams(window.location.search);
  const example = route.area === 'map' && route.period === '2025' && params.get('example') === 'historical'
    ? params.get('detection') : null;
  return { area: route.area, period: route.period, example };
}

export default function App() {
  const [state, setState] = useState<State>(readLocation);
  useEffect(() => {
    const sync = () => setState(readLocation());
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  function go(area: Area, period: Period = state.period, detectionId?: string) {
    const url = new URL(window.location.href);
    url.hash = '';
    url.search = routeSearch(detectionId ? `?detection=${encodeURIComponent(detectionId)}&example=historical` : '', { area, period });
    window.history.pushState(null, '', url);
    setState({ area, period, example: detectionId ?? null });
  }
  useEffect(() => {
    window.dispatchEvent(new Event('resize'));
  }, [state.area, state.period]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <ToastProvider>
        <div className="app-shell">
          <AppHeader area={state.area} onNavigate={(area) => go(area)} />
          <div className="app-main">
            {state.area === 'map' ? (
              <MapArea
                period={state.period}
                historicalExampleId={state.example}
                onPeriod={(period) => go('map', period)}
                onOpenHistoricalExample={(id) => go('map', '2025', id)}
              />
            ) : state.area === 'forecast' ? (
              <Suspense fallback={<PageSkeleton label="Carregando previsão…" />}>
                <ForecastArea />
              </Suspense>
            ) : state.area === 'report' ? (
              <Suspense fallback={<PageSkeleton label="Preparando relatório…" />}>
                <ReportView />
              </Suspense>
            ) : (
              <Suspense fallback={<PageSkeleton label="Carregando decisão…" />}>
                <DecisionArea />
              </Suspense>
            )}
          </div>
        </div>
      </ToastProvider>
    </ThemeProvider>
  );
}
