# Monitor Regional Windows and Coverage Implementation Plan

**Goal:** Publish an auditable 30-day INPE observation snapshot, expose 24h/7d/30d windows with honest coverage, and preserve history/cases when recent data is absent or stale.

**Architecture:** Keep `public/live/inpe.json` and its schema unchanged. The INPE worker will derive a separate recent-window artifact from its immutable SQLite versions and attempts; bounded backfill is a one-shot option and is never part of `--watch`. The frontend validates this artifact independently, falls back to the existing 24h snapshot, and shares one filtered selection across map, list, count, and CSV.

**Tech Stack:** Python 3.13, SQLite, pytest, TypeScript, React, Zod, Vitest, Playwright.

## Tasks

1. [x] Add Python tests for deduplication with multiple source references, first-obtained timestamps, partial coverage, and bounded backfill candidate selection. Implement the recent artifact publisher without changing the 24h contract.
2. [x] Add Zod and frontend selection helpers for 24h/7d/30d, coverage states, stale detection, and safe 24h fallback; test shared map/list/CSV selection.
3. [x] Update the Monitor UI with 7d default, an independent 24h count, freshness/coverage language, reload-only action copy, and a historical example action. Route the example into the existing 2025 workspace and identify it as historical.
4. [x] Update README with normal collector operation and the separate one-shot backfill command. Build a real recent artifact from the local SQLite database without modifying the legacy 24h snapshot.
5. [x] Run Python, frontend, lint, typecheck, build, and Playwright checks; inspect the final diff to ensure preexisting unrelated files remain untouched.

## Execution Record

- The local SQLite archive produced `462/4320` covered ten-minute batches and no regional detections. The generated 30-day JSON therefore reports partial coverage and stale collection; it does not claim zero fires in uncollected intervals.
- Verification: 171 Python tests; 156 frontend tests; 10 Playwright tests; scoped ESLint; TypeScript typecheck; production build all passed. Repository-wide `pnpm lint` still reports four existing `no-require-imports` errors in `render_preview.cjs` and `.tmp/render_preview.cjs`, which were preserved.
