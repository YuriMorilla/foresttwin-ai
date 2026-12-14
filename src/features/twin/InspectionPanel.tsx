import { useEffect, useState, type FormEvent } from 'react';
import { appendInspection, INSPECTION_PREFIX, readInspections, reviseInspection } from './inspectionStorage';
import {
  compareInspections, INSPECTION_STATES, inspectionInput, observedSurvival, todayInBrasilia, ZONES,
  type Inspection, type Zone,
} from './inspections';
import './inspections.css';

const demoInspections: readonly Inspection[] = ([
  { id: 'a1', zone: 'A', observedOn: '2026-01-15', alive: 38, note: 'Primeira contagem das mudas marcadas.' },
  { id: 'a2', zone: 'A', observedOn: '2026-01-22', alive: 34, note: 'Recontagem das mesmas mudas. Conferir as perdas em campo.' },
  { id: 'b1', zone: 'B', observedOn: '2026-01-15', alive: 36, note: 'Primeira contagem das mudas marcadas.' },
  { id: 'b2', zone: 'B', observedOn: '2026-01-22', alive: 36, note: 'Recontagem das mesmas mudas, com o mesmo total de vivas.' },
] as const).map((row) => ({
  ...row, data_origin: 'simulated', inspector: 'Equipe virtual',
  sample: `${row.zone}-01`, coverage: 'Fileiras 1 a 4, mesmas mudas marcadas', inspected: 40,
}));

const reasons = {
  single: 'Há apenas uma vistoria registrada para esta zona.',
  sample: 'A identificação da amostra ou percurso mudou entre as duas últimas vistorias.',
  denominator: 'O total de mudas inspecionadas mudou entre as duas últimas vistorias.',
  coverage: 'A cobertura observada mudou entre as duas últimas vistorias.',
  date: 'Há vistorias com a mesma data entre as observações mais recentes, sem ordem cronológica segura.',
};
const percent = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const count = new Intl.NumberFormat('pt-BR');
function formatChange(value: number) {
  return value > 0 && value < 0.01 ? '< 0,01' : percent.format(value);
}
function survival(row: Inspection) {
  return `${count.format(row.alive)} de ${count.format(row.inspected)} · ${formatChange(observedSurvival(row))}%`;
}
function dateText(date: string) {
  return date.split('-').reverse().join('/');
}

function loadLocal() {
  try {
    return { ...readInspections(window.localStorage), unavailable: false };
  } catch {
    return { records: [], unreadable: 0, unavailable: true };
  }
}

function Evidence({ result }: { result: ReturnType<typeof compareInspections> }) {
  if (result.state === 'missing') return <p>Aguardando uma observação de campo nesta zona.</p>;
  if (result.state === 'unpaired') return <p>{reasons[result.reason]}</p>;
  const before = dateText(result.previous.observedOn);
  const after = dateText(result.latest.observedOn);
  if (result.state === 'revisit') return <p>
    Queda de {formatChange(-result.delta)} p.p. de {before} para {after}.
    {' '}{count.format(result.previous.alive - result.latest.alive)} a menos na contagem de mudas vivas da mesma amostra.
    Revisite a zona para conferir a contagem em campo.
  </p>;
  return <p>{result.delta === 0 ? 'A contagem se manteve' : `Aumento de ${formatChange(result.delta)} p.p.`}
    {' '}de {before} para {after} na mesma amostra.</p>;
}

export function InspectionPanel() {
  const [local, setLocal] = useState(loadLocal);
  const [origin, setOrigin] = useState<Inspection['data_origin']>(() =>
    local.records.length ? 'user_reported' : 'simulated',
  );
  const [zone, setZone] = useState<Zone>('A');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [editing, setEditing] = useState<Inspection | null>(null);
  const records = origin === 'simulated' ? demoInspections : local.records;
  const comparison = compareInspections(records, zone, origin);
  const byId = new Map(records.map((record) => [record.id, record]));
  function revisions(row: Inspection) {
    const history: Inspection[] = [];
    const visited = new Set([row.id]);
    let previous = row.revises ? byId.get(row.revises) : undefined;
    while (previous && !visited.has(previous.id)) {
      visited.add(previous.id);
      history.push(previous);
      previous = previous.revises ? byId.get(previous.revises) : undefined;
    }
    return history;
  }

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(INSPECTION_PREFIX)) setLocal(loadLocal());
    }
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  function resetMessages() {
    setError('');
    setFieldError('');
    setFeedback('');
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    resetMessages();
    const form = event.currentTarget;
    const raw = Object.fromEntries(new FormData(form));
    const candidate = inspectionInput.safeParse({
      ...raw, zone,
      inspected: raw.inspected ? Number(raw.inspected) : undefined,
      alive: raw.alive ? Number(raw.alive) : undefined,
    });
    if (!candidate.success) {
      const issue = candidate.error.issues[0];
      const field = String(issue.path[0] ?? '');
      setFieldError(field);
      setError(issue.message);
      const element = form.elements.namedItem(field);
      if (element instanceof HTMLElement) element.focus();
      return;
    }
    try {
      if (editing) reviseInspection(window.localStorage, editing.id, candidate.data);
      else appendInspection(window.localStorage, candidate.data);
      setLocal(loadLocal());
      form.reset();
      setEditing(null);
      setFeedback(editing ? 'Correção salva. A versão anterior segue no histórico.' : 'Vistoria salva neste navegador.');
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof DOMException)
        ? cause.message : 'Não foi possível salvar a vistoria neste navegador.');
    }
  }
  function errorFor(field: string) {
    return fieldError === field && <small id={'inspection-error-' + field} role="alert">{error}</small>;
  }
  function fieldProps(field: string) {
    return { 'aria-invalid': fieldError === field || undefined, 'aria-describedby': fieldError === field ? 'inspection-error-' + field : undefined };
  }

  return (
    <section id="twin-inspections" className="twin-inspections" aria-labelledby="twin-inspections-title">
      <h2 id="twin-inspections-title" tabIndex={-1}>Vistorias de pegamento</h2>
      <p>Talhão fictício com três zonas lógicas, independente da referência histórica da Fazenda Bom Retiro.</p>
      <p>A sobrevivência se refere à amostra. A comparação usa as duas últimas vistorias da mesma origem, com amostra, cobertura e total inspecionado iguais. Qualquer queda comparável sugere nova vistoria pela regra ilustrativa.</p>
      <p>Chuva e sondas aparecem no replay como contexto separado. As zonas não têm vínculo com as sondas.</p>
      <div className="twin-controls" role="group" aria-label="Origem das vistorias">
        <button aria-pressed={origin === 'simulated'} onClick={() => { setOrigin('simulated'); setEditing(null); resetMessages(); }}>
          Cenário simulado
        </button>
        <button aria-pressed={origin === 'user_reported'} onClick={() => { setOrigin('user_reported'); setEditing(null); resetMessages(); }}>
          Registros deste navegador
        </button>
      </div>
      {origin === 'user_reported' && (
        <p>Registros salvos neste navegador, sem compartilhamento com outros dispositivos.</p>
      )}
      {origin === 'user_reported' && local.unavailable && (
        <p role="alert">Não foi possível acessar o armazenamento deste navegador.</p>
      )}
      {origin === 'user_reported' && local.unreadable > 0 && (
        <p role="alert">Há registros locais ilegíveis. O histórico exibido pode estar incompleto.</p>
      )}
      <div className="twin-inspection-zones" role="group" aria-label="Zonas do talhão fictício">
        {ZONES.map((item) => {
          const result = compareInspections(records, item, origin);
          return <button key={item} className="twin-card twin-zone" aria-pressed={item === zone}
            aria-label={`Zona ${item}`} onClick={() => { setZone(item); setEditing(null); resetMessages(); }}>
            <strong>Zona {item}</strong>
            <span className={`twin-state twin-inspection-${result.state}`}>{INSPECTION_STATES[result.state]}</span>
            {result.latest && <span>{survival(result.latest)}</span>}
          </button>;
        })}
      </div>
      <div className="twin-inspection-content">
        <section className="twin-card" aria-label={`Evidências da zona ${zone}`}>
          <h3>Zona {zone} · {INSPECTION_STATES[comparison.state]}</h3>
          {comparison.previous && comparison.latest && comparison.delta !== null &&
            <p className="twin-inspection-result"><strong>{survival(comparison.previous)} → {survival(comparison.latest)}</strong></p>}
          <Evidence result={comparison} />
          {comparison.history.length > 0 && <details className="twin-inspection-evidence" open>
            <summary>Vistorias e evidências</summary>
            <ol className="twin-inspection-history">
              {comparison.history.map((row) => <li key={row.id}>
                <InspectionRecord row={row} />
                {origin === 'user_reported' && <div className="twin-controls"><button type="button" onClick={() => {
                  setEditing(row);
                  resetMessages();
                  requestAnimationFrame(() => document.getElementById('twin-inspection-form-title')?.focus());
                }}>Corrigir vistoria de {dateText(row.observedOn)}</button></div>}
                {row.revises && <details><summary>Versões anteriores</summary>
                  <ol className="twin-inspection-history">
                    {revisions(row).map((entry) => <li key={entry.id}><InspectionRecord row={entry} /></li>)}
                  </ol>
                </details>}
              </li>)}
            </ol>
          </details>}
        </section>
        {origin === 'user_reported' && <form key={editing?.id ?? zone} className="twin-card twin-inspection-form"
          aria-labelledby="twin-inspection-form-title" noValidate onSubmit={save}>
          <h3 id="twin-inspection-form-title" tabIndex={-1}>{editing ? 'Corrigir vistoria' : 'Registrar vistoria'} · Zona {zone}</h3>
          {!editing && comparison.latest && <div className="twin-controls"><button type="button" onClick={(event) => {
            const form = event.currentTarget.form;
            const latest = comparison.latest;
            if (!form || !latest) return;
            const sample = form.elements.namedItem('sample');
            const coverage = form.elements.namedItem('coverage');
            if (sample instanceof HTMLInputElement) sample.value = latest.sample;
            if (coverage instanceof HTMLInputElement) coverage.value = latest.coverage;
            setFeedback('Identificadores da última amostra preenchidos.');
          }}>Vistoriei as mesmas mudas da última amostra</button></div>}
          <label>Data da observação<input type="date" name="observedOn" max={todayInBrasilia()} required defaultValue={editing?.observedOn} {...fieldProps('observedOn')} /></label>
          {errorFor('observedOn')}
          <label>Responsável<input name="inspector" required maxLength={100} defaultValue={editing?.inspector} {...fieldProps('inspector')} /></label>
          {errorFor('inspector')}
          <label>Amostra ou percurso<input name="sample" required maxLength={100} defaultValue={editing?.sample} {...fieldProps('sample')} /></label>
          {errorFor('sample')}
          <label>Cobertura observada<input name="coverage" required maxLength={120} defaultValue={editing?.coverage} {...fieldProps('coverage')}
            aria-describedby={fieldError === 'coverage' ? 'inspection-error-coverage twin-coverage-help' : 'twin-coverage-help'} /></label>
          {errorFor('coverage')}
          <small id="twin-coverage-help">Repita o identificador da cobertura somente se as mesmas mudas ou o mesmo trecho forem inspecionados.</small>
          <div className="twin-inspection-counts">
            <div><label>Mudas inspecionadas<input type="number" name="inspected" min="1" step="1" required defaultValue={editing?.inspected} {...fieldProps('inspected')} /></label>{errorFor('inspected')}</div>
            <div><label>Mudas vivas<input type="number" name="alive" min="0" step="1" required defaultValue={editing?.alive} {...fieldProps('alive')} /></label>{errorFor('alive')}</div>
          </div>
          <label>Observação (opcional)<textarea name="note" rows={2} maxLength={1000} defaultValue={editing?.note} {...fieldProps('note')} /></label>
          {errorFor('note')}
          <div className="twin-controls">
            <button type="submit" disabled={local.unavailable}>{editing ? 'Salvar correção' : 'Salvar vistoria'}</button>
            {editing && <button type="button" onClick={() => { setEditing(null); resetMessages(); }}>Cancelar correção</button>}
          </div>
          {error && !fieldError && <p role="alert">{error}</p>}
          {feedback && <p role="status">{feedback}</p>}
        </form>}
      </div>
    </section>
  );
}

function InspectionRecord({ row }: { row: Inspection }) {
  return <>
    <div><time dateTime={row.observedOn}>{dateText(row.observedOn)}</time> · <strong>{survival(row)}</strong></div>
    <p>{row.data_origin === 'simulated' ? 'Simulação' : 'Registro local'} · {row.inspector}</p>
    <p>Amostra ou percurso {row.sample} · Cobertura {row.coverage}</p>
    {row.revises && <p>Correção registrada em {row.recordedAt ? new Date(row.recordedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) + ' · Brasília' : 'horário indisponível'}</p>}
    {row.note && <p>{row.note}</p>}
  </>;
}
