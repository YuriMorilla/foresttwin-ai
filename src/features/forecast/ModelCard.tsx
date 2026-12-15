import { useEffect, useState } from 'react';
import { DataBadge } from '../../app/ui/DataBadge';
import {
  evaluationSchema,
  failureGroups,
  LIVE_SET,
  SPLITS,
  wilson,
  type CalibrationBin,
  type ForecastEvaluation,
} from './modelCardData';
import './model-card.css';

const pct = (value: number | null, digits = 1) =>
  value === null ? '—' : `${(value * 100).toLocaleString('pt-BR', { maximumFractionDigits: digits, minimumFractionDigits: digits })}%`;
const dec = (value: number | null, digits = 3) =>
  value === null ? '—' : value.toLocaleString('pt-BR', { maximumFractionDigits: digits, minimumFractionDigits: digits });

let cache: Promise<ForecastEvaluation> | null = null;
export function loadForecastEvaluation(): Promise<ForecastEvaluation> {
  cache ??= fetch('/forecast/evaluation.json', { cache: 'no-cache' })
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then((value) => evaluationSchema.parse(value))
    .catch((error) => {
      cache = null;
      throw error;
    });
  return cache;
}

export function useForecastEvaluation() {
  const [state, setState] = useState<{ evaluation: ForecastEvaluation | null; failed: boolean }>({ evaluation: null, failed: false });
  useEffect(() => {
    let live = true;
    loadForecastEvaluation().then(
      (evaluation) => live && setState({ evaluation, failed: false }),
      () => live && setState({ evaluation: null, failed: true }),
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

const SIZE = 220;
const PAD = { left: 58, right: 14, top: 10, bottom: 34 };

/** Reliability diagram for one split: predicted vs observed rate per tenth, with 95% Wilson whiskers. */
function calibrationPoints(bins: CalibrationBin[]) {
  return bins
    .filter((b) => b.mean_probability !== null && b.observed_rate !== null && b.samples >= 30)
    .map((b) => {
      const [low, high] = wilson(Math.round(b.observed_rate! * b.samples), b.samples);
      return { ...b, low, high };
    });
}

/** One square scale for every panel: up to the next 20% above every point and whisker. */
function sharedTop(panels: CalibrationBin[][]) {
  const values = panels.flatMap((bins) => calibrationPoints(bins).flatMap((p) => [p.mean_probability!, p.high]));
  return Math.min(1, Math.ceil(Math.max(0.2, ...values) * 5) / 5);
}

function CalibrationPanel({ title, bins, top }: { title: string; bins: CalibrationBin[]; top: number }) {
  const inner = SIZE - PAD.left - PAD.right;
  const height = SIZE - PAD.top - PAD.bottom;
  const points = calibrationPoints(bins);
  const AXIS = top;
  const x = (v: number) => PAD.left + (v / AXIS) * inner;
  const y = (v: number) => PAD.top + height - (v / AXIS) * height;
  const step = top > 0.6 ? 0.25 : 0.2;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => Math.round(i * step * 100) / 100);
  return (
    <figure className="calibration-panel">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={`Calibração, ${title}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="cal-grid" x1={x(0)} x2={x(AXIS)} y1={y(t)} y2={y(t)} />
            <text className="cal-tick" x={PAD.left - 6} y={y(t) + 4} textAnchor="end">{`${Math.round(t * 100)}%`}</text>
            <text className="cal-tick" x={x(t)} y={SIZE - PAD.bottom + 14} textAnchor="middle">{`${Math.round(t * 100)}%`}</text>
          </g>
        ))}
        <line className="cal-diagonal" x1={x(0)} y1={y(0)} x2={x(AXIS)} y2={y(AXIS)} />
        <text className="cal-axis" x={PAD.left + inner / 2} y={SIZE - 4} textAnchor="middle">prevista</text>
        <text className="cal-axis" transform={`translate(10 ${PAD.top + height / 2}) rotate(-90)`} textAnchor="middle">observada</text>
        {points.map((p) => (
          <g key={p.lower} className="cal-point" tabIndex={0}>
            <title>{`Prevista ${pct(p.mean_probability)} · observada ${pct(p.observed_rate)} (IC 95% ${pct(p.low)} a ${pct(p.high)}) · ${p.samples.toLocaleString('pt-BR')} horas`}</title>
            <line className="cal-whisker" x1={x(p.mean_probability!)} x2={x(p.mean_probability!)} y1={y(p.low)} y2={y(p.high)} />
            <circle cx={x(p.mean_probability!)} cy={y(p.observed_rate!)} r={4.5} />
            <circle className="cal-hit" cx={x(p.mean_probability!)} cy={y(p.observed_rate!)} r={12} />
          </g>
        ))}
      </svg>
    </figure>
  );
}

/** Model card for the live municipal forecast: purpose, data, periods, limits, failures, calibration. */
export function ModelCard() {
  const { evaluation, failed } = useForecastEvaluation();
  if (failed) return <p role="status">A ficha do modelo não pôde ser carregada.</p>;
  if (!evaluation) return <div className="model-card-skeleton" role="status" aria-label="Carregando ficha do modelo…" />;
  const test = evaluation.metrics.test;
  const live = test[LIVE_SET];
  const calendar = test.calendar;
  const delta = evaluation.uncertainty.deltas.weather_vs_calendar;
  const failures = failureGroups(evaluation.error_groups);
  return (
    <section className="model-card" aria-labelledby="model-card-title">
      <header>
        <h2 id="model-card-title">Ficha do modelo</h2>
        <p><DataBadge kind="model" /> <code>{evaluation.model_version}</code> · regressão logística com calendário, município, GFS e focos recentes</p>
      </header>
      <dl className="model-card-grid">
        <div>
          <dt>Finalidade</dt>
          <dd>Ordenar municípios e horas pela chance de ao menos uma detecção orbital do satélite de referência nas 72 h seguintes. Uso exploratório: não é alerta, despacho nem previsão validada de incêndio.</dd>
        </div>
        <div>
          <dt>Dados</dt>
          <dd>Detecções INPE (satélite de referência AQUA_M-T), previsão GFS (temperatura, umidade e vento na hora da emissão) e o calendário, nos cinco municípios do estudo.</dd>
        </div>
        <div>
          <dt>Períodos</dt>
          <dd>Treino de abril de 2021 a 2022 · validação em 2023 (escolha de C e do limiar) · teste em 2025, já examinado em estudos anteriores, por isso exploratório.</dd>
        </div>
        <div>
          <dt>Desempenho no teste 2025</dt>
          <dd>
            AP {dec(live.ap)} (calendário {dec(calendar.ap)}) · Brier {dec(live.brier, 4)} (calendário {dec(calendar.brier, 4)}).
            O ganho do clima sobre o calendário tem IC 95% de {dec(delta.ap_95[0])} a {dec(delta.ap_95[1])} em AP: inclui zero.
            No limiar, {pct(live.false_positive_fraction_of_selected)} das horas selecionadas não tiveram detecção.
          </dd>
        </div>
        <div>
          <dt>Limites</dt>
          <dd>
            Só cinco municípios, sem teste espacial. A disponibilidade histórica dos focos foi suposta (3 h), não verificada.
            Janelas de 72 h se sobrepõem: horas vizinhas não são eventos independentes. Sem validação de campo nem prospectiva.
          </dd>
        </div>
        <div>
          <dt>Onde falha</dt>
          <dd>
            {failures.length === 0 ? 'Nenhum grupo com recall abaixo de 25% no teste.' : (
              <>
                No teste 2025, o limiar pegou menos de um quarto das horas com detecção em:{' '}
                {failures.map((f, i) => (
                  <span key={`${f.kind}-${f.label}`}>{i > 0 && ', '}<strong>{f.label}</strong> ({f.kind}, recall {pct(f.recall, 0)})</span>
                ))}.
                {failures.filter((f) => f.group === 'month' && [6, 7, 8, 9].includes(Number(f.value))).length >= 3 &&
                  ' Os meses secos de junho a setembro, quando há mais risco de fogo, ficam quase todos abaixo do limiar.'}
              </>
            )}
          </dd>
        </div>
      </dl>

      <div className="calibration">
        <h3>Calibração por período</h3>
        <p>
          Cada ponto reúne as horas com probabilidade prevista na mesma faixa de 10 pontos; a altura é a fração que
          teve detecção. Sobre a diagonal, o modelo acerta a frequência. As barras são o IC 95% de Wilson, mais
          estreito que o real porque as janelas se sobrepõem. Faixas com menos de 30 horas não aparecem.
        </p>
        <div className="calibration-panels">
          {SPLITS.map((split) => (
            <CalibrationPanel
              key={split.id}
              title={split.label}
              bins={evaluation.metrics[split.id][LIVE_SET].calibration}
              top={sharedTop(SPLITS.map((s) => evaluation.metrics[s.id][LIVE_SET].calibration))}
            />
          ))}
        </div>
        <details>
          <summary>Tabela da calibração</summary>
          <table className="calibration-table">
            <thead><tr><th>Período</th><th>Faixa prevista</th><th>Média prevista</th><th>Observada</th><th>IC 95%</th><th>Horas</th></tr></thead>
            <tbody>
              {SPLITS.flatMap((split) => evaluation.metrics[split.id][LIVE_SET].calibration
                .filter((b) => b.samples > 0 && b.observed_rate !== null)
                .map((b) => {
                  const [low, high] = wilson(Math.round(b.observed_rate! * b.samples), b.samples);
                  return (
                    <tr key={`${split.id}-${b.lower}`}>
                      <td>{split.label}</td>
                      <td>{pct(b.lower, 0)} a {pct(b.upper, 0)}</td>
                      <td>{pct(b.mean_probability)}</td>
                      <td>{pct(b.observed_rate)}</td>
                      <td>{pct(low)} a {pct(high)}</td>
                      <td>{b.samples.toLocaleString('pt-BR')}</td>
                    </tr>
                  );
                }))}
            </tbody>
          </table>
          <p>
            Prevalência: {SPLITS.map((s) => `${s.label} ${pct(evaluation.metrics[s.id][LIVE_SET].prevalence)}`).join(' · ')}.
            ECE (10 faixas): {SPLITS.map((s) => `${s.label} ${dec(evaluation.metrics[s.id][LIVE_SET].ece_10_equal_width)}`).join(' · ')}.
          </p>
        </details>
      </div>
    </section>
  );
}
