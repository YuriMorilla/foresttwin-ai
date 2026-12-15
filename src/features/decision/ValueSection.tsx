import { useMemo, useState, type FormEvent } from 'react';
import { Button, Skeleton } from '@mui/material';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import { StudyMap } from '../study/StudyMap';
import { useRegionalGeography } from '../live/useMonitor';
import { DataBadge } from '../../app/ui/DataBadge';
import { EmptyIllustration } from '../../app/ui/EmptyIllustration';
import { useToast } from '../../app/ui/Toast';
import { gridSchema, type CellGrid } from './cellRisk';
import { MUNICIPALITY_NAMES, useJson } from './useJson';
import {
  assertPlanGrid, brl, colRow, exposureLayer, greedyPlan, groupActions, planSchema, recompute, scenarioRows,
  type GreedyResult, type Plan, type PlanAction, type Source,
} from './plan';

const LAYERS = { detections: false, weather: false, silviculture: false };
const parseGrid = (raw: unknown) => gridSchema.parse(raw);
const parsePlan = (raw: unknown) => planSchema.parse(raw);
const pct = (v: number | null, digits = 1) => (v === null ? '—'
  : `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: digits })}%`);

type Edited = {
  volume_m3_ha: number; price_brl_m3: number; loss_fraction: number; budget_brl: number;
  actions: Record<string, { effectiveness: number; cost_brl: number }>;
};

function initialEdits(plan: Plan): Edited {
  const a = plan.assumptions;
  return {
    volume_m3_ha: a.volume_m3_ha.value,
    price_brl_m3: a.price_brl_m3.value,
    loss_fraction: a.loss_fraction.value,
    budget_brl: a.budget_brl,
    actions: Object.fromEntries(a.actions.map((x) => [x.id, { effectiveness: x.effectiveness, cost_brl: x.cost_brl }])),
  };
}

function exportAssumptions(plan: Plan, edited: Edited) {
  const a = plan.assumptions;
  const document = {
    ...a,
    volume_m3_ha: { ...a.volume_m3_ha, value: edited.volume_m3_ha },
    price_brl_m3: { ...a.price_brl_m3, value: edited.price_brl_m3 },
    loss_fraction: { ...a.loss_fraction, value: edited.loss_fraction },
    budget_brl: edited.budget_brl,
    actions: a.actions.map((x) => ({ ...x, ...edited.actions[x.id] })),
  };
  const blob = new Blob([`${JSON.stringify({ schema_version: '1.0', currency: 'BRL', ...document }, null, 2)}\n`], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  link.href = url;
  link.download = 'decision-assumptions.json';
  link.click();
  URL.revokeObjectURL(url);
}

function Assumptions({ plan, edited, onChange, onApply, onReset }: {
  plan: Plan; edited: Edited; onChange: (e: Edited) => void; onApply: () => void; onReset: () => void;
}) {
  const a = plan.assumptions;
  const num = (v: string) => Number(v.replace(',', '.'));
  const submit = (event: FormEvent) => { event.preventDefault(); onApply(); };
  const value = (key: 'volume_m3_ha' | 'price_brl_m3' | 'loss_fraction', step: string) => {
    const item = a[key];
    return (
      <tr key={key}>
        <th scope="row">{item.label}</th>
        <td>
          <input type="number" min={0} step={step} aria-label={`${item.label} (${item.unit})`}
            max={key === 'loss_fraction' ? 1 : undefined}
            value={edited[key]} onChange={(e) => onChange({ ...edited, [key]: num(e.target.value) })} /> {item.unit}
        </td>
        <td><DataBadge kind="hypothesis">{item.kind === 'estimativa' ? 'Estimativa' : 'Hipótese'}</DataBadge></td>
        <td>{item.source ? <>{item.source}{item.url && <> · <a href={item.url} target="_blank" rel="noreferrer">fonte</a></>}</> : 'Sem fonte.'} {item.note}</td>
      </tr>
    );
  };
  return (
    <form className="value-assumptions" onSubmit={submit} aria-label="Premissas de valor e ações">
      <div className="study-table-scroll value-assumptions-table">
        <table>
          <caption>Premissas (editáveis)</caption>
          <thead><tr><th>Premissa</th><th>Valor</th><th>Tipo</th><th>Fonte e observação</th></tr></thead>
          <tbody>
            {value('volume_m3_ha', '1')}
            {value('price_brl_m3', '0.01')}
            {value('loss_fraction', '0.05')}
            {a.actions.map((x) => (
              <tr key={x.id}>
                <th scope="row">{x.label}</th>
                <td>
                  <label className="value-inline">Efetividade
                    <input type="number" min={0} max={1} step={0.01} aria-label={`Efetividade de ${x.label} (fração)`}
                      value={edited.actions[x.id].effectiveness}
                      onChange={(e) => onChange({ ...edited, actions: { ...edited.actions, [x.id]: { ...edited.actions[x.id], effectiveness: num(e.target.value) } } })} />
                  </label>
                  <label className="value-inline">Custo (R$)
                    <input type="number" min={0} step={100} aria-label={`Custo de ${x.label} (R$ ${x.cost_unit})`}
                      value={edited.actions[x.id].cost_brl}
                      onChange={(e) => onChange({ ...edited, actions: { ...edited.actions, [x.id]: { ...edited.actions[x.id], cost_brl: num(e.target.value) } } })} />
                  </label>
                  <span className="value-unit">{x.cost_unit}{x.radius_m ? ` · raio ${x.radius_m / 1000} km` : ''}</span>
                </td>
                <td><DataBadge kind="hypothesis">Hipótese</DataBadge></td>
                <td>
                  {x.reference ? <>{x.reference}{x.doi && <> · <a href={`https://doi.org/${x.doi}`} target="_blank" rel="noreferrer">doi:{x.doi}</a></>}</> : 'Sem referência verificada.'}{' '}
                  {x.note}
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row">Orçamento anual</th>
              <td><input className="value-wide" type="number" min={0} step={10000} aria-label="Orçamento anual (R$)" value={edited.budget_brl}
                onChange={(e) => onChange({ ...edited, budget_brl: num(e.target.value) })} /> R$</td>
              <td><DataBadge kind="hypothesis">Hipótese</DataBadge></td>
              <td>{a.costs_note}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="value-actions">
        <Button type="submit" variant="contained">Recalcular no navegador</Button>
        <Button variant="text" onClick={onReset}>Restaurar premissas publicadas</Button>
        <Button variant="outlined" startIcon={<FileDownloadOutlined />} onClick={() => exportAssumptions(plan, edited)}>
          Exportar premissas (JSON)
        </Button>
      </div>
      <p className="value-note">
        O recálculo no navegador usa uma regra gulosa (melhor redução por real primeiro). A solução ótima vem do Python:
        salve o JSON exportado em <code>research/foresttwin_study/decision/assumptions.json</code> e rode{' '}
        <code>pnpm decision:plan</code>.
      </p>
    </form>
  );
}

function ActionList({ grid, actions, exposure, chosen, towers }: {
  grid: CellGrid; actions: PlanAction[]; exposure: (number | null)[]; chosen: [number, string][]; towers: number[];
}) {
  const cols: number[] = [];
  const rws: number[] = [];
  for (const id of grid.cell_id) { const [c, r] = colRow(id); cols.push(c); rws.push(r); }
  const rows = groupActions(chosen, exposure, towers, cols, rws, grid.cell_size_m, actions).slice(0, 15);
  if (!rows.length) return <p>Nenhuma ação cabe no orçamento.</p>;
  return (
    <div className="study-table-scroll">
      <table>
        <caption>Ações escolhidas com maior redução esperada (até 15)</caption>
        <thead><tr><th>Ação</th><th>Célula (centro)</th><th>Município</th><th>Células cobertas</th><th>Redução esperada/ano</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={`${r.kind}-${r.site}`}>
            <td>{r.action}</td>
            <td><code>{grid.cell_id[r.site].replace(/^c\d+-/, '')}</code></td>
            <td>{MUNICIPALITY_NAMES[grid.codes[grid.municipality[r.site]]] ?? '—'}</td>
            <td>{r.cells.toLocaleString('pt-BR')}</td>
            <td>{brl(r.reduction)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function ValueSection() {
  const grid = useJson('/cells/grid.json', parseGrid);
  const plan = useJson('/decision/plan.json', parsePlan);
  if (grid.status === 'loading' || plan.status === 'loading') {
    return <Skeleton variant="rounded" height={320} aria-label="Carregando valor e ações" />;
  }
  if (!grid.value || !plan.value) {
    return (
      <div className="empty-state" role="status">
        <EmptyIllustration />
        <p><strong>Plano de valor e ações não publicado.</strong></p>
        <p>Rode <code>pnpm decision:plan</code> depois do estudo por célula.</p>
      </div>
    );
  }
  assertPlanGrid(plan.value, grid.value);
  return <ValueBody grid={grid.value} plan={plan.value} />;
}

function ValueBody({ grid, plan }: { grid: CellGrid; plan: Plan }) {
  const { geography } = useRegionalGeography();
  const toast = useToast();
  const [source, setSource] = useState<Source>('model');
  const [edited, setEdited] = useState<Edited>(() => initialEdits(plan));
  const [browser, setBrowser] = useState<{ result: GreedyResult; exposure: (number | null)[]; actions: PlanAction[]; total: number } | null>(null);
  const a = plan.assumptions;
  const base = { volume_m3_ha: a.volume_m3_ha.value, price_brl_m3: a.price_brl_m3.value, loss_fraction: a.loss_fraction.value };
  const exposure = plan.exposure_brl[source];
  const rows = scenarioRows(plan.scenarios, source);
  const baseRow = rows.find((r) => r.budget_factor === 1) ?? rows[rows.length - 1];
  const total = source === 'model' ? plan.totals.exposure_model_brl : plan.totals.exposure_calendar_brl;
  const layer = useMemo(() => exposureLayer(grid, browser?.exposure ?? exposure), [grid, exposure, browser]);
  const publishedActions: PlanAction[] = a.actions.map((x) => ({ ...x, radius_m: x.radius_m }));

  function apply() {
    const scaled = recompute(plan.value_brl, exposure, base, edited);
    const actions: PlanAction[] = a.actions.map((x) => ({ ...x, ...edited.actions[x.id] }));
    const cols: number[] = [];
    const rws: number[] = [];
    for (const id of grid.cell_id) { const [c, r] = colRow(id); cols.push(c); rws.push(r); }
    const result = greedyPlan(scaled.exposure, cols, rws, actions, edited.budget_brl, plan.tower_sites, grid.cell_size_m);
    const sum = scaled.exposure.reduce<number>((s, v) => s + (v ?? 0), 0);
    setBrowser({ result, exposure: scaled.exposure, actions, total: sum });
    toast({ message: 'Plano recalculado no navegador com as premissas editadas.', severity: 'info' });
  }

  return (
    <div className="value-section">
      <p className="value-intro">
        <DataBadge kind="hypothesis" /> Valor = hectares de plantio × volume por hectare × preço da madeira. Exposição =
        chance anual de detecção orbital na célula × valor × fração perdida. Nenhum número desta seção é dado medido: são
        estimativas e hipóteses, e a ordem das ações não é recomendação operacional.
      </p>
      <fieldset className="value-source">
        <legend>Chance usada na exposição</legend>
        {(['model', 'calendar'] as const).map((s) => (
          <label key={s}><input type="radio" name="value-source" checked={source === s} onChange={() => { setSource(s); setBrowser(null); }} /> {plan.sources[s]}</label>
        ))}
      </fieldset>
      <p className="value-note">{plan.chance_definition} O modelo por célula não superou a referência de calendário no teste 2025; compare as duas.</p>
      <p className="value-note" role="note">
        <strong>Checagem de calibração:</strong> somando a chance anual, esperavam-se{' '}
        {plan.totals.expected_cells_with_detection[source].toLocaleString('pt-BR')} células com detecção em 2025; houve{' '}
        {plan.totals.observed_cells_with_detection_2025}. A exposição em R$ fica inflada na mesma proporção.
      </p>

      <dl className="value-kpis" aria-label="Resumo de valor e exposição">
        <div className="kpi"><dt className="kpi-label">Valor estimado em pé</dt><dd className="kpi-value">{brl(browser ? recompute(plan.value_brl, [], base, edited).value.reduce((s, v) => s + v, 0) : plan.totals.value_brl)}</dd><dd className="kpi-change">estimativa</dd></div>
        <div className="kpi"><dt className="kpi-label">Exposição anual</dt><dd className="kpi-value">{brl(browser?.total ?? total)}</dd><dd className="kpi-change">hipótese · limite superior com perda de {pct(browser ? edited.loss_fraction : a.loss_fraction.value, 0)}</dd></div>
        <div className="kpi"><dt className="kpi-label">Redução esperada no orçamento</dt><dd className="kpi-value">{brl(browser?.result.reduction ?? baseRow.reduction_brl)}</dd><dd className="kpi-change">por ano · {pct(browser ? (browser.total ? browser.result.reduction / browser.total : null) : baseRow.reduction_share)} da exposição</dd></div>
        <div className="kpi"><dt className="kpi-label">Custo das ações</dt><dd className="kpi-value">{brl(browser?.result.cost ?? baseRow.cost_brl)}</dd><dd className="kpi-change">de {brl(browser ? edited.budget_brl : baseRow.budget_brl)} · hipótese</dd></div>
      </dl>
      {browser && (
        <p className="value-browser-flag" role="status">
          Mostrando o recálculo no navegador (regra gulosa, premissas editadas). As tabelas de cenários abaixo seguem o plano publicado.
        </p>
      )}

      <div className="value-body">
        <div className="cell-map">
          {geography ? (
            <StudyMap snapshot={geography} detections={[]} selected={null} onSelect={() => undefined}
              ariaLabel="Mapa de exposição anual estimada por célula" layers={LAYERS} cells={layer} />
          ) : <Skeleton variant="rounded" height={360} aria-label="Carregando mapa" />}
        </div>
        <ActionList grid={grid}
          actions={browser?.actions ?? publishedActions}
          exposure={browser?.exposure ?? exposure}
          chosen={(browser?.result.cellActions ?? baseRow.cell_actions) as [number, string][]}
          towers={browser?.result.towers ?? baseRow.towers} />
      </div>

      <div className="study-table-scroll">
        <table>
          <caption>E se o orçamento mudar? Cenários do plano publicado (solução ótima, PuLP/CBC)</caption>
          <thead><tr><th>Cenário</th><th>Orçamento</th><th>Custo</th><th>Redução esperada/ano</th><th>% da exposição</th><th>Células por ação</th><th>Torres</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.budget_factor} aria-current={r.budget_factor === 1 ? 'true' : undefined}>
              <th scope="row">{r.label}</th>
              <td>{brl(r.budget_brl)}</td>
              <td>{brl(r.cost_brl)}</td>
              <td>{brl(r.reduction_brl)}</td>
              <td>{pct(r.reduction_share, 2)}</td>
              <td>{a.actions.filter((x) => x.kind === 'per_cell').map((x) => `${x.label}: ${r.cells_by_action[x.id] ?? 0}`).join(' · ')}</td>
              <td>{r.towers.length}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {rows.every((r) => a.actions.every((x) => x.kind !== 'per_cell' || (r.cells_by_action[x.id] ?? 0) === 0)) && (
        <p className="value-note" role="note">
          <strong>Só torres foram escolhidas</strong> em todos os cenários: sob estas hipóteses, uma torre de raio{' '}
          {((a.actions.find((x) => x.kind === 'tower')?.radius_m ?? 0) / 1000).toLocaleString('pt-BR')} km cobre centenas de células
          por um custo menor que aceiros ou rondas nelas. A escolha muda se o raio, o custo ou a efetividade da torre mudarem; edite as
          premissas abaixo para ver.
        </p>
      )}
      <p className="value-note">
        Redução esperada/ano dividida pelo custo no orçamento base: {baseRow.cost_brl > 0 ? (baseRow.reduction_brl / baseRow.cost_brl).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : '—'} real
        evitado por real gasto, sob estas hipóteses.
      </p>

      <Assumptions plan={plan} edited={edited} onChange={setEdited} onApply={apply}
        onReset={() => { setEdited(initialEdits(plan)); setBrowser(null); }} />

      <ul className="value-limits">
        {plan.limitations.map((text) => <li key={text}>{text}</li>)}
      </ul>
      <p className="value-note">Plano {plan.plan_version} · modelo {plan.model_version} · gerado em {new Date(plan.generated_at).toLocaleString('pt-BR', { timeZone: 'America/Campo_Grande' })}</p>
    </div>
  );
}
