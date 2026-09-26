import { parseOperationalMap } from '../domain/operationalMap';
import { createDemoScenario } from '../demo/scenario';
import type { FireOpsGateway } from './FireOpsGateway';

export function createDemoGateway(): FireOpsGateway {
  return {
    async getOperationalMap({ farmId }) {
      const scenario = createDemoScenario();
      if (farmId === scenario.farm.id) return scenario;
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
    },
  };
}
