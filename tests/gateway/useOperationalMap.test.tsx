// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { createDemoScenario } from '../../src/demo/scenario';
import type { FireOpsGateway, OperationalMapRequest } from '../../src/gateway/FireOpsGateway';
import { useOperationalMap } from '../../src/gateway/useOperationalMap';

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useOperationalMap', () => {
  it('shows pending state then validated map data', async () => {
    let resolveMap!: (map: ReturnType<typeof createDemoScenario>) => void;
    const gateway: FireOpsGateway = { getOperationalMap: () => new Promise((resolve) => { resolveMap = resolve; }) };
    const { result } = renderHook(() => useOperationalMap(gateway, { farmId: 'demo-farm-01', periodHours: 24 }), { wrapper: createWrapper() });
    expect(result.current.isPending).toBe(true);
    expect(result.current.data).toBeUndefined();
    await act(async () => resolveMap(createDemoScenario()));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.farm.id).toBe('demo-farm-01');
  });

  it('exposes failure and succeeds after an explicit retry', async () => {
    let calls = 0;
    const gateway: FireOpsGateway = {
      getOperationalMap: async () => {
        calls += 1;
        if (calls === 1) throw new Error('offline');
        return createDemoScenario();
      },
    };
    const { result } = renderHook(() => useOperationalMap(gateway, { farmId: 'demo-farm-01', periodHours: 24 }), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('offline');
    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.plots).toHaveLength(6);
    expect(calls).toBe(2);
  });

  it('refetches when farm or period changes', async () => {
    const calls: OperationalMapRequest[] = [];
    const gateway: FireOpsGateway = {
      getOperationalMap: async (request) => {
        calls.push(request);
        const map = createDemoScenario();
        return { ...map, farm: { ...map.farm, id: request.farmId }, plots: request.periodHours === 3 ? [] : map.plots };
      },
    };
    const { result, rerender } = renderHook(
      ({ request }) => useOperationalMap(gateway, request),
      { initialProps: { request: { farmId: 'farm-a', periodHours: 24 } }, wrapper: createWrapper() },
    );
    await waitFor(() => expect(result.current.data?.farm.id).toBe('farm-a'));
    rerender({ request: { farmId: 'farm-b', periodHours: 24 } });
    await waitFor(() => expect(result.current.data?.farm.id).toBe('farm-b'));
    rerender({ request: { farmId: 'farm-b', periodHours: 3 } });
    await waitFor(() => expect(result.current.data?.plots).toHaveLength(0));
    expect(calls).toEqual([
      { farmId: 'farm-a', periodHours: 24 },
      { farmId: 'farm-b', periodHours: 24 },
      { farmId: 'farm-b', periodHours: 3 },
    ]);
  });
});
