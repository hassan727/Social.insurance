import 'server-only';
import { supabaseService } from './supabaseServer';

/**
 * Dry-run mode for the import runner.
 *
 * A dry run has to answer one question with numbers: what WOULD this file write?
 * So the client below passes every read straight through to the database and
 * turns every write into a counted no-op. Nothing is ever written, and the count
 * is the report.
 *
 * This is a permanent mode of the runner (owner decision, 2026-12-09), not a
 * debugging switch: it is how a file is checked before it is loaded.
 */
export type WriteTally = Record<string, { insert: number; update: number; upsert: number; delete: number; rpc: number }>;

type WriteKind = keyof WriteTally[string];

function chain(result: unknown): unknown {
  const target = () => chain(result);
  return new Proxy(target, {
    get(_t, prop) {
      if (prop === 'then') return (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
      if (prop === 'catch') return (rej: (e: unknown) => unknown) => Promise.resolve(result).catch(rej);
      if (prop === 'finally') return (fin: () => void) => Promise.resolve(result).finally(fin);
      return () => chain(result);
    },
  });
}

export function createDryRunClient(tally: WriteTally): typeof supabaseService {
  const bump = (table: string, kind: WriteKind, n: number) => {
    const t = (tally[table] ||= { insert: 0, update: 0, upsert: 0, delete: 0, rpc: 0 });
    t[kind] += n;
  };
  const rowsOf = (payload: unknown) => (Array.isArray(payload) ? payload.length : 1);

  const client = {
    from(table: string) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const real: any = (supabaseService as any).from(table);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return new Proxy(real, {
        get(target, prop) {
          if (prop === 'insert' || prop === 'upsert') {
            return (payload: unknown) => {
              bump(table, prop as WriteKind, rowsOf(payload));
              return chain({ data: { id: `dry-run:${table}` }, error: null, count: 0 });
            };
          }
          if (prop === 'update') {
            return (_payload: unknown) => {
              bump(table, 'update', 1);
              return chain({ data: null, error: null, count: 0 });
            };
          }
          if (prop === 'delete') {
            return () => {
              bump(table, 'delete', 1);
              return chain({ data: null, error: null, count: 0 });
            };
          }
          const value = Reflect.get(target, prop);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    },
    rpc(fn: string) {
      bump(`rpc:${fn}`, 'rpc', 1);
      return chain({ data: null, error: null });
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    storage: (supabaseService as any).storage,
  };

  return client as unknown as typeof supabaseService;
}
