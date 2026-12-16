import type { ReactNode } from 'react';
import type { LiveSnapshot } from './liveSchema';
import type { RecentSnapshot, WindowHours } from './recentWindow';
import type { readJournal } from './localCases';
import { detectionsCsv, displayTime, downloadFile, type Filters } from './monitorData';
import { utc, windowLabel, type MonitorView } from './monitorView';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import ChevronRight from '@mui/icons-material/ChevronRight';
import { EmptyIllustration } from '../../app/ui/EmptyIllustration';

type Journal = ReturnType<typeof readJournal>;

export function MonitorOverview({ view }: { view: MonitorView }) {
  const { coverage, coverage24h, detections24h, pendingIds, statusLabel, lastCollection, ageText, generatedAt } = view;
  return (
    <div className="live-overview">
      <div>
        <span className="eyebrow">Detecções em 24h</span>
        <strong>
          {coverage24h.state === 'unavailable' ? 'Sem dados' : detections24h.length}
          {coverage24h.state !== 'unavailable' && <small>
            {coverage24h.state === 'stale' ? ' no último arquivo' : coverage24h.state === 'partial' ? ' nos lotes obtidos' : ' observadas'}
          </small>}
        </strong>
      </div>
      <div>
        <span className="eyebrow">Revisão local</span>
        <strong>
          {pendingIds.size}
          <small> a verificar</small>
        </strong>
      </div>
      <div
        className={`live-status ${coverage.state === 'complete' ? 'is-current' : 'is-warning'}`}
        role="status"
      >
        <strong>
          <i aria-hidden="true" />
          INPE · {statusLabel}
        </strong>
        <span>
          Última coleta válida {lastCollection ? displayTime(lastCollection) : 'indisponível'} · há {ageText}
        </span>
        {generatedAt && <small>JSON de 30 dias gerado {displayTime(generatedAt)} · Brasília</small>}
      </div>
    </div>
  );
}

export function DetectionsTab({
  view, journal, filters, selected, hasRecent, detail, localCases, historicalExampleId,
  onChangeFilters, onChangeWindow, onSelect, onOpenHistoricalExample,
}: {
  view: MonitorView;
  journal: Journal;
  filters: Filters;
  selected: string | null;
  hasRecent: boolean;
  detail: ReactNode;
  localCases: ReactNode;
  historicalExampleId: string | null | undefined;
  onChangeFilters: (next: Filters) => void;
  onChangeWindow: (hours: WindowHours) => void;
  onSelect: (id: string) => void;
  onOpenHistoricalExample?: (id: string) => void;
}) {
  const { detections, municipalities, activeHours, coverage } = view;
  return (
    <>
      <div className="panel-heading">
        <div>
          <span className="eyebrow">Observações INPE</span>
          <h2>Inspecionar detecções</h2>
        </div>
        <button
          className="text-button"
          disabled={!detections.length}
          onClick={() =>
            downloadFile(
              detectionsCsv(detections, municipalities, journal.cases),
              'foresttwin-deteccoes.csv',
              'text/csv;charset=utf-8',
            )
          }
        >
          <FileDownloadOutlined sx={{ fontSize: 16 }} aria-hidden="true" /> Exportar CSV
        </button>
      </div>
      <div className="live-filters">
        <label>
          Município
          <select
            value={filters.municipality}
            onChange={(event) => onChangeFilters({ ...filters, municipality: event.target.value })}
          >
            <option value="">Todos os municípios</option>
            {Object.entries(municipalities).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <div className="filter-row">
          <label>
            Passagem do satélite
            <select
              value={activeHours}
              onChange={(event) => onChangeWindow(Number(event.target.value) as WindowHours)}
            >
              <option value={24}>Últimas 24h</option>
              <option value={168} disabled={!hasRecent}>Últimos 7 dias</option>
              <option value={720} disabled={!hasRecent}>Últimos 30 dias</option>
            </select>
          </label>
          <label>
            Revisão local
            <select
              value={filters.review}
              onChange={(event) => onChangeFilters({ ...filters, review: event.target.value as Filters['review'] })}
            >
              <option value="all">Todas</option>
              <option value="pending">A verificar</option>
              <option value="reviewed">Encerradas</option>
            </select>
          </label>
        </div>
      </div>
      <p className="live-list-caption">
        {detections.length}{' '}
        {detections.length === 1 ? 'detecção na seleção' : 'detecções na seleção'}{' '}
        · mais recentes primeiro
      </p>
      <p className="live-coverage-note" role="status">
        {coverage.state === 'complete' && `Cobertura completa: ${coverage.coveredBatches}/${coverage.expectedBatches} lotes esperados.`}
        {coverage.state === 'partial' && `Nenhuma passagem fora dos lotes obtidos pode ser considerada observada. Cobertura parcial: ${coverage.coveredBatches}/${coverage.expectedBatches} lotes; evidência entre ${coverage.start ? displayTime(coverage.start) : 'indisponível'} e ${coverage.end ? displayTime(coverage.end) : 'indisponível'}.`}
        {coverage.state === 'stale' && 'Dados desatualizados. A contagem descreve apenas os lotes do último arquivo.'}
        {coverage.state === 'unavailable' && 'Dados indisponíveis. Este recorte não tem lotes válidos para interpretar ausência de detecções.'}
      </p>
      {detections.length === 0 && (
        <div className="live-empty">
          <EmptyIllustration />
          <h3>
            {coverage.state === 'stale' || coverage.state === 'unavailable'
              ? 'Dados indisponíveis ou desatualizados'
              : filters.municipality || filters.review !== 'all'
                ? 'Nenhuma detecção com estes filtros'
                : coverage.state === 'complete'
                  ? 'Nenhuma detecção no recorte com cobertura completa'
                  : 'Nenhuma detecção nos lotes obtidos, cobertura parcial'}
          </h3>
          <p>
            {coverage.state === 'stale' || coverage.state === 'unavailable'
              ? 'O arquivo disponível não permite afirmar que houve zero detecções no período escolhido.'
              : coverage.state === 'complete'
                ? 'Nenhuma detecção foi encontrada nos lotes que cobrem integralmente este recorte. Nuvens e passagem dos satélites ainda limitam a observação.'
                : 'Este resultado considera apenas lotes obtidos. Os intervalos sem coleta são desconhecidos, não dias sem fogo.'}
          </p>
          {(filters.municipality || filters.hours || filters.review !== 'all') && (
            <button onClick={() => onChangeFilters({ municipality: '', hours: 0, review: 'all' })}>
              Limpar filtros
            </button>
          )}
          {historicalExampleId && onOpenHistoricalExample && <button onClick={() => onOpenHistoricalExample(historicalExampleId)}>Ver uma detecção no histórico</button>}
        </div>
      )}
      {!detail && (
        <div className="live-detections">
          {detections.map((d) => (
            <button
              className="detection-row"
              key={d.id}
              aria-pressed={d.id === selected}
              onClick={() => onSelect(d.id)}
            >
              <span>
                <strong>{municipalities[d.municipality_code]}</strong>
                <small>
                  {displayTime(d.observed_at)} · {d.satellite} ·
                  Brasília
                </small>
              </span>
              <span className="review-label">
                {journal.cases.get(d.id)?.state ?? 'A verificar'}
                <ChevronRight sx={{ fontSize: 16 }} aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>
      )}
      {localCases}
    </>
  );
}

export function SourcesTab({ view, snapshot, recentSnapshot }: {
  view: MonitorView;
  snapshot: LiveSnapshot | null;
  recentSnapshot: RecentSnapshot | null;
}) {
  const { lastCollection, ageText, lastAttempt, generatedAt, legacyGeneratedAt, activeHours, coverage } = view;
  return (
    <section>
      <span className="eyebrow">Disponibilidade dos dados</span>
      <h2>Coleta e fontes</h2>
      <p>Último lote válido obtido: {lastCollection ? displayTime(lastCollection) : 'indisponível'} · Brasília · há {ageText}.</p>
      {lastAttempt && lastAttempt !== lastCollection && <p>Tentativa mais recente do coletor: {displayTime(lastAttempt)} · Brasília. Uma tentativa não atualiza os dados se não obtiver um lote válido.</p>}
      {generatedAt && <p>Geração do JSON de 30 dias: {displayTime(generatedAt)} · Brasília. Essa hora não substitui a idade da coleta.</p>}
      {!recentSnapshot && legacyGeneratedAt && <p>Geração do snapshot de até 24h: {displayTime(legacyGeneratedAt)} · Brasília. Essa hora não substitui a idade do último lote válido.</p>}
      {!recentSnapshot && <p>Recorte disponível: snapshot publicado de até 24h. O artefato recente de 30 dias está indisponível ou inválido.</p>}
      <p>
        A consulta do navegador ocorre a cada minuto. O coletor
        precisa permanecer em execução para obter novos lotes.
      </p>
      <p>Janela escolhida: {windowLabel(activeHours, true)} de passagem orbital.</p>
      <div
        className="coverage-track"
        aria-label={`Cobertura ${coverage.coveredBatches} de ${coverage.expectedBatches} lotes`}
      >
        <span style={{ width: `${(coverage.coveredBatches / coverage.expectedBatches) * 100}%` }} />
      </div>
      <p>
        {coverage.coveredBatches}/{coverage.expectedBatches} lotes obtidos no recorte de passagem escolhido.
      </p>
      <p>
        Evidência de cobertura entre {coverage.start ? displayTime(coverage.start) : 'indisponível'} e {coverage.end ? displayTime(coverage.end) : 'indisponível'} · Brasília. Horário de passagem e cobertura dos lotes são informações distintas.
      </p>
      {recentSnapshot && coverage.state !== 'complete' && (
        <p>{coverage.expectedBatches - coverage.coveredBatches} lotes esperados sem evidência de coleta nesta janela; isso não significa ausência de detecções.</p>
      )}
      {!recentSnapshot && snapshot && snapshot.gaps.length > 0 && (
        <details>
          <summary>{snapshot.gaps.length} lacunas de coleta</summary>
          <ul>
            {snapshot.gaps.map((g) => (
              <li key={g.slot}>
                {utc(g.slot)} · {g.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details>
        <summary>Proveniência dos lotes</summary>
        {(recentSnapshot?.batches ?? snapshot?.batches ?? []).map((b) => (
          <p key={b.slot}>
            <a href={b.source_url} target="_blank" rel="noreferrer">
              {utc(b.slot)}
            </a>{' '}
            · {b.total_rows} registros no lote · {b.regional_rows}{' '}
            regionais
            <br />
            <span className="live-hash">{b.sha256}</span>
          </p>
        ))}
      </details>
    </section>
  );
}
