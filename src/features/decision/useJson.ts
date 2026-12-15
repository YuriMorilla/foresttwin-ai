import { useEffect, useState } from 'react';
import { fetchSnapshot, SnapshotMissing } from '../../app/runtime';

export const MUNICIPALITY_NAMES: Record<string, string> = {
  '5000203': 'Água Clara', '5002308': 'Brasilândia', '5004403': 'Inocência',
  '5007802': 'Selvíria', '5008305': 'Três Lagoas',
};
export type State<T> = { value: T | null; status: 'loading' | 'ok' | 'missing' | 'error' };

/** A published JSON document, parsed; a never-published one is "missing", not an error. */
export function useJson<T>(url: string, parse: (raw: unknown) => T): State<T> {
  const [state, setState] = useState<State<T>>({ value: null, status: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    fetchSnapshot(url, controller.signal)
      .then((raw) => setState({ value: parse(raw), status: 'ok' }))
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setState({ value: null, status: cause instanceof SnapshotMissing ? 'missing' : 'error' });
        }
      });
    return () => controller.abort();
  }, [url, parse]);
  return state;
}
