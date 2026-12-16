"""Where the collectors publish snapshots, relative to the repository root.

Snapshots that change on every collection live in ``public/runtime/``, which is
ignored by Git (ADR0008): the history keeps only code, reproducible artifacts and
the historical weather contexts, while the raw evidence stays in ``research/data``.
Frozen copies used by tests live in ``tests/fixtures/runtime/``.
"""

from pathlib import Path

RUNTIME_DIR = Path('public/runtime')
LIVE_INPE = RUNTIME_DIR / 'inpe.json'
LIVE_INPE_RECENT = RUNTIME_DIR / 'inpe-30d.json'
LIVE_WEATHER = RUNTIME_DIR / 'weather.json'
FORECAST_LIVE = RUNTIME_DIR / 'forecast-live.json'
DETECTION_WEATHER_LIVE = RUNTIME_DIR / 'detection-weather.json'
# Versioned: weather context of the 85 historical 2025 detections (changes rarely).
DETECTION_WEATHER_HISTORICAL = Path('public/weather/detections.json')
