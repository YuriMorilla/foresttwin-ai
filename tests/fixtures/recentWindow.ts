import actual from '../../public/live/inpe.json' with { type: 'json' };

// Synthetic observation used only to test the monitor's window filtering.
export function recentWindowFixture() {
  const asOf = new Date(Math.floor(Date.now() / 600_000) * 600_000).toISOString();
  const lastAttempt = new Date(Date.parse(asOf) - 5 * 60_000).toISOString();
  const oldSlot = new Date(Date.parse(asOf) - 3 * 24 * 3_600_000).toISOString().replace(/:\d{2}\.\d{3}Z$/, ':00Z');
  const dayAgo = (minutes: number) => new Date(Date.parse(asOf) - minutes * 60_000).toISOString();
  const slots = [dayAgo(10), dayAgo(20), oldSlot];
  const batches = slots.map((slot) => {
    const instant = new Date(slot).toISOString();
    const fileStamp = instant.slice(0, 10).replaceAll('-', '') + '_' + instant.slice(11, 16).replace(':', '');
    return {
      slot,
      source_url: `https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/10min/focos_10min_${fileStamp}.csv`,
      sha256: actual.batches[0].sha256,
      available_at: slot === oldSlot ? oldSlot : lastAttempt,
      total_rows: 100,
      regional_rows: 1,
    };
  });
  const original = batches[2];
  const detection = {
    id: 'a'.repeat(64),
    municipality_code: '5000203',
    observed_at: new Date(Date.parse(asOf) - 3 * 24 * 3_600_000 - 10 * 60_000).toISOString(),
    available_at: oldSlot,
    ingested_at: oldSlot,
    first_obtained_at: oldSlot,
    satellite: 'AQUA_M-T',
    latitude: -20,
    longitude: -52,
    source_url: original.source_url,
    sha256: original.sha256,
    source_refs: [{
      slot: oldSlot,
      source_url: original.source_url,
      sha256: original.sha256,
      available_at: oldSlot,
    }],
    data_origin: 'external',
    kind: 'orbital_unconfirmed',
  };
  return {
    schema_version: '1.0',
    data_origin: 'external',
    generated_at: asOf,
    as_of: asOf,
    last_attempt_at: lastAttempt,
    last_successful_at: lastAttempt,
    geometry_sha256: actual.geometry_sha256,
    municipalities: actual.municipalities,
    window_start: new Date(Date.parse(asOf) - (4320 - 1) * 600_000).toISOString(),
    window_end: asOf,
    coverage: {
      start: slots[2],
      end: slots[0],
      expected_batches: 4320,
      covered_batches: batches.length,
      gaps: 4320 - batches.length,
    },
    batches,
    detections: [detection],
  };
}
