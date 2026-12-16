import { fetchSnapshot, RUNTIME, SnapshotMissing } from '../../app/runtime';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { displayTime } from './monitorData';
import { ForecastStudy } from './ForecastStudy';
import { ForecastV2Study } from './ForecastV2Study';
import { DataBadge } from '../../app/ui/DataBadge';
import PlaceOutlined from '@mui/icons-material/PlaceOutlined';
import { calibrationInterval, LIVE_SET } from '../forecast/modelCardData';
import { useForecastEvaluation } from '../forecast/ModelCard';

const timestamp = z.string().datetime({ offset: true });
const score = z.number().min(0).max(1).nullable();
const modelMetrics = z.object({ brier: score, average_precision: score });
const forecast = z.object({
  id: z.string(),
  municipality_code: z.string(),
  municipality_name: z.string(),
  as_of: timestamp,
  horizon_end: timestamp,
  status: z.enum(['issued', 'abstained']),
  probability: score,
  baseline_probability: score,
  reason_codes: z.array(z.string()),
  features: z.record(z.string(), z.number().nullable()).nullable(),
  inputs: z
    .object({
      weather: z
        .object({ valid_at: timestamp, available_at: timestamp })
        .passthrough()
        .nullable(),
      inpe: z
        .object({
          window_start: timestamp,
          window_end: timestamp,
          expected_batches: z.number(),
          covered_batches: z.number(),
          count: z.number().nullable(),
          batches: z
            .array(
              z
                .object({
                  coverage_kind: z.string().optional(),
                  anomaly_row_count: z.number().optional(),
                })
                .passthrough(),
            )
            .optional(),
        })
        .passthrough()
        .nullable(),
    })
    .passthrough(),
  quality: z.object({ status: z.string(), field_validated: z.literal(false) }),
});
export const forecastSchema = z
  .object({
    schema_version: z.literal('1.0'),
    kind: z.literal('prospective_orbital_forecast'),
    data_origin: z.literal('external'),
    as_of: timestamp,
    generated_at: timestamp,
    horizon_hours: z.literal(72),
    model: z
      .object({
        version: z.string(),
        sha256: z.string(),
        reference_satellite: z.string(),
      })
      .passthrough()
      .nullable(),
    forecasts: z.array(forecast),
    reliability: z
      .object({
        status: z.string(),
        issued_count: z.number(),
        mature_count: z.number(),
        scored_count: z.number(),
        pending_count: z.number(),
        unscorable_count: z.number(),
        positive_count: z.number(),
        model: modelMetrics,
        baseline: modelMetrics,
        reason_codes: z.array(z.string()),
      })
      .passthrough(),
  })
  .superRefine((value, ctx) => {
    const invalid = () =>
      ctx.addIssue({
        code: 'custom',
        message: 'Previsão temporal ou probabilidade inconsistente',
      });
    if (
      Date.parse(value.as_of) > Date.parse(value.generated_at) ||
      Date.parse(value.generated_at) > Date.now() + 60000
    )
      invalid();
    for (const row of value.forecasts) {
      const asOf = Date.parse(row.as_of);
      if (
        Date.parse(row.horizon_end) - asOf !== 72 * 3600_000 ||
        asOf > Date.parse(value.generated_at)
      )
        invalid();
      if (
        row.status === 'issued' &&
        (row.probability === null ||
          row.baseline_probability === null ||
          !value.model)
      )
        invalid();
      if (row.status === 'abstained' && row.probability !== null) invalid();
      if (
        row.inputs.weather &&
        (Date.parse(row.inputs.weather.available_at) > asOf ||
          Date.parse(row.inputs.weather.valid_at) > asOf)
      )
        invalid();
      if (row.inputs.inpe && Date.parse(row.inputs.inpe.window_end) > asOf)
        invalid();
    }
  });

const reasonLabels: Record<string, string> = {
  WEATHER_UNAVAILABLE: 'Meteorologia indisponível',
  WEATHER_STALE: 'Meteorologia antiga',
  INPE_COVERAGE_INCOMPLETE: 'Lacunas nos lotes INPE',
  MODEL_UNAVAILABLE: 'Modelo indisponível',
  OUT_OF_DISTRIBUTION: 'Entradas fora da faixa de treinamento',
  NO_MATURE_FORECASTS: 'As primeiras janelas de 72 horas ainda estão abertas',
  INPE_27H_PUBLICATION_COVERAGE_INCOMPLETE:
    'A janela necessária de lotes INPE está incompleta',
  GFS_UNUSABLE: 'Meteorologia GFS sem qualidade suficiente nesta emissão',
  MODEL_INPUT_OR_SCORE_INVALID: 'Entradas ou resultado do modelo inválidos',
  OUT_OF_TRAINING_RANGE: 'Valor fora da faixa observada no treinamento',
  ORBITAL_TARGET_NOT_FIELD_FIRE:
    'O alvo é uma detecção orbital futura; confirmação de incêndio requer verificação em campo',
  PROSPECTIVE_RELIABILITY_PENDING: 'Confiabilidade prospectiva em avaliação',
  PROSPECTIVE_ONLY:
    'Resultados deste acompanhamento usam apenas previsões arquivadas antes do desfecho',
  NO_FIELD_VALIDATION: 'Validação de campo pendente',
  NO_RELIABILITY_CLAIM: 'Evidência ainda insuficiente para uso operacional',
  LABELS_REQUIRE_72H_PLUS_6H_AND_COMPLETE_COVERAGE:
    'Avaliação exige horizonte de 72 horas, mais 6 horas de recebimento e cobertura completa',
  experimental: 'Experimental',
  insufficient: 'Insuficiente',
};
const reason = (value: string) =>
  reasonLabels[value.split(':')[0]] ?? value.replaceAll('_', ' ').toLowerCase();

export type ForecastSnapshot = z.infer<typeof forecastSchema>;
export type ForecastState = ReturnType<typeof useForecast>;

/** Polls the published forecast every minute and re-renders when a horizon ends. */
export function useForecast() {
  const [data, setData] = useState<ForecastSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [missing, setMissing] = useState(false);
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const value = forecastSchema.parse(await fetchSnapshot(RUNTIME.forecast, controller.signal));
        if (!controller.signal.aborted) {
          setData(value);
          setError(false);
          setMissing(false);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          const notPublished = cause instanceof SnapshotMissing;
          setMissing(notPublished);
          setError(!notPublished);
        }
      } finally {
        pending = false;
        if (!controller.signal.aborted) setClock(Date.now());
      }
    }
    void load();
    const interval = setInterval(() => {
      setClock(Date.now());
      void load();
    }, 60000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, []);
  useEffect(() => {
    const nextEnd = Math.min(...(data?.forecasts.map((row) => Date.parse(row.horizon_end))
      .filter((end) => end > clock) ?? []));
    if (!Number.isFinite(nextEnd)) return;
    const timer = window.setTimeout(() => setClock(Date.now()), Math.max(0, nextEnd - Date.now()));
    return () => window.clearTimeout(timer);
  }, [data, clock]);
  const current = data?.forecasts.filter((row) => Date.parse(row.as_of) <= clock
    && clock < Date.parse(row.horizon_end)) ?? [];
  return { data, error, missing, clock, current };
}

/** What happened in 2025 to hours forecast in the same tenth: the uncertainty around one probability. */
function ObservedRange({ probability }: { probability: number | null }) {
  const { evaluation } = useForecastEvaluation();
  if (probability === null || !evaluation) return null;
  const range = calibrationInterval(probability, evaluation.metrics.test[LIVE_SET].calibration);
  const p = (v: number) => `${Math.round(v * 1000) / 10}%`.replace('.', ',');
  return (
    <p className="forecast-interval">
      {range
        ? `Em 2025, horas previstas entre ${p(range.lower)} e ${p(range.upper)} tiveram detecção em ${p(range.observed)} dos casos (IC 95% ${p(range.low)} a ${p(range.high)}).`
        : 'Faixa sem horas suficientes em 2025 para estimar a incerteza.'}
    </p>
  );
}

export function ForecastPanel({
  forecast,
  onLocate,
}: {
  forecast: ForecastState;
  onLocate?: (municipality: string) => void;
}) {
  const { data, error, missing, clock, current } = forecast;
  const percent = (value: number | null) =>
    value === null
      ? 'Sem estimativa'
      : `${(100 * value).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  const metric = (value: number | null) =>
    value === null ? 'Ainda indefinido' : value.toFixed(4);
  const hasCurrent = current.some((row) => row.status === 'issued');
  return (
    <section aria-label="Previsões de detecção orbital em 72 horas">
      <span className="eyebrow">Modelo experimental · avaliação contínua</span>
      <DataBadge kind="model" />
      <h2>Previsão experimental de 72 horas</h2>
      {(data || error) && !hasCurrent && <p role="status">Nenhuma previsão vigente</p>}
      <p className="forecast-caution">
        Uso experimental. A confiabilidade prospectiva ainda está em avaliação.
        Consulte também a comparação com calendário no teste histórico.
      </p>
      <p>
        Chance de ao menos uma detecção orbital do satélite de referência em
        cada município. Meteorologia e detecções recentes compõem a estimativa.
      </p>
      {error && (
        <p role="alert">
          Previsões indisponíveis ou contrato inválido. Valores anteriores
          abaixo, quando disponíveis.
        </p>
      )}
      {missing && (
        <p role="status">
          Nenhuma previsão publicada ainda. O worker{' '}
          <code>pnpm monitor:forecast</code> publica as previsões em
          public/runtime/, fora do Git.
        </p>
      )}
      {!data && !error && !missing && <p role="status">Consultando previsões…</p>}
      {data && (
        <>
          {clock - Date.parse(data.generated_at) > 90 * 60000 && (
            <p role="alert">
              Emissor desatualizado. Verifique o processo de previsão.
            </p>
          )}
          <p className="weather-time">
            Painel atualizado {displayTime(data.generated_at)} · Brasília.
            Emissões horárias condicionadas à qualidade das entradas.
          </p>
          {current.map((row) => (
            <article className="forecast-card" key={row.id}>
              <div className="panel-heading">
                <h3>{row.municipality_name}</h3>
                {onLocate && <button
                  className="text-button"
                  onClick={() => onLocate(row.municipality_code)}
                >
                  <PlaceOutlined sx={{ fontSize: 16 }} aria-hidden="true" /> Localizar
                </button>}
              </div>
              <strong className="forecast-probability">
                {percent(row.probability)}
              </strong>
              <ObservedRange probability={row.probability} />
              <p>Referência sazonal {percent(row.baseline_probability)}</p>
              <p>
                Emitida {displayTime(row.as_of)}
                <br />
                Horizonte até {displayTime(row.horizon_end)} · Brasília
              </p>
              {row.status === 'abstained' && (
                <p className="source-warn">
                  Dados insuficientes para emitir estimativa.
                </p>
              )}
              <details>
                <summary>Entradas e qualidade</summary>
                <p>Qualidade {reason(row.quality.status)}</p>
                <p>
                  Entradas meteorológicas usadas: temperatura, umidade relativa
                  e velocidade do vento.
                </p>
                {row.inputs.inpe?.batches?.some(
                  (batch) =>
                    batch.coverage_kind === 'target_scoped_interval_censoring',
                ) && (
                  <p>
                    Há um lote com datas incompletas. Sua utilização nesta
                    contagem foi limitada aos registros comprovadamente
                    pertinentes ao satélite, à região e à janela do alvo.
                    Registros ambíguos bloqueiam a emissão. A evidência
                    acompanha a exportação.
                  </p>
                )}
                {row.reason_codes.map((code) => (
                  <p key={code}>{reason(code)}</p>
                ))}
                {row.inputs.weather && (
                  <p>
                    Meteorologia válida{' '}
                    {displayTime(row.inputs.weather.valid_at)} · recebida{' '}
                    {displayTime(row.inputs.weather.available_at)}
                  </p>
                )}
                {row.inputs.inpe && (
                  <p>
                    {row.inputs.inpe.count === null
                      ? 'Contagem indisponível'
                      : `${row.inputs.inpe.count} detecções recentes da referência`}{' '}
                    · {row.inputs.inpe.covered_batches}/
                    {row.inputs.inpe.expected_batches} lotes cobertos
                    <br />
                    Janela {displayTime(row.inputs.inpe.window_start)} a{' '}
                    {displayTime(row.inputs.inpe.window_end)}
                  </p>
                )}
                <p>
                  Faixas e disponibilidade das entradas são registradas com a
                  previsão. Confirmação de incêndio depende de evidência de
                  campo.
                </p>
                <p className="live-hash">
                  Previsão {row.id}
                  <br />
                  Modelo {data.model?.version ?? 'indisponível'}
                </p>
              </details>
            </article>
          ))}
          <section className="forecast-reliability">
            <h3>Confiabilidade acompanhada</h3>
            <p>
              {data.reliability.issued_count} emitidas ·{' '}
              {data.reliability.scored_count} avaliadas ·{' '}
              {data.reliability.pending_count} aguardando desfecho ·{' '}
              {data.reliability.unscorable_count} sem cobertura para avaliação.
            </p>
            {data.reliability.scored_count === 0 && (
              <p>
                As primeiras previsões precisam completar 72 horas e a margem de
                recebimento das observações para serem avaliadas.
              </p>
            )}
            <table>
              <thead>
                <tr>
                  <th>Métrica</th>
                  <th>Modelo</th>
                  <th>Sazonal</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>Brier ↓</th>
                  <td>{metric(data.reliability.model.brier)}</td>
                  <td>{metric(data.reliability.baseline.brier)}</td>
                </tr>
                <tr>
                  <th>AP ↑</th>
                  <td>{metric(data.reliability.model.average_precision)}</td>
                  <td>{metric(data.reliability.baseline.average_precision)}</td>
                </tr>
              </tbody>
            </table>
            <p>
              Janelas sobrepostas exigem análise por blocos temporais. Medidas
              ainda indefinidas permanecem visíveis.
            </p>
            {data.reliability.reason_codes.map((code) => (
              <p key={code}>{reason(code)}</p>
            ))}
          </section>
          <p>
            <a href={RUNTIME.forecast} target="_blank" rel="noreferrer">
              Baixar emissões registradas (inclui históricas) e avaliação
            </a>
          </p>
          <ForecastStudy modelSha={data.model?.sha256} />
          <ForecastV2Study />
        </>
      )}
    </section>
  );
}
