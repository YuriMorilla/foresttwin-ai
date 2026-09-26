import { useQuery } from '@tanstack/react-query';
import type { OperationalMap } from '../domain/operationalMap';
import type { FireOpsGateway, OperationalMapRequest } from './FireOpsGateway';

export function useOperationalMap(gateway: FireOpsGateway, request: OperationalMapRequest) {
  return useQuery<OperationalMap, Error>({
    queryKey: ['operational-map', request.farmId, request.periodHours],
    queryFn: () => gateway.getOperationalMap(request),
    retry: false,
  });
}
