"""What the cell model would have said the night before, next to what the satellites saw.

For each day of the test year: the issue at local midnight (04:00 UTC) ranked
the cells it could estimate; the replay keeps the top cells, the rank of every
cell that did get a reference detection in the next 72 h (by the exported model
and by the calendar baseline, for comparison), and the detections themselves.
It is a retrospective reading of test rows, never used to fit or choose anything.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .features import HORIZON

ISSUE_UTC_HOUR = 4
TOP_N = 15


def _rank(scores: np.ndarray, value: float) -> int:
    """1 + cells with a strictly higher score (ties share the best rank)."""
    return int((scores > value).sum()) + 1


def replay_days(
    day: np.ndarray,
    cell: np.ndarray,
    y: np.ndarray,
    p_model: np.ndarray,
    p_calendar: np.ndarray,
    detections: pd.DataFrame,
    eligible_cells: int,
    top_n: int = TOP_N,
) -> list[dict]:
    """One entry per issue day with complete rows; `detections` has observed_at (UTC), lon, lat, cell."""
    days = []
    for d in np.unique(day):
        m = day == d
        pm, pc, c, yy = p_model[m], p_calendar[m], cell[m], y[m]
        order = np.argsort(-pm, kind='stable')[:top_n]
        as_of = pd.Timestamp(d).tz_localize('UTC') + pd.Timedelta(hours=ISSUE_UTC_HOUR)
        window = detections[(detections.observed_at > as_of) & (detections.observed_at <= as_of + HORIZON)]
        days.append(
            {
                'date': str(d),
                'as_of': as_of.isoformat().replace('+00:00', 'Z'),
                'estimated': int(m.sum()),
                'abstained': int(eligible_cells - m.sum()),
                'top': [[int(c[i]), float(f'{pm[i]:.3g}'), int(yy[i])] for i in order],
                'positives': [
                    {
                        'cell': int(c[i]),
                        'p': float(f'{pm[i]:.3g}'),
                        'rank': _rank(pm, pm[i]),
                        'calendar_rank': _rank(pc, pc[i]),
                    }
                    for i in np.flatnonzero(yy == 1)
                ],
                'detections': [
                    [
                        round(float(r.lon), 5),
                        round(float(r.lat), 5),
                        r.observed_at.isoformat().replace('+00:00', 'Z'),
                        int(r.cell),
                    ]
                    for r in window.itertuples()
                ],
            }
        )
    return days
