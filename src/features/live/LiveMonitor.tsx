import { useEffect, useState, type ReactNode } from 'react';
import { liveSchema, liveStatus, type LiveSnapshot } from './liveSchema';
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
  snapshotUrl = '/live/inpe.json',
}: {
  children?: ReactNode;
  onSelectDetection?: (id: string) => void;
  snapshotUrl?: string;
}) {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [clock, setClock] = useState(Date.now());
  const [attempt, setAttempt] = useState(0);
  const [journal, setJournal] = useState(readJournal);
  const [storageError, setStorageError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({
    municipality: '',
    hours: 0,
    review: 'all',
  });
  const [tab, setTab] = useState<
    'detections' | 'forecast' | 'weather' | 'sources'
  >('detections');
  const [geography, setGeography] = useState<Pick<
    StudySnapshot,
    'municipalities'
  > | null>(null);
  const [geographyError, setGeographyError] = useState(false);
  useEffect(() => {
    let active = true;
    loadStudy()
      .then(({ snapshot: study }) => {
        if (active) setGeography({ municipalities: study.municipalities });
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
        const response = await fetch(snapshotUrl, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('HTTP');
        const value = liveSchema.parse(await response.json());
        if (!controller.signal.aborted) {
          setSnapshot(value);
          setError(false);
          setClock(Date.now());
        }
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
  }, [attempt, snapshotUrl]);
  const detections = snapshot
    ? filterDetections(snapshot, filters, journal.cases)
    : [];
  const current = snapshot?.detections.find((d) => d.id === selected);
  const item = selected ? journal.cases.get(selected) : undefined;
  const evidence = item?.evidence ?? (current && snapshot
    ? { ...current, municipality_name: snapshot.municipalities[current.municipality_code] } : null);
  const currentIds = snapshot && !error ? new Set(snapshot.detections.map((d) => d.id)) : null;
  const pendingIds = new Set(Array.from(journal.cases.values()).filter((c) => c.state !== 'Encerrada').map((c) => c.id));
  for (const point of snapshot?.detections ?? [])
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
    if (snapshot && id in snapshot.municipalities) {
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
        >
          {refreshing ? 'Consultando…' : 'Consultar atualização'}{' '}
          <span aria-hidden="true">↻</span>
        </button>
      </header>
      {error && (
        <p role="alert">
          Falha ao consultar ou validar o monitor. Verifique a coleta antes de
          interpretar a cobertura.
        </p>
      )}
      {!snapshot && !error && <p role="status">Consultando lotes INPE…</p>}
      <WeatherSourceHealth />
      {!snapshot && <div className="live-panel live-panel-content">{localCases}</div>}
      {!snapshot && error && <div className="weather-fallback">{children}</div>}
      {snapshot && (
        <>
          <div className="live-overview">
            <div>
              <span className="eyebrow">Nos lotes obtidos</span>
              <strong>
                {snapshot.detections.length}
                <small> detecções</small>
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
              className={`live-status ${liveStatus(snapshot, clock) === 'Coleta atualizada' ? 'is-current' : 'is-warning'}`}
              role="status"
            >
              <strong>
                <i aria-hidden="true" />
                INPE · {liveStatus(snapshot, clock)}
              </strong>
              <span>
                {snapshot.batches.length}/{snapshot.expected_batches} lotes ·
                coleta {displayTime(snapshot.as_of)} · Brasília
              </span>
            </div>
          </div>
          <div className="live-workspace">
            <section
              className="live-geography"
              aria-label="Mapa do monitor regional"
            >
              <div className="live-map-title">
                <span>Três Lagoas e região</span>
                <span>{detections.length} pontos na seleção</span>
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
                              snapshot.municipalities,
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
                          {Object.entries(snapshot.municipalities).map(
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
                            value={filters.hours}
                            onChange={(event) =>
                              changeFilters({
                                ...filters,
                                hours: Number(event.target.value),
                              })
                            }
                          >
                            <option value={0}>Todos os lotes obtidos</option>
                            <option value={1}>Última 1 hora</option>
                            <option value={6}>Últimas 6 horas</option>
                            <option value={24}>Últimas 24 horas</option>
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
                    {filters.hours > 0 && (
                      <p className="live-list-caption">
                        Período relativo à coleta de{' '}
                        {displayTime(snapshot.as_of)} · Brasília.
                      </p>
                    )}
                    {detections.length === 0 && (
                      <div className="live-empty">
                        <span aria-hidden="true">◎</span>
                        <h3>
                          {snapshot.detections.length
                            ? 'Nenhuma detecção com estes filtros'
                            : 'Sem detecções nos lotes obtidos'}
                        </h3>
                        <p>
                          {snapshot.detections.length
                            ? 'Amplie o período ou consulte outros municípios.'
                            : 'Acompanhe a atualização e a cobertura da coleta. Nuvens e passagem dos satélites limitam a observação.'}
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
                                {snapshot.municipalities[d.municipality_code]}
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
                    <p>
                      Última execução da coleta {displayTime(snapshot.as_of)} ·
                      Brasília.
                    </p>
                    <p>
                      A consulta do navegador ocorre a cada minuto. O coletor
                      precisa permanecer em execução para obter novos lotes.
                    </p>
                    <div
                      className="coverage-track"
                      aria-label={`Cobertura ${snapshot.batches.length} de ${snapshot.expected_batches} lotes`}
                    >
                      <span
                        style={{
                          width: `${(snapshot.batches.length / snapshot.expected_batches) * 100}%`,
                        }}
                      />
                    </div>
                    <p>
                      {snapshot.batches.length}/{snapshot.expected_batches}{' '}
                      lotes obtidos
                    </p>
                    <p>
                      Janela de publicação {displayTime(snapshot.window_start)}{' '}
                      a {displayTime(snapshot.window_end)} · Brasília. As
                      passagens podem ser anteriores.
                    </p>
                    {snapshot.gaps.length > 0 && (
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
                      {snapshot.batches.map((b) => (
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
