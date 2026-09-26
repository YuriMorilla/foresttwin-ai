import { describe, expect, it } from 'vitest';
import { createDemoScenario } from '../../../src/demo/scenario';
import { buildDetectionGeoJson, buildPlotGeoJson, buildSensorGeoJson, dangerColor } from '../../../src/features/map/layers';

describe('operational map layers', () => {
  const data = createDemoScenario();

  it('colors plot features by FireDanger rather than decision priority', () => {
    const featureCollection = buildPlotGeoJson(data);
    const low = featureCollection.features.find((feature) => feature.properties.plotId === 'plot-01')!;
    const high = featureCollection.features.find((feature) => feature.properties.plotId === 'plot-03')!;
    const insufficient = featureCollection.features.find((feature) => feature.properties.plotId === 'plot-06')!;
    expect(low.properties).toMatchObject({ danger: 'low', priority: 'low', color: dangerColor('low') });
    expect(high.properties).toMatchObject({ danger: 'high', priority: 'high', color: dangerColor('high') });
    expect(insufficient.properties).toMatchObject({ danger: 'insufficient_data', priority: 'insufficient_data', color: dangerColor('insufficient_data') });
    const changedPriority = { ...data, priorities: data.priorities.map((priority) =>
      priority.plot_id === 'plot-01' ? { ...priority, level: 'high' as const } : priority) };
    expect(buildPlotGeoJson(changedPriority).features[0].properties.color).toBe(low.properties.color);
  });

  it('keeps orbital detections unconfirmed and attributed in both display modes', () => {
    const features = buildDetectionGeoJson(data).features;
    expect(features).toHaveLength(data.detections.length);
    expect(features[0].properties).toMatchObject({
      kind: 'orbital_unconfirmed', source: 'fictional-orbital-demo', dataOrigin: 'simulated',
    });
    expect(features[0].geometry.coordinates).toEqual([
      data.detections[0].location.longitude, data.detections[0].location.latitude,
    ]);
  });

  it('provides sensors as an independent collection', () => {
    expect(buildSensorGeoJson(data).features.map((feature) => feature.properties.sensorId)).toEqual(['sensor-01']);
  });
});
