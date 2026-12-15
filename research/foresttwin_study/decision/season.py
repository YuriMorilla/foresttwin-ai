"""Annual chance of an orbital detection per cell, from the daily 72 h issues.

Each daily issue gives p_d = P(at least one detection in the cell in the next 72 h).
Consecutive windows overlap by two days, so one detection is counted by about three
windows. Treating the windows as independent and taking the cube root of each
window's "no detection" probability approximates the chance of at least one
detection over the year:

    P_year = 1 - prod_d (1 - p_d) ** (1 / 3)

This is an approximation (stated in the interface); it is a chance of orbital
detection, not of a confirmed fire or of damage. Cells without any issue have an
unknown chance (NaN), never zero.
"""

from __future__ import annotations

import numpy as np

WINDOW_DAYS = 3


def annual_chance(cell: np.ndarray, day: np.ndarray, p: np.ndarray, n_cells: int) -> tuple[np.ndarray, np.ndarray]:
    """Per-cell annual chance and number of issues behind it (rows with NaN p are skipped)."""
    cell = np.asarray(cell, dtype=np.int64)
    p = np.asarray(p, dtype=float)
    ok = np.isfinite(p)
    log_none = np.zeros(n_cells)
    np.add.at(log_none, cell[ok], np.log1p(-np.clip(p[ok], 0.0, 1.0 - 1e-12)) / WINDOW_DAYS)
    days = np.bincount(cell[ok], minlength=n_cells)
    chance = 1.0 - np.exp(log_none)
    chance[days == 0] = np.nan
    return chance, days


def observed_any(cell: np.ndarray, y: np.ndarray, n_cells: int) -> np.ndarray:
    """1 if the cell had at least one positive 72 h label in the period, else 0 (no rows: -1)."""
    cell = np.asarray(cell, dtype=np.int64)
    hits = np.bincount(cell, weights=np.asarray(y, dtype=float), minlength=n_cells)
    rows = np.bincount(cell, minlength=n_cells)
    out = (hits > 0).astype(int)
    out[rows == 0] = -1
    return out
