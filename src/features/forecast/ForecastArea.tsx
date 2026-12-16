import { useState } from 'react';
import { StudyMap } from '../study/StudyMap';
import { ForecastPanel, useForecast } from '../live/ForecastPanel';
import { useRegionalGeography } from '../live/useMonitor';
import { LimitationNotice } from '../../app/ui/LimitationNotice';
import { SidePanel } from '../../app/ui/SidePanel';
import { DataBadge } from '../../app/ui/DataBadge';
import { ModelCard } from './ModelCard';
import { forecastView, useCalendarReference, viewChoropleth } from './forecastView';
import { CollectionAlert } from './CollectionAlert';
import { ageText, useSourceStatus } from '../../app/useSourceStatus';
import '../study/map.css';
import '../live/live.css';
import '../live/panels.css';

const LAYERS = { detections: false, weather: false, silviculture: true };

/** "O que pode acontecer nas próximas 72 h?" — the experimental forecast on its own map. */
export function ForecastArea() {
  const forecast = useForecast();
  const { geography, geographyError } = useRegionalGeography();
  const [selected, setSelected] = useState<string | null>(null);
  const { calendar } = useCalendarReference();
  const sources = useSourceStatus();
  const municipalities = geography?.municipalities.map((m) => ({ code: m.code, name: m.name }))
    ?? calendar?.codes.map((code) => ({ code, name: code }))
    ?? [];
  const view = forecastView({
    rows: forecast.data?.forecasts ?? null,
    missing: forecast.missing,
    error: forecast.error,
    clock: forecast.clock,
    municipalities,
    calendar,
  });
  const issued = view.municipalities.filter((m) => m.shown.kind === 'model').length;
  const choropleth = viewChoropleth(view);
  return (
    <main className="regional-monitor forecast-area">
      <section className="live-monitor" aria-label="Previsão experimental de 72 horas">
        <header className="live-heading">
          <div>
            <span className="eyebrow">Leste de Mato Grosso do Sul · próximas 72 h</span>
            <h1>Previsão</h1>
            <p>Chance de ao menos uma detecção orbital por município <DataBadge kind="model" /></p>
          </div>
        </header>
        <LimitationNotice>
          <strong>O modelo ainda não supera a referência de calendário.</strong>{' '}
          No teste retrospectivo de 2025, nenhum conjunto de variáveis teve ganho
          com intervalo de confiança que exclua zero. A estimativa é de detecção
          orbital, não de incêndio confirmado.
        </LimitationNotice>
        {(view.state === 'expired' || view.state === 'missing' || view.state === 'error') && (
          <CollectionAlert
            state={view.state}
            lastIssuedAge={view.lastIssuedAt ? ageText(Date.parse(view.lastIssuedAt), forecast.clock) : null}
            sources={sources}
          />
        )}
        <div className="live-workspace">
          <section className="live-geography" aria-label="Mapa da previsão">
            <div className="live-map-title">
              <span>Três Lagoas e região</span>
              <span>
                {view.state === 'current'
                  ? `${issued} de ${view.municipalities.length} municípios com estimativa vigente`
                  : 'Referência de calendário · sem clima'}
              </span>
            </div>
            {geography && (
              <div className="live-map">
                <StudyMap
                  snapshot={geography}
                  detections={[]}
                  selected={selected}
                  onSelect={setSelected}
                  ariaLabel="Mapa da previsão de 72 horas por município"
                  layers={LAYERS}
                  choropleth={choropleth}
                />
              </div>
            )}
            {geographyError && <p role="status">Geografia regional indisponível. Consulte as previsões no painel.</p>}
            {!geography && !geographyError && (
              <div className="live-map study-map-shell">
                <div className="map-loading" role="status" aria-label="Preparando mapa regional…">
                  <span className="visually-hidden">Preparando mapa regional…</span>
                </div>
              </div>
            )}
          </section>
          <SidePanel className="live-panel" label="Previsões por município" title="Previsões" revealKey={selected} openOnPhone>
            <div className="live-panel-content">
              <ForecastPanel forecast={forecast} view={view} onLocate={setSelected} />
            </div>
          </SidePanel>
        </div>
        <details className="model-card-details">
          <summary>Ficha do modelo e calibração</summary>
          <ModelCard />
        </details>
      </section>
    </main>
  );
}
