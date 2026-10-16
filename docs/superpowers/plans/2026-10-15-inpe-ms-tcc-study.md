# INPE MS TCC Study Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a reproducible INPE/IBGE research pipeline, an evaluated 72-hour orbital-detection baseline study, and a separate real-data map for Três Lagoas and neighboring municipalities.

**Architecture:** A Python 3.13 research package downloads immutable public source archives, validates and georeferences observations, builds leakage-controlled municipality-day samples, evaluates two predictors, and exports versioned static JSON. IBGE 2019 supplies model geography available before 2021; IBGE 2023 supplies map geography for 2025. The existing React app loads separate Zod-validated JSON and presents a regional study view; the demo and `FireOpsGateway` stay unchanged.

**Tech Stack:** Python 3.13, uv lockfile, pandas, GeoPandas, Shapely, PyProj, scikit-learn, pytest; React 19, TypeScript strict, Vite, MapLibre GL, Zod, Vitest, Testing Library, Playwright, pnpm.

**Spec:** `docs/superpowers/specs/2026-10-15-inpe-ms-tcc-study-design.md`

## Global Constraints

- Read `AGENTS.md` and `PROJECT_MEMORY.md`; section 22 invariants govern every task.
- Sources are INPE annual reference-satellite archives for 2021–2025 and IBGE `ms_municipios.zip` (2019) and `MS_Municipios_2023.zip`; keep original archives and SHA-256 manifests outside Git.
- `data_pas` is observation time, not publication time; use retrieval time as conservative `available_at` for web observations. Do not claim real-time historical replay.
- Only calendar and IBGE 2019 geometry attributes published before 2021 enter model features; detections from annual archives are labels, never unverified historical features.
- Train on 2021–2022, validate on 2023, omit 2024 from fitting, test on 2025. Hold out the union of Três Lagoas and MS neighbors touching it in either IBGE geometry version from all fitting and tuning.
- The target is at least one INPE reference-satellite orbital detection in `(t, t+72h]` for a municipality; it is not a confirmed fire.
- Never calculate metric area or distance from WGS84 degrees. Use a projected CRS for geometry operations that require metric units.
- The web view is read-only and separate from fictional farm/plot data. No browser database connection, secret, field validation claim, FireDanger, or operational priority.
- Every prediction artifact carries `as_of`, horizon, source/model version and hashes, quality, threshold/policy, and reason codes; no untrusted pickle loading.
- Structural changes require an ADR, impact and rollback, updated canonical memory and docs, and verification evidence.
- The current host has Python 3.14 but no `uv`; bootstrap `uv` from its official installation instructions before Task 1, then let its `requires-python` constraint obtain Python 3.13. CI must use the committed `research/uv.lock`.

## Review Focus

1. An INPE ZIP with extra/missing columns or Latin-1 text must either parse with recorded encoding or fail with a schema audit; Task 1 tests it.
2. A repeated download of identical bytes must reuse the same raw object and not duplicate detections; Task 1 tests it.
3. A focus on a municipal boundary or with a source/geometry municipality disagreement must get one deterministic assignment and an audit entry; Task 2 tests it.
4. A 72-hour label at a partition's final days must not silently use an absent next-year file; Task 3 tests exclusion.
5. An empty or single-class regional test must report insufficient evidence, not a fabricated PR-AUC or success claim; Task 4 tests it.

## File Structure and Dependencies

- `research/pyproject.toml`, `research/uv.lock`: locked Python environment and `foresttwin-study` CLI.
- `research/foresttwin_study/contracts.py`: typed source, detection, municipality, sample, and report records shared by research modules.
- `research/foresttwin_study/sources.py`: fixed official source catalog, bounded ZIP download, immutable content-addressed raw store, manifest.
- `research/foresttwin_study/observations.py`: INPE CSV decoding, schema validation, UTC normalization, deduplication and audit.
- `research/foresttwin_study/geography.py`: IBGE 2019/2023 geometry validation, CRS conversion, region adjacency and versioned spatial assignment.
- `research/foresttwin_study/dataset.py`: municipality-day target, static features, and year/region split manifest.
- `research/foresttwin_study/evaluation.py`: baseline, logistic model, validation-only settings, test metrics and error analysis.
- `research/foresttwin_study/export.py`, `cli.py`: versioned web snapshot, report and one-command orchestration.
- `src/study/studySchema.ts`, `loadStudy.ts`: separate browser contract and loading errors.
- `src/features/study/StudyWorkspace.tsx`, `StudyMap.tsx`, `study.css`: map-first regional study and method/results context.
- `src/app/App.tsx`: explicit mode entry and composition without changing demo gateway behavior.
- `public/study/ms-2025.json`, `public/study/evaluation-2025.json`: generated, source-backed small artifacts.
- `docs/adr/0002-inpe-ms-research-slice.md`, `PROJECT_MEMORY.md`, `ARCHITECTURE.md`, `SECURITY.md`, `docs/domain/DOMAIN_MODEL.md`, `README.md`: claims, architecture, reproducibility, and rollback.

Tasks 1–4 are sequential on research interfaces. Task 5 exports their results. Task 6 owns the web view and may begin its contract tests after Task 5 fixes the JSON schema. Task 7 integrates documentation and final verification.

---

### Task 1: Immutable official-source ingestion and INPE parser

**Files:** Create `research/pyproject.toml`, `research/uv.lock`, `research/foresttwin_study/{__init__,contracts,sources,observations}.py`; Test `research/tests/test_sources.py`, `research/tests/test_observations.py`; Modify `.gitignore`.

**Interfaces:** Produce `SourceSpec(key: str, url: str, max_bytes: int)`, `RawAsset(key: str, sha256: str, path: Path, retrieved_at: datetime, source_url: str, http_metadata: dict[str,str])`, `Detection(id: str, observed_at: datetime, latitude: float, longitude: float, source_municipality: str, source_year: int, asset_sha256: str)`, and `ParseAudit` in `contracts.py`. Produce `fetch_source(spec: SourceSpec, raw_root: Path, *, opener: Callable | None = None, now: datetime | None = None) -> RawAsset` and `parse_inpe_archive(asset: RawAsset) -> tuple[list[Detection], ParseAudit]`.

- [ ] **Step 1: Bootstrap the test environment, then write failing tests.** Create the minimal `research/pyproject.toml` with Python `>=3.13,<3.14`, pytest and build metadata; install `uv` by its official Windows method if absent and lock the environment. Write `test_rejects_non_official_url_and_oversize_zip`, `test_same_hash_reuses_raw_asset`, `test_records_changed_hash_as_new_version`, `test_parses_2025_header_and_latin1`, `test_rejects_missing_column_and_invalid_coordinate`, `test_deduplicates_foco_id_with_audit`. Use tiny in-memory ZIP fixtures; assert SHA-256, one stable ID, UTC timestamp, zero invalid rows silently accepted.
- [ ] **Step 2: Run** `uv run --project research pytest research/tests/test_sources.py research/tests/test_observations.py -q`; expect missing modules/functions.
- [ ] **Step 3: Implement** the typed records and functions above. Restrict hosts to `dataserver-coids.inpe.br` and `geoftp.ibge.gov.br`, cap response size, validate ZIP members before parsing, and store bytes under `research/data/raw/<sha256>/original.zip` with append-only manifest. Ignore `research/data/raw/` in Git.
- [ ] **Step 4: Re-run** the Task 1 tests; expect PASS. Inspect the actual 2021–2025 headers and encodings, then make parser failures explicit if an archive differs.
- [ ] **Step 5: Commit** `feat: ingest versioned INPE and IBGE source archives`.

### Task 2: Municipal geometry and observation assignment

**Files:** Create `research/foresttwin_study/geography.py`; Test `research/tests/test_geography.py`.

**Interfaces:** Consume Task 1 `Detection` and `RawAsset`. Produce `load_ms_municipalities(asset: RawAsset, geometry_version: Literal['2019','2023']) -> GeoDataFrame`, `study_region_ids(geometry_2019: GeoDataFrame, geometry_2023: GeoDataFrame, tres_lagoas_code: str) -> set[str]`, and `assign_detections(detections: Sequence[Detection], municipalities: GeoDataFrame) -> tuple[DataFrame, SpatialAudit]`. Preserve IBGE codes, source geometry version and area in EPSG:6933; export WGS84 separately.

- [ ] **Step 1: Write failing tests.** `test_rejects_missing_crs_and_invalid_polygon`, `test_area_uses_projected_meters`, `test_region_unions_neighbors_across_versions`, `test_boundary_point_has_one_stable_ibge_code`, `test_source_municipality_disagreement_is_audited`, `test_cross_version_assignment_difference_is_audited`. Assert no assignment uses text names as the primary key.
- [ ] **Step 2: Run** `uv run --project research pytest research/tests/test_geography.py -q`; expect FAIL.
- [ ] **Step 3: Implement** the three interfaces. Discover Três Lagoas' IBGE code from the downloaded malha once, then record the code and sorted union of region codes/names in the manifest. Validate `CD_MUN`, geometry, CRS, polygon membership and duplicate geocodes in both versions; spatial joins use deterministic smallest geocode on a shared boundary. Use 2019 assignments for research labels and 2023 assignments for 2025 map observations.
- [ ] **Step 4: Re-run** Task 2 tests and inspect MS count, region list, unmatched and disagreement counts on actual files; expect PASS and a recorded audit.
- [ ] **Step 5: Commit** `feat: assign INPE observations to IBGE municipalities`.

### Task 3: Leakage-controlled municipality-day dataset

**Files:** Create `research/foresttwin_study/dataset.py`; Test `research/tests/test_dataset.py`.

**Interfaces:** Consume Task 2 assignments and 2019 municipalities. Produce `build_panel(assignments_2019: DataFrame, municipalities_2019: GeoDataFrame, years: Sequence[int], region_ids: set[str]) -> DataFrame` with `municipality_code`, `as_of`, `label_fire_detection_72h`, calendar features, projected area, centroid, and `split`; `validate_partitions(panel: DataFrame, region_ids: set[str]) -> None`.

- [ ] **Step 1: Write failing tests.** `test_label_uses_open_start_closed_72h_end`, `test_excludes_final_72h_without_label_coverage`, `test_region_never_enters_train_or_validation`, `test_2024_never_fits_and_2025_only_tests`, `test_features_have_no_detection_or_future_columns`. Assert one row per municipality-day and UTC day boundary.
- [ ] **Step 2: Run** `uv run --project research pytest research/tests/test_dataset.py -q`; expect FAIL.
- [ ] **Step 3: Implement** panel and validation interfaces. Make train=2021–2022, validation=2023, temporal_test=2025 outside region, spatial_test=2025 inside region; exclude final days of each year whose 72-hour label window crosses its archive boundary, so 2024 never affects fitting or validation. Use static IBGE 2019 geometry released in 2020 and calendar values known at `as_of`.
- [ ] **Step 4: Re-run** Task 3 tests; expect PASS. Inspect class counts for each split; if a split has one class, pass the condition to Task 4 as an explicit limitation.
- [ ] **Step 5: Commit** `feat: build leakage-audited municipal detection panel`.

### Task 4: Reproducible baseline, model and evaluation

**Files:** Create `research/foresttwin_study/evaluation.py`; Test `research/tests/test_evaluation.py`.

**Interfaces:** Consume Task 3 panel. Produce `evaluate(panel: DataFrame, source_hashes: Mapping[str,str], seed: int = 42) -> EvaluationReport` and `serialize_model_coefficients(report: EvaluationReport) -> dict[str,object]` without pickle. Baseline is Laplace-smoothed month prevalence from train; model is regularized logistic regression on calendar, centroid and projected area. Select regularization using 2023 validation only; freeze all choices before 2025 scoring. Report PR-AUC, Brier, calibration, 5-highest-municipalities-per-day budget, confusion matrix, prevalence, sample count, and bootstrap interval when estimable.

- [ ] **Step 1: Write failing tests.** `test_baseline_uses_train_only`, `test_validation_selects_setting_without_test_labels`, `test_temporal_and_spatial_metrics_are_separate`, `test_single_class_reports_unavailable_metric`, `test_top_five_budget_is_stable`, `test_report_has_versions_quality_reason_codes`. Use synthetic panel with a deliberately flipped test label to prove fitted outputs and threshold do not change.
- [ ] **Step 2: Run** `uv run --project research pytest research/tests/test_evaluation.py -q`; expect FAIL.
- [ ] **Step 3: Implement** `evaluate` and JSON-safe coefficient export with deterministic seeds. Keep all observations, model outputs and policies as separate concepts. Do not claim improvement if an observed metric is worse or unavailable.
- [ ] **Step 4: Re-run** Task 4 tests; expect PASS. Evaluate actual panel and review class balance, all metrics and error tables before writing any narrative claim.
- [ ] **Step 5: Commit** `feat: evaluate INPE 72-hour orbital detection study`.

### Task 5: Versioned web artifacts and one-command build

**Files:** Create `research/foresttwin_study/{export,cli}.py`, `research/tests/test_export.py`, `public/study/ms-2025.json`, `public/study/evaluation-2025.json`; Modify `package.json` only if an explicit convenience script is needed.

**Interfaces:** Produce `export_study_snapshot(detections: Sequence[Detection], municipalities_2023: GeoDataFrame, region_ids: set[str], assets: Sequence[RawAsset], output: Path) -> None`, `export_evaluation(report: EvaluationReport, output: Path) -> None`, and CLI `python -m foresttwin_study build --repo-root <path>`.

- [ ] **Step 1: Write failing tests.** `test_snapshot_has_real_sources_no_farm_or_plot`, `test_observed_available_ingested_as_of_order`, `test_export_is_deterministic_for_same_inputs`, `test_source_change_creates_new_manifest_version`, `test_missing_download_or_bad_schema_stops_build`. Assert the web snapshot includes only 2025 regional INPE points, IBGE municipalities, explicit `external` provenance, retrieval time, hashes, pixel-center caveat and count audits.
- [ ] **Step 2: Run** `uv run --project research pytest research/tests/test_export.py -q`; expect FAIL.
- [ ] **Step 3: Implement** exports and CLI. Build into temporary output and replace only after all validation succeeds; preserve old raw hashes and report versions. Run `uv run --project research python -m foresttwin_study build --repo-root .` against official archives and commit only reduced JSON plus manifest metadata.
- [ ] **Step 4: Re-run** Task 5 tests, execute build twice, compare artifact hashes and audit counts; expect PASS and identical content when inputs/retrieval manifest are unchanged.
- [ ] **Step 5: Commit** `feat: publish reproducible MS research artifacts`.

### Task 6: Separate map-first regional study view

**Files:** Create `src/study/{studySchema,loadStudy}.ts`, `src/features/study/{StudyWorkspace,StudyMap}.tsx`, `src/features/study/study.css`; Modify `src/app/App.tsx`; Test `tests/study/studySchema.test.ts`, `tests/study/loadStudy.test.ts`, `tests/features/study/StudyWorkspace.test.tsx`, `e2e/study-ms.spec.ts`.

**Interfaces:** Produce `parseStudySnapshot(input: unknown): StudySnapshot`, `parseStudyEvaluation(input: unknown): StudyEvaluation`, `loadStudy(fetchImpl: typeof fetch = fetch): Promise<{ snapshot: StudySnapshot; evaluation: StudyEvaluation }>`, and `<StudyWorkspace />`. The app has an explicit `Estudo MS` mode selector; demo mode keeps its existing query/gateway state and copy.

- [ ] **Step 1: Write failing contract and loading tests.** Reject `available_at > as_of`, invalid WGS84, wrong source IDs, missing hashes, observation with `kind` other than `orbital_unconfirmed`, malformed metrics and HTTP failure; no fallback to demo.
- [ ] **Step 2: Run** `pnpm test -- tests/study/studySchema.test.ts tests/study/loadStudy.test.ts`; expect FAIL. Implement Zod schemas and `loadStudy`, then repeat; expect PASS.
- [ ] **Step 3: Write failing UI and Playwright tests.** Opening Estudo MS shows real-data attribution, year 2025, municipal polygons, INPE points and pixel caveat; selection shows source/UTC time; period filter changes counts; mobile keeps map visible; returning to demo shows simulated label; loading error does not show fictional data as real.
- [ ] **Step 4: Run** the focused UI tests; expect FAIL. Implement `StudyMap` and `StudyWorkspace` with MapLibre, separate from plot layers, and add the mode selector in `App` without a new route. Use the existing responsive map/HUD patterns.
- [ ] **Step 5: Re-run** focused Vitest and `pnpm exec playwright test e2e/study-ms.spec.ts`; expect PASS. Verify actual generated JSON renders rather than a fixture.
- [ ] **Step 6: Commit** `feat: show real INPE observations in MS study map`.

### Task 7: ADR, canonical memory and final verification

**Files:** Create `docs/adr/0002-inpe-ms-research-slice.md`, `docs/research/INPE_MS_STUDY.md`; Modify `PROJECT_MEMORY.md`, `ARCHITECTURE.md`, `SECURITY.md`, `docs/domain/DOMAIN_MODEL.md`, `README.md`, `.github/workflows/ci.yml`.

**Interfaces:** Document source URLs, hashes and retrieval time, exact study region, data dictionary, target, partitions, model/baseline, metrics, observed limitations, security controls, impact, alternatives, migration and rollback. Update canonical memory to distinguish the implemented research slice from planned operational API and field validation.

- [ ] **Step 1: Check the current documentation against the new artifact manifest.** Record the missing source citations, actual source hashes, model result, and commands; verify the hashes with `Get-FileHash` or `sha256sum` against the generated manifest before writing claims.
- [ ] **Step 2: Write ADR and docs.** State any actual model result only from generated metrics; explain 2024 exclusion, unknown per-row historical availability, pixel uncertainty, municipal rather than talhão unit, no field ground truth and no operational threshold validation. Record the CI gate for Python and frontend.
- [ ] **Step 3: Run** `uv run --project research pytest research/tests -q`, the one-command build, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm exec playwright test`; expect all PASS. Check `git diff --check` and clean worktree after commit.
- [ ] **Step 4: Request fresh whole-branch code review**, fix concrete findings and rerun only affected gates plus final full verification.
- [ ] **Step 5: Commit** `docs: document INPE MS research slice and verification`.
