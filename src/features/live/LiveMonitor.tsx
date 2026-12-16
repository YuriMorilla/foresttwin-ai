import type { ReactNode } from 'react';
import { RUNTIME } from '../../app/runtime';
import { StudyMap } from '../study/StudyMap';
import { WeatherSourceHealth } from './RecentWeather';
import { ForecastPanel } from './ForecastPanel';
import { CaseDetail, CaseJournal } from './LocalCasePanel';
import { DetectionsTab, MonitorOverview, SourcesTab } from './MonitorPanels';
import { deriveMonitorView, windowLabel } from './monitorView';
import { useClock, useJournal, useLiveSnapshots, useMonitorFilters, useRegionalGeography } from './useMonitor';
import '../study/map.css';
import './live.css';
import './panels.css';
import { LimitationNotice } from '../../app/ui/LimitationNotice';
import { SidePanel } from '../../app/ui/SidePanel';
import { PanelSkeleton } from '../../app/Skeletons';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';

export function LiveMonitor({
  children,
  onSelectDetection,
  onOpenHistoricalExample,
  snapshotUrl = RUNTIME.inpe,
  recentSnapshotUrl = RUNTIME.inpeRecent,
  initialTab = 'detections',
}: {
  children?: ReactNode;
  onSelectDetection?: (id: string) => void;
  onOpenHistoricalExample?: (id: string) => void;
  snapshotUrl?: string;
  recentSnapshotUrl?: string;
  initialTab?: 'detections' | 'forecast';
}) {
  const clock = useClock();
  const { snapshot, recentSnapshot, error, missing, refreshing, reload } = useLiveSnapshots(snapshotUrl, recentSnapshotUrl, clock.touch);
  const { geography, geographyError } = useRegionalGeography();
  const { journal, storageError, save } = useJournal();
  const monitor = useMonitorFilters(initialTab);
  const { selected, filters, tab } = monitor;
  const view = deriveMonitorView({
    snapshot, recentSnapshot, error, filters, selectedWindow: monitor.selectedWindow, journal, clock: clock.now,
  });
  const { municipalities, activeDetections, currentIds, detections, activeHours } = view;
  const current = activeDetections.find((d) => d.id === selected);
  const item = selected ? journal.cases.get(selected) : undefined;
  const evidence = item?.evidence ?? (current
    ? { ...current, municipality_name: municipalities[current.municipality_code] } : null);
  function select(id: string) {
    monitor.select(id, municipalities);
    onSelectDetection?.(id);
  }
  const detail = selected && (item || evidence) ? (
    <CaseDetail key={selected} id={selected} item={item} evidence={evidence} save={save}
      presence={!currentIds ? 'unknown' : currentIds.has(selected) ? 'current' : 'outside'}
      close={() => monitor.setSelected(null)} />
  ) : null;
  const localCases = <>
    {detail}
    {storageError && <p role="alert">Não foi possível registrar a alteração no diário local. Confira o armazenamento e o estado do caso.</p>}
    <CaseJournal journal={journal} currentIds={currentIds} select={monitor.openCase} />
  </>;
  const hasData = Boolean(snapshot || recentSnapshot);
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
          onClick={reload}
          title="Recarrega os arquivos publicados; a coleta depende do coletor INPE em execução."
        >
          {refreshing ? 'Recarregando…' : 'Recarregar dados publicados'}{' '}
          <RefreshOutlined sx={{ fontSize: 20 }} aria-hidden="true" />
        </button>
      </header>
      {error && (
        <p role="alert">
          Falha ao consultar ou validar o monitor. Verifique a coleta antes de
          interpretar a cobertura.
        </p>
      )}
      {!hasData && !error && !missing && <PanelSkeleton label="Consultando dados publicados do INPE…" rows={3} />}
      {!hasData && missing && (
        <div className="live-empty runtime-empty" role="status">
          <h2>Nenhum snapshot do monitor publicado</h2>
          <p>
            O monitor lê os arquivos que o coletor INPE publica em
            public/runtime/, que não ficam no Git. Inicie o coletor com{' '}
            <code>pnpm monitor:inpe</code> e recarregue os dados publicados.
          </p>
          <p>
            Sem snapshot não é possível afirmar nada sobre detecções recentes:
            ausência de arquivo não significa ausência de fogo.
          </p>
        </div>
      )}
      <WeatherSourceHealth />
      {!hasData && <div className="live-panel live-panel-content">{localCases}</div>}
      {!hasData && (error || missing) && <div className="weather-fallback">{children}</div>}
      {!hasData && initialTab === 'forecast' && <ForecastPanel />}
      {hasData && (
        <>
          <MonitorOverview view={view} />
          {!recentSnapshot && <p className="live-coverage-note" role="status">Recorte recente de 7/30 dias indisponível ou inválido. Exibindo somente o snapshot de até 24h; o histórico de 2025 permanece separado.</p>}
          <div className="live-workspace">
            <section
              className="live-geography"
              aria-label="Mapa do monitor regional"
            >
              <div className="live-map-title">
                <span>Três Lagoas e região</span>
                <span>{detections.length} {detections.length === 1 ? 'ponto' : 'pontos'} na seleção · {windowLabel(activeHours)}</span>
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
                <div className="live-map study-map-shell">
                  <div className="map-loading" role="status" aria-label="Preparando mapa regional…">
                    <span className="visually-hidden">Preparando mapa regional…</span>
                  </div>
                </div>
              )}
              <LimitationNotice className="live-map-footer">
                <strong>Detecção orbital requer verificação em campo.</strong>{' '}
                Centros de pixels · silvicultura MapBiomas 2025 · ausência de
                registro não garante ausência de fogo.
              </LimitationNotice>
            </section>
            <SidePanel className="live-panel" label="Contexto do monitor" title="Contexto regional" revealKey={selected} openOnPhone={initialTab === 'forecast'}>
              <nav className="live-tabs" aria-label="Contexto regional">
                {([
                  ['forecast', 'Previsão 72h'],
                  ['detections', 'Detecções'],
                  ['weather', 'Meteorologia'],
                  ['sources', 'Coleta e fontes'],
                ] as const).map(([value, label]) => (
                  <button key={value} aria-pressed={tab === value} onClick={() => monitor.setTab(value)}>
                    {label}
                  </button>
                ))}
              </nav>
              <div className="live-panel-content">
                {tab === 'detections' && (
                  <DetectionsTab
                    view={view}
                    journal={journal}
                    filters={filters}
                    selected={selected}
                    hasRecent={Boolean(recentSnapshot)}
                    detail={detail}
                    localCases={localCases}
                    historicalExampleId={geography?.historicalExampleId}
                    onChangeFilters={monitor.changeFilters}
                    onChangeWindow={monitor.changeWindow}
                    onSelect={select}
                    onOpenHistoricalExample={onOpenHistoricalExample}
                  />
                )}
                {tab === 'forecast' && <ForecastPanel onLocate={monitor.locate} />}
                {tab === 'weather' && children}
                {tab === 'sources' && <SourcesTab view={view} snapshot={snapshot} recentSnapshot={recentSnapshot} />}
              </div>
            </SidePanel>
          </div>
        </>
      )}
    </section>
  );
}
