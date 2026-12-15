// A recording stand-in for lib/supabaseServer: every call the route makes is written down,
// so a test can assert what the route DID, not what its source says.
export const calls = [];

function builder(table) {
  const record = { table, ops: [] };
  calls.push(record);
  const api = {
    select(...a) { record.ops.push(['select', ...a]); return api; },
    delete(...a) { record.ops.push(['delete', ...a]); return api; },
    update(...a) { record.ops.push(['update', ...a]); return api; },
    insert(...a) { record.ops.push(['insert', ...a]); return api; },
    eq(...a) { record.ops.push(['eq', ...a]); return api; },
    neq(...a) { record.ops.push(['neq', ...a]); return api; },
    is(...a) { record.ops.push(['is', ...a]); return api; },
    not(...a) { record.ops.push(['not', ...a]); return api; },
    in(...a) { record.ops.push(['in', ...a]); return api; },
    or(...a) { record.ops.push(['or', ...a]); return api; },
    order(...a) { record.ops.push(['order', ...a]); return api; },
    limit(...a) { record.ops.push(['limit', ...a]); return api; },
    range(...a) { record.ops.push(['range', ...a]); return api; },
    single() { record.ops.push(['single']); return Promise.resolve({ data: null, error: null }); },
    maybeSingle() { record.ops.push(['maybeSingle']); return Promise.resolve({ data: null, error: null }); },
    then(resolve) { return Promise.resolve({ data: [], error: null, count: 0 }).then(resolve); },
  };
  return api;
}

export const supabaseService = { from: (t) => builder(t), rpc: (...a) => { calls.push({ table: 'rpc', ops: [['rpc', ...a]] }); return Promise.resolve({ data: null, error: null }); } };
export const supabaseServer = supabaseService;
export const getSupabaseServiceClient = () => supabaseService;
export const getSupabaseServerClient = () => supabaseService;
export default supabaseService;
