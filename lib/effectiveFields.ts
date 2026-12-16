import 'server-only';
import { supabaseService } from './supabaseServer';

/**
 * The value-source layer and the manual override layer (migration
 * 20261215000011). One read tells the card, for every field:
 *
 *   effective_value  what the card must show
 *   value_origin     'manual' | 'master' | 'sheet' | 'none'
 *   source_sheet     the sheet/tab the shown value came from — the only thing
 *                    the card prints under the value (Hassan, 2026-12-15);
 *                    null when no sheet carries that exact value, never guessed
 *   is_manual        a hand edit in the app — the card prints «تعديل يدوي»
 *   imported_value   the last value any sheet carried, kept even while a
 *                    manual value shows, so cancelling has something to go back to
 *
 * Everything here degrades to "no labels" when the migration has not been
 * applied to the database yet: the card must never break because a layer is
 * missing, it just shows no source line.
 */

export type ValueOrigin = 'manual' | 'master' | 'sheet' | 'none';

export type EffectiveField = {
  field_name: string;
  label_ar: string;
  effective_value: string | null;
  value_origin: ValueOrigin;
  source_sheet: string | null;
  is_manual: boolean;
  imported_value: string | null;
  imported_sheet: string | null;
  imported_at: string | null;
  has_disagreement: boolean;
  is_overridable: boolean;
};

export type FieldSourcesMap = Record<string, EffectiveField>;

/**
 * What the card needs to print one line under a value — and the value itself.
 *
 * effective_value is what the card MUST show: the manual edit when there is one,
 * otherwise the master value, otherwise the sheet's. Without it the card fell back
 * to whatever column it happened to read (the unified profile, the incoming row) and
 * printed the imported value under a «تعديل يدوي» line while the manual value was
 * different (found in the 2026-12-15 visual check).
 */
export type FieldSourceView = {
  source_sheet: string | null;
  is_manual: boolean;
  imported_value: string | null;
  effective_value: string | null;
  has_disagreement?: boolean;
};

/** Compact form for the details payload: only what a card prints. */
/**
 * Fields whose value is computed, never stored. The field-source layer holds a
 * stored word for them (the Database cell, the master column), and printing it is
 * exactly what Hassan ruled out on 2026-12-16: «تجاهل اي حاله للموظف». They are
 * dropped here, so no screen can read a stored status from this map.
 */
const COMPUTED_ONLY_FIELDS = new Set(['current_status', 'status', 'activity_state', 'activity_label']);

export function toFieldSourceView(fields: FieldSourcesMap): Record<string, FieldSourceView> {
  const out: Record<string, FieldSourceView> = {};
  for (const [name, f] of Object.entries(fields)) {
    if (COMPUTED_ONLY_FIELDS.has(name)) continue;
    out[name] = {
      source_sheet: f.source_sheet,
      is_manual: f.is_manual,
      imported_value: f.imported_value,
      effective_value: f.effective_value,
      has_disagreement: f.has_disagreement,
    };
  }
  return out;
}

// A missing function (layer not applied yet) is not an error for the reader.
const MISSING_LAYER = new Set(['42883', 'PGRST202', 'PGRST204']);

let warnedMissing = false;

export async function getEffectiveFields(
  employeeId: string | null | undefined,
  scope: { type?: string | null; id?: string | null } = {}
): Promise<FieldSourcesMap> {
  if (!employeeId) return {};
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabaseService as any).rpc('employee_effective_fields', {
      p_employee_id: employeeId,
      // The scope being viewed: an edit made on one form shows there only.
      p_scope_type: scope.type || 'employee',
      p_scope_id: scope.id ?? null,
    });
    if (error) {
      if (MISSING_LAYER.has(String(error.code ?? '')) || /does not exist|schema cache/i.test(String(error.message ?? ''))) {
        if (!warnedMissing) {
          console.warn('[field-source] layer not applied yet — the card shows no source lines');
          warnedMissing = true;
        }
        return {};
      }
      throw new Error(error.message);
    }
    const map: FieldSourcesMap = {};
    for (const row of (data ?? []) as EffectiveField[]) {
      // The RPC returns every registered field, computed ones included, with the
      // stored word the merge layer holds (the Database cell, the master column).
      // They are dropped here — before any route, panel or card can read them —
      // because the state is computed, never stored (Hassan, 2026-12-16).
      if (COMPUTED_ONLY_FIELDS.has(row.field_name)) continue;
      map[row.field_name] = row;
    }
    return map;
  } catch (err) {
    console.warn('[field-source] read failed:', err instanceof Error ? err.message : err);
    return {};
  }
}

/** Exact-NID evidence for people whose only existing record is a sheet row. */
export async function getUnregisteredFieldSources(nationalId: string, accountId: number | null): Promise<Record<string, FieldSourceView>> {
  if (!/^[0-9]{14}$/.test(nationalId)) return {};
  const { data, error } = await (supabaseService as any).rpc('field_source_value', {
    p_employee_id: null, p_national_id: nationalId, p_account_id: accountId,
  });
  if (error) return {};
  const out: Record<string, FieldSourceView> = {};
  for (const r of (data ?? [])) {
    if (COMPUTED_ONLY_FIELDS.has(r.field_name)) continue; // computed, never stored
    out[r.field_name] = { source_sheet: r.source_sheet, is_manual: false, imported_value: r.value,
      effective_value: r.value, has_disagreement: r.has_disagreement };
  }
  return out;
}

export type OverrideResult = {
  success: boolean;
  error?: string;
  field?: string;
  value?: string | null;
  previous_value?: string | null;
  imported_value?: string | null;
  imported_sheet?: string | null;
  scope_type?: string | null;
  scope_id?: string | null;
  wrote_master?: boolean;
  master_restored?: boolean;
  cancelled_value?: string | null;
  restored_value?: string | null;
  restored_from_sheet?: string | null;
  has_imported_value?: boolean;
};

/** A hand edit of one field. It beats every later sheet value until cancelled. */
export async function setManualOverride(params: {
  employeeId: string;
  field: string;
  value: string;
  by: string;
  note?: string | null;
  /** employee (default) | form | bank_account | document */
  scopeType?: string | null;
  scopeId?: string | null;
  reason?: string | null;
}): Promise<OverrideResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseService as any).rpc('set_manual_override', {
    p_employee_id: params.employeeId,
    p_field: params.field,
    p_value: params.value,
    p_by: params.by,
    p_note: params.note ?? null,
    p_scope_type: params.scopeType || 'employee',
    p_scope_id: params.scopeId ?? null,
    p_reason: params.reason ?? null,
  });
  if (error) return { success: false, error: error.message };
  return (data ?? { success: false, error: 'empty_response' }) as OverrideResult;
}

/** The one action that cancels the manual edit of one field (rule 4). */
export async function cancelManualOverride(params: {
  employeeId: string;
  field: string;
  by: string;
  scopeType?: string | null;
  scopeId?: string | null;
}): Promise<OverrideResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseService as any).rpc('cancel_manual_override', {
    p_employee_id: params.employeeId,
    p_field: params.field,
    p_by: params.by,
    p_scope_type: params.scopeType || 'employee',
    p_scope_id: params.scopeId ?? null,
  });
  if (error) return { success: false, error: error.message };
  return (data ?? { success: false, error: 'empty_response' }) as OverrideResult;
}

/** The line the card prints under a value: «تعديل يدوي» or the tab name. */
export function sourceLabelOf(field: FieldSourceView | undefined): string | null {
  if (!field) return null;
  if (field.is_manual) return 'تعديل يدوي في التطبيق';
  const sheet = String(field.source_sheet ?? '').trim();
  return sheet || null;
}

/**
 * The national id is the person's identity, so it does not go through the
 * ordinary override writer: it has its own guarded path (exact 14 digits, a
 * pre-save conflict check, an explicit confirmation, a full audit, a link
 * recheck, a rollback, and the employee row keeps its id).
 */
export type NationalIdChangeResult = {
  success: boolean;
  error?: string;
  message?: string;
  change_id?: string;
  employee_id?: string;
  old_national_id?: string | null;
  new_national_id?: string;
  holder_employee_id?: string;
  holder_name?: string | null;
  links_before?: Record<string, number>;
  links_after?: Record<string, number>;
  links_on_old?: Record<string, number>;
  restored_national_id?: string | null;
};

export async function changeEmployeeNationalId(params: {
  employeeId: string;
  newNationalId: string;
  by: string;
  reason: string;
  confirmed: boolean;
}): Promise<NationalIdChangeResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseService as any).rpc('change_employee_national_id', {
    p_employee_id: params.employeeId,
    p_new_national_id: params.newNationalId,
    p_by: params.by,
    p_reason: params.reason,
    p_confirmed: params.confirmed,
  });
  if (error) return { success: false, error: error.message };
  return (data ?? { success: false, error: 'empty_response' }) as NationalIdChangeResult;
}

export async function restoreEmployeeNationalId(params: {
  changeId: string;
  by: string;
}): Promise<NationalIdChangeResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseService as any).rpc('restore_employee_national_id', {
    p_change_id: params.changeId,
    p_by: params.by,
  });
  if (error) return { success: false, error: error.message };
  return (data ?? { success: false, error: 'empty_response' }) as NationalIdChangeResult;
}
