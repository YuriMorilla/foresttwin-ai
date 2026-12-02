import { useEffect, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { liveSchema, liveStatus, type LiveSnapshot } from './liveSchema';
import { StudyMap } from '../study/StudyMap';
import { loadStudy } from '../../study/loadStudy';
import { WeatherSourceHealth } from './RecentWeather';
import { ForecastPanel } from './ForecastPanel';
import { DetectionWeather } from '../weather/DetectionWeather';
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

const reviewSchema = z.array(
  z.object({
    detection_id: z.string().regex(/^[a-f0-9]{64}$/),
    at: z.iso.datetime(),
    actor: z.string().min(1).max(80),
    note: z.string().min(1).max(1000),
    status: z.enum([
      'Em verificação',
      'Ocorrência relatada',
      'Sem confirmação',
    ]),
  }),
);
type Review = z.infer<typeof reviewSchema>[number];
const storageKey = 'foresttwin-local-reviews-v1';
function savedReviews(): Review[] {
  try {
    return reviewSchema.parse(
      JSON.parse(localStorage.getItem(storageKey) ?? '[]'),
    );
  } catch {
    return [];
  }
}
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
  const [reviews, setReviews] = useState(savedReviews);
  const [storageError, setStorageError] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const context = useRef<HTMLElement>(null);
  const [filters, setFilters] = useState<Filters>({
    municipality: '',
    hours: 0,
    review: 'all',
  });
  const [tab, setTab] = useState<
    'detections' | 'forecast' | 'weather' | 'sources'
  >('detections');
  const [feedback, setFeedback] = useState('');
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
      if (event.key === storageKey) setReviews(savedReviews());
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
    ? filterDetections(snapshot, filters, reviews)
    : [];
  const detection = detections.find((d) => d.id === selected);
  const activeDetectionId = detection?.id;
  useEffect(() => {
    if (activeDetectionId)
      context.current?.scrollIntoView?.({ block: 'start' });
  }, [activeDetectionId]);
  const pendingCount =
    snapshot?.detections.filter(
      (d) => !reviews.some((r) => r.detection_id === d.id),
    ).length ?? 0;
  function select(id: string) {
    if (snapshot && id in snapshot.municipalities) {
      setFilters((current) => ({ ...current, municipality: id }));
    }
    setSelected(id);
    setTab('detections');
    setFeedback('');
    onSelectDetection?.(id);
  }
  function changeFilters(next: Filters) {
    setFilters(next);
    setSelected(next.municipality || null);
    setFeedback('');
  }
  function exportReviews() {
    downloadFile(
      JSON.stringify(
        {
          exported_at: new Date().toISOString(),
          scope: 'local-browser-operator-reports',
          reviews,
        },
        null,
        2,
      ),
      'foresttwin-revisoes-locais.json',
      'application/json',
    );
  }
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
                {pendingCount}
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
                              reviews,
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
                            <option value="reviewed">Com revisão</option>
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
                    {!detection && (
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
                              {reviews.some((r) => r.detection_id === d.id)
                                ? 'Revisada'
                                : 'A verificar'}
                              <span aria-hidden="true"> ↗</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {detection && (
                      <section
                        ref={context}
                        className="live-review"
                        aria-label="Revisão local da detecção"
                      >
                        <div className="panel-heading">
                          <h3>
                            {
                              snapshot.municipalities[
                                detection.municipality_code
                              ]
                            }
                          </h3>
                          <button
                            aria-label="Fechar detecção"
                            onClick={() => setSelected(null)}
                          >
                            ×
                          </button>
                        </div>
                        <p className="eyebrow">Detecção orbital a verificar</p>
                        <p>
                          {detection.latitude.toFixed(5)},{' '}
                          {detection.longitude.toFixed(5)} · centro de pixel
                        </p>
                        <ol>
                          <li>
                            Passagem {displayTime(detection.observed_at)} ·
                            Brasília
                          </li>
                          <li>
                            Primeira obtenção{' '}
                            {displayTime(detection.available_at)} · atraso{' '}
                            {(
                              Math.max(
                                0,
                                Date.parse(detection.available_at) -
                                  Date.parse(detection.observed_at),
                              ) / 60_000
                            ).toFixed(0)}{' '}
                            min
                          </li>
                          {reviews
                            .filter((r) => r.detection_id === detection.id)
                            .map((r, i) => (
                              <li key={i}>
                                {displayTime(r.at)} · {r.actor} · {r.status} ·{' '}
                                {r.note}
                              </li>
                            ))}
                        </ol>
                        <DetectionWeather
                          key={detection.id}
                          detection={detection}
                        />
                        <details>
                          <summary>Evidência e horários UTC</summary>
                          <a
                            href={detection.source_url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Lote original INPE
                          </a>
                          <p>
                            Passagem {utc(detection.observed_at)}
                            <br />
                            Obtenção {utc(detection.available_at)}
                          </p>
                          <p className="live-hash">
                            SHA-256 {detection.sha256}
                          </p>
                        </details>
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            const form = event.currentTarget;
                            const values = new FormData(form);
                            const parsed = reviewSchema.element.safeParse({
                              detection_id: detection.id,
                              at: new Date().toISOString(),
                              actor: String(values.get('actor')).trim(),
                              note: String(values.get('note')).trim(),
                              status: values.get('status'),
                            });
                            if (!parsed.success) {
                              setFeedback(
                                'Preencha o responsável e uma observação para registrar a revisão.',
                              );
                              return;
                            }
                            const review = parsed.data;
                            const next = [...savedReviews(), review];
                            try {
                              localStorage.setItem(
                                storageKey,
                                JSON.stringify(next),
                              );
                              setReviews(next);
                              setStorageError(false);
                              setFeedback('Revisão salva neste navegador.');
                              form.reset();
                            } catch {
                              setStorageError(true);
                            }
                          }}
                        >
                          <label>
                            Responsável pelo relato
                            <input name="actor" required maxLength={80} />
                          </label>
                          <label>
                            Situação relatada
                            <select name="status">
                              <option>Em verificação</option>
                              <option>Ocorrência relatada</option>
                              <option>Sem confirmação</option>
                            </select>
                          </label>
                          <label>
                            Observação de campo ou motivo
                            <textarea name="note" required maxLength={1000} />
                          </label>
                          <button>Registrar revisão local</button>
                        </form>
                      </section>
                    )}
                    {feedback && (
                      <p className="review-feedback" role="status">
                        {feedback}
                      </p>
                    )}
                    {storageError && (
                      <p role="alert">
                        O navegador recusou a gravação. A revisão precisa ser
                        registrada novamente após liberar o armazenamento.
                      </p>
                    )}
                    <details className="local-reviews">
                      <summary>
                        Diário local · {reviews.length} registros
                      </summary>
                      <p>
                        Revisões ficam neste navegador, com identidade informada
                        pelo usuário. Exporte para guardar uma cópia.
                      </p>
                      <button
                        onClick={exportReviews}
                        disabled={reviews.length === 0}
                      >
                        Exportar {reviews.length} revisões locais
                      </button>
                    </details>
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
