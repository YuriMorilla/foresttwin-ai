import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { createDemoScenario } from '../../src/demo/scenario';
import { createHttpGateway } from '../../src/gateway/httpGateway';

const endpoint = 'https://api.example.test/v1/operational-map';
const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('HTTP FireOps gateway', () => {
  it('requests only the farm and period and parses a valid response', async () => {
    server.use(http.get(endpoint, ({ request }) => {
      const url = new URL(request.url);
      expect(url.pathname).toBe('/v1/operational-map');
      expect([...url.searchParams.entries()]).toEqual([['farm_id', 'farm & 1'], ['period_hours', '24']]);
      expect(url.searchParams.has('tenant_id')).toBe(false);
      const map = createDemoScenario();
      return HttpResponse.json({
        ...map,
        farm: { ...map.farm, id: 'farm & 1' },
        plots: map.plots.map((plot) => ({ ...plot, farm_id: 'farm & 1' })),
      });
    }));
    const result = await createHttpGateway('https://api.example.test/').getOperationalMap({ farmId: 'farm & 1', periodHours: 24 });
    expect(result.as_of).toBe('2026-09-26T12:00:00Z');
    expect(result.detections[0].kind).toBe('orbital_unconfirmed');
  });

  it('reports HTTP status failure without substituting demo data', async () => {
    server.use(http.get(endpoint, () => new HttpResponse(null, { status: 503 })));
    await expect(createHttpGateway('https://api.example.test').getOperationalMap({ farmId: 'farm-1', periodHours: 24 }))
      .rejects.toMatchObject({ kind: 'http', status: 503 });
  });

  it('reports invalid JSON as a contract failure', async () => {
    server.use(http.get(endpoint, () => new HttpResponse('{invalid', { headers: { 'Content-Type': 'application/json' } })));
    await expect(createHttpGateway('https://api.example.test').getOperationalMap({ farmId: 'farm-1', periodHours: 24 }))
      .rejects.toMatchObject({ kind: 'contract' });
  });

  it('rejects a valid response for a different farm without substituting demo data', async () => {
    server.use(http.get(endpoint, () => HttpResponse.json(createDemoScenario())));
    await expect(createHttpGateway('https://api.example.test').getOperationalMap({ farmId: 'other-farm', periodHours: 24 }))
      .rejects.toMatchObject({ kind: 'contract' });
  });

  it.each([
    ['available after as_of', { available_at: '2026-09-26T13:00:00Z' }],
    ['observed after available', { observed_at: '2026-09-26T11:00:00Z', available_at: '2026-09-26T10:00:00Z' }],
  ])('rejects a response with %s', async (_name, timestamps) => {
    const map = createDemoScenario();
    map.detections[0] = { ...map.detections[0], ...timestamps };
    server.use(http.get(endpoint, () => HttpResponse.json(map)));
    await expect(createHttpGateway('https://api.example.test').getOperationalMap({ farmId: 'demo-farm-01', periodHours: 24 }))
      .rejects.toMatchObject({ kind: 'contract' });
  });

  it('reports a network failure in an operator readable category', async () => {
    server.use(http.get(endpoint, () => HttpResponse.error()));
    await expect(createHttpGateway('https://api.example.test').getOperationalMap({ farmId: 'farm-1', periodHours: 24 }))
      .rejects.toEqual(expect.objectContaining({ kind: 'network', message: expect.stringMatching(/indisponível/i) }));
  });
});
