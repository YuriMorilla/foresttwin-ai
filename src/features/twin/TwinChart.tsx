import { DURATION, HOUR, START, type Reading } from './scenario';

// Shared chart palette (tokens.css --chart-*); applied through style so CSS variables resolve.
const colors = { A: 'var(--chart-1)', B: 'var(--chart-2)', C: 'var(--chart-3)', 'Estação de chuva': 'var(--chart-4)' };
const names = { A: 'S01', B: 'S02', C: 'S03' } as const;
const configs = {
  rain: { label: 'Chuva por intervalo (mm)', min: 0, max: 20 },
  moisture: { label: 'Umidade volumétrica (%)', min: 15, max: 30 },
  temperature: { label: 'Temperatura do solo (°C)', min: 18, max: 30 },
};

export function TwinChart({ readings, variable, hour }: {
  readings: readonly Reading[];
  variable: Reading['variable'];
  hour: number;
}) {
  const { label, min, max } = configs[variable];
  const x = (h: number) => 32 + h / DURATION * 274;
  const y = (value: number) => 92 - (value - min) / (max - min) * 76;
  const rows = readings.filter((row) => row.variable === variable);
  const series = variable === 'rain' ? ['Estação de chuva'] as const : ['A', 'B', 'C'] as const;
  return (
    <figure className="twin-chart">
      <figcaption>{label}</figcaption>
      <svg viewBox="0 0 320 116" role="img" aria-label={`${label}. Leituras recebidas até a hora ${hour} de 72.`}>
        {[0.25, 0.5, 0.75].map((f) => <line key={f} className="chart-grid" x1="32" x2="306" y1={92 - f * 76} y2={92 - f * 76} />)}
        <path className="chart-axis" d="M32 16V92H306" fill="none" />
        {[min, max].map((tick) => <text key={tick} x="26" y={y(tick) + 3} textAnchor="end">{tick}</text>)}
        {[0, 24, 48, 72].map((tick) => <text key={tick} x={x(tick)} y="108" textAnchor="middle">{tick} h</text>)}
        <line className="chart-axis" x1={x(hour)} x2={x(hour)} y1="16" y2="92" strokeDasharray="3 3" />
        {series.map((point) => {
          const samples = rows.filter((row) => row.point === point);
          const coordinates = samples.map((row) => [x((row.measuredAt - START) / HOUR), y(row.value)]);
          if (variable === 'rain') {
            return coordinates.filter(([, py]) => py < 92).map(([px, py]) => (
              <line key={px} x1={px} x2={px} y1={py} y2="92" style={{ stroke: colors[point] }} strokeWidth="3" />
            ));
          }
          const last = coordinates.at(-1);
          return <g key={point}>
            <polyline points={coordinates.map((pair) => pair.join(',')).join(' ')} fill="none"
              style={{ stroke: colors[point] }} strokeWidth="2" strokeDasharray={point === 'B' ? '5 3' : point === 'C' ? '2 3' : undefined} />
            {last && <circle cx={last[0]} cy={last[1]} r="2.8" style={{ fill: colors[point] }} />}
            {last && point !== 'Estação de chuva' && <text className="chart-direct-label" x={Math.min(last[0] + 4, 300)} y={last[1] + 3} style={{ fill: colors[point] }}>{names[point]}</text>}
          </g>;
        })}
      </svg>
      {variable !== 'rain' && <div className="twin-legend">
        {(['A', 'B', 'C'] as const).map((point, index) => (
          <span key={point} style={{ color: colors[point] }}>{['━', '┅', '┈'][index]} Sonda 0{index + 1}</span>
        ))}
      </div>}
    </figure>
  );
}
