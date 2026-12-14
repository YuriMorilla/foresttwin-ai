export const HOUR = 3_600_000;
export const START = Date.UTC(2026, 0, 15, 3);
export const DURATION = 72;
export const SOIL_POINTS = ['A', 'B', 'C'] as const;
export type SoilPoint = (typeof SOIL_POINTS)[number];

type Measurement = {
  deviceId: string;
  value: number;
  measuredAt: number;
  availableAt: number;
  data_origin: 'simulated';
};
export type Reading = Measurement & (
  | { point: 'Estação de chuva'; variable: 'rain'; unit: 'mm'; depthCm: null }
  | { point: SoilPoint; variable: 'moisture'; unit: '%'; depthCm: number }
  | { point: SoilPoint; variable: 'temperature'; unit: '°C'; depthCm: number }
);

export function generateScenario(): Reading[] {
  const readings: Reading[] = [];
  for (let hour = 0; hour <= DURATION; hour++) {
    const measuredAt = START + hour * HOUR;
    const metadata = {
      measuredAt,
      availableAt: measuredAt + (hour === 0 || hour === DURATION ? 0 : 10 * 60_000),
      data_origin: 'simulated' as const,
    };
    readings.push({
      ...metadata, deviceId: 'SIM-CHUVA', point: 'Estação de chuva',
      variable: 'rain', unit: 'mm', depthCm: null, value: hour === 24 ? 18 : 0,
    });
    for (const point of SOIL_POINTS) {
      if (point === 'C' && hour >= 24) continue;
      const temperature = 24 + 3 * Math.sin((hour - 9) * Math.PI / 12);
      const baseline = { A: 20, B: 22, C: 21 }[point];
      const response = hour < 24 ? 0 : point === 'A'
        ? Math.max(2, Math.min((hour - 24) * 1.5, 6) - Math.max(0, hour - 30) * 0.08)
        : 0.3;
      const soil = { ...metadata, deviceId: `SIM-SOLO-${point}`, point, depthCm: 20 };
      readings.push(
        { ...soil, variable: 'moisture', unit: '%', value: Number((baseline + response).toFixed(1)) },
        { ...soil, variable: 'temperature', unit: '°C', value: Number(temperature.toFixed(1)) },
      );
    }
  }
  return readings;
}
