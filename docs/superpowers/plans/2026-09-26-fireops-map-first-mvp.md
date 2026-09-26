# FireOps Map First MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a runnable, responsive ForestTwin FireOps map that demonstrates the operator journey with explicitly simulated data and a validated HTTP gateway boundary.

**Architecture:** A React 19/Vite frontend reads an `OperationalMap` exclusively through `FireOpsGateway`. Domain parsing, demo data, map rendering, operational controls, and the HTTP adapter have separate interfaces; `App` composes them. No backend or direct database access is part of this plan.

**Tech Stack:** TypeScript strict, React 19, Vite, MapLibre GL, Material UI, TanStack Query, Zod, pnpm, proj4, Vitest, Testing Library, MSW, Playwright.

**Spec:** `docs/superpowers/specs/2026-09-26-fireops-map-first-mvp-design.md`

## Global Constraints

- `PROJECT_MEMORY.md` is the canonical product authority; respect its section 22 invariants.
- Every local scenario record carries `data_origin=simulated`; show “Dados simulados — demonstração” persistently.
- Say “detecção orbital não confirmada”; never infer a confirmed fire, burn area, damage, or field incident from an orbital point.
- Keep `FireDetection`, `FireDanger`, and `DecisionPriority` separate in types and copy. Demo priority never persists an alert or triggers dispatch.
- Reject data that violates `observed_at <= available_at <= as_of`; preserve temporal and version fields where applicable.
- Metric distance is calculated with projected UTM for the demo. The UI never treats latitude/longitude degrees as meters.
- In HTTP mode call `GET /v1/operational-map` with `farm_id` and `period_hours`; never send `tenant_id`. Invalid responses and network errors do not fall back to the demo.
- The map remains the main surface on desktop and mobile; mobile detail appears as a bottom sheet.
- Use no client secret or private map credential. Source attribution and the satellite imagery date are visible.
- CI runs `pnpm test`, `pnpm lint`, `pnpm typecheck`, and `pnpm build` with a frozen lockfile.
- Do not claim scientific validation, field evidence, real integrations, or measured reduction in loss.

## Review Focus

1. A response with a future `available_at` should fail parsing, including one nested sensor reading; Task 1 tests this.
2. A malformed HTTP response must show a contract error without showing the demo; Task 4 and Task 5 test this.
3. A detection inside a plot has zero distance; a nearby point outside is measured from the polygon boundary in meters; Task 2 tests both.
4. A plot with missing or low quality inputs shows “dados insuficientes” rather than a fabricated priority; Task 3 tests this.
5. A narrow mobile viewport still shows the map and opens plot details in a bottom sheet; Task 5 tests this.

## File Structure and Task Dependencies

- `src/domain/operationalMap.ts`: Zod schema and inferred domain types, including temporal refinement.
- `src/domain/mapView.ts`: shared layer visibility and detection display types.
- `src/gateway/FireOpsGateway.ts`: interface and request type.
- `src/gateway/demoGateway.ts`, `src/demo/scenario.ts`: deterministic, explicit simulated data.
- `src/geo/distance.ts`: projected point-to-polygon distance for the one demo UTM zone.
- `src/features/map/OperationalMapCanvas.tsx`, `layers.ts`: MapLibre lifecycle and pure layer/data builders.
- `src/features/operations/OperationsHud.tsx`, `PlotContextPanel.tsx`: controls and selection context.
- `src/gateway/httpGateway.ts`, `src/gateway/useOperationalMap.ts`: validated HTTP loading and TanStack Query.
- `src/app/App.tsx`, `src/app/theme.ts`, `src/app/app.css`: composition, responsive layout, states.
- `tests/*`, `e2e/*`, `.github/workflows/ci.yml`: behavior gates.

Task 1 establishes the contracts. Tasks 2, 3, and 4 can run in parallel after Task 1 because they own disjoint files. Task 5 composes their interfaces. Task 6 documents and verifies the integrated result.

---

### Task 1: Runnable foundation, contract, and demo gateway

**Files:**
- Create: `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `vite.config.ts`, `eslint.config.js`, `index.html`, `src/main.tsx`, `src/vite-env.d.ts`
- Create: `src/domain/operationalMap.ts`, `src/domain/mapView.ts`, `src/gateway/FireOpsGateway.ts`, `src/gateway/demoGateway.ts`, `src/demo/scenario.ts`
- Test: `tests/domain/operationalMap.test.ts`, `tests/gateway/demoGateway.test.ts`

**Interfaces:**
- Produces: `parseOperationalMap(input: unknown): OperationalMap`, `type OperationalMap = z.infer<typeof operationalMapSchema>`.
- Produces: `type VisibleLayers = { plots: boolean; detections: boolean; sensors: boolean }` and `type DetectionMode = 'points' | 'heatmap'` from `src/domain/mapView.ts`.
- Produces: `type OperationalMapRequest = { farmId: string; periodHours: number }` and `interface FireOpsGateway { getOperationalMap(request: OperationalMapRequest): Promise<OperationalMap> }`.
- Produces: `createDemoGateway(): FireOpsGateway`; returns deterministic data for `farmId='demo-farm-01'`, with `as_of='2026-09-26T12:00:00Z'` and all `data_origin='simulated'`.

- [ ] **Step 1: Write failing contract tests.** Assert a valid scenario parses; `available_at > as_of` or `observed_at > available_at` in any nested observation throws; missing `data_origin`, invalid coordinates, and negative `distance_m` throw.
- [ ] **Step 2: Run `pnpm test -- tests/domain/operationalMap.test.ts` and confirm failure due to missing implementation.** Add the minimal Vite/Vitest scaffold and dependencies required to run this command before the red run.
- [ ] **Step 3: Implement `parseOperationalMap` and distinct detection, danger, priority, sensor, plot, and history schemas.** Include `srid: 4326`, geometry version/validity/area, origin and quality metadata; keep date comparisons in the schema refinement.
- [ ] **Step 4: Write failing demo gateway tests.** Assert fixed `as_of`, 6 fictional plots, 3 unconfirmed orbital detections, noncritical priorities and one insufficient-data plot; a different farm ID returns an empty but valid response.
- [ ] **Step 5: Implement `createDemoGateway()` and deterministic fixture.** Include low, moderate, high, and insufficient-data examples; never use current time to make the scenario appear live.
- [ ] **Step 6: Run `pnpm test -- tests/domain/operationalMap.test.ts tests/gateway/demoGateway.test.ts`, `pnpm typecheck`, and `pnpm build`; confirm success.**
- [ ] **Step 7: Commit** `feat: establish FireOps contract and demo gateway`.

### Task 2: Projected distance and map layers

**Files:**
- Create: `src/geo/distance.ts`, `src/features/map/layers.ts`, `src/features/map/OperationalMapCanvas.tsx`, `src/features/map/map.css`
- Test: `tests/geo/distance.test.ts`, `tests/features/map/layers.test.ts`, `tests/features/map/OperationalMapCanvas.test.tsx`

**Interfaces:**
- Consumes: `OperationalMap` from Task 1.
- Produces: `distancePointToPolygonMeters(point: [number, number], ring: [number, number][]): number` for the demo's EPSG:32723 zone.
- Produces: `OperationalMapCanvas({ data, selectedPlotId, visibleLayers, detectionMode, onSelectPlot }: MapCanvasProps)`; map click calls `onSelectPlot(id)`.

- [ ] **Step 1: Write failing geometry tests.** Generate WGS84 test coordinates from known EPSG:32723 points, then assert point inside polygon is `0`, a point 100 meters beyond one edge is within 1 meter of `100`, and demo `distance_m` values match projected calculations within rounding tolerance.
- [ ] **Step 2: Run `pnpm test -- tests/geo/distance.test.ts` and confirm failure.**
- [ ] **Step 3: Implement projected distance.** Use `proj4` to transform to EPSG:32723, point-in-polygon, and minimum segment distance in projected meters; restrict the function to the demo region.
- [ ] **Step 4: Write failing layer tests.** Assert plot colors derive from `FireDanger`, detections remain distinct from priority, a layer toggle hides only that layer, and heatmap mode uses the same detections as point mode.
- [ ] **Step 5: Implement pure GeoJSON/layer builders and `OperationalMapCanvas`.** Mount/dispose one MapLibre instance, update data and visibility without remounting, use attributed satellite raster, and show a basemap failure notice with an alternate map style.
- [ ] **Step 6: Test map lifecycle and selection with a MapLibre mock; verify sources and event cleanup.** Run the three Task 2 test files plus `pnpm typecheck`.
- [ ] **Step 7: Commit** `feat: render FireOps operational map`.

### Task 3: Operational HUD and plot context

**Files:**
- Create: `src/features/operations/OperationsHud.tsx`, `src/features/operations/PlotContextPanel.tsx`, `src/features/operations/operations.css`
- Test: `tests/features/operations/OperationsHud.test.tsx`, `tests/features/operations/PlotContextPanel.test.tsx`

**Interfaces:**
- Consumes: `OperationalMap`, `VisibleLayers`, and `DetectionMode` from Task 1; the latter two are type-only imports.
- Produces: `OperationsHud({ data, selectedPlotId, onSelectPlot, visibleLayers, onVisibleLayersChange, detectionMode, onDetectionModeChange }: OperationsHudProps)`.
- Produces: `PlotContextPanel({ data, plotId, onClose }: PlotContextPanelProps)`; renders nothing for `plotId=null`.

- [ ] **Step 1: Write failing HUD tests.** Search by name and identifier, click a priority item to call `onSelectPlot`, toggle each layer independently, and switch points/heatmap without altering detections.
- [ ] **Step 2: Run Task 3 HUD tests and confirm failure.**
- [ ] **Step 3: Implement compact HUD with accessible controls and explicit simulation banner.** Priority labels and `FireDanger` labels are visually and semantically separate.
- [ ] **Step 4: Write failing panel tests.** Assert “detecção orbital não confirmada”, source/time/quality/reason codes, human validation text, demo history, metric distance if available, and “dados insuficientes” for incomplete data; never render “incêndio confirmado”.
- [ ] **Step 5: Implement contextual panel and mobile sheet presentation.** Use Material UI Drawer anchored right on desktop and bottom on narrow screens; preserve the map behind it.
- [ ] **Step 6: Run both Task 3 test files and `pnpm typecheck`; confirm success.**
- [ ] **Step 7: Commit** `feat: add operational HUD and plot context`.

### Task 4: Validated HTTP adapter and query states

**Files:**
- Create: `src/gateway/httpGateway.ts`, `src/gateway/useOperationalMap.ts`
- Test: `tests/gateway/httpGateway.test.ts`, `tests/gateway/useOperationalMap.test.tsx`

**Interfaces:**
- Consumes: `FireOpsGateway`, `OperationalMapRequest`, `parseOperationalMap` from Task 1.
- Produces: `createHttpGateway(baseUrl: string, fetchImpl?: typeof fetch): FireOpsGateway`.
- Produces: `useOperationalMap(gateway: FireOpsGateway, request: OperationalMapRequest)` returning the TanStack Query result for `OperationalMap`.

- [ ] **Step 1: Write failing MSW tests.** Assert exact path/query (`farm_id`, `period_hours`), no `tenant_id`, valid parsing, HTTP error handling, malformed JSON, and invalid temporal contract rejection.
- [ ] **Step 2: Run `pnpm test -- tests/gateway/httpGateway.test.ts` and confirm failure.**
- [ ] **Step 3: Implement `createHttpGateway`.** Preserve the real failure; no demo fallback. Provide a safe, operator-readable error category for network, status, and contract failures.
- [ ] **Step 4: Write failing query tests.** Assert loading, data, error, retry and query key changes when farm or period changes.
- [ ] **Step 5: Implement `useOperationalMap` with TanStack Query and run Task 4 tests plus `pnpm typecheck`.**
- [ ] **Step 6: Commit** `feat: add validated FireOps HTTP gateway`.

### Task 5: Compose the responsive operator journey

**Files:**
- Create: `src/app/App.tsx`, `src/app/theme.ts`, `src/app/app.css`, `playwright.config.ts`, `e2e/operational-map.spec.ts`
- Modify: `src/main.tsx`, `package.json`
- Test: `tests/app/App.test.tsx`

**Interfaces:**
- Consumes: all Task 1–4 interfaces.
- Produces: default `App` component. `VITE_FIREOPS_API_URL` selects HTTP mode; absent URL selects explicit demo mode. App owns `selectedPlotId`, layer visibility, mode, farm and period state.

- [ ] **Step 1: Write failing app tests.** Assert default demo banner; selection from HUD opens panel; loading/empty/API contract errors have distinct states; configured HTTP failure never displays demo data.
- [ ] **Step 2: Run `pnpm test -- tests/app/App.test.tsx` and confirm failure.**
- [ ] **Step 3: Compose theme, Query provider, gateway and components.** Keep map dominant, with responsive HUD and bottom sheet. Show satellite attribution/date and mode/`as_of` information.
- [ ] **Step 4: Add failing Playwright checks for desktop and narrow mobile viewports.** Stub external tiles; assert map container, search, layer switch, plot selection, panel content and visible map behind mobile sheet.
- [ ] **Step 5: Implement any integration fixes, then run `pnpm test`, `pnpm typecheck`, and `pnpm exec playwright test`; confirm success.**
- [ ] **Step 6: Commit** `feat: complete FireOps map-first operator journey`.

### Task 6: Project documentation, CI, and final gates

**Files:**
- Create: `README.md`, `ARCHITECTURE.md`, `SECURITY.md`, `docs/domain/DOMAIN_MODEL.md`, `docs/adr/0001-map-first-demo-architecture.md`, `.github/workflows/ci.yml`, `.env.example`
- Modify: `package.json` only if the gate scripts are missing
- Test: verification commands and workflow inspection

**Interfaces:**
- Consumes: the completed application and contracts. No runtime interface is produced.

- [ ] **Step 1: Document local setup, demo provenance, HTTP configuration, absent capabilities and exact checks.** Architecture and domain docs must match the implemented interfaces and distinguish observation, danger, priority, action and outcome.
- [ ] **Step 2: Document security boundaries and ADR.** State that authentication, RLS and ingestion belong to later backend work; the frontend neither supplies trusted tenant identity nor stores secrets.
- [ ] **Step 3: Add CI with frozen pnpm lockfile and the four required gates.** Add `.env.example` containing public URL only.
- [ ] **Step 4: Run `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, and `pnpm exec playwright test`; record command outputs.**
- [ ] **Step 5: Inspect the rendered desktop and mobile UI and fix any actual layout or wording defects through the task review loop.**
- [ ] **Step 6: Commit** `docs: document FireOps MVP and add CI gates`.

## Completion Gate

After task reviews, run a whole-branch review against this plan and the spec. Confirm a clean working tree, report the exact test commands and results, and list any material limitations (simulated data, no backend or field validation, third-party satellite tiles). Do not label the MVP production-ready.
