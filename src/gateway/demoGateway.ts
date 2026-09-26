import { parseOperationalMap } from '../domain/operationalMap';
import { createDemoScenario } from '../demo/scenario';
import type { FireOpsGateway } from './FireOpsGateway';

export function createDemoGateway(): FireOpsGateway {
  return {
    async getOperationalMap({ farmId, periodHours }) {
      const scenario = createDemoScenario();
      if (farmId !== scenario.farm.id) {
        return parseOperationalMap({
          ...scenario,
          farm: { ...scenario.farm, id: farmId, name: 'Fazenda sem dados demonstrativos' },
          plots: [],
          detections: [],
          dangers: [],
          priorities: [],
          sensors: [],
          history: [],
        });
      }

      const asOfMs = Date.parse(scenario.as_of);
      const windowStartMs = asOfMs - periodHours * 60 * 60 * 1000;
      const inWindow = (observation: { observed_at: string }) => {
        const observedMs = Date.parse(observation.observed_at);
        return observedMs >= windowStartMs && observedMs <= asOfMs;
      };
      const detections = scenario.detections.filter(inWindow);
      const dangers = scenario.dangers.filter(inWindow);
      const detectionIds = new Set(detections.map((detection) => detection.id));
      const dangerPlotIds = new Set(dangers.map((danger) => danger.plot_id));
      const priorities = scenario.priorities.map((priority) => {
        if (priority.level !== 'insufficient_data' && !dangerPlotIds.has(priority.plot_id)) {
          return {
            ...priority,
            level: 'insufficient_data' as const,
            reason_codes: [{ code: 'INSUFFICIENT_DATA', text: 'Sem avaliação de perigo no período solicitado.' }],
            nearest_detection: null,
            quality: { ...priority.quality, status: 'insufficient' as const, notes: 'Observações fora do período solicitado.' },
          };
        }
        return {
          ...priority,
          nearest_detection: priority.nearest_detection && detectionIds.has(priority.nearest_detection.detection_id)
            ? priority.nearest_detection
            : null,
        };
      });
      return parseOperationalMap({
        ...scenario,
        detections,
        dangers,
        priorities,
        sensors: scenario.sensors.filter(inWindow),
        history: scenario.history.filter(inWindow),
      });
    },
  };
}
