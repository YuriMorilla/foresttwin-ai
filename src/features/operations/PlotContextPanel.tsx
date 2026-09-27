import { Box, Chip, Divider, Drawer, IconButton, List, ListItem, Paper, Stack, Typography, useMediaQuery } from '@mui/material';
import type { OperationalMap } from '../../domain/operationalMap';
import { originSummary, originSummaryLabel, recordOriginLabel } from '../../domain/provenance';
import './operations.css';

export interface PlotContextPanelProps {
  data: OperationalMap;
  plotId: string | null;
  satelliteFailed?: boolean;
  onClose: () => void;
}

const priorityLabels = { low: 'baixa', moderate: 'moderada', high: 'alta', insufficient_data: 'dados insuficientes' } as const;
const dangerLabels = { low: 'baixo', moderate: 'moderado', high: 'alto' } as const;
const qualityLabels = { good: 'boa', limited: 'limitada', insufficient: 'dados insuficientes' } as const;

function timeLabel(timestamp: string) {
  return new Date(timestamp).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
}

export function PlotContextPanel({ data, plotId, satelliteFailed = false, onClose }: PlotContextPanelProps) {
  const narrow = useMediaQuery('(max-width: 900px)');
  const plot = data.plots.find((item) => item.id === plotId);
  if (!plotId || !plot) return null;

  const priority = data.priorities.find((item) => item.plot_id === plotId);
  const danger = data.dangers.find((item) => item.plot_id === plotId);
  const detection = data.detections.find((item) => item.id === priority?.nearest_detection?.detection_id);
  const history = data.history.filter((item) => item.plot_id === plotId);
  const insufficient = plot.quality.status === 'insufficient' || priority?.level === 'insufficient_data' || priority?.quality.status === 'insufficient';

  return <Drawer
    anchor={narrow ? 'bottom' : 'right'}
    open
    variant="persistent"
    className="operations-context-drawer"
    slotProps={{ paper: { role: 'dialog', 'aria-label': `Contexto do ${plot.name}`, className: 'operations-context-paper' } }}
  >
    <Box className="operations-context-content">
      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'flex-start' }} spacing={1}>
        <Box>
          <Typography variant="overline">Contexto do talhão</Typography>
          <Typography variant="h6" component="h2">{plot.name}</Typography>
          <Typography variant="body2">Identificador: {plot.id}</Typography>
        </Box>
        <IconButton aria-label="Fechar contexto" onClick={onClose} size="large">×</IconButton>
      </Stack>
      <Chip label={originSummaryLabel(data)} color="warning" size="small" />
      {originSummary(data) === 'mixed' && <Box component="section" role="region" aria-label="Proveniência dos símbolos no mapa" className="operations-map-origin-key">
        <Typography variant="subtitle2" component="h3">Símbolos no mapa · origem</Typography>
        <Box className="operations-map-origin-grid">
          <span><i className="map-origin-detection simulated" />Detecção simulada</span>
          <span><i className="map-origin-detection external" />Detecção externa</span>
          <span><i className="map-origin-sensor simulated" />Sensor simulado</span>
          <span><i className="map-origin-sensor external" />Sensor externo</span>
          <span className="map-origin-plot-label"><i className="map-origin-plot" />Talhão simulado: contorno tracejado</span>
        </Box>
        <Typography variant="caption">No heatmap, somente detecções externas contribuem; as simuladas continuam como pontos.</Typography>
      </Box>}
      {satelliteFailed && <Box role="status" className="operations-context-imagery-notice">
        Imagem de satélite indisponível. Base cartográfica simplificada ativa; talhões e observações continuam visíveis.
      </Box>}
      <Typography variant="caption" sx={{ display: 'block' }}>{data.farm.name} · situação em {timeLabel(data.as_of)}</Typography>
      <Typography variant="caption" sx={{ display: 'block' }}>Origem da fazenda: {recordOriginLabel(data.farm.data_origin)}</Typography>
      <Typography variant="caption">Origem do talhão: {recordOriginLabel(plot.data_origin)}</Typography>
      <Divider />
      <Stack spacing={1}>
        <Paper variant="outlined" className="operations-summary-card">
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Prioridade demonstrativa: {insufficient || !priority ? 'dados insuficientes' : priorityLabels[priority.level]}</Typography>
          <Typography variant="caption">Política: {priority?.policy_version ?? 'não disponível'} · Qualidade: {qualityLabels[priority?.quality.status ?? 'insufficient']}</Typography>
          {priority && <Typography variant="caption" sx={{ display: 'block' }}>Origem da prioridade: {recordOriginLabel(priority.data_origin)}</Typography>}
        </Paper>
        <Paper variant="outlined" className="operations-summary-card">
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>FireDanger: {danger && danger.quality.status !== 'insufficient' ? dangerLabels[danger.level] : 'dados insuficientes'}</Typography>
          {danger && <>
            <Typography variant="caption" sx={{ display: 'block' }}>Fonte: {danger.quality.source} · Modelo: {danger.model_version}</Typography>
            <Typography variant="caption" sx={{ display: 'block' }}>Observado em: {timeLabel(danger.observed_at)} · Disponível em: {timeLabel(danger.available_at)}</Typography>
            <Typography variant="caption" sx={{ display: 'block' }}>Qualidade: {qualityLabels[danger.quality.status]}</Typography>
            <Typography variant="caption" sx={{ display: 'block' }}>Origem do FireDanger: {recordOriginLabel(danger.data_origin)}</Typography>
          </>}
        </Paper>
      </Stack>
      <Divider />
      <Box component="section" aria-label="Detecção orbital">
        <Typography variant="subtitle2">Detecções orbitais</Typography>
        {detection ? <>
          <Typography variant="body2">Detecção orbital não confirmada</Typography>
          <Typography variant="body2">Fonte: {detection.source}</Typography>
          <Typography variant="body2">Observado em: {timeLabel(detection.observed_at)}</Typography>
          <Typography variant="body2">Disponível em: {timeLabel(detection.available_at)}</Typography>
          <Typography variant="body2">Qualidade: {qualityLabels[detection.quality.status]} · origem: {recordOriginLabel(detection.data_origin)}</Typography>
          {priority?.nearest_detection && <Typography variant="body2">Distância ao talhão: {priority.nearest_detection.distance_m.toLocaleString('pt-BR')} m (método {priority.nearest_detection.method})</Typography>}
        </> : <Typography variant="body2">Nenhuma detecção orbital associada a esta prioridade demonstrativa.</Typography>}
      </Box>
      <Divider />
      <Box component="section" aria-label="Meteorologia da fazenda">
        <Typography variant="subtitle2">Meteorologia da fazenda</Typography>
        <Typography variant="body2">Contexto da fazenda; não representa medição local do talhão.</Typography>
        {data.sensors.length > 0 ? data.sensors.map((sensor) => <Box key={sensor.id} className="operations-station">
          <Typography variant="body2">Estação {sensor.id}</Typography>
          <Typography variant="body2">{sensor.temperature_c.toLocaleString('pt-BR')} °C · umidade relativa {sensor.relative_humidity_pct}%</Typography>
          <Typography variant="body2">Longitude {sensor.location.longitude.toLocaleString('pt-BR')}; latitude {sensor.location.latitude.toLocaleString('pt-BR')}</Typography>
          <Typography variant="body2">Fonte: {sensor.quality.source}</Typography>
          <Typography variant="body2">Origem da estação: {recordOriginLabel(sensor.data_origin)}</Typography>
          <Typography variant="body2">Observado em: {timeLabel(sensor.observed_at)} · disponível em: {timeLabel(sensor.available_at)}</Typography>
          <Typography variant="body2">Qualidade: {qualityLabels[sensor.quality.status]}</Typography>
        </Box>) : <Typography variant="body2">Dados insuficientes: sem observação de sensor.</Typography>}
      </Box>
      <Divider />
      <Box component="section" aria-label="Justificativas">
        <Typography variant="subtitle2">Justificativas · reason codes</Typography>
        {priority?.reason_codes.length ? <List dense disablePadding>{priority.reason_codes.map((reason) => <ListItem key={reason.code} disableGutters>
          <Typography variant="body2"><strong>{reason.code}</strong>: {reason.text}</Typography>
        </ListItem>)}</List> : <Typography variant="body2">Dados insuficientes para justificativas.</Typography>}
      </Box>
      <Divider />
      <Box component="section" aria-label="Histórico demonstrativo">
        <Typography variant="subtitle2">Histórico demonstrativo</Typography>
        {history.length ? history.map((record) => <Typography key={record.id} variant="body2">{timeLabel(record.observed_at)} · {record.text} · origem {recordOriginLabel(record.data_origin)}</Typography>) : <Typography variant="body2">Sem registros demonstrativos para este talhão.</Typography>}
      </Box>
      <Paper variant="outlined" className="operations-human-gate">
        <Typography variant="subtitle2">Validação humana necessária</Typography>
        <Typography variant="body2">Consulte o protocolo do cliente e confirme as condições por canais operacionais antes de qualquer decisão de campo. Esta prioridade é demonstrativa.</Typography>
      </Paper>
    </Box>
  </Drawer>;
}
