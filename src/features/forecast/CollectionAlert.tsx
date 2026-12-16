import { useState } from 'react';
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined';
import ReportProblemOutlined from '@mui/icons-material/ReportProblemOutlined';
import { STATE_TEXT, stoppedSources, type SourceStatus } from '../../app/useSourceStatus';

export const RESUME_COMMAND = 'pnpm collect:now';
export const KEEP_COMMAND = 'pnpm collect:schedule';

function sourceLine(source: SourceStatus): string {
  if (source.state === 'failed') {
    return `${source.label}: a última coleta falhou; ${source.age ? `dados de ${source.age}` : 'sem dados publicados'}.`
      + (source.error ? ` Último erro: ${source.error}` : '');
  }
  if (source.state === 'stale') return `${source.label}: dados de ${source.age}, sem coleta nova.`;
  return `${source.label}: ${STATE_TEXT[source.state]}.`;
}

/** Which collection stopped, since when, why, and the command that resumes it (ADR0018). */
export function CollectionAlert({ state, lastIssuedAge, sources }: {
  state: 'expired' | 'missing' | 'error';
  lastIssuedAge: string | null;
  sources: SourceStatus[];
}) {
  const stopped = stoppedSources(sources);
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');
  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(RESUME_COMMAND);
      setCopy('done');
    } catch {
      setCopy('failed');
    }
  }
  const lead = state === 'missing'
    ? 'Nenhuma previsão foi publicada neste computador.'
    : state === 'error'
      ? 'As previsões publicadas não puderam ser lidas.'
      : `A última previsão foi emitida ${lastIssuedAge ?? 'há mais de 72 h'} e já venceu.`;
  return (
    <section className="collection-alert" aria-labelledby="collection-alert-title">
      <ReportProblemOutlined sx={{ fontSize: 20 }} aria-hidden="true" />
      <div className="collection-text">
        <p>
          <strong id="collection-alert-title">Coleta parada</strong>{' '}
          {lead} Enquanto isso, o mapa mostra a referência de calendário, sem clima.
        </p>
        {stopped.length > 0 && (
          <ul>
            {stopped.map((source) => <li key={source.id}>{sourceLine(source)}</li>)}
          </ul>
        )}
      </div>
      <div className="collection-actions">
        <span className="collection-label">Para coletar tudo uma vez agora:</span>
        <div className="collection-command">
          <code>{RESUME_COMMAND}</code>
          <button type="button" className="text-button" onClick={() => void copyCommand()} aria-label={`Copiar o comando ${RESUME_COMMAND}`}>
            <ContentCopyOutlined sx={{ fontSize: 16 }} aria-hidden="true" /> Copiar
          </button>
          <span role="status" className="collection-copy-status">
            {copy === 'done' ? 'Copiado' : copy === 'failed' ? 'Selecione e copie o comando' : ''}
          </span>
        </div>
        <span className="collection-keep">
          Para manter atualizado: <code>{KEEP_COMMAND}</code> (docs/OPERACAO.md)
        </span>
      </div>
    </section>
  );
}
