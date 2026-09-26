import { describe, expect, it } from 'vitest';
import { parseOperationalMap } from '../../src/domain/operationalMap';
import { createDemoGateway } from '../../src/gateway/demoGateway';

describe('demo gateway', () => {
  it('returns the fixed fictional scenario with six plots and three unconfirmed orbital detections', async () => {
    const result = await createDemoGateway().getOperationalMap({ farmId: 'demo-farm-01', periodHours: 24 });
    expect(result.as_of).toBe('2026-09-26T12:00:00Z');
    expect(result.plots).toHaveLength(6);
    expect(result.detections).toHaveLength(3);
    expect(result.detections.every((detection) => detection.kind === 'orbital_unconfirmed')).toBe(true);
    expect(result.priorities.map((priority) => priority.level)).toEqual(expect.arrayContaining(['low', 'moderate', 'high', 'insufficient_data']));
    expect(result.priorities.filter((priority) => priority.level === 'insufficient_data')).toHaveLength(1);
    expect(result.priorities.some((priority) => (priority.level as string) === 'critical')).toBe(false);
    expect(result.data_origin).toBe('simulated');
    for (const collection of [result.plots, result.detections, result.dangers, result.priorities, result.sensors, result.history]) {
      expect(collection.every((record) => record.data_origin === 'simulated')).toBe(true);
    }
    expect(parseOperationalMap(result)).toEqual(result);
  });

  it('returns an empty valid response for another farm', async () => {
    const result = await createDemoGateway().getOperationalMap({ farmId: 'another-farm', periodHours: 24 });
    expect(result.farm.id).toBe('another-farm');
    expect(result.plots).toEqual([]);
    expect(result.detections).toEqual([]);
    expect(result.dangers).toEqual([]);
    expect(result.priorities).toEqual([]);
    expect(result.sensors).toEqual([]);
    expect(result.history).toEqual([]);
    expect(parseOperationalMap(result)).toEqual(result);
  });

  it('does not let a caller mutate the next response', async () => {
    const gateway = createDemoGateway();
    const first = await gateway.getOperationalMap({ farmId: 'demo-farm-01', periodHours: 24 });
    first.plots[0].name = 'changed';
    const second = await gateway.getOperationalMap({ farmId: 'demo-farm-01', periodHours: 24 });
    expect(second.plots[0].name).toBe('Talhão 01');
  });

  it('filters observations to the requested window and removes filtered detection context', async () => {
    const gateway = createDemoGateway();
    const fullDay = await gateway.getOperationalMap({ farmId: 'demo-farm-01', periodHours: 24 });
    const shortWindow = await gateway.getOperationalMap({ farmId: 'demo-farm-01', periodHours: 3 });
    expect(fullDay.detections.map((detection) => detection.id)).toEqual(['detection-01', 'detection-02', 'detection-03']);
    expect(shortWindow.detections.map((detection) => detection.id)).toEqual(['detection-02', 'detection-03']);
    expect(shortWindow.history).toEqual([]);
    expect(shortWindow.dangers).toHaveLength(5); // 09:00 is the inclusive lower boundary.
    expect(shortWindow.priorities.find((priority) => priority.plot_id === 'plot-02')?.nearest_detection).toBeNull();
    expect(shortWindow.priorities.find((priority) => priority.plot_id === 'plot-04')?.nearest_detection?.detection_id).toBe('detection-02');
    expect(parseOperationalMap(shortWindow)).toEqual(shortWindow);
  });

  it('abstains from danger-based priorities when observations are outside the window', async () => {
    const result = await createDemoGateway().getOperationalMap({ farmId: 'demo-farm-01', periodHours: 1 });
    expect(result.detections).toEqual([]);
    expect(result.dangers).toEqual([]);
    expect(result.sensors).toEqual([]);
    expect(result.priorities.every((priority) => priority.level === 'insufficient_data')).toBe(true);
    expect(result.priorities.every((priority) => priority.nearest_detection === null)).toBe(true);
  });
});
