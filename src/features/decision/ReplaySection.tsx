import { useMemo, useState } from 'react';
import { Skeleton } from '@mui/material';
import { StudyMap } from '../study/StudyMap';
import { useRegionalGeography } from '../live/useMonitor';
import { DataBadge } from '../../app/ui/DataBadge';
import type { CellGrid } from './cellRisk';
import { replayDay, replayLayer, replaySchema, replaySummary } from './replay';
import { MUNICIPALITY_NAMES, useJson } from './useJson';

const LAYERS = { detections: true, weather: false, silviculture: false };
const parseReplay = (raw: unknown) => replaySchema.parse(raw);
const pct = (p: number) => `${(p * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}%`;
const dateText = (iso: string) => iso.split('-').reverse().join('/');
const time = (iso: string) => new Date(iso).toLocaleString('pt-BR', {
  timeZone: 'America/Campo_Grande', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

/** "What would the model have said the night before?" for any 2025 test day. */
export function ReplaySection({ grid }: { grid: CellGrid }) {
  const replay = useJson('/cells/replay-2025.json', parseReplay);
  const { geography } = useRegionalGeography();
  const withDetections = useMemo(
    () => replay.value?.days.filter((d) => d.detections.length > 0).map((d) => d.date) ?? [],
    [replay.value],
  );
  const [date, setDate] = useState<string | null>(null);
  const firstHit = replay.value?.days.find((d) => d.date >= '2025-08-01' && d.positives.length > 0)?.date;
  const chosen = date ?? firstHit ?? withDetections[0] ?? null;
  const day = replay.value && chosen ? replayDay(replay.value, chosen) : null;
  const layer = useMemo(() => (day ? replayLayer(grid, day) : null), [grid, day]);
  const points = useMemo(
    () => day?.detections.map(([lon, lat, at], i) => ({ id: `${at}-${i}`, longitude: lon, latitude: lat })) ?? [],
    [day],
  );

  if (replay.status === 'loading') return <Skeleton variant="rounded" height={240} aria-label="Carregando reprodução" />;
  if (replay.status !== 'ok' || !replay.value) {
    return <p role="status">Reprodução de 2025 ainda não publicada: rode <code>pnpm research:cells:train</code>.</p>;
  }
  const summary = day ? replaySummary(day) : null;
  const name = (cell: number) => MUNICIPALITY_NAMES[grid.codes[grid.municipality[cell]]] ?? '';
  return (
    <section className="replay" aria-labelledby="replay-title">
      <h3 id="replay-title">Reproduzir um dia de 2025</h3>
      <p className="replay-intro">
        Escolha uma data para ver o que o modelo teria emitido à meia-noite (com dados até a véspera) ao lado das
        detecções do satélite de referência nas 72 h seguintes. 2025 é o ano de teste: o modelo foi treinado com
        2021–2022.
      </p>
      <div className="replay-controls">
        <label>Data
          <input type="date" min={replay.value.days[0]?.date} max={replay.value.days.at(-1)?.date}
            value={chosen ?? ''} onChange={(event) => setDate(event.target.value || null)} />
        </label>
        <label>Dias com detecção
          <select value={withDetections.includes(chosen ?? '') ? chosen! : ''} onChange={(event) => event.target.value && setDate(event.target.value)}>
            <option value="">Escolher…</option>
            {withDetections.map((d) => <option key={d} value={d}>{dateText(d)}</option>)}
          </select>
        </label>
      </div>
      {!day || !summary ? (
        <p role="status">Sem emissão completa para {chosen ? dateText(chosen) : 'essa data'}: faltou algum dado de entrada em todas as células.</p>
      ) : (
        <div className="replay-body">
          <div className="cell-map">
            {geography && layer ? (
              <StudyMap snapshot={geography} detections={points} selected={null} onSelect={() => undefined}
                ariaLabel="Mapa da reprodução: chance na véspera e detecções observadas" layers={LAYERS} cells={layer} />
            ) : <Skeleton variant="rounded" height={360} aria-label="Carregando mapa" />}
          </div>
          <div className="replay-facts">
            <p><DataBadge kind="model" /> Emissão de {time(day.as_of)} · {day.estimated.toLocaleString('pt-BR')} células com estimativa · {day.abstained.toLocaleString('pt-BR')} sem</p>
            <p><DataBadge kind="observation" /> {summary.detections} {summary.detections === 1 ? 'detecção' : 'detecções'} nas 72 h seguintes, {summary.insideCells} dentro de células de plantio</p>
            <p className="replay-verdict">
              {summary.detectedCells === 0
                ? 'Nenhuma célula de plantio teve detecção nessa janela.'
                : `${summary.hitsInTop} de ${summary.detectedCells} ${summary.detectedCells === 1 ? 'célula com detecção estava' : 'células com detecção estavam'} entre as ${day.top.length} maiores chances.`}
            </p>
            {summary.positives.length > 0 && (
              <table className="replay-table">
                <caption>Posição das células com detecção (1 = maior chance)</caption>
                <thead><tr><th>Célula</th><th>Chance</th><th>Modelo</th><th>Calendário</th></tr></thead>
                <tbody>{summary.positives.map((p) => (
                  <tr key={p.cell}>
                    <td>{name(p.cell)} · {grid.cell_id[p.cell].replace(/^c\d+-/, '')}</td>
                    <td>{pct(p.p)}</td>
                    <td>{p.rank.toLocaleString('pt-BR')}º ({p.percentile}%)</td>
                    <td>{p.calendar_rank.toLocaleString('pt-BR')}º ({p.calendarPercentile}%)</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            <details>
              <summary>As {day.top.length} maiores chances na véspera</summary>
              <ol className="replay-top">{day.top.map(([cell, p, hit]) => (
                <li key={cell}>{name(cell)} · {pct(p)}{hit ? ' · teve detecção' : ''}</li>
              ))}</ol>
            </details>
            <p className="replay-note">{replay.value.note}</p>
          </div>
        </div>
      )}
    </section>
  );
}
