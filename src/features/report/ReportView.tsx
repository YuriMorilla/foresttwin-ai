import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button } from '@mui/material';
import PrintOutlined from '@mui/icons-material/PrintOutlined';
import { DataBadge } from '../../app/ui/DataBadge';
import { fetchSnapshot, RUNTIME } from '../../app/runtime';
import { loadStudy } from '../../study/loadStudy';
import { parseRecentSnapshot } from '../live/recentWindow';
import { cellEvaluationSchema, gridSchema, type CellEvaluation, type CellGrid } from '../decision/cellRisk';
import { CAUSE_LABELS, readOccurrences, type Occurrence } from '../decision/occurrences';
import { replaySchema, type Replay } from '../decision/replay';
import { brl, planSchema, type Plan } from '../decision/plan';
import { MUNICIPALITY_NAMES } from '../decision/useJson';
import { buildReport, localDay, planSummary, readReportParams, reportSearch, type OrbitalCoverage, type ReportDetection, type ReportParams } from './report';
import './report.css';

type Inputs = {
  detections: ReportDetection[];
  coverage: OrbitalCoverage[];
  grid: CellGrid | null;
  replay: Replay | null;
  evaluation: CellEvaluation | null;
  plan: Plan | null;
  studyBuild: string | null;
};

async function json(url: string) {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function useReportInputs(): Inputs | null {
  const [inputs, setInputs] = useState<Inputs | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.allSettled([
      loadStudy(),
      fetchSnapshot(RUNTIME.inpeRecent, controller.signal).then(parseRecentSnapshot),
      json('/cells/grid.json').then((raw) => gridSchema.parse(raw)),
      json('/cells/replay-2025.json').then((raw) => replaySchema.parse(raw)),
      json('/cells/evaluation.json').then((raw) => cellEvaluationSchema.parse(raw)),
      json('/decision/plan.json').then((raw) => planSchema.parse(raw)),
    ]).then(([study, recent, grid, replay, evaluation, plan]) => {
      if (controller.signal.aborted) return;
      const next: Inputs = { detections: [], coverage: [], grid: null, replay: null, evaluation: null, plan: null, studyBuild: null };
      if (study.status === 'fulfilled') {
        next.detections.push(...study.value.snapshot.detections);
        next.coverage.push({ label: 'estudo INPE 2025 (satélite de referência)', from: '2025-01-01', to: '2025-12-31' });
        next.studyBuild = study.value.snapshot.build_id;
      }
      if (recent.status === 'fulfilled') {
        next.detections.push(...recent.value.detections);
        next.coverage.push({
          label: 'INPE últimos 30 dias (todos os satélites)',
          from: localDay(recent.value.window_start),
          to: localDay(recent.value.window_end),
        });
      }
      if (grid.status === 'fulfilled') next.grid = grid.value;
      if (replay.status === 'fulfilled') next.replay = replay.value;
      if (evaluation.status === 'fulfilled') next.evaluation = evaluation.value;
      if (plan.status === 'fulfilled' && next.grid && plan.value.value_brl.length === next.grid.cell_id.length) next.plan = plan.value;
      setInputs(next);
    });
    return () => controller.abort();
  }, []);
  return inputs;
}

function storedOccurrences(): Occurrence[] {
  try {
    return readOccurrences(window.localStorage).records;
  } catch {
    return [];
  }
}

const date = (iso: string) => iso.split('-').reverse().join('/');
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', {
  timeZone: 'America/Campo_Grande', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const MAX_ROWS = 60;

/** Printable report by area and period: the browser's "Salvar como PDF" makes the PDF. */
export function ReportView() {
  const [params, setParams] = useState<ReportParams>(() => readReportParams(window.location.search));
  const inputs = useReportInputs();
  const occurrences = useMemo(storedOccurrences, []);
  const [generatedAt] = useState(() => new Date().toISOString());
  const value = useMemo(
    () => (inputs?.plan && inputs.grid ? planSummary(inputs.plan, inputs.grid, params.area) : null),
    [inputs, params.area],
  );
  const report = useMemo(
    () => (inputs ? buildReport({ params, ...inputs, occurrences }) : null),
    [inputs, params, occurrences],
  );

  function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = readReportParams(reportSearch({
      area: String(fields.get('area')),
      from: String(fields.get('from')),
      to: String(fields.get('to')),
    }));
    setParams(next);
    window.history.replaceState(null, '', reportSearch(next));
  }

  return (
    <main className="report-page">
      <form className="report-controls no-print" onSubmit={update} aria-label="Área e período do relatório">
        <label>Área
          <select name="area" defaultValue={params.area}>
            <option value="all">Região do estudo</option>
            {Object.entries(MUNICIPALITY_NAMES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </label>
        <label>De<input name="from" type="date" defaultValue={params.from} required /></label>
        <label>Até<input name="to" type="date" defaultValue={params.to} required /></label>
        <Button type="submit" variant="outlined">Atualizar</Button>
        <Button variant="contained" startIcon={<PrintOutlined />} onClick={() => window.print()} disabled={!report}>
          Salvar como PDF
        </Button>
        <a href="?view=decision">Voltar para Decisão</a>
      </form>

      {!report ? (
        <div className="report-skeleton" role="status" aria-label="Preparando relatório…" />
      ) : (
        <article className="report" aria-label="Relatório de risco">
          <header>
            <p className="report-eyebrow">ForestTwin AI · relatório exploratório</p>
            <h1>{report.areaName}</h1>
            <p>Período de {date(params.from)} a {date(params.to)} · gerado em {when(generatedAt)} (horário de Campo Grande)</p>
          </header>

          <section className="report-limit" aria-label="Limitação do modelo">
            <strong>Leia antes:</strong> este relatório é exploratório. Detecção orbital é um foco de calor visto por
            satélite, não incêndio confirmado. Nem o modelo por célula nem a previsão municipal superaram a referência
            de calendário no teste de 2025 com intervalo de confiança de 95%. Valores e prioridades são apoio à
            decisão, não ordens operacionais. Não há validação de campo.
          </section>

          <section>
            <h2>1. Detecções orbitais <DataBadge kind="observation" /></h2>
            {!report.orbitalCovered ? (
              <p>Sem dado orbital carregado para todo o período. Fontes disponíveis: {inputs!.coverage.map((c) => `${c.label} (${date(c.from)} a ${date(c.to)})`).join('; ') || 'nenhuma'}.</p>
            ) : (
              <>
                <p>
                  {report.detections.length} {report.detections.length === 1 ? 'detecção' : 'detecções'} no período.{' '}
                  {report.byMunicipality.map((m) => `${m.name}: ${m.count}`).join(' · ')}. Fonte:{' '}
                  {report.orbitalSources.join(' e ')}.
                </p>
                {report.detections.length > 0 && (
                  <table>
                    <thead><tr><th>Passagem (Campo Grande)</th><th>Município</th><th>Latitude</th><th>Longitude</th></tr></thead>
                    <tbody>{report.detections.slice(0, MAX_ROWS).map((d) => (
                      <tr key={d.id}><td>{when(d.observed_at)}</td><td>{MUNICIPALITY_NAMES[d.municipality_code]}</td>
                        <td>{d.latitude.toFixed(4)}</td><td>{d.longitude.toFixed(4)}</td></tr>
                    ))}</tbody>
                  </table>
                )}
                {report.detections.length > MAX_ROWS && <p>Mostradas as primeiras {MAX_ROWS}; exporte o CSV no Mapa para a lista completa.</p>}
              </>
            )}
          </section>

          <section>
            <h2>2. Risco estimado por célula de plantio <DataBadge kind="model" /></h2>
            {!report.replay ? (
              <p>Sem reprodução para este período: o modelo por célula só tem reprodução diária para 2025, seu ano de teste. Para a estimativa de hoje, veja a área Decisão.</p>
            ) : (
              <>
                <p>
                  Em {report.replay.days} dias com emissão completa, {report.replay.detectedCells}{' '}
                  {report.replay.detectedCells === 1 ? 'célula teve' : 'células tiveram'} detecção nas 72 h seguintes;
                  {' '}{report.replay.inTop} {report.replay.inTop === 1 ? 'estava' : 'estavam'} entre as {report.replay.topN} maiores
                  chances da véspera.
                  {report.replay.medianPercentile !== null && ` Posição mediana dessas células no ranking da véspera: ${report.replay.medianPercentile}% (quanto menor, melhor; 50% seria o acaso).`}
                </p>
                {report.replay.frequentTop.length > 0 && (
                  <table>
                    <caption>Células que mais apareceram entre as maiores chances</caption>
                    <thead><tr><th>Célula</th><th>Município</th><th>Dias entre as {report.replay.topN} maiores</th></tr></thead>
                    <tbody>{report.replay.frequentTop.map((t) => (
                      <tr key={t.cell}><td>{t.id.replace(/^c\d+-/, '')}</td><td>{t.municipality}</td><td>{t.days}</td></tr>
                    ))}</tbody>
                  </table>
                )}
              </>
            )}
          </section>

          <section>
            <h2>3. Ocorrências de campo <DataBadge kind="field" /></h2>
            {report.occurrences.length === 0 ? (
              <p>Nenhuma ocorrência registrada neste navegador para a área e o período.</p>
            ) : (
              <table>
                <thead><tr><th>Data</th><th>Município</th><th>Causa</th><th>Área</th><th>Fonte</th></tr></thead>
                <tbody>{report.occurrences.map((o) => (
                  <tr key={o.id}><td>{date(o.date)}</td><td>{o.municipality || '—'}</td><td>{CAUSE_LABELS[o.cause]}</td>
                    <td>{o.area_ha === null ? 'não informada' : `${o.area_ha.toLocaleString('pt-BR')} ha`}</td><td>{o.source}</td></tr>
                ))}</tbody>
              </table>
            )}
            <p className="report-note">Relatos de campo servem só para validação e não entram no treino dos modelos.</p>
          </section>

          <section>
            <h2>4. Valor exposto e ações priorizadas <DataBadge kind="hypothesis" /></h2>
            {!value ? (
              <p>Plano de valor e ações não publicado (rode <code>pnpm decision:plan</code>).</p>
            ) : (
              <>
                <p>
                  Valor estimado em pé: {brl(value.value)}. Exposição anual (chance do modelo × valor × fração perdida de{' '}
                  {Math.round(inputs!.plan!.assumptions.loss_fraction.value * 100)}%, limite superior): {brl(value.exposure)}
                  {value.unknownCells > 0 && `, sem estimativa em ${value.unknownCells} células`}. No orçamento base da região, as
                  ações nesta área reduziriam {brl(value.reduction)} por ano a um custo de {brl(value.cost)}.
                </p>
                {value.actions.length > 0 && (
                  <table>
                    <caption>Ações com maior redução esperada na área (orçamento base)</caption>
                    <thead><tr><th>Célula</th><th>Ação</th><th>Redução esperada/ano</th></tr></thead>
                    <tbody>{value.actions.map((a) => (
                      <tr key={`${a.cell}-${a.action}`}><td>{a.cell.replace(/^c\d+-/, '')}</td><td>{a.action}</td><td>{brl(a.reduction)}</td></tr>
                    ))}</tbody>
                  </table>
                )}
                <p className="report-note">
                  Preço: {inputs!.plan!.assumptions.price_brl_m3.source} Volume por hectare, fração perdida, custos e efetividades são
                  hipóteses; referências na área Decisão. Valores e efetividade são estimativa/hipótese, não dado.
                </p>
              </>
            )}
          </section>

          <footer>
            <h2>Fontes e versões</h2>
            <ul>
              {inputs!.coverage.map((c) => <li key={c.label}>{c.label}: {date(c.from)} a {date(c.to)}</li>)}
              {inputs!.replay && <li>Modelo por célula {inputs!.replay.model_version} (conjunto {inputs!.replay.feature_set}), reprodução do teste 2025</li>}
              {inputs!.studyBuild && <li>Estudo MS 2025, build {inputs!.studyBuild}</li>}
              <li>Ocorrências: registro local deste navegador ({occurrences.length} no total)</li>
            </ul>
          </footer>
        </article>
      )}
    </main>
  );
}
