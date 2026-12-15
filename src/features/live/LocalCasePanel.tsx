import { useEffect, useRef, useState } from 'react';
import { DetectionWeather } from '../weather/DetectionWeather';
import { exportJournal, type CaseEvent, type Evidence, type Journal, type LocalCase } from './localCases';
import { displayTime, downloadFile } from './monitorData';
import CloseOutlined from '@mui/icons-material/CloseOutlined';

type Presence = 'current' | 'outside' | 'unknown';
const presenceLabel: Record<Presence, string> = {
  current: 'Na janela atual', outside: 'Fora da janela atual', unknown: 'Janela INPE indisponível',
};

export function CaseDetail({ id, item, evidence, presence, save, close }: {
  id: string;
  item?: LocalCase;
  evidence: Evidence | null;
  presence: Presence;
  save: (entry: CaseEvent) => boolean;
  close: () => void;
}) {
  const context = useRef<HTMLElement>(null);
  const [feedback, setFeedback] = useState('');
  useEffect(() => { context.current?.scrollIntoView?.({ block: 'start' }); }, [id]);
  const opened = () => {
    if (evidence && save({ action: 'opened', detection_id: id, at: new Date().toISOString(), evidence }))
      setFeedback('Referência INPE salva neste navegador.');
  };
  return (
    <section ref={context} className="live-review" aria-label="Revisão local da detecção">
      <div className="panel-heading">
        <h3>{evidence?.municipality_name ?? 'Caso legado'}</h3>
        <button aria-label="Fechar detecção" onClick={close}><CloseOutlined sx={{ fontSize: 20 }} aria-hidden="true" /></button>
      </div>
      <p>{presenceLabel[presence]}{item && <> · Estado do caso: <strong>{item.state}</strong></>}</p>
      <h4>Observação orbital INPE</h4>
      <p className="live-hash">ID {id}</p>
      {evidence ? <>
        <p>{evidence.latitude.toFixed(5)}, {evidence.longitude.toFixed(5)} · centro de pixel</p>
        <p>Passagem {displayTime(evidence.observed_at)} · Brasília · {evidence.satellite}</p>
        <details>
          <summary>Evidência e horários UTC</summary>
          <a href={evidence.source_url} target="_blank" rel="noreferrer">Lote original INPE</a>
          <p>Município IBGE {evidence.municipality_code}<br />
            Passagem {evidence.observed_at}<br />Primeira obtenção {evidence.available_at}</p>
          <p className="live-hash">SHA-256 {evidence.sha256}</p>
        </details>
        <DetectionWeather key={id} detection={evidence} />
      </> : <>
        <p>O registro antigo contém apenas o ID da detecção. Município, passagem, coordenadas, fonte e hash não foram guardados.</p>
        <p>Meteorologia indisponível para este registro.</p>
      </>}
      {!item && evidence && <button onClick={opened}>Abrir caso</button>}
      {item && <>
        {!item.evidence && evidence && <button onClick={opened}>Guardar referência INPE</button>}
        <h4>Histórico local do caso</h4>
        <ol>{item.history.map((entry, index) => (
          <li key={index}>
            {displayTime(entry.at)} · {entry.action === 'opened'
              ? 'Referência orbital arquivada'
              : <>
                {entry.actor} · {entry.action === 'legacy' ? `Relato anterior: ${entry.status}`
                  : entry.action === 'closed' ? 'Encerramento explícito' : 'Em verificação'}
                {entry.action !== 'legacy' && entry.outcome && <> · {entry.outcome}</>} · {entry.note}
              </>}
          </li>
        ))}</ol>
        {item.state !== 'Encerrada' && <form onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const fields = new FormData(form);
          const actor = String(fields.get('actor') ?? '').trim();
          const note = String(fields.get('note') ?? '').trim();
          if (!actor || !note) {
            setFeedback('Informe o responsável e uma observação.');
            return;
          }
          const outcome = fields.get('outcome');
          const submitter = (event.nativeEvent as SubmitEvent).submitter;
          const action = submitter instanceof HTMLButtonElement && submitter.value === 'close' ? 'closed' : 'reviewed';
          if (save({ detection_id: id, at: new Date().toISOString(), action, actor, note,
            outcome: outcome === 'Ocorrência relatada' || outcome === 'Sem confirmação' ? outcome : null,
          })) {
            form.reset();
            setFeedback(action === 'closed' ? 'Caso encerrado neste navegador.' : 'Revisão salva neste navegador.');
          }
        }}>
          <label>Responsável pelo relato<input name="actor" required maxLength={80} /></label>
          <label>Desfecho relatado<select name="outcome">
            <option value="">Sem novo desfecho</option><option>Ocorrência relatada</option><option>Sem confirmação</option>
          </select></label>
          <label>Observação de campo ou motivo<textarea name="note" required maxLength={1000} /></label>
          <button type="submit" value="review">Registrar em verificação</button>
          <button type="submit" value="close">Encerrar caso</button>
        </form>}
      </>}
      {feedback && <p role="status" className="review-feedback">{feedback}</p>}
    </section>
  );
}

export function CaseJournal({ journal, currentIds, select }: {
  journal: Journal; currentIds: Set<string> | null; select: (id: string) => void;
}) {
  const items = Array.from(journal.cases.values()).reverse();
  const pending = items.filter((item) => item.state !== 'Encerrada');
  function row(item: LocalCase) {
    const presence = !currentIds ? 'unknown' : currentIds.has(item.id) ? 'current' : 'outside';
    return <button className="detection-row" key={item.id} onClick={() => select(item.id)}>
      <span><strong>{item.evidence?.municipality_name ?? 'Caso legado'} · {item.id.slice(0, 8)}</strong>
        <small>{presenceLabel[presence]}</small></span>
      <span className="review-label">{item.state}</span>
    </button>;
  }
  return <>
    <section className="case-queue" aria-label="Casos pendentes">
      <h3>Casos pendentes ({pending.length})</h3>
      {pending.length ? <div className="live-detections">{pending.map(row)}</div> : <p>Nenhum caso local pendente.</p>}
    </section>
    <details className="local-reviews">
      <summary>Histórico local · {items.length} {items.length === 1 ? 'caso' : 'casos'}</summary>
      <p>Relatos guardados neste navegador. A identidade é informada pelo responsável.</p>
      <div className="live-detections">{items.map(row)}</div>
      <button disabled={!items.length} onClick={() => downloadFile(exportJournal(journal.cases), 'foresttwin-revisoes-locais.json', 'application/json')}>
        Exportar casos e revisões locais
      </button>
    </details>
    {journal.warning && <p role="alert">Parte do diário local não pôde ser lida. Os registros originais permanecem no navegador.</p>}
  </>;
}
