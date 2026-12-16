"""Run the collectors at fixed local times and record how each run went.

Collection is local (no GitHub Action): either keep ``pnpm collect:schedule``
running, or register ``python -m foresttwin_study.schedule run <job>`` in the
Windows Task Scheduler (``scripts/register-collection-tasks.ps1``). Every run
writes ``public/runtime/collection-status.json`` so the interface can say how old
each snapshot is and whether the last attempt failed. A failed run never
touches the snapshots: the collectors only replace a file once it is complete.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from .export import atomic_json
from .runtime_paths import RUNTIME_DIR

LOCAL = ZoneInfo('America/Campo_Grande')
STATUS = RUNTIME_DIR / 'collection-status.json'
SCHEMA = 'foresttwin.collection-status.v1'


@dataclass(frozen=True)
class Job:
    label: str
    module: str
    args: tuple[str, ...]
    timeout_s: int
    # Fixed local times: every `every` minutes at `offset`, or daily at `daily` (HH, MM).
    every: int | None = None
    offset: int = 0
    daily: tuple[int, int] | None = None

    def describe(self) -> str:
        if self.daily:
            return f'todo dia às {self.daily[0]:02d}:{self.daily[1]:02d} (horário de Campo Grande)'
        return f'a cada {self.every} min, no minuto {self.offset} de cada bloco'

    def slot(self, now: datetime) -> datetime:
        """The latest scheduled local time at or before `now`."""
        local = now.astimezone(LOCAL).replace(second=0, microsecond=0)
        if self.daily:
            today = local.replace(hour=self.daily[0], minute=self.daily[1])
            return today if today <= local else today - timedelta(days=1)
        assert self.every
        minutes = local.hour * 60 + local.minute - self.offset
        back = minutes % self.every
        return local - timedelta(minutes=back)


JOBS: dict[str, Job] = {
    'inpe': Job('Focos INPE (24 h e 30 dias)', 'foresttwin_study.live', (), 15 * 60, every=10, offset=0),
    'forecast': Job(
        'Meteorologia GFS e previsão 72 h', 'foresttwin_study.forecast_live', (), 20 * 60, every=10, offset=3
    ),
    'point_weather': Job(
        'Contexto meteorológico das detecções', 'foresttwin_study.point_weather', (), 15 * 60, every=10, offset=6
    ),
    'cells': Job('Risco por célula de plantio', 'foresttwin_study.cells.live', (), 60 * 60, daily=(0, 20)),
    # FIRMS NRT arrives about three hours after each overpass; the layer is map-only (ADR0015).
    'viirs': Job('Focos VIIRS 375 m (NASA FIRMS)', 'foresttwin_study.firms_recent', (), 10 * 60, every=30, offset=9),
    # INPE refreshes the daily and current monthly files during the night (ADR0014).
    'year': Job(
        'Detecções do ano corrente (INPE mensal e diário)', 'foresttwin_study.map_years', (), 60 * 60, daily=(6, 40)
    ),
    # Weather (ERA5/GFS) and MapBiomas context of the current year's detections (ADR0017).
    'year_context': Job(
        'Clima e silvicultura das detecções do ano corrente',
        'foresttwin_study.year_context',
        (),
        30 * 60,
        daily=(7, 10),
    ),
}

# ``collect:now`` runs every collector once, in dependency order: recent INPE
# batches and the forecast first (the Previsão screen), the slow daily jobs last.
NOW_ORDER: tuple[str, ...] = ('inpe', 'forecast', 'point_weather', 'viirs', 'year', 'year_context', 'cells')
assert sorted(NOW_ORDER) == sorted(JOBS)

_URL_QUERY = re.compile(r'(https?://[^\s?#]+)\?[^\s]*')
_SECRETISH = re.compile(r'(?i)(key|token|secret|password)=([^\s&]+)')


def clean_message(text: str, limit: int = 300) -> str:
    """Last non-empty line of a collector's output, without query strings or anything key-like."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return ''
    line = _SECRETISH.sub(r'\1=…', _URL_QUERY.sub(r'\1?…', lines[-1]))
    return line[:limit]


def read_status(root: Path) -> dict:
    path = root / STATUS
    try:
        document = json.loads(path.read_text(encoding='utf8'))
        if document.get('schema_version') == SCHEMA and isinstance(document.get('jobs'), dict):
            return document
    except (OSError, ValueError):
        pass
    return {'schema_version': SCHEMA, 'jobs': {}}


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat().replace('+00:00', 'Z')


def record(root: Path, name: str, **fields) -> dict:
    """Merge one job's fields into the status document and publish it atomically."""
    document = read_status(root)
    job = JOBS[name]
    entry = document['jobs'].get(name, {})
    entry.update({'label': job.label, 'schedule': job.describe(), **fields})
    document['jobs'][name] = entry
    document['updated_at'] = _iso(datetime.now(UTC))
    atomic_json(document, root / STATUS)
    return entry


Runner = Callable[..., subprocess.CompletedProcess]


def run_job(
    root: Path, name: str, runner: Runner = subprocess.run, clock: Callable[[], datetime] | None = None
) -> dict:
    clock = clock or (lambda: datetime.now(UTC))
    job = JOBS[name]
    started = clock()
    record(root, name, last_attempt_at=_iso(started), running=True)
    command = [sys.executable, '-m', job.module, '--repo-root', str(root), *job.args]
    try:
        result = runner(command, cwd=root / 'research', capture_output=True, text=True, timeout=job.timeout_s)
        ok = result.returncode == 0
        outcome = {
            'status': 'ok' if ok else 'failed',
            'exit_code': result.returncode,
            'message': '' if ok else clean_message(result.stderr or result.stdout),
        }
    except subprocess.TimeoutExpired:
        ok, outcome = (
            False,
            {'status': 'timeout', 'exit_code': None, 'message': f'Passou de {job.timeout_s // 60} min.'},
        )
    except OSError as error:
        ok, outcome = False, {'status': 'failed', 'exit_code': None, 'message': clean_message(str(error))}
    finished = clock()
    fields = {**outcome, 'running': False, 'duration_s': round((finished - started).total_seconds(), 1)}
    fields['last_success_at' if ok else 'last_failure_at'] = _iso(finished)
    return record(root, name, **fields)


def run_all(
    root: Path,
    names: list[str] | None = None,
    runner: Runner = subprocess.run,
    clock: Callable[[], datetime] | None = None,
    report: Callable[[dict], None] | None = None,
) -> list[dict]:
    """Run the chosen collectors once each (all by default); one failure never stops the rest."""
    chosen = set(names or NOW_ORDER)
    entries = []
    for name in NOW_ORDER:
        if name in chosen:
            entry = run_job(root, name, runner=runner, clock=clock)
            entries.append(entry)
            if report:
                report(entry)
    return entries


_SUMMARY_STATUS = {'ok': 'ok', 'failed': 'falhou', 'timeout': 'expirou'}


def summary_line(entry: dict) -> str:
    status = _SUMMARY_STATUS.get(entry.get('status', ''), entry.get('status', '?'))
    line = f'{status:<7} {entry["label"]} · {round(entry.get("duration_s") or 0)} s'
    return line + (f' · {entry["message"]}' if entry.get('message') else '')


def summary(entries: list[dict]) -> list[str]:
    failed = sum(entry.get('status') != 'ok' for entry in entries)
    tail = (
        f'{failed} de {len(entries)} coletores falharam.' if failed else f'Os {len(entries)} coletores terminaram bem.'
    )
    return [summary_line(entry) for entry in entries] + [tail]


def due(job: Job, now: datetime, last_slot: datetime | None) -> datetime | None:
    """The slot to run now, if one has passed since the last run."""
    slot = job.slot(now)
    return slot if last_slot is None or slot > last_slot else None


def loop(root: Path, names: list[str], poll_s: int = 30) -> None:  # pragma: no cover - long-running
    last: dict[str, datetime | None] = {name: None for name in names}
    # Do not fire every daily job at start-up: wait for its next slot, unless it never ran.
    status = read_status(root)['jobs']
    for name in names:
        if JOBS[name].daily and status.get(name, {}).get('last_success_at'):
            last[name] = JOBS[name].slot(datetime.now(UTC))
    while True:
        for name in names:
            slot = due(JOBS[name], datetime.now(UTC), last[name])
            if slot is not None:
                entry = run_job(root, name)
                last[name] = slot
                print(f'[{datetime.now(LOCAL):%H:%M}] {name}: {entry["status"]} {entry.get("message", "")}', flush=True)
        time.sleep(poll_s)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    sub = parser.add_subparsers(dest='command', required=True)
    run = sub.add_parser('run', help='run one collector now and record the result')
    run.add_argument('job', choices=sorted(JOBS))
    every = sub.add_parser('loop', help='run the collectors at their fixed times until stopped')
    every.add_argument('--jobs', default=','.join(JOBS), help='comma-separated jobs (default: all)')
    now = sub.add_parser('now', help='run every collector once now and print a summary per source')
    now.add_argument('--jobs', default='', help='comma-separated jobs (default: all)')
    sub.add_parser('status', help='print the recorded status')
    args = parser.parse_args()
    root = args.repo_root.resolve()
    if args.command == 'run':
        entry = run_job(root, args.job)
        print(json.dumps(entry, ensure_ascii=False))
        sys.exit(0 if entry['status'] == 'ok' else 1)
    if args.command == 'now':
        picked = [name for name in args.jobs.split(',') if name]
        unknown = [name for name in picked if name not in JOBS]
        if unknown:
            parser.error(f'unknown jobs: {", ".join(unknown)}')
        print(
            f'Coletando {len(picked) or len(JOBS)} fontes, uma por vez; o status fica em {STATUS.as_posix()}.',
            flush=True,
        )
        entries = run_all(root, picked or None, report=lambda entry: print(summary_line(entry), flush=True))
        print(summary(entries)[-1])
        sys.exit(0 if all(entry['status'] == 'ok' for entry in entries) else 1)
    if args.command == 'status':
        print(json.dumps(read_status(root), ensure_ascii=False, indent=2))
        return
    names = [name for name in args.jobs.split(',') if name]
    unknown = [name for name in names if name not in JOBS]
    if unknown:
        parser.error(f'unknown jobs: {", ".join(unknown)}')
    loop(root, names)


if __name__ == '__main__':
    main()
