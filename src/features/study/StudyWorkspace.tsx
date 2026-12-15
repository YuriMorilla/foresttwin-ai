import { useEffect, useRef, useState } from 'react';
import { loadStudy } from '../../study/loadStudy';
import { StudyMap } from './StudyMap';
import type { MapLayers } from './mapLayers';
import { SilvicultureInfo } from './Silviculture';
import { DetectionWeather } from '../weather/DetectionWeather';
import { monthlyCounts, studyCsv } from './studyData';
import { downloadFile } from '../live/monitorData';
import './study.css';
import { PageSkeleton } from '../../app/Skeletons';
import { Button } from '@mui/material';
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined';
import { LimitationNotice } from '../../app/ui/LimitationNotice';
import { SidePanel } from '../../app/ui/SidePanel';
import { FilterBar } from '../../app/ui/FilterBar';
import { useToast } from '../../app/ui/Toast';
import { DataBadge } from '../../app/ui/DataBadge';
import CloseOutlined from '@mui/icons-material/CloseOutlined';

type Bundle = Awaited<ReturnType<typeof loadStudy>>;
export function StudyWorkspace({ initialDetectionId = null, layers }: { initialDetectionId?: string | null; layers?: MapLayers }) {
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [start, setStart] = useState('2025-01-01');
  const [end, setEnd] = useState('2025-12-31');
  const [municipalityFilter, setMunicipalityFilter] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [forestOpen, setForestOpen] = useState(false);
  const context = useRef<HTMLElement>(null);
  const toast = useToast();
  useEffect(() => {
    let active = true;
    loadStudy()
      .then((value) => {
        if (active) {
          setBundle(value);
          setError(false);
        }
      })
      .catch(() => {
        if (active) {
          setBundle(null);
          setError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  const snapshot = bundle?.snapshot;
  useEffect(() => {
    if (!initialDetectionId || !snapshot) return;
    const example = snapshot.detections.find((detection) => detection.id === initialDetectionId);
    if (example) {
      setSelected(example.id);
      setMunicipalityFilter(example.municipality_code);
    }
  }, [initialDetectionId, snapshot]);
  const validPeriod =
    start >= '2025-01-01' &&
    end <= '2025-12-31' &&
    start <= end &&
    !!start &&
    !!end;
  const byDate =
    snapshot?.detections.filter(
      (d) =>
        validPeriod &&
        d.observed_at.slice(0, 10) >= start &&
        d.observed_at.slice(0, 10) <= end,
    ) ?? [];
  const detections = byDate.filter(
    (d) => !municipalityFilter || d.municipality_code === municipalityFilter,
  );
  const detectionCount =
    detections.length +
    (detections.length === 1
      ? ' detecção no período'
      : ' detecções no período');
  const detection = detections.find((d) => d.id === selected);
  const activeDetectionId = detection?.id;
  useEffect(() => {
    if (activeDetectionId)
      context.current?.scrollIntoView?.({ block: 'start' });
  }, [activeDetectionId]);
  const municipality = snapshot?.municipalities.find(
    (m) => m.code === selected,
  );
  const selectedSource = snapshot?.sources.find(
    (s) => s.id === (detection?.source_id ?? municipality?.source_id),
  );
  const months = monthlyCounts(detections);
  const largestMonth = Math.max(1, ...months.map((m) => m.count));
  function period(value: string, setter: (value: string) => void) {
    setter(value);
    setSelected(null);
  }
  function select(id: string) {
    setForestOpen(false);
    setSelected(id);
    if (snapshot?.municipalities.some((m) => m.code === id))
      setMunicipalityFilter(id);
  }
  function reset() {
    setStart('2025-01-01');
    setEnd('2025-12-31');
    setMunicipalityFilter('');
    setSelected(null);
  }
  return (
    <main className="study-workspace history-workspace">
      {initialDetectionId && <p className="historical-example" role="status">Exemplo histórico real · detecção orbital INPE de 2025 · não incluída no monitor recente.</p>}
      {!bundle && !error && <PageSkeleton label="Carregando histórico… Validando fontes e observações." />}
      {!bundle && error && (
        <div className="study-state" role={error ? 'alert' : 'status'}>
          <h1>{error ? 'Histórico indisponível' : 'Carregando histórico…'}</h1>
          <p>
            {error
              ? 'Não foi possível carregar e validar os artefatos da pesquisa.'
              : 'Validando fontes e observações.'}
          </p>
          {error && (
            <button
              onClick={() => {
                setError(false);
                setAttempt((v) => v + 1);
              }}
            >
              Tentar novamente
            </button>
          )}
        </div>
      )}
      {bundle && snapshot && (
        <div className="study-body history-page">
          <header className="history-head">
            <div className="history-title">
              <DataBadge kind="observation" />
              <h1>Histórico de 2025</h1>
              <p>Dados públicos de 2025 · INPE / IBGE · satélite de referência AQUA_M-T</p>
            </div>
            <dl className="kpi-row" aria-label="Resumo do recorte">
              <div className="kpi">
                <dt className="kpi-label">Detecções no recorte</dt>
                <dd className="kpi-value">{validPeriod ? detections.length : '—'}</dd>
                <dd className="kpi-change">de {snapshot.detections.length} em 2025</dd>
              </div>
              <div className="kpi">
                <dt className="kpi-label">Municípios</dt>
                <dd className="kpi-value">{municipalityFilter ? 1 : snapshot.municipalities.length}</dd>
                <dd className="kpi-change">leste de MS · IBGE 2023</dd>
              </div>
            </dl>
          </header>
          {validPeriod && <p className="history-summary" role="status">
            <strong>{detectionCount}</strong> · {start.split('-').reverse().join('/')} a {end.split('-').reverse().join('/')} (UTC) · {municipalityFilter ? snapshot.municipalities.find((m) => m.code === municipalityFilter)?.name : 'cinco municípios do leste de MS'}
          </p>}
          <LimitationNotice>Uma detecção não confirma incêndio. Ausência de registros não confirma ausência de fogo.</LimitationNotice>
          <FilterBar label="Filtros do histórico" active={Number(start !== '2025-01-01') + Number(end !== '2025-12-31') + Number(Boolean(municipalityFilter))}
            actions={<>
              <Button size="small" variant="outlined" color="primary" startIcon={<FileDownloadOutlined sx={{ fontSize: 16 }} />} disabled={!detections.length}
                onClick={() => {
                  downloadFile(studyCsv(snapshot, detections), 'foresttwin-estudo-2025.csv', 'text/csv;charset=utf-8');
                  toast({ severity: 'success', message: `CSV exportado · ${detections.length} ${detections.length === 1 ? 'linha' : 'linhas'}` });
                }}>
                Exportar CSV
              </Button>
              {(start !== '2025-01-01' || end !== '2025-12-31' || municipalityFilter) && (
                <Button size="small" variant="text" color="inherit" className="study-reset-filter" onClick={reset}>Restaurar recorte completo</Button>
              )}
            </>}>
            <label>
              De (UTC)
              <input type="date" min="2025-01-01" max="2025-12-31" value={start} onChange={(event) => period(event.target.value, setStart)} />
            </label>
            <label>
              Até (UTC)
              <input type="date" min="2025-01-01" max="2025-12-31" value={end} onChange={(event) => period(event.target.value, setEnd)} />
            </label>
            <label>
              Município
              <select aria-label="Município" value={municipalityFilter}
                onChange={(event) => {
                  setMunicipalityFilter(event.target.value);
                  setSelected(event.target.value || null);
                }}>
                <option value="">Todos os municípios</option>
                {snapshot.municipalities.map((m) => (
                  <option value={m.code} key={m.code}>{m.name}</option>
                ))}
              </select>
            </label>
            {!validPeriod && <p role="alert" className="field-error">Escolha um intervalo válido dentro de 2025.</p>}
          </FilterBar>
          <div className="history-evidence">
            <section className="study-geography" aria-label="Geografia regional">
              <StudyMap ariaLabel="Mapa histórico das detecções INPE" snapshot={snapshot}
                detections={detections} selected={selected} onSelect={select} layers={layers && { ...layers, weather: false }} />
              <div className="study-map-caption">{snapshot.caveats.pixel_center}</div>
            </section>
            <SidePanel label="Lista de observações" title="Detalhes do recorte" className="history-panel" revealKey={selected}>
            <div className="study-panel history-list">
            <details className="study-detection-list">
              <summary>
                Lista de detecções
              </summary>
              {detections.map((d) => (
                <button
                  key={d.id}
                  aria-label={'Selecionar detecção ' + d.id}
                  onClick={() => select(d.id)}
                  aria-pressed={selected === d.id}
                >
                  {d.observed_at.slice(0, 16).replace('T', ' ')} UTC ·{' '}
                  {
                    snapshot.municipalities.find(
                      (m) => m.code === d.municipality_code,
                    )?.name
                  }
                </button>
              ))}
            </details>
            {detections.length === 0 && (
              <p role="status">
                Sem registros neste recorte.
              </p>
            )}
            </div>
          <div className="study-panel history-context">
            {selected && (detection || municipality) && (
              <section
                ref={context}
                className="study-selection"
                aria-label="Seleção do estudo"
              >
                <button
                  className="study-close"
                  aria-label="Fechar seleção"
                  onClick={() => setSelected(null)}
                >
                  <CloseOutlined sx={{ fontSize: 20 }} aria-hidden="true" />
                </button>
                <h2>
                  {municipality?.name ??
                    snapshot.municipalities.find(
                      (m) => m.code === detection?.municipality_code,
                    )?.name}
                </h2>
                {detection && (
                  <>
                    <p>Detecção orbital não confirmada</p>
                    <p>
                      Passagem{' '}
                      <strong>
                        {new Date(detection.observed_at).toLocaleString(
                          'pt-BR',
                          { timeZone: 'UTC' },
                        )}{' '}
                        UTC
                      </strong>
                    </p>
                    <DetectionWeather
                      key={detection.id}
                      detection={detection}
                    />
                    <details key={`forest-${detection.id}`} onToggle={(event) => setForestOpen(event.currentTarget.open)}>
                      <summary>Contexto de silvicultura</summary>
                      {forestOpen && <SilvicultureInfo detectionId={detection.id} />}
                    </details>
                  </>
                )}
                {municipality && (
                  <p>
                    {detections.length} detecções no recorte · limites
                    municipais IBGE 2023.
                  </p>
                )}
                <details>
                  <summary>Origem e detalhes do registro</summary>
                  {detection && (
                    <>
                      <p>
                        Passagem UTC{' '}
                        <time dateTime={detection.observed_at}>
                          {detection.observed_at}
                        </time>
                      </p>
                      <p>
                        Arquivo obtido para o estudo (UTC){' '}
                        <time dateTime={detection.available_at}>
                          {detection.available_at}
                        </time>
                      </p>
                      <p>
                        Publicação histórica individual desconhecida. O horário
                        de obtenção representa a aquisição do arquivo anual.
                      </p>
                      <p>
                        Município informado pelo INPE:{' '}
                        {detection.source_municipality}. Divergência com a
                        malha: {detection.source_disagreement ? 'sim' : 'não'}.
                        Na borda: {detection.on_boundary ? 'sim' : 'não'}.
                      </p>
                      <p>Centro do pixel {detection.latitude.toFixed(5)}, {detection.longitude.toFixed(5)}.</p>
                      <p className="study-hash">ID {detection.id}</p>
                    </>
                  )}
                  {municipality && (
                    <p>
                      IBGE {municipality.code}. Associação espacial usa
                      geometrias originais; a exibição é simplificada.
                    </p>
                  )}
                  {selectedSource && (
                    <>
                      <p>
                        <a
                          href={selectedSource.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {selectedSource.attribution}
                        </a>
                      </p>
                      <p className="study-hash">
                        SHA-256 {selectedSource.sha256}
                      </p>
                    </>
                  )}
                </details>
              </section>
            )}
            <details>
              <summary>Distribuição mensal e recorte por município</summary>
            <section
              className="study-seasonality"
              aria-label="Distribuição mensal das detecções"
            >
              <h2>Distribuição mensal</h2>
              <p>Pontos selecionados por mês de passagem, em UTC.</p>
              <div
                className="monthly-chart"
                role="img"
                aria-label={months
                  .map((m) => m.label + ': ' + m.count)
                  .join('; ')}
              >
                {months.map((m) => (
                  <div
                    key={m.month}
                    title={m.label + ': ' + m.count + ' detecções'}
                  >
                    <span className="monthly-value">{m.count || ''}</span>
                    <div className="monthly-track">
                      <span
                        style={{ height: (m.count / largestMonth) * 100 + '%' }}
                      />
                    </div>
                    <small>{m.label}</small>
                  </div>
                ))}
              </div>
            </section>
            <div className="study-municipalities">
              {snapshot.municipalities.map((m) => (
                <button
                  key={m.code}
                  aria-label={'Selecionar município ' + m.name}
                  aria-pressed={municipalityFilter === m.code}
                  onClick={() => select(m.code)}
                >
                  <span>{m.name}</span>
                  <strong>
                    {
                      byDate.filter((d) => d.municipality_code === m.code)
                        .length
                    }
                  </strong>
                </button>
              ))}
            </div>
            </details>
            <details className="study-provenance">
              <summary>Fontes e rastreabilidade</summary>
              <p>Obtenção do estudo UTC {snapshot.as_of}</p>
              <p className="study-hash">Build {snapshot.build_id}</p>
              {snapshot.sources.map((source) => (
                <p key={source.id}>
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.attribution} · {source.id}
                  </a>
                  <br />
                  <span className="study-hash">SHA-256 {source.sha256}</span>
                </p>
              ))}
            </details>
          </div>
            </SidePanel>
          </div>
        </div>
      )}
    </main>
  );
}
