import { lazy, Suspense, useMemo, useState } from 'react';
import { isYear, PERIODS, type Period } from '../../app/routes';
import { PageSkeleton } from '../../app/Skeletons';
import { StudyWorkspace } from '../study/StudyWorkspace';
import { RecentWeather } from '../study/WeatherResults';
import { DEFAULT_LAYERS, type MapLayers } from '../study/mapLayers';
import { useWeather } from '../live/weatherState';
import type { WindowHours } from '../live/recentWindow';
import { MapToolbar } from './MapToolbar';
import { weatherPoints } from './weatherPoints';
import { useViirs, viirsLayerNote, viirsPoints } from './viirs';
import './mapArea.css';

const LiveMonitor = lazy(() => import('../live/LiveMonitor')
  .then(({ LiveMonitor }) => ({ default: LiveMonitor })));

/**
 * "O que aconteceu e o que está acontecendo?" — one area for the yearly history
 * (2021 to the current year, ADR0014) and the recent INPE windows. The period picks
 * the data; layers stay on across periods.
 */
export function MapArea({ period, historicalExampleId, onPeriod, onOpenHistoricalExample }: {
  period: Period;
  historicalExampleId: string | null;
  onPeriod: (period: Period) => void;
  onOpenHistoricalExample: (id: string) => void;
}) {
  // The plantation mask is heavy: the yearly views start without it, the recent views with it.
  const [layers, setLayers] = useState<MapLayers>(() => ({ ...DEFAULT_LAYERS, silviculture: !isYear(period) }));
  const weather = useWeather();
  const viirs = useViirs();
  const hours = PERIODS.find((item) => item.id === period)?.hours ?? null;
  const points = hours === null ? null : weatherPoints(weather.data);
  const weatherNote = hours === null
    ? 'Camada Clima só nos períodos recentes; nos anos, o clima de cada detecção aparece ao abri-la.'
    : weather.missing ? 'Clima não publicado: coletor parado.'
      : weather.error ? 'Falha ao consultar o clima.'
        : null;
  const viirsNote = hours === null
    ? 'VIIRS só nos períodos recentes: a NASA FIRMS entrega os últimos 5 dias.'
    : viirsLayerNote(viirs, hours);
  const viirsShown = useMemo(
    () => (hours !== null && viirs.state === 'ready' ? viirsPoints(viirs.doc, hours, Date.now()) : null),
    [viirs, hours],
  );
  return (
    <div className="map-area">
      <MapToolbar period={period} layers={layers} notes={{ weather: weatherNote, viirs: viirsNote }} unavailable={hours === null ? ['weather', 'viirs'] : []} onPeriod={onPeriod} onLayers={setLayers} />
      {isYear(period) ? (
        <StudyWorkspace key={period} year={period} initialDetectionId={historicalExampleId} layers={layers} />
      ) : (
        <main className="regional-monitor">
          <Suspense fallback={<PageSkeleton label="Carregando detecções recentes…" />}>
            <LiveMonitor
              windowHours={hours as WindowHours}
              layers={layers}
              weatherPoints={points}
              viirsPoints={viirsShown}
              onOpenHistoricalExample={onOpenHistoricalExample}
            >
              <RecentWeather />
            </LiveMonitor>
          </Suspense>
        </main>
      )}
    </div>
  );
}
