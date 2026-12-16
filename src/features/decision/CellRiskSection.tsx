import { useMemo, useState } from 'react';
import { Skeleton } from '@mui/material';
import { StudyMap } from '../study/StudyMap';
import { useRegionalGeography } from '../live/useMonitor';
import { DataBadge } from '../../app/ui/DataBadge';
import { EmptyIllustration } from '../../app/ui/EmptyIllustration';
import { RUNTIME } from '../../app/runtime';
import type { JobStatus } from '../../app/useSourceStatus';
import { MUNICIPALITY_NAMES as NAMES, useJson } from './useJson';
import { ReplaySection } from './ReplaySection';
import {
  cellEvaluationSchema,
  cellLayer,
  cellRiskSchema,
  gridSchema,
  rankedCells,
  sci,
  SET_LABELS,
  VERDICT_LABELS,
  type CellEvaluation,
  type CellGrid,
  type CellRisk,
} from './cellRisk';

const LAYERS = { detections: false, weather: false, silviculture: false };
const parseGrid = (raw: unknown) => gridSchema.parse(raw);
const parseEvaluation = (raw: unknown) => cellEvaluationSchema.parse(raw);
const parseRisk = (raw: unknown) => cellRiskSchema.parse(raw);
type CollectionStatus = { jobs?: Record<string, JobStatus> };
const parseCollection = (raw: unknown) => raw as CollectionStatus;
const pct = (value: number, digits = 2) =>
  `${(value * 100).toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
const range = (pair: [number | null, number | null]) => `${sci(pair[0])} a ${sci(pair[1])}`;

function Results({ evaluation }: { evaluation: CellEvaluation }) {
  const sets = [...Object.keys(SET_LABELS), ...Object.keys(evaluation.feature_sets)]
    .filter((name, i, all) => name in evaluation.feature_sets && all.indexOf(name) === i);
  return (
    <div className="cell-results">
      <p className="cell-conclusion" role="note"><strong>Conclusão do teste 2025:</strong> {evaluation.conclusion}</p>
      <div className="cell-table-wrap">
        <table className="cell-table">
          <caption>
            Teste 2025 por célula × dia · AP e Brier com IC 95% da diferença para o calendário
          </caption>
          <thead>
            <tr><th scope="col">Variáveis</th><th scope="col">AP</th><th scope="col">Brier</th>
              <th scope="col">Δ AP (IC 95%)</th><th scope="col">Δ Brier (IC 95%)</th><th scope="col">Veredito</th></tr>
          </thead>
          <tbody>
            {sets.map((name) => {
              const m = evaluation.metrics.test[name];
              const d = evaluation.uncertainty_test.deltas[`${name}_vs_calendar`];
              const verdict = evaluation.verdicts[name]?.verdict;
              return (
                <tr key={name} data-exported={name === evaluation.exported_set || undefined}>
                  <th scope="row">
                    {SET_LABELS[name] ?? name}
                    {name === evaluation.exported_set && <small> · exportado (escolha pela validação)</small>}
                  </th>
                  <td>{sci(m?.ap ?? null)}</td>
                  <td>{sci(m?.brier ?? null)}</td>
                  <td>{d ? range(d.ap_95) : 'referência'}</td>
                  <td>{d ? range(d.brier_95) : 'referência'}</td>
                  <td>{verdict ? VERDICT_LABELS[verdict] ?? verdict : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="cell-footnote">
        {evaluation.metrics.test.calendar
          ? `${evaluation.metrics.test.calendar.positives} células-dia positivas em ${evaluation.metrics.test.calendar.samples.toLocaleString('pt-BR')} no teste (prevalência ${pct(evaluation.metrics.test.calendar.prevalence, 3)}). `
          : ''}
        Células de {evaluation.cell_size_m / 1000} km dentro de plantios (MapBiomas classe 9). Alvo: detecção orbital,
        não incêndio confirmado. “Parcial” significa que só um dos dois critérios melhorou; diferenças de Brier
        dessa ordem vêm de baixar a média das probabilidades, não de ordenar melhor as células.
      </p>
    </div>
  );
}

const SOURCE_TEXT: Record<string, Record<string, string>> = {
  detections: {
    missing_snapshot: 'Focos INPE: snapshot de 30 dias não publicado (rode pnpm monitor:inpe).',
    incomplete_window: 'Focos INPE: a coleta não cobre todos os lotes das últimas 72 h.',
  },
  rain: { failed: 'Chuva ERA5: a consulta falhou.' },
  vegetation: { failed: 'Sentinel-2: a busca falhou.', no_scenes: 'Sentinel-2: nenhuma cena limpa nos últimos 60 dias.' },
};
function missingReasons(risk: CellRisk): string[] {
  const reasons: string[] = [];
  for (const [source, texts] of Object.entries(SOURCE_TEXT)) {
    const status = (risk.sources[source] as { status?: string } | undefined)?.status;
    if (status && texts[status]) reasons.push(texts[status]);
  }
  return reasons.length ? reasons : ['Uma ou mais variáveis do modelo exportado estão ausentes.'];
}

function Today({ grid, risk, evaluation }: { grid: CellGrid; risk: CellRisk; evaluation: CellEvaluation | null }) {
  const { geography } = useRegionalGeography();
  const [selected, setSelected] = useState<string | null>(null);
  const layer = useMemo(() => cellLayer(grid, risk), [grid, risk]);
  const top = useMemo(() => rankedCells(grid, risk, NAMES, 10), [grid, risk]);
  const issued = risk.cells - risk.abstained;
  return (
    <div className="cell-today">
      <div className="cell-map">
        {geography ? (
          <StudyMap snapshot={geography} detections={[]} selected={selected} onSelect={setSelected}
            ariaLabel="Mapa de risco por célula de plantio" layers={LAYERS} cells={layer} />
        ) : <Skeleton variant="rounded" height={420} aria-label="Carregando mapa" />}
      </div>
      <aside className="cell-side" aria-label="Células com maior chance estimada">
        <p className="cell-meta">
          <DataBadge kind="model" /> Emitida para {new Date(risk.as_of).toLocaleDateString('pt-BR', { timeZone: 'America/Campo_Grande' })}
          {' · '}{issued.toLocaleString('pt-BR')} de {risk.cells.toLocaleString('pt-BR')} células com estimativa
          {risk.abstained > 0 && ` · ${risk.abstained.toLocaleString('pt-BR')} sem estimativa por falta de dado`}
        </p>
        {evaluation && evaluation.winners.length === 0 && (
          <p className="cell-warning" role="note">
            Este ranking não superou o calendário no teste; trate-o como ordenação experimental.
          </p>
        )}
        {top.length === 0 ? (
          <div role="status">
            <p className="cell-pending-title">Nenhuma célula com estimativa hoje: faltam dados de entrada.</p>
            <ul className="cell-reasons">
              {missingReasons(risk).map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
          </div>
        ) : (
          <ol className="cell-list">
            {top.map((row) => (
              <li key={row.id}>
                <button type="button" aria-pressed={selected === row.id} onClick={() => setSelected(row.id)}>
                  <span className="cell-prob">{pct(row.probability)}</span>
                  <span>
                    <strong>{row.municipality}</strong>
                    <small>Nível {row.level} · célula {row.id.replace(/^c\d+-/, '')}
                      {row.plantation !== null && ` · ${Math.round(row.plantation * 100)}% plantio`}</small>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </aside>
    </div>
  );
}

/** Risk per plantation cell: today's estimate (if published) and the honest test result. */
export function CellRiskSection() {
  const grid = useJson('/cells/grid.json', parseGrid);
  const evaluation = useJson('/cells/evaluation.json', parseEvaluation);
  const risk = useJson(RUNTIME.cellRisk, parseRisk);
  const collection = useJson(RUNTIME.collectionStatus, parseCollection);
  const cellsJob = collection.value?.jobs?.cells;
  const cellsFailed = Boolean(cellsJob?.last_failure_at && !(Date.parse(cellsJob.last_success_at ?? '') > Date.parse(cellsJob.last_failure_at)));
  if (grid.status === 'loading' || evaluation.status === 'loading' || risk.status === 'loading') {
    return <Skeleton variant="rounded" height={320} aria-label="Carregando risco por célula" />;
  }
  if (evaluation.status !== 'ok') {
    return (
      <div className="decision-empty" role="status">
        <EmptyIllustration />
        <div>
          <strong>Risco por célula ainda não publicado</strong>
          <p>
            Gere o estudo com <code>pnpm research:cells:collect</code> e <code>pnpm research:cells:train</code>.
            Esta seção mostra então o risco de cada célula de plantio e o resultado honesto do teste.
          </p>
        </div>
      </div>
    );
  }
  let today = null;
  if (grid.value && risk.value) {
    try {
      cellLayer(grid.value, risk.value);
      today = <Today grid={grid.value} risk={risk.value} evaluation={evaluation.value} />;
    } catch {
      today = <p role="status" className="cell-warning">Estimativa de hoje publicada para outra grade; rode o emissor de novo.</p>;
    }
  } else {
    today = (
      <p role="status" className="cell-pending">
        {risk.status === 'error' ? 'Estimativa de hoje inválida.' : 'Estimativa de hoje ainda não publicada.'}{' '}
        Rode <code>pnpm monitor:cells</code>; ela fica em public/runtime/, fora do Git.
      </p>
    );
  }
  return (
    <>
      {cellsFailed && (
        <p role="alert" className="cell-warning">
          A última emissão agendada falhou em {new Date(cellsJob!.last_failure_at!).toLocaleString('pt-BR', { timeZone: 'America/Campo_Grande' })}
          {cellsJob?.message ? ` (${cellsJob.message})` : ''}. O mapa abaixo é da última emissão que deu certo.
        </p>
      )}
      {today}
      {evaluation.value && <Results evaluation={evaluation.value} />}
      {grid.value && <ReplaySection grid={grid.value} />}
    </>
  );
}
