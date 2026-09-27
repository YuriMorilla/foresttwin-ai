import { z } from 'zod';

const dataOriginSchema = z.enum(['simulated', 'external']);
const timestampSchema = z.iso.datetime({ offset: true });
const qualitySchema = z.strictObject({
  status: z.enum(['good', 'limited', 'insufficient']),
  source: z.string().min(1),
  notes: z.string().optional(),
});
const longitudeSchema = z.number().finite().min(-180).max(180);
const latitudeSchema = z.number().finite().min(-90).max(90);
const pointSchema = z.strictObject({ longitude: longitudeSchema, latitude: latitudeSchema });
const positionSchema = z.tuple([longitudeSchema, latitudeSchema]);
const temporalObservation = {
  observed_at: timestampSchema,
  available_at: timestampSchema,
  ingested_at: timestampSchema,
};

export const plotGeometrySchema = z.strictObject({
  type: z.literal('Polygon'),
  coordinates: z.array(z.array(positionSchema).min(4)).min(1),
  srid: z.literal(4326),
  version: z.string().min(1),
  valid_from: timestampSchema,
  valid_to: timestampSchema.nullable(),
  area_m2: z.number().finite().positive(),
}).refine((geometry) => geometry.valid_to === null || Date.parse(geometry.valid_from) < Date.parse(geometry.valid_to), {
  message: 'valid_to must follow valid_from',
  path: ['valid_to'],
});

export const plotSchema = z.strictObject({
  id: z.string().min(1),
  farm_id: z.string().min(1),
  name: z.string().min(1),
  geometry: plotGeometrySchema,
  data_origin: dataOriginSchema,
  quality: qualitySchema,
});

export const fireDetectionSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.literal('orbital_unconfirmed'),
  location: pointSchema,
  ...temporalObservation,
  source: z.string().min(1),
  data_origin: dataOriginSchema,
  quality: qualitySchema,
});

export const fireDangerSchema = z.strictObject({
  plot_id: z.string().min(1),
  level: z.enum(['low', 'moderate', 'high']),
  ...temporalObservation,
  model_version: z.string().min(1),
  data_origin: dataOriginSchema,
  quality: qualitySchema,
});

export const decisionPrioritySchema = z.strictObject({
  plot_id: z.string().min(1),
  level: z.enum(['low', 'moderate', 'high', 'insufficient_data']),
  policy_version: z.string().min(1),
  reason_codes: z.array(z.strictObject({ code: z.string().min(1), text: z.string().min(1) })),
  nearest_detection: z.strictObject({
    detection_id: z.string().min(1),
    distance_m: z.number().finite().nonnegative(),
    method: z.literal('projected_utm'),
    unit: z.literal('m'),
  }).nullable(),
  data_origin: dataOriginSchema,
  quality: qualitySchema,
});

export const sensorSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.literal('weather_station'),
  location: pointSchema,
  temperature_c: z.number().finite(),
  relative_humidity_pct: z.number().finite().min(0).max(100),
  ...temporalObservation,
  data_origin: dataOriginSchema,
  quality: qualitySchema,
});

export const historySchema = z.strictObject({
  id: z.string().min(1),
  plot_id: z.string().min(1),
  kind: z.literal('demonstration_note'),
  text: z.string().min(1),
  ...temporalObservation,
  data_origin: dataOriginSchema,
});

export const operationalMapSchema = z.strictObject({
  schema_version: z.literal('1.0'),
  as_of: timestampSchema,
  data_origin: dataOriginSchema,
  farm: z.strictObject({ id: z.string().min(1), name: z.string().min(1), center: pointSchema, data_origin: dataOriginSchema }),
  plots: z.array(plotSchema),
  detections: z.array(fireDetectionSchema),
  dangers: z.array(fireDangerSchema),
  priorities: z.array(decisionPrioritySchema),
  sensors: z.array(sensorSchema),
  history: z.array(historySchema),
}).superRefine((map, context) => {
  const asOf = Date.parse(map.as_of);
  const plotIds = new Set<string>();
  map.plots.forEach((plot, index) => {
    if (plotIds.has(plot.id)) {
      context.addIssue({ code: 'custom', message: 'plot id must be unique', path: ['plots', index, 'id'] });
    }
    plotIds.add(plot.id);
    if (plot.farm_id !== map.farm.id) {
      context.addIssue({ code: 'custom', message: 'plot farm_id must match farm id', path: ['plots', index, 'farm_id'] });
    }
    if (Date.parse(plot.geometry.valid_from) > asOf) {
      context.addIssue({ code: 'custom', message: 'geometry valid_from must not follow as_of', path: ['plots', index, 'geometry', 'valid_from'] });
    }
    if (plot.geometry.valid_to !== null && Date.parse(plot.geometry.valid_to) <= asOf) {
      context.addIssue({ code: 'custom', message: 'geometry valid_to must follow as_of', path: ['plots', index, 'geometry', 'valid_to'] });
    }
  });

  const detectionIds = new Set<string>();
  map.detections.forEach((detection, index) => {
    if (detectionIds.has(detection.id)) {
      context.addIssue({ code: 'custom', message: 'detection id must be unique', path: ['detections', index, 'id'] });
    }
    detectionIds.add(detection.id);
  });

  for (const collection of ['dangers', 'priorities', 'history'] as const) {
    map[collection].forEach((record, index) => {
      if (!plotIds.has(record.plot_id)) {
        context.addIssue({ code: 'custom', message: 'plot_id must reference a plot', path: [collection, index, 'plot_id'] });
      }
    });
  }
  map.priorities.forEach((priority, index) => {
    if (priority.nearest_detection !== null && !detectionIds.has(priority.nearest_detection.detection_id)) {
      context.addIssue({ code: 'custom', message: 'detection_id must reference a detection', path: ['priorities', index, 'nearest_detection', 'detection_id'] });
    }
  });

  for (const collection of ['detections', 'dangers', 'sensors', 'history'] as const) {
    map[collection].forEach((observation, index) => {
      if (Date.parse(observation.observed_at) > Date.parse(observation.available_at)) {
        context.addIssue({ code: 'custom', message: 'observed_at must not follow available_at', path: [collection, index, 'observed_at'] });
      }
      if (Date.parse(observation.available_at) > asOf) {
        context.addIssue({ code: 'custom', message: 'available_at must not follow as_of', path: [collection, index, 'available_at'] });
      }
    });
  }
});

export type OperationalMap = z.infer<typeof operationalMapSchema>;

export function parseOperationalMap(input: unknown): OperationalMap {
  return operationalMapSchema.parse(input);
}
