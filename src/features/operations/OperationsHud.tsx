import { useMemo, useState } from 'react';
import { Box, Button, Checkbox, Chip, FormControl, FormControlLabel, FormGroup, FormLabel, Paper, Radio, RadioGroup, Stack, TextField, Typography } from '@mui/material';
import type { OperationalMap } from '../../domain/operationalMap';
import type { VisibleLayers, DetectionMode } from '../../domain/mapView';
import { originSummary, originSummaryLabel, recordOriginLabel } from '../../domain/provenance';
import './operations.css';

export interface OperationsHudProps {
  data: OperationalMap;
  selectedPlotId: string | null;
  onSelectPlot: (plotId: string) => void;
  visibleLayers: VisibleLayers;
  onVisibleLayersChange: (layers: VisibleLayers) => void;
  detectionMode: DetectionMode;
  onDetectionModeChange: (mode: DetectionMode) => void;
}

const priorityLabels = { low: 'baixa', moderate: 'moderada', high: 'alta', insufficient_data: 'dados insuficientes' } as const;
const dangerLabels = { low: 'baixo', moderate: 'moderado', high: 'alto' } as const;
const priorityOrder = { high: 0, moderate: 1, low: 2, insufficient_data: 3 } as const;

function effectivePriorityLevel(data: OperationalMap, plot: OperationalMap['plots'][number]) {
  const priority = data.priorities.find((item) => item.plot_id === plot.id);
  return plot.quality.status === 'insufficient' || !priority || priority.quality.status === 'insufficient'
    ? 'insufficient_data'
    : priority.level;
}

export function OperationsHud({ data, selectedPlotId, onSelectPlot, visibleLayers, onVisibleLayersChange, detectionMode, onDetectionModeChange }: OperationsHudProps) {
  const [query, setQuery] = useState('');
  const plots = useMemo(() => data.plots
    .filter((plot) => `${plot.name} ${plot.id}`.toLocaleLowerCase('pt-BR').includes(query.trim().toLocaleLowerCase('pt-BR')))
    .sort((first, second) => {
      const firstLevel = effectivePriorityLevel(data, first);
      const secondLevel = effectivePriorityLevel(data, second);
      return priorityOrder[firstLevel] - priorityOrder[secondLevel] || first.name.localeCompare(second.name, 'pt-BR');
    }), [data, query]);

  function toggleLayer(layer: keyof VisibleLayers) {
    onVisibleLayersChange({ ...visibleLayers, [layer]: !visibleLayers[layer] });
  }

  return <Paper component="aside" className="operations-hud" elevation={7} aria-label="Controles operacionais">
    <Stack spacing={1.5}>
      <Box>
        <Typography variant="overline">ForestTwin FireOps</Typography>
        <Typography variant="h6" component="h1">Mapa operacional</Typography>
        <Typography variant="body2">{data.farm.name}</Typography>
        <Typography variant="caption" sx={{ display: 'block' }}>Origem da fazenda: {recordOriginLabel(data.farm.data_origin)}</Typography>
        <Typography variant="caption">Período: até {new Date(data.as_of).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</Typography>
      </Box>
      <Chip label={originSummaryLabel(data)} color="warning" size="small" className="operations-demo-chip" />
      <TextField
        label="Pesquisar talhão"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        size="small"
        fullWidth
        slotProps={{ htmlInput: { 'aria-label': 'Pesquisar talhão' } }}
      />
      <FormControl component="fieldset">
        <FormLabel component="legend">Camadas do mapa</FormLabel>
        <FormGroup className="operations-layer-list">
          <FormControlLabel control={<Checkbox checked={visibleLayers.plots} onChange={() => toggleLayer('plots')} />} label="Talhões" />
          <FormControlLabel control={<Checkbox checked={visibleLayers.detections} onChange={() => toggleLayer('detections')} />} label="Detecções orbitais" />
          <FormControlLabel control={<Checkbox checked={visibleLayers.sensors} onChange={() => toggleLayer('sensors')} />} label="Sensores" />
        </FormGroup>
      </FormControl>
      <FormControl component="fieldset">
        <FormLabel component="legend">Visualização das detecções</FormLabel>
        <RadioGroup row value={detectionMode} onChange={(event) => onDetectionModeChange(event.target.value as DetectionMode)}>
          <FormControlLabel value="points" control={<Radio size="small" />} label="Pontos" />
          <FormControlLabel value="heatmap" control={<Radio size="small" />} label="Heatmap" />
        </RadioGroup>
      </FormControl>
      <Box>
        <Typography variant="subtitle2" gutterBottom>Prioridades demonstrativas</Typography>
        <Stack spacing={0.75} className="operations-priority-list">
          {plots.length === 0 && <Typography variant="body2">Nenhum talhão corresponde à pesquisa.</Typography>}
          {plots.map((plot) => {
            const danger = data.dangers.find((item) => item.plot_id === plot.id);
            const priority = data.priorities.find((item) => item.plot_id === plot.id);
            const priorityLevel = effectivePriorityLevel(data, plot);
            return <Button
              key={plot.id}
              variant={selectedPlotId === plot.id ? 'contained' : 'outlined'}
              onClick={() => onSelectPlot(plot.id)}
              className="operations-plot-button"
              aria-current={selectedPlotId === plot.id ? 'true' : undefined}
            >
              <Stack sx={{ alignItems: 'flex-start' }} spacing={0.1}>
                <Typography component="span" variant="body2" sx={{ fontWeight: 700 }}>{plot.name} · {plot.id}</Typography>
                <Typography component="span" variant="caption">Prioridade demonstrativa: {priorityLabels[priorityLevel]}</Typography>
                <Typography component="span" variant="caption">FireDanger: {danger && danger.quality.status !== 'insufficient' ? dangerLabels[danger.level] : 'dados insuficientes'}</Typography>
                {originSummary(data) === 'mixed' && <Typography component="span" variant="caption">Origem: talhão {recordOriginLabel(plot.data_origin)} · prioridade {priority ? recordOriginLabel(priority.data_origin) : 'indisponível'} · FireDanger {danger ? recordOriginLabel(danger.data_origin) : 'indisponível'}</Typography>}
              </Stack>
            </Button>;
          })}
        </Stack>
      </Box>
    </Stack>
  </Paper>;
}
