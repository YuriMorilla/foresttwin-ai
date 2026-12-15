import { ToggleButton, ToggleButtonGroup } from '@mui/material';
import { isYear, PERIODS, type Period } from '../../app/routes';
import type { MapLayers } from '../study/mapLayers';

const LAYERS: { id: keyof MapLayers; label: string }[] = [
  { id: 'detections', label: 'Detecções' },
  { id: 'weather', label: 'Clima' },
  { id: 'silviculture', label: 'Plantios' },
  { id: 'viirs', label: 'VIIRS (NASA)' },
];

/** Time selector and layer switches above the map; the period also lives in the URL. */
export function MapToolbar({ period, layers, notes = {}, unavailable = [], onPeriod, onLayers }: {
  period: Period;
  layers: MapLayers;
  /** A short sentence per layer when the period or the collector limits it. */
  notes?: Partial<Record<keyof MapLayers, string | null>>;
  /** Layers that the chosen period cannot show; their switch is disabled and explained. */
  unavailable?: (keyof MapLayers)[];
  onPeriod: (period: Period) => void;
  onLayers: (layers: MapLayers) => void;
}) {
  return (
    <div className="map-toolbar" role="toolbar" aria-label="Período e camadas do mapa">
      <div className="map-toolbar-group">
        <span className="map-toolbar-label" id="map-period-label">Período</span>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={isYear(period) ? null : period}
          aria-labelledby="map-period-label"
          onChange={(_, value: Period | null) => value && onPeriod(value)}
        >
          {PERIODS.filter(({ id }) => !isYear(id)).map(({ id, label }) => (
            <ToggleButton key={id} value={id}>{label}</ToggleButton>
          ))}
        </ToggleButtonGroup>
        <label className={`map-year${isYear(period) ? ' is-active' : ''}`}>
          <span className="visually-hidden">Ano</span>
          <select
            aria-label="Ano"
            value={isYear(period) ? period : ''}
            onChange={(event) => event.target.value && onPeriod(event.target.value as Period)}
          >
            {!isYear(period) && <option value="">Ano…</option>}
            {PERIODS.filter(({ id }) => isYear(id)).map(({ id, label }) => (
              <option key={id} value={id}>{label}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="map-toolbar-group">
        <span className="map-toolbar-label" id="map-layers-label">Camadas</span>
        <div className="map-layer-switches" role="group" aria-labelledby="map-layers-label">
          {LAYERS.map(({ id, label }) => (
            <label key={id} className="map-layer-switch">
              <input
                type="checkbox"
                disabled={unavailable.includes(id)}
                aria-describedby={notes[id] ? `map-${id}-note` : undefined}
                checked={Boolean(layers[id]) && !unavailable.includes(id)}
                onChange={(event) => onLayers({ ...layers, [id]: event.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
        {LAYERS.map(({ id }) => notes[id] && (
          <small key={id} className="map-toolbar-note" id={`map-${id}-note`}>{notes[id]}</small>
        ))}
      </div>
    </div>
  );
}
