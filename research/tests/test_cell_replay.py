import numpy as np
import pandas as pd

from foresttwin_study.cells.replay import replay_days


def test_replay_ranks_positive_cells_by_model_and_calendar():
    day = np.array(['2025-08-20'] * 4 + ['2025-08-21'] * 2, dtype='datetime64[D]')
    cell = np.array([10, 11, 12, 13, 10, 11])
    y = np.array([0, 1, 0, 0, 0, 0])
    p_model = np.array([0.4, 0.3, 0.2, 0.1, 0.5, 0.5])
    p_calendar = np.array([0.1, 0.1, 0.4, 0.2, 0.5, 0.5])
    detections = pd.DataFrame(
        {
            'observed_at': pd.to_datetime(['2025-08-20T03:00Z', '2025-08-20T17:00Z', '2025-08-24T03:00Z']),
            'lon': [-51.7, -51.71, -51.72],
            'lat': [-20.7, -20.71, -20.72],
            'cell': [11, 11, -1],
        }
    )
    days = replay_days(day, cell, y, p_model, p_calendar, detections, eligible_cells=5, top_n=2)
    first = days[0]
    assert first['as_of'] == '2025-08-20T04:00:00Z'
    assert first['estimated'] == 4 and first['abstained'] == 1
    assert first['top'] == [[10, 0.4, 0], [11, 0.3, 1]]
    # Two calendar cells score higher than cell 11; tied cells share the best rank.
    assert first['positives'] == [{'cell': 11, 'p': 0.3, 'rank': 2, 'calendar_rank': 3}]
    # Only detections after the issue and within 72 h belong to the day; the 03:00Z one came before.
    assert [d[2] for d in first['detections']] == ['2025-08-20T17:00:00Z']
    assert days[1]['positives'] == [] and days[1]['top'][0][1] == 0.5
    # The 21 Aug issue covers (21 Aug 04:00Z, 24 Aug 04:00Z]: the 20 Aug detection came before it.
    assert [d[2] for d in days[1]['detections']] == ['2025-08-24T03:00:00Z']
