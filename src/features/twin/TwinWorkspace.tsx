import { useEffect, useState } from 'react';
import { ReferenceMap } from './ReferenceMap';
import { DURATION, HOUR, START, generateScenario, type Reading } from './scenario';
import { RULES, STATE_LABELS, evaluateTwin } from './waterState';
import { TwinChart } from './TwinChart';
import { InspectionPanel } from './InspectionPanel';
import './twin.css';
import { DataBadge } from '../../app/ui/DataBadge';

const title = 'Demonstração com dados simulados';
const scenario = generateScenario();
const rainEvent = scenario.find((row) => row.variable === 'rain' && row.value >= RULES.rainMm)!;
const responseEnd = rainEvent.measuredAt + RULES.responseHours * HOUR;
const responseReady = scenario.filter((row) => row.variable === 'moisture' && row.measuredAt <= responseEnd)
  .reduce((latest, row) => Math.max(latest, row.availableAt), Math.max(responseEnd, rainEvent.availableAt));
const replayStops = [
  { label: 'Antes da chuva', at: rainEvent.measuredAt - HOUR },
  { label: 'Chuva recebida', at: rainEvent.availableAt },
  { label: 'Comparar respostas', at: responseReady },
];
const timestamp = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short',
});
const format = (value: number) => value.toLocaleString('pt-BR');

function ReadingValue({ label, reading }: { label: string; reading: Reading | null }) {
  return <div>
    <dt>{label}</dt>
    <dd>{reading ? <><strong>{format(reading.value)} {reading.unit}</strong>
      <small>{timestamp.format(reading.measuredAt)} · {reading.deviceId}</small></>
      : 'Indisponível'}</dd>
  </div>;
}

export function TwinWorkspace() {
  const [hour, setHour] = useState(0);
  const [playing, setPlaying] = useState(false);
  const asOf = START + hour * HOUR;
  const { readings, event, points } = evaluateTwin(scenario, asOf);
  const rain = readings.filter((row) => row.variable === 'rain').at(-1) ?? null;
  function focusInspections() {
    const heading = document.getElementById('twin-inspections-title');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  }
  useEffect(() => {
    function followHash() {
      if (window.location.hash === '#twin-inspections') focusInspections();
    }
    followHash();
    window.addEventListener('hashchange', followHash);
    return () => window.removeEventListener('hashchange', followHash);
  }, []);
  useEffect(() => {
    if (!playing || hour >= DURATION) return;
    const timer = window.setTimeout(() => {
      const next = Math.min(hour + 1, DURATION);
      setHour(next);
      if (next === DURATION) setPlaying(false);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [hour, playing]);
  function seek(value: number) {
    setPlaying(false);
    setHour(value);
  }
  return <section className="twin-workspace" aria-labelledby="twin-title">
    {/* Sticky across the whole demo, so no simulated reading is ever seen without the label. */}
    <div className="twin-sticky-badge"><DataBadge kind="simulated" /></div>
    <div className="twin-body">
      <header>
        <h2 id="twin-title">{title}</h2>
        <p>Cenário didático de 72 horas com leituras simuladas e vistorias de um talhão fictício.</p>
        <a href="#twin-inspections" onClick={() => {
          if (window.location.hash === '#twin-inspections') focusInspections();
        }}>Ir para vistorias de pegamento</a>
      </header>
      <section className="twin-telemetry" aria-labelledby="twin-telemetry-title">
        <h3 id="twin-telemetry-title">Telemetria simulada</h3>
        <section className="twin-card twin-replay" aria-labelledby="twin-replay">
          <h4 id="twin-replay">Replay das leituras</h4>
          <p><time dateTime={new Date(asOf).toISOString()}>{timestamp.format(asOf)}</time> · Brasília</p>
          <div className="twin-range">
            <label htmlFor="twin-hour">Hora do replay</label>
            <span>{Math.floor(hour)} h {Math.round((hour % 1) * 60) || ''}{Math.round((hour % 1) * 60) ? ' min' : ''} / {DURATION} h</span>
            <input id="twin-hour" type="range" min="0" max={DURATION} step="any" value={hour}
              onChange={(event) => seek(event.currentTarget.valueAsNumber)} />
          </div>
          <div className="twin-controls">
            <button onClick={() => setPlaying(true)} disabled={playing || hour === DURATION}>Reproduzir</button>
            <button onClick={() => setPlaying(false)} disabled={!playing}>Pausar</button>
            <button onClick={() => seek(Math.min(hour + 1, DURATION))} disabled={hour === DURATION}>Avançar 1 h</button>
            <button onClick={() => seek(0)}>Reiniciar</button>
          </div>
          <div className="twin-controls twin-checkpoints" role="group" aria-label="Atalhos do cenário">
            {replayStops.map(({ label, at }) => (
              <button key={label} onClick={() => seek((at - START) / HOUR)}>{label}</button>
            ))}
          </div>
          <p className="twin-event">{event
            ? `Chuva do cenário: ${event.value} mm · medição em ${timestamp.format(event.measuredAt)}.`
            : 'Nenhum evento de chuva disponível neste horário.'}</p>
          <dl className="twin-values"><ReadingValue label="Última leitura da estação virtual" reading={rain} /></dl>
        </section>
      <section aria-labelledby="twin-points">
        <h4 id="twin-points">Resposta das sondas</h4>
        <div className="twin-points">
          {points.map(({ point, state, moisture, temperature, reason, next }, index) => (
            <section key={point} className="twin-card twin-point" aria-label={`Sonda 0${index + 1}`}>
              <h5>Sonda 0{index + 1} <small>· {moisture?.depthCm ?? temperature?.depthCm ?? '—'} cm</small></h5>
              <strong className={`twin-state twin-state-${state}`}>{STATE_LABELS[state]}</strong>
              <p>{reason}</p>
              <p><strong>Próxima checagem.</strong> {next}</p>
              <dl className="twin-values">
                <ReadingValue label="Última umidade volumétrica" reading={moisture} />
              </dl>
            </section>
          ))}
        </div>
      </section>
      <section className="twin-series twin-primary-series" aria-label="Séries de chuva e umidade">
        <TwinChart readings={readings} variable="rain" hour={hour} />
        <TwinChart readings={readings} variable="moisture" hour={hour} />
      </section>
      <details className="twin-card twin-rules">
        <summary>Temperatura do solo e critérios ilustrativos do cenário</summary>
        <TwinChart readings={readings} variable="temperature" hour={hour} />
        <dl className="twin-values">{points.map(({ point, temperature }, index) => (
          <ReadingValue key={point} label={`Última temperatura · Sonda 0${index + 1}`} reading={temperature} />
        ))}</dl>
        <ul>
          <li>Evento reconhecido quando chega uma leitura de chuva de pelo menos {RULES.rainMm} mm.</li>
          <li>Resposta avaliada após {RULES.responseHours} h. O cálculo compara a última leitura anterior à chuva, com até {RULES.maxAgeHours} h de idade no início do evento, ao pico de umidade nessa janela.</li>
          <li>Aumento de {RULES.minRise} a {RULES.maxRise} pontos percentuais é a faixa esperada. Fora dela, uma sonda com leitura recente pede checagem física.</li>
          <li>Acima de {RULES.maxAgeHours} h sem nova medição de umidade, o ponto indica falta de dados recentes. O último valor aparece com a data em que foi medido.</li>
        </ul>
        <p>Os critérios servem à demonstração. Limites agronômicos dependem de validação em campo.</p>
      </details>
      </section>
      <InspectionPanel />
      <div className="twin-site-reference">
        <h3>Referência histórica de localização</h3>
        <ReferenceMap />
      </div>
    </div>
  </section>;
}
