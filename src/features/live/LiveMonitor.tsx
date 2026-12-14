import { useEffect, useState, type ReactNode } from 'react';
import { liveSchema, liveStatus, type LiveSnapshot } from './liveSchema';
import { parseRecentSnapshot, recentCoverage, selectRecentDetections, type RecentSnapshot, type WindowHours } from './recentWindow';
import { StudyMap } from '../study/StudyMap';
import { loadStudy } from '../../study/loadStudy';
import { WeatherSourceHealth } from './RecentWeather';
import { ForecastPanel } from './ForecastPanel';
import { CaseDetail, CaseJournal } from './LocalCasePanel';
import { appendCaseEvent, isJournalKey, readJournal, type CaseEvent } from './localCases';
import type { StudySnapshot } from '../../study/studySchema';
import '../study/study.css';
import './live.css';
import {
  detectionsCsv,
  displayTime,
  downloadFile,
  filterDetections,
  type Filters,
} from './monitorData';

function utc(value: string) {
  return value.replace('T', ' ').replace('Z', ' UTC');
}
export function LiveMonitor({
  children,
  onSelectDetection,
  onOpenHistoricalExample,
  snapshotUrl = '/live/inpe.json',
  recentSnapshotUrl = '/live/inpe-30d.json',
  initialTab = 'detections',
}: {
  children?: ReactNode;
  onSelectDetection?: (id: string) => void;
  onOpenHistoricalExample?: (id: string) => void;
  snapshotUrl?: string;
  recentSnapshotUrl?: string;
  initialTab?: 'detections' | 'forecast';
}) {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [recentSnapshot, setRecentSnapshot] = useState<RecentSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [clock, setClock] = useState(Date.now());
  const [attempt, setAttempt] = useState(0);
  const [journal, setJournal] = useState(readJournal);
  const [storageError, setStorageError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [selectedWindow, setSelectedWindow] = useState<WindowHours>(168);
  const [filters, setFilters] = useState<Filters>({
    municipality: '',
    hours: 0,
    review: 'all',
  });
  const [tab, setTab] = useState<
    'detections' | 'forecast' | 'weather' | 'sources'
  >(initialTab);
  const [geography, setGeography] = useState<Pick<
    StudySnapshot,
    'municipalities'
  > & { historicalExampleId: string | null } | null>(null);
  const [geographyError, setGeographyError] = useState(false);
  useEffect(() => {
    let active = true;
    loadStudy()
      .then(({ snapshot: study }) => {
        if (active) setGeography({
          municipalities: study.municipalities,
          historicalExampleId: study.detections[0]?.id ?? null,
        });
      })
      .catch(() => {
        if (active) setGeographyError(true);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (isJournalKey(event.key)) setJournal(readJournal());
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function poll() {
      if (pending) return;
      pending = true;
      setRefreshing(true);
      try {
        const [legacyResult, recentResult] = await Promise.allSettled([
          fetch(snapshotUrl, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
            if (!response.ok) throw new Error('HTTP');
            return liveSchema.parse(await response.json());
          }),
          fetch(recentSnapshotUrl, { cache: 'no-store', signal: controller.signal }).then(async (response) => {
            if (!response.ok) throw new Error('HTTP');
            return parseRecentSnapshot(await response.json());
          }),
        ]);
        if (controller.signal.aborted) return;
        const legacyValue = legacyResult.status === 'fulfilled' ? legacyResult.value : null;
        const recentValue = recentResult.status === 'fulfilled' ? recentResult.value : null;
        setSnapshot(legacyValue);
        setRecentSnapshot(recentValue);
        setError(!legacyValue && !recentValue);
        setClock(Date.now());
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        pending = false;
        if (!controller.signal.aborted) setRefreshing(false);
      }
    }
    void poll();
    const interval = setInterval(() => {
      setClock(Date.now());
      void poll();
    }, 60_000);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [attempt, snapshotUrl, recentSnapshotUrl]);
  const municipalities: Record<string, string> = recentSnapshot?.municipalities ?? snapshot?.municipalities ?? {};
  const activeDetections = recentSnapshot?.detections ?? snapshot?.detections ?? [];
  const activeHours: WindowHours = recentSnapshot ? selectedWindow : 24;
  const coverage = recentSnapshot
    ? recentCoverage(recentSnapshot, activeHours, clock)
    : snapshot
      ? {
          state: liveStatus(snapshot, clock) === 'Coleta desatualizada' ? 'stale' as const
            : snapshot.gaps.length ? 'partial' as const : 'complete' as const,
          coveredBatches: snapshot.batches.length,
          expectedBatches: snapshot.expected_batches,
          start: snapshot.batches.map((batch) => batch.slot).sort()[0] ?? null,
          end: snapshot.batches.map((batch) => batch.slot).sort().at(-1) ?? null,
        }
      : recentCoverage(null, 24, clock);
  const detections = recentSnapshot
    ? selectRecentDetections(recentSnapshot, activeHours, filters.municipality, filters.review, journal.cases)
    : snapshot
      ? filterDetections(snapshot, { ...filters, hours: 24 }, journal.cases)
      : [];
  const detections24h = recentSnapshot
    ? selectRecentDetections(recentSnapshot, 24, '', 'all', journal.cases)
    : snapshot
      ? filterDetections(snapshot, { municipality: '', hours: 24, review: 'all' }, journal.cases)
      : [];
  const coverage24h = recentSnapshot ? recentCoverage(recentSnapshot, 24, clock) : coverage;
  const current = activeDetections.find((d) => d.id === selected);
  const item = selected ? journal.cases.get(selected) : undefined;
  const evidence = item?.evidence ?? (current
    ? { ...current, municipality_name: municipalities[current.municipality_code] } : null);
  const currentIds = (recentSnapshot || snapshot) && !error ? new Set(activeDetections.map((d) => d.id)) : null;
  const pendingIds = new Set(Array.from(journal.cases.values()).filter((c) => c.state !== 'Encerrada').map((c) => c.id));
  for (const point of detections)
    if (!journal.cases.has(point.id)) pendingIds.add(point.id);
  function save(entry: CaseEvent) {
    try {
      setJournal(appendCaseEvent(entry));
      setStorageError(false);
      return true;
    } catch {
      setJournal(readJournal());
      setStorageError(true);
      return false;
    }
  }
  function select(id: string) {
    if (id in municipalities) {
      setFilters((current) => ({ ...current, municipality: id }));
    }
    setSelected(id);
    setTab('detections');
    onSelectDetection?.(id);
  }
  function changeFilters(next: Filters) {
    setFilters(next);
    setSelected(next.municipality || null);
  }
  const legacyLastSuccess = snapshot?.batches.map((batch) => batch.available_at).sort().at(-1) ?? null;
  const lastCollection = recentSnapshot?.last_successful_at ?? legacyLastSuccess;
  const lastAttempt = recentSnapshot?.last_attempt_at ?? snapshot?.as_of ?? null;
  const generatedAt = recentSnapshot?.generated_at ?? null;
  const legacyGeneratedAt = snapshot?.as_of ?? null;
  const collectionAge = lastCollection ? Math.max(0, clock - Date.parse(lastCollection)) : null;
  const ageText = collectionAge === null ? 'indisponível' : collectionAge < 60_000 ? 'menos de 1 min' : collectionAge < 3_600_000 ? `${Math.floor(collectionAge / 60_000)} min` : `${Math.floor(collectionAge / 3_600_000)} h`;
  const statusLabel = coverage.state === 'complete' ? 'Cobertura completa'
    : coverage.state === 'partial' ? 'Cobertura parcial'
      : coverage.state === 'stale' ? 'Dados desatualizados' : 'Dados indisponíveis';
  const detail = selected && (item || evidence) ? (
    <CaseDetail key={selected} id={selected} item={item} evidence={evidence} save={save}
      presence={!currentIds ? 'unknown' : currentIds.has(selected) ? 'current' : 'outside'}
      close={() => setSelected(null)} />
  ) : null;
  const localCases = <>
    {detail}
    {storageError && <p role="alert">Não foi possível registrar a alteração no diário local. Confira o armazenamento e o estado do caso.</p>}
    <CaseJournal journal={journal} currentIds={currentIds} select={(id) => { setSelected(id); setTab('detections'); }} />
  </>;
  return (
    <section
      className="live-monitor"
      aria-label="Monitor INPE em tempo quase real"
    >
      <header className="live-heading">
        <div>
          <span className="eyebrow">Leste de Mato Grosso do Sul</span>
          <h1>Monitor regional</h1>
          <p>Detecções orbitais e contexto das florestas plantadas</p>
        </div>
        <button
          className="refresh-button"
          disabled={refreshing}
          onClick={() => setAttempt((v) => v + 1)}
          title="Recarrega os arquivos publicados; a coleta depende do coletor INPE em execução."
        >
          {refreshing ? 'Recarregando…' : 'Recarregar dados publicados'}{' '}
          <span aria-hidden="true">↻</span>
        </button>
      </header>
      {error && (
        <p role="alert">
          Falha ao consultar ou validar o monitor. Verifique a coleta antes de
          interpretar a cobertura.
        </p>
      )}
      {!snapshot && !recentSnapshot && !error && <p role="status">Consultando dados publicados do INPE…</p>}
      <WeatherSourceHealth />
      {!snapshot && !recentSnapshot && <div className="live-panel live-panel-content">{localCases}</div>}
      {!snapshot && !recentSnapshot && error && <div className="weather-fallback">{children}</div>}
      {!snapshot && !recentSnapshot && initialTab === 'forecast' && <ForecastPanel />}
      {(snapshot || recentSnapshot) && (
        <>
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
          {!recentSnapshot && <p className="live-coverage-note" role="status">Recorte recente de 7/30 dias indisponível ou inválido. Exibindo somente o snapshot de até 24h; o histórico de 2025 permanece separado.</p>}
          <div className="live-workspace">
            <section
              className="live-geography"
              aria-label="Mapa do monitor regional"
            >
              <div className="live-map-title">
                <span>Três Lagoas e região</span>
                <span>{detections.length} {detections.length === 1 ? 'ponto' : 'pontos'} na seleção · {activeHours === 24 ? '24h' : activeHours === 168 ? '7 dias' : '30 dias'}</span>
              </div>
              {geography && (
                <div className="live-map">
                  <StudyMap
                    snapshot={geography}
                    detections={detections}
                    selected={selected}
                    onSelect={select}
                    ariaLabel="Mapa regional do monitor INPE"
                  />
                </div>
              )}
              {geographyError && (
                <p role="status">
                  Geografia regional indisponível. Consulte as observações na
                  lista.
                </p>
              )}
              {!geography && !geographyError && (
                <p className="live-map-loading" role="status">
                  Preparando mapa regional…
                </p>
              )}
              <div className="live-map-footer">
                <strong>Detecção orbital requer verificação em campo.</strong>
                <span>
                  Centros de pixels · silvicultura MapBiomas 2025 · ausência de
                  registro não garante ausência de fogo.
                </span>
              </div>
            </section>
            <aside className="live-panel" aria-label="Contexto do monitor">
              <nav className="live-tabs" aria-label="Contexto regional">
                <button
                  aria-pressed={tab === 'forecast'}
                  onClick={() => setTab('forecast')}
                >
                  Previsão 72h
                </button>
                <button
                  aria-pressed={tab === 'detections'}
                  onClick={() => setTab('detections')}
                >
                  Detecções
                </button>
                <button
                  aria-pressed={tab === 'weather'}
                  onClick={() => setTab('weather')}
                >
                  Meteorologia
                </button>
                <button
                  aria-pressed={tab === 'sources'}
                  onClick={() => setTab('sources')}
                >
                  Coleta e fontes
                </button>
              </nav>
              <div className="live-panel-content">
                {tab === 'detections' && (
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
                            detectionsCsv(
                              detections,
                              municipalities,
                              journal.cases,
                            ),
                            'foresttwin-deteccoes.csv',
                            'text/csv;charset=utf-8',
                          )
                        }
                      >
                        Exportar CSV ↓
                      </button>
                    </div>
                    <div className="live-filters">
                      <label>
                        Município
                        <select
                          value={filters.municipality}
                          onChange={(event) =>
                            changeFilters({
                              ...filters,
                              municipality: event.target.value,
                            })
                          }
                        >
                          <option value="">Todos os municípios</option>
                          {Object.entries(municipalities).map(
                            ([code, name]) => (
                              <option key={code} value={code}>
                                {name}
                              </option>
                            ),
                          )}
                        </select>
                      </label>
                      <div className="filter-row">
                        <label>
                          Passagem do satélite
                          <select
                          value={activeHours}
                          onChange={(event) => {
                            const hours = Number(event.target.value) as WindowHours;
                            setSelectedWindow(hours);
                            setFilters((current) => ({ ...current, hours }));
                            setSelected(null);
                          }}
                          >
                          <option value={24}>Últimas 24h</option>
                          <option value={168} disabled={!recentSnapshot}>Últimos 7 dias</option>
                          <option value={720} disabled={!recentSnapshot}>Últimos 30 dias</option>
                          </select>
                        </label>
                        <label>
                          Revisão local
                          <select
                            value={filters.review}
                            onChange={(event) =>
                              changeFilters({
                                ...filters,
                                review: event.target.value as Filters['review'],
                              })
                            }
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
                      {detections.length === 1
                        ? 'detecção na seleção'
                        : 'detecções na seleção'}{' '}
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
                        <span aria-hidden="true">◎</span>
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
                        {(filters.municipality ||
                          filters.hours ||
                          filters.review !== 'all') && (
                          <button
                            onClick={() =>
                              changeFilters({
                                municipality: '',
                                hours: 0,
                                review: 'all',
                              })
                            }
                          >
                            Limpar filtros
                          </button>
                        )}
                        {geography?.historicalExampleId && onOpenHistoricalExample && <button onClick={() => onOpenHistoricalExample(geography.historicalExampleId!)}>Ver uma detecção no histórico</button>}
                      </div>
                    )}
                    {!detail && (
                      <div className="live-detections">
                        {detections.map((d) => (
                          <button
                            className="detection-row"
                            key={d.id}
                            aria-pressed={d.id === selected}
                            onClick={() => select(d.id)}
                          >
                            <span>
                              <strong>
                                {municipalities[d.municipality_code]}
                              </strong>
                              <small>
                                {displayTime(d.observed_at)} · {d.satellite} ·
                                Brasília
                              </small>
                            </span>
                            <span className="review-label">
                              {journal.cases.get(d.id)?.state ?? 'A verificar'}
                              <span aria-hidden="true"> ↗</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {localCases}
                  </>
                )}
                {tab === 'forecast' && (
                  <ForecastPanel
                    onLocate={(code) => {
                      setSelected(code);
                      setFilters((current) => ({
                        ...current,
                        municipality: code,
                      }));
                    }}
                  />
                )}
                {tab === 'weather' && children}
                {tab === 'sources' && (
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
                    <p>Janela escolhida: {activeHours === 24 ? 'últimas 24 horas' : activeHours === 168 ? 'últimos 7 dias' : 'últimos 30 dias'} de passagem orbital.</p>
                    <div
                      className="coverage-track"
                      aria-label={`Cobertura ${coverage.coveredBatches} de ${coverage.expectedBatches} lotes`}
                    >
                      <span
                        style={{
                          width: `${(coverage.coveredBatches / coverage.expectedBatches) * 100}%`,
                        }}
                      />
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
                        <summary>
                          {snapshot.gaps.length} lacunas de coleta
                        </summary>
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
                          <a
                            href={b.source_url}
                            target="_blank"
                            rel="noreferrer"
                          >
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
                )}
              </div>
            </aside>
          </div>
        </>
      )}
    </section>
  );
}
