import { useEffect, useState } from 'react';
import { DataBadge } from '../../app/ui/DataBadge';
import { PanelSkeleton } from '../../app/Skeletons';
import { WeatherBody } from '../weather/DetectionWeather';
import '../weather/detection-weather.css';
import {
  loadYearContext,
  toWeatherRecord,
  YearContextMissing,
  type YearContext,
} from '../../study/yearContext';
import { CURRENT_YEAR } from '../../study/loadStudy';

type Detection = { id: string; latitude: number; longitude: number; observed_at: string };
type State =
  | { key: string; status: 'loading' }
  | { key: string; status: 'ready'; doc: YearContext }
  | { key: string; status: 'missing' | 'error' };

const cache = new Map<string, Promise<YearContext>>();
function load(year: number, sliceSha256: string): Promise<YearContext> {
  const key = `${year}:${sliceSha256}`;
  let promise = cache.get(key);
  if (!promise) {
    promise = loadYearContext(year, sliceSha256);
    promise.catch(() => cache.delete(key));
    cache.set(key, promise);
  }
  return promise;
}

const MODEL_TEXT = { era5: 'ERA5', gfs_global: 'GFS' } as const;
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

/** Weather and plantation context of a detection outside 2025 (ADR0017). */
export function YearDetectionContext({
  year,
  sliceSha256,
  detection,
}: {
  year: number;
  sliceSha256: string;
  detection: Detection;
}) {
  const key = `${year}:${sliceSha256}`;
  const [state, setState] = useState<State>({ key, status: 'loading' });
  useEffect(() => {
    let active = true;
    load(year, sliceSha256)
      .then((doc) => active && setState({ key, status: 'ready', doc }))
      .catch((cause) => active && setState({ key, status: cause instanceof YearContextMissing ? 'missing' : 'error' }));
    return () => {
      active = false;
    };
  }, [key, year, sliceSha256]);
  const current = state.key === key ? state : ({ key, status: 'loading' } as const);
  const doc = current.status === 'ready' ? current.doc : null;
  const record =
    doc?.records.find(
      (r) =>
        r.detection_id === detection.id &&
        Math.abs(r.latitude - detection.latitude) < 1e-7 &&
        Math.abs(r.longitude - detection.longitude) < 1e-7 &&
        Date.parse(r.observed_at) === Date.parse(detection.observed_at),
    ) ?? null;
  const model = record?.weather.model;
  return (
    <>
      <section className="detection-weather" aria-label="Meteorologia da detecção" aria-busy={current.status === 'loading'}>
        <div className="dw-heading">
          <span className="dw-eyebrow">CONTEXTO DO PONTO</span>
          <h3>Meteorologia na passagem</h3>
        </div>
        {model && <DataBadge kind="model">{`Estimativa de modelo · ${MODEL_TEXT[model]}`}</DataBadge>}
        <p className="dw-disclaimer">
          {model === 'gfs_global'
            ? 'Análise GFS em célula de grade próxima: o ERA5 ainda não cobre os últimos dias. '
            : 'Reanálise ERA5 em célula de grade próxima, não medição de estação. '}
          Não comparável entre anos: 2025 usa previsões GFS arquivadas e os outros anos usam ERA5. Contexto
          meteorológico não confirma incêndio.
        </p>
        {current.status === 'loading' && <PanelSkeleton label="Carregando meteorologia desta detecção…" rows={3} />}
        {current.status === 'missing' && (
          <div className="dw-message" role="status">
            <strong>Meteorologia indisponível</strong>
            <p>
              {year === CURRENT_YEAR ? (
                <>
                  O contexto de {year} ainda não foi gerado neste computador. Rode <code>pnpm collect:year-context</code>.
                </>
              ) : (
                `O contexto de ${year} não foi publicado.`
              )}
            </p>
          </div>
        )}
        {current.status === 'error' && (
          <div className="dw-message" role="alert">
            <strong>Meteorologia indisponível</strong>
            <p>O arquivo de contexto de {year} não passou na verificação de origem e não é exibido.</p>
          </div>
        )}
        {doc && !record && (
          <div className="dw-message" role="status">
            <strong>Meteorologia indisponível</strong>
            <p>Sem contexto para esta detecção no arquivo de {year}.</p>
          </div>
        )}
        {record && model && (
          <>
            <p className="dw-time-note">
              Passagem orbital {new Date(record.observed_at).toISOString().slice(0, 16).replace('T', ' ')} UTC · validade
              do modelo na hora UTC truncada para baixo, sem interpolação.
            </p>
            <WeatherBody record={toWeatherRecord(record)} model={model} />
          </>
        )}
      </section>
      {doc && (
        <details>
          <summary>Contexto de silvicultura</summary>
          <section aria-label="Silvicultura MapBiomas">
            <h2>Silvicultura · MapBiomas {doc.silviculture.mask_year}</h2>
            <p>
              Máscara do ano anterior à detecção · coleção {doc.silviculture.collection} · classe 9
              {doc.silviculture.sample_resolution_m_approx
                ? ` · amostragem de aproximadamente ${doc.silviculture.sample_resolution_m_approx} m`
                : ''}
              .
            </p>
            {doc.silviculture.status === 'unavailable' ? (
              <p role="status">Máscara indisponível: {doc.silviculture.error}</p>
            ) : record?.silviculture.distance_m != null ? (
              <p>
                Distância aproximada do centro do pixel à máscara {decimal.format(record.silviculture.distance_m)} m.
                {record.silviculture.inside_sampled_mask && ' O centro está dentro da máscara amostrada.'}
              </p>
            ) : (
              <p role="status">Distância indisponível: {record?.silviculture.reason ?? 'sem registro para esta detecção.'}</p>
            )}
            <p className="history-note">Não identifica espécie, proprietário ou dano.</p>
            {doc.silviculture.geometry_sha256 && (
              <p className="study-hash">Máscara SHA-256 {doc.silviculture.geometry_sha256}</p>
            )}
          </section>
        </details>
      )}
    </>
  );
}
