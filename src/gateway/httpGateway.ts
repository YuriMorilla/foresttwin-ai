import { parseOperationalMap } from '../domain/operationalMap';
import type { FireOpsGateway } from './FireOpsGateway';

export type HttpGatewayErrorKind = 'network' | 'http' | 'contract';

export class HttpGatewayError extends Error {
  readonly kind: HttpGatewayErrorKind;
  readonly status?: number;

  constructor(kind: HttpGatewayErrorKind, message: string, options?: { status?: number; cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = 'HttpGatewayError';
    this.kind = kind;
    this.status = options?.status;
  }
}

export function createHttpGateway(baseUrl: string, fetchImpl: typeof fetch = fetch): FireOpsGateway {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/v1/operational-map`;

  return {
    async getOperationalMap({ farmId, periodHours }) {
      const url = new URL(endpoint);
      url.searchParams.set('farm_id', farmId);
      url.searchParams.set('period_hours', String(periodHours));

      let response: Response;
      try {
        response = await fetchImpl(url.toString());
      } catch (cause) {
        throw new HttpGatewayError('network', 'Serviço operacional indisponível. Tente novamente.', { cause });
      }

      if (!response.ok) {
        throw new HttpGatewayError('http', `Serviço operacional retornou erro HTTP ${response.status}.`, { status: response.status });
      }

      let body: unknown;
      try {
        body = await response.json();
        const map = parseOperationalMap(body);
        if (map.farm.id !== farmId) {
          throw new Error('Response farm id does not match requested farm id');
        }
        return map;
      } catch (cause) {
        throw new HttpGatewayError('contract', 'Resposta operacional inválida. Tente novamente ou contate o suporte.', { cause });
      }
    },
  };
}
