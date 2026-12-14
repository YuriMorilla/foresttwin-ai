import { HOUR, SOIL_POINTS, type Reading, type SoilPoint } from './scenario';

export const RULES = { rainMm: 10, responseHours: 6, maxAgeHours: 3, minRise: 3, maxRise: 9 };

export const STATE_LABELS = {
  before: 'Sem evento de chuva',
  waiting: 'Aguardando janela de resposta',
  insufficient: 'Evidência insuficiente',
  expected: 'Resposta esperada',
  inspect: 'Verificar sonda e solo',
  stale: 'Sem dados recentes',
};
type State = keyof typeof STATE_LABELS;

function evaluatePoint(readings: Reading[], point: SoilPoint, event: Reading | null, asOf: number) {
  const moistureRows = readings.filter((reading) => reading.point === point && reading.variable === 'moisture');
  const moisture = moistureRows.at(-1) ?? null;
  const temperature = readings.filter((reading) => reading.point === point && reading.variable === 'temperature').at(-1) ?? null;
  const ageHours = moisture ? (asOf - moisture.measuredAt) / HOUR : null;
  const evidence = { point, moisture, temperature, ageHours };
  function result(state: State, reason: string, next: string) {
    return { ...evidence, state, reason, next };
  }
  if (ageHours === null || ageHours > RULES.maxAgeHours) {
    return result('stale', ageHours === null ? 'Nenhuma leitura de umidade recebida.'
      : `Última medição há ${ageHours} h. O limite de atualidade é ${RULES.maxAgeHours} h.`,
    'Checar comunicação, energia e registro do dispositivo antes de avaliar o solo.');
  }
  if (!event) return result('before', 'A estação ainda não registrou chuva acima do limiar do cenário.', 'Acompanhar as leituras de referência.');
  const deadline = event.measuredAt + RULES.responseHours * HOUR;
  if (asOf < deadline) return result('waiting', 'A janela após a chuva ainda está em andamento.', 'Aguardar novas leituras de umidade.');
  const baseline = moistureRows.filter((row) => row.measuredAt < event.measuredAt
    && event.measuredAt - row.measuredAt <= RULES.maxAgeHours * HOUR).at(-1);
  const response = moistureRows.filter((row) => row.measuredAt > event.measuredAt && row.measuredAt <= deadline);
  if (!baseline || !response.length) {
    return result('insufficient', 'Falta uma referência recente antes da chuva ou uma amostra durante a janela.', 'Conferir a série e os horários das transmissões.');
  }
  const rise = Number((Math.max(...response.map((row) => row.value)) - baseline.value).toFixed(1));
  const reason = `Variação até o pico de ${rise.toLocaleString('pt-BR')} p.p. nas ${RULES.responseHours} h após a chuva.`;
  if (rise >= RULES.minRise && rise <= RULES.maxRise) {
    return result('expected', reason, 'Acompanhar a evolução da umidade e da temperatura.');
  }
  return result('inspect', `Leitura recente recebida. ${reason} A variação saiu da faixa ilustrativa.`,
    'Verificar contato e instalação da sonda, infiltração local e umidade do solo em campo.');
}

export function evaluateTwin(input: readonly Reading[], asOf: number) {
  const readings = input.filter((row) => row.availableAt <= asOf && row.measuredAt <= asOf)
    .sort((a, b) => a.measuredAt - b.measuredAt);
  const event = readings.filter((row) => row.variable === 'rain' && row.value >= RULES.rainMm).at(-1) ?? null;
  return { readings, event, points: SOIL_POINTS.map((point) => evaluatePoint(readings, point, event, asOf)) };
}
