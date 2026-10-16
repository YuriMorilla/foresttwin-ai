import { z } from 'zod';

const text = z.string().min(1);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const code = z.string().regex(/^50\d{5}$/);
const count = z.number().int().nonnegative();
const score = z.number().min(0).max(1);
const nullableScore = score.nullable();
const utc = z.iso.datetime({ offset: true, precision: undefined }).refine((v) => /(?:Z|\+00:00)$/.test(v), 'UTC required');
const strings = z.record(z.string(), z.string());
const sourceIds = ['inpe-ref-2021', 'inpe-ref-2022', 'inpe-ref-2023', 'inpe-ref-2024', 'inpe-ref-2025', 'ibge-ms-2019', 'ibge-ms-2023'] as const;
const sourceId = z.enum(sourceIds);
function archiveUrl(id: typeof sourceIds[number]): string {
  if (id.startsWith('inpe-ref-')) return `https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/focos_br_ref_${id.slice(-4)}.zip`;
  const version = id.slice(-4);
  return `https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_${version}/UFs/MS/${version === '2019' ? 'ms_municipios.zip' : 'MS_Municipios_2023.zip'}`;
}
const officialUrl = z.url().refine((v) => {
  const u = new URL(v);
  return u.protocol === 'https:' && !u.username && !u.password && ['dataserver-coids.inpe.br', 'geoftp.ibge.gov.br'].includes(u.hostname);
}, 'Official source URL required');
const source = z.strictObject({ id: sourceId, sha256: hash, url: officialUrl, retrieved_at: utc, http_metadata: strings, attribution: text, license: text });
const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const ring = z.array(position).min(4).refine((v) => v[0][0] === v.at(-1)![0] && v[0][1] === v.at(-1)![1], 'Closed ring required');
const polygon = z.array(ring).min(1);
const geometry = z.discriminatedUnion('type', [z.strictObject({ type: z.literal('Polygon'), coordinates: polygon }), z.strictObject({ type: z.literal('MultiPolygon'), coordinates: z.array(polygon).min(1) })]);
const municipality = z.strictObject({ code, name: text, geometry_version: z.literal('2023'), geometry, srid: z.literal(4326), area_m2: z.number().positive(), area_crs: z.literal('EPSG:6933'), source_id: z.literal('ibge-ms-2023'), asset_sha256: hash, data_origin: z.literal('external') });
const detection = z.strictObject({ id: text, kind: z.literal('orbital_unconfirmed'), data_origin: z.literal('external'), source_id: z.literal('inpe-ref-2025'), asset_sha256: hash, observed_at: utc, available_at: utc, ingested_at: utc, latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), municipality_code: code, geometry_version: z.literal('2023'), source_municipality: text, source_disagreement: z.boolean(), on_boundary: z.boolean() });
const geometrySource = z.strictObject({ geometry_version: z.enum(['2019', '2023']), source_crs: z.literal('EPSG:4674'), area_crs: z.literal('EPSG:6933'), display_crs: z.literal('EPSG:4326'), asset_sha256: hash, source_url: officialUrl, retrieved_at: utc, http_metadata: strings, columns: z.array(text).min(1), attribution: text });
const parseAudit = z.strictObject({ accepted_rows: count, columns: z.array(text), duplicate_rows: count, encoding: text, filtered_rows: count, invalid_rows: count, member: text, total_rows: count });
const spatialAudit = z.strictObject({ assigned_rows: count, boundary_rows: count, geometry_version: z.enum(['2019', '2023']), invalid_rows: count, source_disagreements: count, total_rows: count, unmatched_rows: count });
const common = { schema_version: z.literal('1.0'), artifact_version: hash, build_id: hash, data_origin: z.literal('external') };
const snapshotSchema = z.strictObject({ ...common, artifact_kind: z.literal('study_snapshot'), as_of: utc, historical: z.literal(true), year: z.literal(2025), source_manifest_sha256: hash, sources: z.array(source).length(7), municipalities: z.array(municipality).min(1), detections: z.array(detection),
  display_geometry: z.strictObject({ crs: z.literal('EPSG:4326'), simplification_crs: z.literal('EPSG:6933'), simplification_tolerance_m: z.literal(100), assignment_uses_original: z.literal(true) }),
  caveats: z.strictObject({ pixel_center: text, historical_replay: z.literal(false), availability: text, field_validated: z.literal(false), unit: text }),
  region: z.strictObject({ tres_lagoas_code: z.literal('5008305'), predicate: text, boundary_rule: text, municipalities: z.array(z.strictObject({ code, names: z.strictObject({ '2019': text.nullable(), '2023': text.nullable() }) })), sources: z.strictObject({ '2019': geometrySource, '2023': geometrySource }) }),
  audits: z.strictObject({ annual_parse: z.strictObject({ '2021': parseAudit, '2022': parseAudit, '2023': parseAudit, '2024': parseAudit, '2025': parseAudit }), model_assignment_2019: spatialAudit, assignment_2019_2025: spatialAudit, map_assignment: spatialAudit,
    cross_version: z.strictObject({ status: z.literal('audited'), scope: text, changed_count: count, changes: z.array(z.strictObject({ id: text, asset_sha256: hash, municipality_code_2019: code.nullable(), municipality_code_2023: code.nullable() })) }),
    map_quality_records: z.array(z.strictObject({ id: text, asset_sha256: hash, municipality_code: code.nullable(), source_municipality: text, source_disagreement: z.boolean(), on_boundary: z.boolean() })), boundary_rule: text, model_years: z.tuple([z.literal(2021), z.literal(2022), z.literal(2023), z.literal(2025)]), excluded_years: z.tuple([z.literal(2024)]), regional_detection_count: count, regional_by_municipality: z.record(code, count) }),
}).superRefine((v, ctx) => {
  const invalid = (message: string) => ctx.addIssue({ code: 'custom', message });
  const sources = new Map(v.sources.map((s) => [s.id, s]));
  if (sources.size !== 7) invalid('Unique source identities required');
  const codes = new Set(v.municipalities.map((m) => m.code));
  if (codes.size !== v.municipalities.length || !codes.has(v.region.tres_lagoas_code)) invalid('Unique regional municipalities required');
  if (v.region.municipalities.length !== codes.size || v.region.municipalities.some((m) => !codes.has(m.code))) invalid('Region mismatch');
  for (const s of v.sources) {
    if (Date.parse(s.retrieved_at) > Date.parse(v.as_of)) invalid('Source retrieval after as_of');
    if (s.url !== archiveUrl(s.id)) invalid('Source archive mismatch');
  }
  for (const m of v.municipalities) if (m.asset_sha256 !== sources.get(m.source_id)?.sha256) invalid('Municipality source hash mismatch');
  for (const version of ['2019', '2023'] as const) {
    const s = v.region.sources[version], original = sources.get(`ibge-ms-${version}`);
    if (s.geometry_version !== version || s.asset_sha256 !== original?.sha256 || s.source_url !== original.url || Date.parse(s.retrieved_at) !== Date.parse(original.retrieved_at)) invalid('Region provenance mismatch');
  }
  const ids = new Set<string>();
  let previous = '';
  for (const d of v.detections) {
    const order = `${d.observed_at}|${d.id}`;
    if (ids.has(d.id) || !codes.has(d.municipality_code)) invalid('Detection identity or municipality invalid');
    ids.add(d.id);
    if (Date.parse(d.observed_at) > Date.parse(d.available_at) || Date.parse(d.available_at) > Date.parse(v.as_of) || Date.parse(d.ingested_at) !== Date.parse(d.available_at) || new Date(d.observed_at).getUTCFullYear() !== 2025) invalid('Invalid observation timeline');
    if (d.asset_sha256 !== sources.get(d.source_id)?.sha256 || Date.parse(d.available_at) !== Date.parse(sources.get(d.source_id)!.retrieved_at)) invalid('Detection provenance mismatch');
    if (order < previous) invalid('Detection order invalid');
    previous = order;
  }
  if (v.audits.regional_detection_count !== v.detections.length || Object.keys(v.audits.regional_by_municipality).length !== codes.size) invalid('Regional count mismatch');
  for (const c of codes) if (v.audits.regional_by_municipality[c] !== v.detections.filter((d) => d.municipality_code === c).length) invalid('Municipal count mismatch');
  if (v.audits.cross_version.changed_count !== v.audits.cross_version.changes.length) invalid('Cross-version count mismatch');
});

const confusion = z.strictObject({ tn: count, fp: count, fn: count, tp: count });
const interval = z.tuple([score, score]).refine(([a, b]) => a <= b).nullable();
const metric = z.strictObject({ status: z.enum(['evaluated', 'single_class', 'empty_test']), sample_count: count, positive_count: count, prevalence: nullableScore, pr_auc: nullableScore, pr_auc_method: text, brier: nullableScore, experimental_threshold: score, confusion_matrix: confusion, threshold_precision: nullableScore, threshold_recall: nullableScore,
  calibration: z.array(z.strictObject({ lower: score, upper: score, sample_count: count, mean_probability: score, observed_frequency: score })), calibration_ece: nullableScore,
  budget: z.strictObject({ scope: z.literal('statewide_test_population_then_split'), municipalities_per_day: z.literal(5), selected_count: count, precision: nullableScore, recall: nullableScore, confusion_matrix: confusion }),
  uncertainty: z.strictObject({ status: z.enum(['estimated', 'unavailable']), method: text, block_days: count, block_count: count, resamples: count, valid_resamples: count, pr_auc_95: interval, brier_95: interval, reason: text.nullable() }),
}).superRefine((v, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
  const near = (a: number | null, b: number | null) => a === null || b === null ? a === b : Math.abs(a - b) < 1e-10;
  const ratio = (a: number, b: number) => b ? a / b : null;
  const matrix = (m: z.infer<typeof confusion>) => m.tn + m.fp + m.fn + m.tp === v.sample_count && m.tp + m.fn === v.positive_count;
  if (v.positive_count > v.sample_count || !near(v.prevalence, ratio(v.positive_count, v.sample_count)) || !matrix(v.confusion_matrix) || !matrix(v.budget.confusion_matrix)) issue('Metric counts invalid');
  const m = v.confusion_matrix, b = v.budget.confusion_matrix;
  if (!near(v.threshold_precision, ratio(m.tp, m.tp + m.fp)) || !near(v.threshold_recall, ratio(m.tp, v.positive_count)) || !near(v.budget.precision, ratio(b.tp, b.tp + b.fp)) || !near(v.budget.recall, ratio(b.tp, v.positive_count)) || v.budget.selected_count !== b.tp + b.fp) issue('Undefined metric must remain null; inconsistent ratio');
  const status = v.sample_count === 0 ? 'empty_test' : v.positive_count === 0 || v.positive_count === v.sample_count ? 'single_class' : 'evaluated';
  if (v.status !== status || (status === 'evaluated' ? v.pr_auc === null || v.brier === null : v.pr_auc !== null) || (v.sample_count === 0 && v.brier !== null)) issue('Metric status invalid');
  if (v.calibration.reduce((n, bin) => n + bin.sample_count, 0) !== v.sample_count || v.calibration.some((bin) => bin.lower >= bin.upper || bin.sample_count === 0)) issue('Calibration counts invalid');
  const ece = v.sample_count ? v.calibration.reduce((n, bin) => n + bin.sample_count * Math.abs(bin.mean_probability - bin.observed_frequency), 0) / v.sample_count : null;
  if (!near(v.calibration_ece, ece)) issue('Calibration ECE invalid');
  if (v.uncertainty.valid_resamples > v.uncertainty.resamples || (v.uncertainty.status === 'estimated' && (v.uncertainty.pr_auc_95 === null || v.uncertainty.brier_95 === null))) issue('Uncertainty invalid');
});
const predictorMetrics = z.strictObject({ model: metric, baseline: metric });
const groupValues = { brier: nullableScore, confusion_matrix: confusion, mean_error: z.number().min(-1).max(1), mean_probability: nullableScore, positive_count: count, pr_auc: nullableScore, prevalence: nullableScore, sample_count: count };
const errorGroups = z.strictObject({ by_month: z.array(z.strictObject({ ...groupValues, month: z.number().int().min(1).max(12) })), by_municipality: z.array(z.strictObject({ ...groupValues, municipality_code: code })) });
const predictorErrors = z.strictObject({ model: errorGroups, baseline: errorGroups });
const sourceHashes = z.strictObject({ 'ibge-ms-2019': hash, 'ibge-ms-2023': hash, 'inpe-ref-2021': hash, 'inpe-ref-2022': hash, 'inpe-ref-2023': hash, 'inpe-ref-2025': hash });
const evaluationSchema = z.strictObject({ ...common, artifact_kind: z.literal('study_evaluation'), prediction_count: count,
  metadata: z.strictObject({ dataset_sha256: hash, dataset_version: text, dependency_versions: strings, feature_columns: z.array(text), fit_sample_count: count, horizon_hours: z.literal(72), model_sha256: hash, model_version: text, policy_version: text, python_version: text, quality: z.strictObject({ data_origin: z.literal('external'), field_validated: z.literal(false), historical_replay: z.literal(false), limitations: z.array(text).min(1), threshold_operational: z.literal(false) }), region_ids: z.array(code).min(1), report_version: text, seed: z.number().int(), source_hashes: sourceHashes, source_manifest_sha256: hash, target: z.literal('label_fire_detection_72h'), target_interval: z.literal('(as_of, as_of+72h]'), test_as_of_range: z.tuple([utc, utc]), validation_sample_count: count }),
  model: z.strictObject({ C: z.number().positive(), area_transform: z.literal('natural_log'), coefficients: z.array(z.number()), day_of_week_period: z.literal(7), day_of_year_period: z.literal(365.25), feature_names: z.array(text), fit_split: z.literal('train'), fit_years: z.tuple([z.literal(2021), z.literal(2022)]), intercept: z.number(), penalty: z.literal('l2'), scaler_mean: z.array(z.number()), scaler_scale: z.array(z.number().positive()), solver: z.literal('lbfgs'), version: text }),
  baseline: z.strictObject({ alpha: z.number().positive(), month_probabilities: z.record(z.string().regex(/^(?:[1-9]|1[0-2])$/), score), version: text }),
  validation: z.strictObject({ baseline_threshold: score, candidates: z.array(z.strictObject({ C: z.number().positive(), validation_brier: score })).min(1), criterion: text, model_threshold: score, policy_version: text, selection_split: z.literal('validation'), selection_year: z.literal(2023), threshold_criterion: text, validation_classes: z.array(z.union([z.literal(0), z.literal(1)])) }),
  metrics: z.strictObject({ temporal_test: predictorMetrics, spatial_test: predictorMetrics }), errors: z.strictObject({ temporal_test: predictorErrors, spatial_test: predictorErrors }),
  conclusion: z.strictObject({ temporal_improvement: z.boolean().nullable(), spatial_improvement: z.boolean().nullable(), g2_passed: z.boolean(), criterion: text, operational_validation: z.literal(false) }),
}).superRefine((v, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
  const improvement = (m: z.infer<typeof predictorMetrics>) => m.model.pr_auc === null || m.baseline.pr_auc === null || m.model.brier === null || m.baseline.brier === null ? null : m.model.pr_auc > m.baseline.pr_auc && m.model.brier < m.baseline.brier;
  const temporal = improvement(v.metrics.temporal_test), spatial = improvement(v.metrics.spatial_test);
  if (v.conclusion.temporal_improvement !== temporal || v.conclusion.spatial_improvement !== spatial || v.conclusion.g2_passed !== (temporal === true && spatial === true)) issue('Conclusion contradicts metrics');
  if (v.prediction_count !== v.metrics.temporal_test.model.sample_count + v.metrics.spatial_test.model.sample_count) issue('Prediction count mismatch');
  for (const split of ['temporal_test', 'spatial_test'] as const) {
    const pair = v.metrics[split];
    if (pair.model.sample_count !== pair.baseline.sample_count || pair.model.positive_count !== pair.baseline.positive_count) issue('Predictor population mismatch');
    for (const predictor of ['model', 'baseline'] as const) {
      if (pair[predictor].experimental_threshold !== v.validation[`${predictor}_threshold`]) issue('Threshold mismatch');
      for (const group of ['by_month', 'by_municipality'] as const) {
        const rows = v.errors[split][predictor][group];
        if (rows.reduce((n, row) => n + row.sample_count, 0) !== pair[predictor].sample_count || rows.reduce((n, row) => n + row.positive_count, 0) !== pair[predictor].positive_count) issue('Error table totals invalid');
        for (const row of rows) {
          const m = row.confusion_matrix;
          if (row.positive_count > row.sample_count || m.tp + m.fn !== row.positive_count || m.tp + m.fp + m.tn + m.fn !== row.sample_count || row.prevalence !== (row.sample_count ? row.positive_count / row.sample_count : null)) issue('Error table counts invalid');
        }
      }
    }
  }
  if (v.metadata.test_as_of_range.some((t) => new Date(t).getUTCFullYear() !== 2025) || Date.parse(v.metadata.test_as_of_range[0]) > Date.parse(v.metadata.test_as_of_range[1])) issue('Test timeline invalid');
  const length = v.model.feature_names.length;
  if ([v.model.coefficients, v.model.scaler_mean, v.model.scaler_scale].some((a) => a.length !== length) || Object.keys(v.baseline.month_probabilities).length !== 12) issue('Model dimensions invalid');
});

export type StudySnapshot = z.infer<typeof snapshotSchema>;
export type StudyEvaluation = z.infer<typeof evaluationSchema>;
export function parseStudySnapshot(input: unknown): StudySnapshot { return snapshotSchema.parse(input); }
export function parseStudyEvaluation(input: unknown): StudyEvaluation { return evaluationSchema.parse(input); }
