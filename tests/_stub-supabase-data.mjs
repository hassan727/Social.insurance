// An in-memory stand-in for lib/supabaseServer, with the same chainable shape as
// supabase-js, so a check can run the REAL read path (getEmployeeFullDetails) over
// fixtures instead of reading its source.
//
// It implements the filters the read path uses: eq, neq, is, not, in, ilike, or
// (including and(...) groups), order, limit, range, single, maybeSingle, and the
// count/head form of select. Unknown tables are empty, which is how the real code
// already degrades when a table has no rows.
export const tables = new Map();
export const calls = [];
/** Tables/views this database does not have (a migration not applied yet). */
export const missing = new Set();

export function markMissing(table) {
  missing.add(table);
}

export function seed(table, rows) {
  tables.set(table, rows.map((r) => ({ ...r })));
}
export function reset() {
  tables.clear();
  missing.clear();
  calls.length = 0;
}

const text = (v) => (v === null || v === undefined ? '' : String(v));
const norm = (v) => text(v).trim().toLowerCase();

function valueOf(row, col) {
  return row[col];
}

function test(row, col, op, raw) {
  const v = valueOf(row, col);
  const s = text(v);
  const target = raw === 'null' ? null : raw;
  switch (op) {
    case 'eq': return target === null ? v === null || v === undefined : s === text(target);
    case 'neq': return target === null ? v !== null && v !== undefined : s !== text(target);
    case 'is': return target === null ? v === null || v === undefined : s === text(target);
    case 'not': return !(target === null ? v === null || v === undefined : s === text(target));
    case 'ilike': return norm(v) === norm(target) || norm(v).includes(norm(target).replace(/%/g, ''));
    case 'like': return norm(v).includes(norm(target).replace(/%/g, ''));
    case 'gt': return Number(s) > Number(target);
    case 'gte': return Number(s) >= Number(target);
    case 'lt': return Number(s) < Number(target);
    case 'lte': return Number(s) <= Number(target);
    default: return true;
  }
}

/** `a.eq.1,b.ilike.x` and `and(a.eq.1,b.eq.2)` groups, as PostgREST writes them. */
function testOr(row, expr) {
  const parts = splitTop(expr);
  return parts.some((part) => {
    const p = part.trim();
    if (!p) return false;
    if (p.startsWith('and(') && p.endsWith(')')) {
      return splitTop(p.slice(4, -1)).every((inner) => {
        const [col, op, ...rest] = inner.split('.');
        return test(row, col, op, rest.join('.'));
      });
    }
    const first = p.indexOf('.');
    const second = p.indexOf('.', first + 1);
    if (first < 0 || second < 0) return false;
    return test(row, p.slice(0, first), p.slice(first + 1, second), p.slice(second + 1));
  });
}

function splitTop(expr) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of expr) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function builder(table) {
  const record = { table, ops: [] };
  calls.push(record);
  const filters = [];
  let head = false;
  let countMode = false;
  let lim = null;
  let from = null;
  let to = null;
  const orders = [];

  const rowsNow = () => {
    let rows = (tables.get(table) || []).filter((r) => filters.every((f) => f(r)));
    for (const o of [...orders].reverse()) {
      rows = [...rows].sort((a, b) => {
        const x = a[o.col];
        const y = b[o.col];
        if (x === y) return 0;
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
        return o.asc ? c : -c;
      });
    }
    if (from !== null) rows = rows.slice(from, to === null ? undefined : to + 1);
    if (lim !== null) rows = rows.slice(0, lim);
    return rows;
  };
  const settle = () => {
    if (missing.has(table)) {
      return { data: null, error: { message: `relation "${table}" does not exist` }, count: null };
    }
    const rows = rowsNow();
    if (head) return { data: null, error: null, count: countMode ? rows.length : null };
    return { data: rows, error: null, count: countMode ? rows.length : null };
  };

  const api = {
    select(...a) {
      record.ops.push(['select', ...a]);
      const opts = a.find((x) => x && typeof x === 'object');
      if (opts?.count) countMode = true;
      if (opts?.head) head = true;
      return api;
    },
    eq(col, val) { record.ops.push(['eq', col, val]); filters.push((r) => test(r, col, 'eq', val)); return api; },
    neq(col, val) { filters.push((r) => test(r, col, 'neq', val)); return api; },
    is(col, val) { filters.push((r) => test(r, col, 'is', val)); return api; },
    not(col, op, val) { filters.push((r) => test(r, col, 'not', val)); return api; },
    in(col, vals) { const set = new Set((vals || []).map(text)); filters.push((r) => set.has(text(r[col]))); return api; },
    ilike(col, val) { filters.push((r) => test(r, col, 'ilike', val)); return api; },
    like(col, val) { filters.push((r) => test(r, col, 'like', val)); return api; },
    gt(col, val) { filters.push((r) => test(r, col, 'gt', val)); return api; },
    gte(col, val) { filters.push((r) => test(r, col, 'gte', val)); return api; },
    lt(col, val) { filters.push((r) => test(r, col, 'lt', val)); return api; },
    lte(col, val) { filters.push((r) => test(r, col, 'lte', val)); return api; },
    or(expr) { filters.push((r) => testOr(r, expr)); return api; },
    order(col, opts = {}) { orders.push({ col, asc: opts.ascending !== false }); return api; },
    limit(n) { lim = n; return api; },
    range(a, b) { from = a; to = b; return api; },
    single() { const s = settle(); return Promise.resolve({ ...s, data: (s.data || [])[0] ?? null }); },
    maybeSingle() { const s = settle(); return Promise.resolve({ ...s, data: (s.data || [])[0] ?? null }); },
    then(resolve) { return Promise.resolve(settle()).then(resolve); },
  };
  return api;
}

/** Answers for named RPCs, so a check can feed the reads that go through one. */
export const rpcs = new Map();
export function setRpc(name, data) {
  rpcs.set(name, data);
}

export const supabaseService = {
  from: (t) => builder(t),
  rpc: (name, ...rest) => {
    calls.push({ table: 'rpc', ops: [['rpc', name, ...rest]] });
    return Promise.resolve({ data: rpcs.has(name) ? rpcs.get(name) : null, error: null });
  },
};
export const supabaseServer = supabaseService;
export const getSupabaseServiceClient = () => supabaseService;
export const getSupabaseServerClient = () => supabaseService;
export default supabaseService;
