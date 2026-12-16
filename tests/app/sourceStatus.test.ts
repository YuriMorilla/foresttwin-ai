import { describe, expect, it } from 'vitest';
import { ageText, describeSource } from '../../src/app/useSourceStatus';

const NOW = Date.parse('2025-08-20T14:00:00Z');

describe('source freshness', () => {
  it('writes the age in minutes, hours or days', () => {
    expect(ageText(NOW - 30_000, NOW)).toBe('agora');
    expect(ageText(NOW - 12 * 60_000, NOW)).toBe('há 12 min');
    expect(ageText(NOW - 5 * 3600_000, NOW)).toBe('há 5 h');
    expect(ageText(NOW - 3 * 86_400_000, NOW)).toBe('há 3 dias');
  });

  it('is fresh, then stale after three hours', () => {
    expect(describeSource('INPE', NOW - 12 * 60_000, null, NOW)).toMatchObject({ state: 'ok', text: 'há 12 min' });
    expect(describeSource('INPE', NOW - 4 * 3600_000, null, NOW)).toMatchObject({ state: 'stale', text: 'há 4 h' });
  });

  it('flags a failed last collection even when the data are still recent', () => {
    const job = {
      status: 'failed',
      last_success_at: '2025-08-20T13:40:00Z',
      last_failure_at: '2025-08-20T13:50:00Z',
      message: 'HTTPError 503',
    };
    const status = describeSource('INPE', NOW - 20 * 60_000, job, NOW);
    expect(status.state).toBe('failed');
    expect(status.text).toBe('coleta falhou');
    expect(status.detail).toContain('HTTPError 503');
    expect(status.detail).toContain('dados de há 20 min');
  });

  it('ignores an old failure followed by a success', () => {
    const job = { status: 'ok', last_success_at: '2025-08-20T13:50:00Z', last_failure_at: '2025-08-20T13:00:00Z' };
    expect(describeSource('INPE', NOW - 10 * 60_000, job, NOW).state).toBe('ok');
  });
});
