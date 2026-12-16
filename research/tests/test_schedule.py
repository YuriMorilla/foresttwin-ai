import json
import subprocess
from datetime import UTC, datetime

from foresttwin_study.schedule import (
    JOBS,
    NOW_ORDER,
    STATUS,
    clean_message,
    due,
    read_status,
    run_all,
    run_job,
    summary,
)


def at(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


def test_ten_minute_jobs_run_at_their_fixed_minute():
    forecast = JOBS['forecast']  # minute 3 of every ten
    assert forecast.slot(at('2025-08-20T14:02:59')).strftime('%H:%M') == '09:53'  # local UTC-4
    assert forecast.slot(at('2025-08-20T14:03:00')).strftime('%H:%M') == '10:03'


def test_daily_job_runs_once_after_local_midnight():
    cells = JOBS['cells']  # 00:20 Campo Grande = 04:20 UTC
    before = cells.slot(at('2025-08-20T04:19:00'))
    after = cells.slot(at('2025-08-20T04:20:00'))
    assert before.date().isoformat() == '2025-08-19' and after.date().isoformat() == '2025-08-20'
    assert due(cells, at('2025-08-20T05:00:00'), after) is None
    assert due(cells, at('2025-08-21T04:20:00'), after) is not None


def test_success_is_recorded_with_times(tmp_path):
    calls = []

    def runner(command, **kwargs):
        calls.append((command, kwargs))
        return subprocess.CompletedProcess(command, 0, stdout='ok', stderr='')

    entry = run_job(tmp_path, 'cells', runner=runner, clock=lambda: at('2025-08-20T04:20:00'))
    assert entry['status'] == 'ok' and entry['last_success_at'] == '2025-08-20T04:20:00Z'
    assert calls[0][0][1:3] == ['-m', 'foresttwin_study.cells.live']
    assert calls[0][1]['timeout'] == JOBS['cells'].timeout_s
    saved = json.loads((tmp_path / STATUS).read_text(encoding='utf8'))
    assert saved['jobs']['cells']['running'] is False


def test_failure_keeps_the_last_success_and_hides_keys(tmp_path):
    ok = lambda command, **_: subprocess.CompletedProcess(command, 0, '', '')  # noqa: E731
    run_job(tmp_path, 'inpe', runner=ok, clock=lambda: at('2025-08-20T10:00:00'))

    def failing(command, **_):
        return subprocess.CompletedProcess(
            command, 1, '', 'Traceback...\nHTTPError: https://firms.modaps.eosdis.nasa.gov/api/x?MAP_KEY=abc123 failed'
        )

    entry = run_job(tmp_path, 'inpe', runner=failing, clock=lambda: at('2025-08-20T10:10:00'))
    assert entry['status'] == 'failed'
    assert entry['last_success_at'] == '2025-08-20T10:00:00Z'
    assert entry['last_failure_at'] == '2025-08-20T10:10:00Z'
    assert 'abc123' not in entry['message'] and entry['message'].startswith('HTTPError')


def test_timeout_is_a_failure_of_its_own(tmp_path):
    def slow(command, **kwargs):
        raise subprocess.TimeoutExpired(command, kwargs['timeout'])

    entry = run_job(tmp_path, 'forecast', runner=slow, clock=lambda: at('2025-08-20T10:03:00'))
    assert entry['status'] == 'timeout' and 'last_success_at' not in entry


def test_unreadable_status_starts_over(tmp_path):
    (tmp_path / STATUS).parent.mkdir(parents=True)
    (tmp_path / STATUS).write_text('{', encoding='utf8')
    assert read_status(tmp_path)['jobs'] == {}


def test_clean_message_removes_query_strings_and_secrets():
    assert clean_message('x\n\nGET https://host/a?token=1&b=2 -> 500') == 'GET https://host/a?… -> 500'
    assert clean_message('password=hunter2 rejected') == 'password=… rejected'


def test_current_year_job_runs_daily_after_inpe_nightly_refresh():
    year = JOBS['year']
    assert year.module == 'foresttwin_study.map_years'
    slot = year.slot(datetime(2026, 12, 15, 12, 0, tzinfo=UTC))  # 08:00 in Campo Grande
    assert (slot.hour, slot.minute) == (6, 40)


def test_viirs_job_runs_every_half_hour_and_is_map_only():
    viirs = JOBS['viirs']
    assert viirs.module == 'foresttwin_study.firms_recent'
    assert viirs.every == 30


def test_current_year_context_runs_after_the_year_refresh():
    context = JOBS['year_context']
    assert context.module == 'foresttwin_study.year_context'
    slot = context.slot(datetime(2026, 12, 15, 12, 0, tzinfo=UTC))
    assert (slot.hour, slot.minute) == (7, 10)
    assert (slot.hour, slot.minute) > JOBS['year'].daily


def test_collect_now_runs_every_collector_once_and_keeps_going_after_a_failure(tmp_path):
    seen = []

    def runner(command, **_):
        seen.append(command[2])
        code = 1 if command[2] == 'foresttwin_study.firms_recent' else 0
        return subprocess.CompletedProcess(command, code, '', 'FIRMS_MAP_KEY ausente' if code else '')

    entries = run_all(tmp_path, runner=runner, clock=lambda: at('2026-12-16T12:00:00'))
    assert sorted(NOW_ORDER) == sorted(JOBS) and NOW_ORDER[:2] == ('inpe', 'forecast')
    assert seen == [JOBS[name].module for name in NOW_ORDER]
    assert [e['status'] for e in entries].count('failed') == 1
    saved = read_status(tmp_path)['jobs']
    assert set(saved) == set(JOBS)
    assert saved['viirs']['message'] == 'FIRMS_MAP_KEY ausente'


def test_collect_now_can_be_limited_to_some_jobs(tmp_path):
    seen = []
    ok = lambda command, **_: seen.append(command[2]) or subprocess.CompletedProcess(command, 0, '', '')  # noqa: E731
    run_all(tmp_path, ['forecast', 'inpe'], runner=ok, clock=lambda: at('2026-12-16T12:00:00'))
    assert seen == ['foresttwin_study.live', 'foresttwin_study.forecast_live']  # always in dependency order


def test_collect_now_summary_names_each_source_and_its_error():
    lines = summary(
        [
            {'label': 'Focos INPE (24 h e 30 dias)', 'status': 'ok', 'duration_s': 12.3, 'message': ''},
            {'label': 'Focos VIIRS 375 m (NASA FIRMS)', 'status': 'failed', 'duration_s': 0.4, 'message': 'sem chave'},
        ]
    )
    assert lines[0] == 'ok      Focos INPE (24 h e 30 dias) · 12 s'
    assert lines[1] == 'falhou  Focos VIIRS 375 m (NASA FIRMS) · 0 s · sem chave'
    assert lines[-1] == '1 de 2 coletores falharam.'
