import type { OperationalMap } from '../domain/operationalMap';

export type OperationalMapRequest = { farmId: string; periodHours: number };

export interface FireOpsGateway {
  getOperationalMap(request: OperationalMapRequest): Promise<OperationalMap>;
}
