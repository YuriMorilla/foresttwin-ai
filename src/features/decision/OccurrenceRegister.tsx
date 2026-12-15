import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Button } from '@mui/material';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import FileUploadOutlined from '@mui/icons-material/FileUploadOutlined';
import { DataBadge } from '../../app/ui/DataBadge';
import { useToast } from '../../app/ui/Toast';
import { fetchSnapshot, RUNTIME } from '../../app/runtime';
import { loadStudy } from '../../study/loadStudy';
import { parseRecentSnapshot } from '../live/recentWindow';
import { readJournal } from '../live/localCases';
import { downloadFile } from '../live/monitorData';
import {
  addOccurrence,
  CAUSE_LABELS,
  CAUSES,
  casesToOccurrences,
  importOccurrences,
  matchDetection,
  occurrencesCsv,
  parseOccurrencesCsv,
  readOccurrences,
  removeOccurrence,
  todayInCampoGrande,
  type Occurrence,
  type OrbitalPoint,
} from './occurrences';

type Coverage = { label: string; start: number; end: number };
type Orbital = { detections: OrbitalPoint[]; coverage: Coverage[] };
const MAX_FILE_BYTES = 2_000_000;
const MUNICIPALITIES = ['Água Clara', 'Brasilândia', 'Inocência', 'Selvíria', 'Três Lagoas'];

/** Orbital detections the browser already has: the 2025 study and, if published, the last 30 days. */
export function useOrbitalReference(): Orbital | null {
  const [orbital, setOrbital] = useState<Orbital | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.allSettled([
      loadStudy(),
      fetchSnapshot(RUNTIME.inpeRecent, controller.signal).then(parseRecentSnapshot),
    ]).then(([study, recent]) => {
      if (controller.signal.aborted) return;
      const next: Orbital = { detections: [], coverage: [] };
      if (study.status === 'fulfilled') {
        next.detections.push(...study.value.snapshot.detections);
        next.coverage.push({
          label: 'estudo INPE 2025',
          start: Date.parse('2025-01-01T04:00:00Z'),
          end: Date.parse('2026-01-01T04:00:00Z'),
        });
      }
      if (recent.status === 'fulfilled') {
        next.detections.push(...recent.value.detections);
        next.coverage.push({ label: 'INPE 30 dias', start: Date.parse(recent.value.window_start), end: Date.parse(recent.value.window_end) });
      }
      setOrbital(next);
    });
    return () => controller.abort();
  }, []);
  return orbital;
}

function covered(date: string, coverage: Coverage[]) {
  const start = Date.parse(`${date}T04:00:00Z`);
  return coverage.some((c) => start >= c.start && start + 86_400_000 <= c.end);
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const numberOrNull = (value: FormDataEntryValue | null) => {
  const text = String(value ?? '').trim().replace(',', '.');
  return text === '' ? null : Number(text);
};

export function OccurrenceRegister() {
  const toast = useToast();
  const orbital = useOrbitalReference();
  const [records, setRecords] = useState<Occurrence[]>([]);
  const [unreadable, setUnreadable] = useState(0);
  const [formError, setFormError] = useState('');
  const [importReport, setImportReport] = useState<{ added: number; skipped: number; errors: { line: number; message: string }[] } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const store = storage();

  const refresh = useCallback(() => {
    if (!store) return;
    const result = readOccurrences(store);
    setRecords(result.records);
    setUnreadable(result.unreadable);
  }, [store]);
  useEffect(refresh, [refresh]);

  const matches = useMemo(() => new Map(records.map((record) => [
    record.id,
    !orbital ? 'loading' as const
      : !covered(record.date, orbital.coverage) ? 'uncovered' as const
      : matchDetection(record, orbital.detections),
  ])), [records, orbital]);
  const checked = records.filter((r) => matches.get(r.id) !== 'uncovered' && matches.get(r.id) !== 'loading');
  const paired = checked.filter((r) => matches.get(r.id) && typeof matches.get(r.id) === 'object');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!store) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    try {
      addOccurrence(store, {
        date: String(fields.get('date') ?? ''),
        latitude: numberOrNull(fields.get('latitude')),
        longitude: numberOrNull(fields.get('longitude')),
        municipality: String(fields.get('municipality') ?? ''),
        cause: String(fields.get('cause') ?? ''),
        area_ha: numberOrNull(fields.get('area_ha')),
        source: String(fields.get('source') ?? ''),
        note: String(fields.get('note') ?? ''),
        detection_id: String(fields.get('detection_id') ?? ''),
      });
      form.reset();
      setFormError('');
      refresh();
      toast({ message: 'Ocorrência registrada neste navegador.', severity: 'success' });
    } catch (error) {
      const issues = (error as { issues?: { message: string }[] }).issues;
      setFormError(issues?.[0]?.message ?? (error as Error).message);
    }
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !store) return;
    if (file.size > MAX_FILE_BYTES) {
      setImportReport({ added: 0, skipped: 0, errors: [{ line: 0, message: 'O arquivo passa de 2 MB.' }] });
      return;
    }
    const { rows, errors } = parseOccurrencesCsv(await file.text());
    const { added, duplicates } = importOccurrences(store, rows);
    setImportReport({ added, skipped: duplicates, errors });
    refresh();
  }

  function fromJournal() {
    if (!store) return;
    const { added, duplicates } = importOccurrences(store, casesToOccurrences(readJournal().cases));
    setImportReport({ added, skipped: duplicates, errors: [] });
    refresh();
  }

  function exportCsv() {
    downloadFile(occurrencesCsv(records), `foresttwin-ocorrencias-${todayInCampoGrande()}.csv`, 'text/csv;charset=utf-8');
    toast({ message: `CSV com ${records.length} ocorrências exportado.`, severity: 'success' });
  }

  if (!store) {
    return <p role="status">O navegador bloqueou o armazenamento local; o registro de ocorrências não está disponível.</p>;
  }

  return (
    <div className="occurrences">
      <p className="occurrences-intro">
        <DataBadge kind="field" /> Incêndios vistos em campo, informados por quem os viu. Servem só para
        validar as detecções e as estimativas: <strong>não entram no treino de nenhum modelo</strong>. Ficam
        guardados neste navegador; use o CSV para levar a outro computador.
      </p>

      <form className="occurrence-form" onSubmit={submit} aria-label="Registrar ocorrência de campo" noValidate>
        <label>Data<input name="date" type="date" required max={todayInCampoGrande()} /></label>
        <label>Latitude<input name="latitude" inputMode="decimal" required placeholder="-20,75" /></label>
        <label>Longitude<input name="longitude" inputMode="decimal" required placeholder="-51,70" /></label>
        <label>Município<input name="municipality" list="occurrence-municipalities" maxLength={80} /></label>
        <datalist id="occurrence-municipalities">{MUNICIPALITIES.map((m) => <option key={m} value={m} />)}</datalist>
        <label>Causa<select name="cause" defaultValue="desconhecida">
          {CAUSES.map((cause) => <option key={cause} value={cause}>{CAUSE_LABELS[cause]}</option>)}
        </select></label>
        <label>Área (ha)<input name="area_ha" inputMode="decimal" placeholder="em branco se não souber" /></label>
        <label>Fonte do relato<input name="source" required maxLength={120} placeholder="Ex.: brigada da fazenda" /></label>
        <label>ID da detecção INPE (opcional)<input name="detection_id" maxLength={64} /></label>
        <label className="occurrence-note">Observação<textarea name="note" maxLength={1000} rows={2} /></label>
        <div className="occurrence-actions">
          <Button type="submit" variant="contained">Registrar ocorrência</Button>
          {formError && <p role="alert" className="occurrence-error">{formError}</p>}
        </div>
      </form>

      <div className="occurrence-toolbar">
        <Button variant="outlined" startIcon={<FileDownloadOutlined />} disabled={!records.length} onClick={exportCsv}>
          Exportar CSV
        </Button>
        <Button variant="outlined" component="label" startIcon={<FileUploadOutlined />}>
          Importar CSV
          <input hidden type="file" accept=".csv,text/csv" aria-label="Arquivo CSV de ocorrências" onChange={importFile} />
        </Button>
        <Button variant="text" onClick={fromJournal}>Trazer casos do diário local</Button>
      </div>
      {importReport && (
        <div role="status" className="occurrence-import">
          <p>
            {importReport.added} {importReport.added === 1 ? 'ocorrência adicionada' : 'ocorrências adicionadas'}
            {importReport.skipped > 0 && ` · ${importReport.skipped} já existiam ou eram inválidas`}
            {importReport.errors.length > 0 && ` · ${importReport.errors.length} com erro`}.
          </p>
          {importReport.errors.length > 0 && (
            <ul>{importReport.errors.slice(0, 10).map((e) => (
              <li key={`${e.line}-${e.message}`}>{e.line > 0 ? `Linha ${e.line}: ` : ''}{e.message}</li>
            ))}</ul>
          )}
        </div>
      )}
      {unreadable > 0 && <p role="alert">{unreadable} registro(s) deste navegador não puderam ser lidos e foram ignorados.</p>}

      {records.length === 0 ? (
        <p className="occurrence-empty">Nenhuma ocorrência registrada. Registre a primeira acima, importe um CSV ou traga os casos marcados como “Ocorrência relatada” no diário do Mapa.</p>
      ) : (
        <>
          <p className="occurrence-summary">
            {orbital === null ? 'Conferindo detecções orbitais…'
              : `${paired.length} de ${checked.length} ocorrências com dado orbital carregado tiveram detecção INPE a até 2 km e 24 h. `
                + `${records.length - checked.length} estão fora do período coberto (${orbital.coverage.map((c) => c.label).join(' e ') || 'nenhum dado orbital carregado'}).`}
            {' '}Coincidir no espaço e no tempo não prova que a detecção era esse incêndio.
          </p>
          <div className="occurrence-table-wrap">
            <table className="occurrence-table">
              <caption className="visually-hidden">Ocorrências de campo registradas</caption>
              <thead><tr><th>Data</th><th>Local</th><th>Causa</th><th>Área</th><th>Fonte</th><th>Detecção orbital próxima</th><th><span className="visually-hidden">Ações</span></th></tr></thead>
              <tbody>
                {records.map((r) => {
                  const match = matches.get(r.id);
                  return (
                    <tr key={r.id}>
                      <td>{r.date.split('-').reverse().join('/')}</td>
                      <td>{r.municipality || '—'}<small>{r.latitude.toFixed(4)}, {r.longitude.toFixed(4)}</small></td>
                      <td>{CAUSE_LABELS[r.cause]}</td>
                      <td>{r.area_ha === null ? 'não informada' : `${r.area_ha.toLocaleString('pt-BR')} ha`}</td>
                      <td>{r.source}</td>
                      <td>{match === 'loading' ? '…' : match === 'uncovered' ? 'sem dado orbital para a data'
                        : match ? `sim, a ${match.distance_km.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km` : 'nenhuma a até 2 km'}</td>
                      <td>
                        {removing === r.id ? (
                          <span className="occurrence-confirm">
                            <Button size="small" color="error" onClick={() => { removeOccurrence(store, r.id); setRemoving(null); refresh(); }}>Confirmar remoção</Button>
                            <Button size="small" onClick={() => setRemoving(null)}>Cancelar</Button>
                          </span>
                        ) : (
                          <Button size="small" onClick={() => setRemoving(r.id)} aria-label={`Remover ocorrência de ${r.date}`}>Remover</Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
