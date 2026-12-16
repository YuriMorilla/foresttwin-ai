// Map layer types and defaults, kept apart from StudyMapCanvas so importing
// them never pulls MapLibre (~1 MB) into the initial bundle.
/** ``viirs`` (NASA FIRMS, ADR0015) is optional: only the Mapa area offers it. */
export type MapLayers = { detections: boolean; weather: boolean; silviculture: boolean; viirs?: boolean };
export const DEFAULT_LAYERS: MapLayers = { detections: true, weather: true, silviculture: true, viirs: true };
/** A VIIRS 375 m detection (NASA FIRMS): unconfirmed orbital, separate from INPE. */
export type ViirsPoint = {
  id: string;
  longitude: number;
  latitude: number;
  satellite: string;
  observedAt: string;
  confidence: string | null;
  frp: number | null;
};
/** A model-estimate weather point (Open-Meteo/GFS); never a station measurement. */
export type WeatherPoint = {
  code: string;
  name: string;
  longitude: number;
  latitude: number;
  summary: string;
};
/** Municipality → risk level 1–5, with the text the legend shows for each level. */
export type Choropleth = { levels: Record<string, number>; legend: string[]; title: string };
/**
 * Plantation cells drawn as squares. ``level`` 1–5 is a fixed probability bin;
 * 0 means the model abstained (an input was missing) and is drawn hatched-grey.
 */
export type CellFeature = { id: string; ring: [number, number][]; level: number };
export type CellLayer = { cells: CellFeature[]; legend: string[]; title: string; abstainLabel: string; note?: string };
