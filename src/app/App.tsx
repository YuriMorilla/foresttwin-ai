import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, Button, CssBaseline, ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DetectionMode, VisibleLayers } from '../domain/mapView';
import { originSummaryLabel } from '../domain/provenance';
import { createDemoGateway } from '../gateway/demoGateway';
import { createHttpGateway, HttpGatewayError } from '../gateway/httpGateway';
import { useOperationalMap } from '../gateway/useOperationalMap';
import { OperationalMapCanvas } from '../features/map/OperationalMapCanvas';
import { OperationsHud } from '../features/operations/OperationsHud';
import { PlotContextPanel } from '../features/operations/PlotContextPanel';
import { StudyWorkspace } from '../features/study/StudyWorkspace';
import { theme } from './theme';
import './app.css';

function OperatorWorkspace({ modeSelector }: { modeSelector: ReactNode }) {
  const appRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [apiUrl] = useState(() => import.meta.env.VITE_FIREOPS_API_URL?.trim() ?? '');
  const [gateway] = useState(() => apiUrl ? createHttpGateway(apiUrl) : createDemoGateway());
  const [farmId, setFarmId] = useState('demo-farm-01');
  const [farmInput, setFarmInput] = useState(farmId);
  const [periodHours, setPeriodHours] = useState(24);
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);
  const [focusRevision, setFocusRevision] = useState(0);
  const [visibleLayers, setVisibleLayers] = useState<VisibleLayers>({ plots: true, detections: true, sensors: false });
  const [detectionMode, setDetectionMode] = useState<DetectionMode>('points');
  const [satelliteFailed, setSatelliteFailed] = useState(false);
  const query = useOperationalMap(gateway, { farmId, periodHours });
  const data = query.data;
  const contractError = query.error instanceof HttpGatewayError && query.error.kind === 'contract';

  useLayoutEffect(() => {
    const header = headerRef.current;
    const app = appRef.current;
    if (!header || !app) return;
    const updateHeaderHeight = () => app.style.setProperty('--fireops-header-height', `${header.getBoundingClientRect().height}px`);
    updateHeaderHeight();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateHeaderHeight);
      return () => window.removeEventListener('resize', updateHeaderHeight);
    }
    const observer = new ResizeObserver(updateHeaderHeight);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  function changeFarm(id: string) {
    setSelectedPlotId(null);
    setFarmId(id);
  }

  function selectPlot(id: string) {
    setSelectedPlotId(id);
    setFocusRevision((revision) => revision + 1);
  }

  return <main ref={appRef} className={`fireops-app${selectedPlotId ? ' has-selection' : ''}`}>
    <header ref={headerRef} className="workspace-header">
      <div className="workspace-brand"><span className="brand-mark" aria-hidden="true">F</span><div><strong>ForestTwin <span>FireOps</span></strong><small>Inteligência operacional florestal</small></div></div>
      <div className="workspace-mode">{modeSelector}<strong>{apiUrl ? 'Modo API HTTP' : 'Modo demonstração'}</strong><span>{data ? originSummaryLabel(data) : apiUrl ? 'Aguardando dados da API' : 'Dados simulados — demonstração'}</span></div>
      <form className="workspace-filters" onSubmit={(event) => { event.preventDefault(); if (farmInput.trim()) changeFarm(farmInput.trim()); }}>
        <label>Fazenda{apiUrl ? <input aria-label="Fazenda" value={farmInput} onChange={(event) => setFarmInput(event.target.value)} required /> : <select aria-label="Fazenda" value={farmId} onChange={(event) => changeFarm(event.target.value)}><option value="demo-farm-01">Horizonte · fictícia</option><option value="demo-empty">Sem dados · demonstração</option></select>}</label>
        {apiUrl && <Button type="submit" size="small">Aplicar</Button>}
        <label>Período de observação<select aria-label="Período de observação" value={periodHours} onChange={(event) => { setSelectedPlotId(null); setPeriodHours(Number(event.target.value)); }}><option value="1">Última hora</option><option value="6">Últimas 6 horas</option><option value="24">Últimas 24 horas</option><option value="72">Últimas 72 horas</option></select></label>
      </form>
    </header>
    <section className="workspace-map" aria-label="Área de operação">
      {query.isPending && <div className="workspace-state" role="status"><span className="loading-dot" />Carregando dados operacionais…</div>}
      {query.isError && <div className="workspace-state"><Alert severity="error"><strong>{contractError ? 'Resposta da API inválida' : 'Serviço operacional indisponível'}</strong><p>{contractError ? 'Os dados recebidos não atendem ao contrato operacional.' : 'Não foi possível consultar a fonte configurada.'}</p><Button onClick={() => void query.refetch()} disabled={query.isFetching}>Tentar novamente</Button></Alert></div>}
      {data && !query.isError && <>
        <OperationalMapCanvas data={data} selectedPlotId={selectedPlotId} focusRevision={focusRevision} visibleLayers={visibleLayers} detectionMode={detectionMode} onSelectPlot={selectPlot} onSatelliteFailureChange={setSatelliteFailed} />
        <div className="workspace-time">Situação em <time dateTime={data.as_of}>{new Date(data.as_of).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</time> · Brasília</div>
        {data.plots.length === 0 ? <div className="workspace-state" role="status"><strong>Nenhum talhão disponível</strong><span>Consulte outra fazenda ou período de observação.</span></div> : <>
          <OperationsHud data={data} selectedPlotId={selectedPlotId} onSelectPlot={selectPlot} visibleLayers={visibleLayers} onVisibleLayersChange={setVisibleLayers} detectionMode={detectionMode} onDetectionModeChange={setDetectionMode} />
          <PlotContextPanel data={data} plotId={selectedPlotId} satelliteFailed={satelliteFailed} onClose={() => setSelectedPlotId(null)} />
        </>}
      </>}
    </section>
  </main>;
}

export default function App() {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false } } }));
  const [mode, setMode] = useState('operations');
  useEffect(() => { window.dispatchEvent(new Event('resize')); }, [mode]);
  const selector = <select className="app-mode-select" aria-label="Modo de visualização" value={mode} onChange={(event) => setMode(event.target.value)}><option value="operations">FireOps · demonstração / API</option><option value="study">Estudo MS</option></select>;
  return <ThemeProvider theme={theme}><CssBaseline /><QueryClientProvider client={queryClient}><div hidden={mode !== 'operations'}><OperatorWorkspace modeSelector={mode === 'operations' ? selector : null} /></div>{mode === 'study' && <StudyWorkspace modeSelector={selector} />}</QueryClientProvider></ThemeProvider>;
}
