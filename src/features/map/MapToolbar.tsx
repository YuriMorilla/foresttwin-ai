import { ToggleButton, ToggleButtonGroup } from '@mui/material';
import { PERIODS, type Period } from '../../app/routes';
import type { MapLayers } from '../study/mapLayers';

const LAYERS: { id: keyof MapLayers; label: string }[] = [
  { id: 'detections', label: 'Detecções' },
  { id: 'weather', label: 'Clima' },
  { id: 'silviculture', label: 'Plantios' },
];

/** Time selector and layer switches above the map; the period also lives in the URL. */
export function MapToolbar({ period, layers, weatherNote, unavailable = [], onPeriod, onLayers }: {
  period: Period;
  layers: MapLayers;
  weatherNote: string | null;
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
          value={period}
          aria-labelledby="map-period-label"
          onChange={(_, value: Period | null) => value && onPeriod(value)}
        >
          {PERIODS.map(({ id, label }) => (
            <ToggleButton key={id} value={id}>{label}</ToggleButton>
          ))}
        </ToggleButtonGroup>
      </div>
      <div className="map-toolbar-group">
        <span className="map-toolbar-label" id="map-layers-label">Camadas</span>
        <div className="map-layer-switches" role="group" aria-labelledby="map-layers-label">
          {LAYERS.map(({ id, label }) => (
            <label key={id} className="map-layer-switch">
              <input
                type="checkbox"
                disabled={unavailable.includes(id)}
                aria-describedby={id === 'weather' && weatherNote ? 'map-weather-note' : undefined}
                checked={layers[id] && !unavailable.includes(id)}
                onChange={(event) => onLayers({ ...layers, [id]: event.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
        {weatherNote && <small className="map-toolbar-note" id="map-weather-note">{weatherNote}</small>}
      </div>
    </div>
  );
}
