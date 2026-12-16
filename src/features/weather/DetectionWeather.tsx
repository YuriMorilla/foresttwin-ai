import { useEffect, useId, useRef, useState } from 'react';
import {
  detectionWeatherCsv,
  findDetectionWeather,
  loadDetectionWeather,
  precipitation24h,
  type DetectionWeatherRecord,
  type WeatherDetection,
  type WeatherSample,
} from './detectionWeatherData';
import './detection-weather.css';
import { PanelSkeleton } from '../../app/Skeletons';

const decimal = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
function value(value: number | null | undefined, unit: string): string {
  return value == null ? 'Indisponível' : `${decimal.format(value)} ${unit}`;
}
function utc(at: string): string {
  return `${new Date(at).toLocaleString('pt-BR', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' })} UTC`;
}
function utcHour(at: string): string {
  return `${new Date(at).toISOString().slice(11, 16)}`;
}
function windDirection(degrees: number | null | undefined): string {
  if (degrees == null) return 'Direção indisponível';
  return `De ${['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(degrees / 45) % 8]} · ${decimal.format(degrees)}°`;
}

function History({ record }: { record: DetectionWeatherRecord }) {
  const id = useId();
  const end = Date.parse(record.hour_at);
  const series = Array.from({ length: 25 }, (_, index) => {
    const at = end - (24 - index) * 3_600_000;
    return record.series.find((sample) => Date.parse(sample.at) === at) ?? null;
  });
  const temperatures = record.series.flatMap((sample) =>
    sample.temperature_c === null ? [] : [sample.temperature_c],
  );
  const low = temperatures.length
    ? Math.floor(Math.min(...temperatures) - 2)
    : 0;
  const high = temperatures.length
    ? Math.ceil(Math.max(...temperatures) + 2)
    : 40;
  const x = (index: number) => 36 + index * 11.5;
  const y = (temperature: number) =>
    126 - ((temperature - low) / (high - low)) * 100;
  function lines(key: 'temperature_c' | 'humidity_pct') {
    const segments: string[] = [];
    let current: string[] = [];
    series.forEach((sample, index) => {
      if (sample?.[key] == null) {
        if (current.length) segments.push(current.join(' '));
        current = [];
      } else
        current.push(
          `${x(index)},${key === 'temperature_c' ? y(sample[key]) : 126 - sample[key]}`,
        );
    });
    if (current.length) segments.push(current.join(' '));
    return segments.map((points, index) => (
      <polyline
        key={index}
        points={points}
        className={`dw-${key}`}
        fill="none"
        strokeWidth="2"
      />
    ));
  }
  const maxRain = Math.max(
    1,
    ...record.series.map((sample) => sample.precipitation_mm ?? 0),
  );
  return (
    <div className="dw-history">
      <h4>Evolução nas 24 horas anteriores</h4>
      <div className="dw-chart-legend">
        <span>Temperatura · °C</span>
        <span>Umidade · %</span>
      </div>
      <svg
        viewBox="0 0 360 158"
        role="img"
        aria-labelledby={`${id}-title ${id}-description`}
      >
        <title id={`${id}-title`}>
          Temperatura e umidade · 25 registros horários
        </title>
        <desc id={`${id}-description`}>
          Eixo horizontal em UTC, da véspera até a hora da passagem. Temperatura
          no eixo esquerdo em graus Celsius; umidade no direito em porcentagem.
          Lacunas representam valores indisponíveis.
        </desc>
        {[26, 76, 126].map((position) => (
          <line
            key={position}
            x1="36"
            x2="312"
            y1={position}
            y2={position}
            className="dw-grid"
          />
        ))}
        <text x="30" y="29" textAnchor="end">
          {high}°
        </text>
        <text x="30" y="129" textAnchor="end">
          {low}°
        </text>
        <text x="320" y="29">
          100%
        </text>
        <text x="320" y="129">
          0%
        </text>
        {lines('temperature_c')}
        {lines('humidity_pct')}
        {series.map((sample, index) => (
          <g key={index}>
            {sample?.temperature_c != null && (
              <circle
                cx={x(index)}
                cy={y(sample.temperature_c)}
                r="1.7"
                className="dw-temperature-dot"
              >
                <title>
                  {utc(sample.at)} · {value(sample.temperature_c, '°C')}
                </title>
              </circle>
            )}
            {sample?.humidity_pct != null && (
              <circle
                cx={x(index)}
                cy={126 - sample.humidity_pct}
                r="1.7"
                className="dw-humidity-dot"
              >
                <title>
                  {utc(sample.at)} · {value(sample.humidity_pct, '%')}
                </title>
              </circle>
            )}
          </g>
        ))}
        <text x="36" y="148">
          {utcHour(new Date(end - 24 * 3_600_000).toISOString())} −24h
        </text>
        <text x="312" y="148" textAnchor="end">
          {utcHour(record.hour_at)} UTC
        </text>
      </svg>
      <div className="dw-rain-caption">
        Precipitação horária · mm (hora anterior)
      </div>
      <svg
        viewBox="0 0 360 90"
        role="img"
        aria-label="Precipitação horária em milímetros nas 25 horas de validade; lacunas indicam indisponibilidade"
      >
        <line x1="36" x2="312" y1="62" y2="62" className="dw-grid" />
        <text x="30" y="18" textAnchor="end">
          {decimal.format(maxRain)}
        </text>
        <text x="30" y="64" textAnchor="end">
          0
        </text>
        {series.map((sample, index) =>
          sample?.precipitation_mm == null ? (
            <text x={x(index)} y="60" textAnchor="middle" key={index}>
              ·
            </text>
          ) : (
            <rect
              key={index}
              x={x(index) - 3.5}
              y={62 - (sample.precipitation_mm / maxRain) * 48}
              width="7"
              height={Math.max(0.8, (sample.precipitation_mm / maxRain) * 48)}
              className="dw-rain-bar"
            >
              <title>
                {utc(sample.at)} · {value(sample.precipitation_mm, 'mm')}
              </title>
            </rect>
          ),
        )}
        <text x="36" y="83">
          −24h
        </text>
        <text x="312" y="83" textAnchor="end">
          {utcHour(record.hour_at)} UTC
        </text>
      </svg>
      <details>
        <summary>Consultar valores horários</summary>
        <div className="dw-table-scroll">
          <table>
            <caption>Estimativas de modelo GFS; validade em UTC</caption>
            <thead>
              <tr>
                <th>Hora UTC</th>
                <th>°C</th>
                <th>UR %</th>
                <th>Vento km/h</th>
                <th>De °</th>
                <th>Chuva mm</th>
              </tr>
            </thead>
            <tbody>
              {series.map((sample, index) => (
                <tr key={index}>
                  <th>
                    {utc(
                      new Date(end - (24 - index) * 3_600_000).toISOString(),
                    )}
                  </th>
                  {(
                    [
                      'temperature_c',
                      'humidity_pct',
                      'wind_kmh',
                      'wind_direction_deg',
                      'precipitation_mm',
                    ] as const
                  ).map((key) => (
                    <td key={key}>
                      {sample?.[key] == null
                        ? '—'
                        : decimal.format(sample[key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

export type WeatherModel = 'gfs_global' | 'era5';
const SOURCE_LABEL: Record<WeatherModel, string> = { gfs_global: 'Open-Meteo · NOAA GFS', era5: 'Open-Meteo · ECMWF ERA5' };

function Evidence({ record, model }: { record: DetectionWeatherRecord; model: WeatherModel }) {
  return (
    <details className="dw-evidence">
      <summary>Fonte e rastreabilidade</summary>
      <dl>
        <dt>Origem / natureza</dt>
        <dd>external · model_estimate · {model}</dd>
        <dt>Coordenadas solicitadas</dt>
        <dd>
          {record.latitude.toFixed(6)}, {record.longitude.toFixed(6)}
        </dd>
        <dt>Célula de grade retornada</dt>
        <dd>
          {record.grid_latitude === null
            ? 'Indisponível'
            : `${record.grid_latitude.toFixed(6)}, ${record.grid_longitude!.toFixed(6)}`}
        </dd>
        <dt>Passagem orbital</dt>
        <dd>{utc(record.observed_at)}</dd>
        <dt>Validade horária</dt>
        <dd>{utc(record.hour_at)}</dd>
        <dt>Primeira obtenção</dt>
        <dd>{utc(record.retrieved_at)}</dd>
        <dt>SHA-256 do bruto</dt>
        <dd className="dw-hash">{record.sha256 ?? 'Indisponível'}</dd>
        <dt>Consulta preservada</dt>
        <dd>
          <a href={record.source_url} target="_blank" rel="noreferrer">
            {SOURCE_LABEL[model]}
          </a>
          <span className="dw-source-url">{record.source_url}</span>
        </dd>
        {record.error && (
          <>
            <dt>Detalhe da coleta</dt>
            <dd>{record.error}</dd>
          </>
        )}
      </dl>
    </details>
  );
}

function download(record: DetectionWeatherRecord, model: WeatherModel) {
  const url = URL.createObjectURL(
    new Blob(['\uFEFF', detectionWeatherCsv(record, model)], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `meteorologia-${record.detection_id.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** One record: values at the passage hour, the 24 hours before, evidence and CSV. */
export function WeatherBody({
  record,
  model,
  onRetry,
}: {
  record: DetectionWeatherRecord;
  model: WeatherModel;
  onRetry?: () => void;
}) {
  const sample: WeatherSample | undefined = record.series.find(
    (entry) => Date.parse(entry.at) === Date.parse(record.hour_at),
  );
  const rain = precipitation24h(record);
  return (
    <>
    {record.status === 'unavailable' ? (
      <div className="dw-message" role="status">
        <strong>Dados meteorológicos indisponíveis nesta passagem</strong>
        <p>{record.error}</p>
        {onRetry && (
          <button type="button" onClick={onRetry}>
            Tentar novamente
          </button>
        )}
      </div>
    ) : (
      <>
        {record.status === 'partial' && (
          <p className="dw-partial" role="status">
            Cobertura parcial · lacunas permanecem indisponíveis.
          </p>
        )}
        <div className="dw-cards">
          <div aria-label="Temperatura na hora da passagem">
            <span>Temperatura</span>
            <strong>{value(sample?.temperature_c, '°C')}</strong>
          </div>
          <div aria-label="Umidade relativa na hora da passagem">
            <span>Umidade relativa</span>
            <strong>{value(sample?.humidity_pct, '%')}</strong>
          </div>
          <div aria-label="Vento na hora da passagem">
            <span>Vento</span>
            <strong>{value(sample?.wind_kmh, 'km/h')}</strong>
            <small>{windDirection(sample?.wind_direction_deg)}</small>
          </div>
          <div aria-label="Chuva nas 24 horas anteriores">
            <span>Chuva · 24 horas</span>
            <strong>{value(rain, 'mm')}</strong>
            <small>
              {rain === null
                ? 'Exige 24 leituras completas'
                : 'Soma das 24 horas anteriores'}
            </small>
          </div>
        </div>
        <p className="dw-description">
          Às {utc(record.hour_at)}, o modelo estima temperatura de{' '}
          {value(sample?.temperature_c, '°C')}, umidade de{' '}
          {value(sample?.humidity_pct, '%')} e vento de{' '}
          {value(sample?.wind_kmh, 'km/h')}. Chuva acumulada nas 24 horas:{' '}
          {value(rain, 'mm')}.
        </p>
        <History record={record} />
      </>
    )}
    <Evidence record={record} model={model} />
    <button
      className="dw-download"
      type="button"
      onClick={() => download(record, model)}
    >
      Baixar CSV meteorológico
    </button>
    </>
  );
}

type LoadState = {
  key: string;
  status: 'loading' | 'ready' | 'error';
  record?: DetectionWeatherRecord | null;
};

export function DetectionWeather({
  detection,
}: {
  detection: WeatherDetection;
}) {
  const container = useRef<HTMLElement>(null);
  const key = JSON.stringify([
    detection.id,
    detection.latitude,
    detection.longitude,
    detection.observed_at,
  ]);
  const [state, setState] = useState<LoadState>({ key, status: 'loading' });
  const [revision, setRevision] = useState(0);
  const { id, latitude, longitude, observed_at } = detection;
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const selected = { id, latitude, longitude, observed_at };
    async function load() {
      try {
        const snapshot = await loadDetectionWeather(controller.signal);
        if (active)
          setState({
            key,
            status: 'ready',
            record: findDetectionWeather(snapshot, selected),
          });
      } catch {
        if (active && !controller.signal.aborted)
          setState({ key, status: 'error' });
      }
    }
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 120_000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [key, revision, id, latitude, longitude, observed_at]);
  const current =
    state.key === key ? state : { key, status: 'loading' as const };
  const loaded = current.status === 'ready';
  useEffect(() => {
    if (loaded) container.current?.scrollIntoView?.({ block: 'start' });
  }, [key, loaded]);
  const record = current.record;
  function retry() {
    setState({ key, status: 'loading' });
    setRevision((revision) => revision + 1);
  }
  return (
    <section
      ref={container}
      className="detection-weather"
      aria-label="Meteorologia da detecção"
      aria-busy={current.status === 'loading'}
    >
      <div className="dw-heading">
        <span className="dw-eyebrow">CONTEXTO DO PONTO</span>
        <h3>Meteorologia na passagem</h3>
      </div>
      <p className="dw-disclaimer">
        Estimativa GFS em célula de grade próxima; não é medição de estação nem
        média municipal. Contexto meteorológico não confirma incêndio.
      </p>
      {current.status === 'loading' && (
        <PanelSkeleton label="Carregando meteorologia desta detecção…" rows={3} />
      )}
      {current.status === 'error' && (
        <div className="dw-message" role="alert">
          <strong>Meteorologia indisponível</strong>
          <p>
            Falha ao consultar ou validar os dados meteorológicos desta passagem.
          </p>
          <button type="button" onClick={retry}>
            Tentar novamente
          </button>
        </div>
      )}
      {current.status === 'ready' && !record && (
        <div className="dw-message" role="status">
          <strong>Aguardando coleta para esta detecção</strong>
          <p>
            Meteorologia indisponível. Sem registro compatível com o ID, as coordenadas e a passagem
            selecionados. Nova consulta automática a cada 2 minutos.
          </p>
          <button type="button" onClick={retry}>
            Consultar novamente
          </button>
        </div>
      )}
      {current.status === 'ready' && record && (
        <>
          <div className="dw-times">
            <span>
              Passagem orbital <strong>{utc(record.observed_at)}</strong>
            </span>
            <span>
              Validade do modelo <strong>{utc(record.hour_at)}</strong>
            </span>
          </div>
          <p className="dw-time-note">
            Hora UTC truncada para baixo, sem interpolação para o instante
            orbital.
          </p>
          <WeatherBody record={record} model="gfs_global" onRetry={retry} />
        </>
      )}
    </section>
  );
}
