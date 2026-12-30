
import 'server-only';

import { supabaseService } from './supabaseServer';
import { fetchAllRows } from './pagedSelect';
import { nidDigits } from './identityMatching';

const TARGET_ACCOUNT_ID = 1;

// 400 UUIDs exceed the transport URL limit for PostgREST .in() requests.
// 300 was verified against the old resolver query shape.
const CHUNK_SIZE = 300;
const PAGE_SIZE = 1000;

export interface EmployeeMasterIdentity {
  id: string;
  account_id: number | null;
  national_id: string | null;
}

export interface EmployeeProfileFields {
  current_job_title: string | null;
  current_region: string | null;
  current_department: string | null;
}

export type EmployeeProfileResolutionStatus =
  | 'matched'
  | 'wrong_account'
  | 'invalid_national_id'
  | 'person_not_found'
  | 'ambiguous_person'
  | 'account_not_found'
  | 'ambiguous_account'
  | 'profile_not_found';

export interface EmployeeProfileResolution {
  master_employee_id: string;
  status: EmployeeProfileResolutionStatus;
  person_id: string | null;
  employee_account_id: string | null;
  fields: EmployeeProfileFields;
}

interface PersonIdentifierRow {
  value: string;
  person_id: string;
}

interface EmployeeAccountRow {
  id: string;
  person_id: string;
  account_id: number;
}

interface EmployeeProfileRow {
  employee_account_id: string;
  current_job_title: string | null;
  current_region: string | null;
  current_department: string | null;
}

interface EmbeddedProfileRow {
  current_job_title: string | null;
  current_region: string | null;
  current_department: string | null;
}

interface EmbeddedAccountRow {
  id: string;
  account_id: number;
  employee_account_profiles: EmbeddedProfileRow | null;
}

interface EmbeddedPersonRow {
  employee_accounts: EmbeddedAccountRow[];
}

interface EmbeddedIdentifierRow {
  id: string;
  value: string;
  person_id: string;
  persons: EmbeddedPersonRow | null;
}

type QueryResult<T> = PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
}>;

type QueryFilter = {
  eq(column: string, value: unknown): QueryFilter;
  in(column: string, values: unknown[]): QueryResult<unknown>;
};

type ReadOnlyDatabase = {
  from(table: string): {
    select(columns: string): QueryFilter;
  };
};

/*
 * Narrow read-only interface for the original resolver.
 * This module intentionally has no insert, update, upsert, delete, or RPC
 * capability through this interface.
 */
const db = supabaseService as unknown as ReadOnlyDatabase;

/*
 * The embedded resolver needs PostgREST order/range and nested relationships.
 * Keep this separate from the narrow interface used by the original resolver.
 */
const embeddedDb = supabaseService as any;

const EMPTY_FIELDS: EmployeeProfileFields = {
  current_job_title: null,
  current_region: null,
  current_department: null,
};

function emptyResolution(
  masterEmployeeId: string,
  status: EmployeeProfileResolutionStatus,
  personId: string | null = null,
  employeeAccountId: string | null = null,
): EmployeeProfileResolution {
  return {
    master_employee_id: masterEmployeeId,
    status,
    person_id: personId,
    employee_account_id: employeeAccountId,
    fields: { ...EMPTY_FIELDS },
  };
}

function cleanField(value: string | null): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned.length > 0 ? cleaned : null;
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];

  for (let i = 0; i < values.length; i += size) {
    result.push(values.slice(i, i + size));
  }

  return result;
}

function addToMultiMap(
  map: Map<string, Set<string>>,
  key: string,
  value: string,
): void {
  const existing = map.get(key);

  if (existing) {
    existing.add(value);
  } else {
    map.set(key, new Set([value]));
  }
}

/*
 * Original resolver helper.
 * Kept for resolveEmployeeProfileFields and the employee detail route.
 */
async function readCurrentNationalIdOwners(
  nationalIds: string[],
): Promise<Map<string, Set<string>>> {
  const owners = new Map<string, Set<string>>();

  for (const batch of chunks(
    [...new Set(nationalIds)],
    CHUNK_SIZE,
  )) {
    const { data, error } = await db
      .from('person_identifiers')
      .select('value, person_id')
      .eq('kind', 'national_id')
      .eq('is_current', true)
      .in('value', batch) as {
        data: PersonIdentifierRow[] | null;
        error: { message: string } | null;
      };

    if (error) {
      throw new Error(
        `تعذرت قراءة هويات الأرقام القومية: ${error.message}`,
      );
    }

    for (const row of data ?? []) {
      if (
        typeof row.value !== 'string' ||
        typeof row.person_id !== 'string'
      ) {
        continue;
      }

      addToMultiMap(owners, row.value, row.person_id);
    }
  }

  return owners;
}

/*
 * Original resolver helper.
 * Kept unchanged for resolveEmployeeProfileFields.
 */
async function readAccountsForPeople(
  personIds: string[],
): Promise<Map<string, Set<string>>> {
  const accounts = new Map<string, Set<string>>();

  for (const batch of chunks(
    [...new Set(personIds)],
    CHUNK_SIZE,
  )) {
    const { data, error } = await db
      .from('employee_accounts')
      .select('id, person_id, account_id')
      .eq('account_id', TARGET_ACCOUNT_ID)
      .in('person_id', batch) as {
        data: EmployeeAccountRow[] | null;
        error: { message: string } | null;
      };

    if (error) {
      throw new Error(
        `تعذرت قراءة حسابات الموظفين للشركة 1: ${error.message}`,
      );
    }

    for (const row of data ?? []) {
      if (
        row.account_id !== TARGET_ACCOUNT_ID ||
        typeof row.person_id !== 'string' ||
        typeof row.id !== 'string'
      ) {
        continue;
      }

      addToMultiMap(accounts, row.person_id, row.id);
    }
  }

  return accounts;
}

/*
 * Original resolver helper.
 * Kept unchanged for resolveEmployeeProfileFields.
 */
async function readProfiles(
  employeeAccountIds: string[],
): Promise<Map<string, EmployeeProfileRow>> {
  const profiles = new Map<string, EmployeeProfileRow>();

  for (const batch of chunks(
    [...new Set(employeeAccountIds)],
    CHUNK_SIZE,
  )) {
    const { data, error } = await db
      .from('employee_account_profiles')
      .select(
        'employee_account_id, current_job_title, current_region, current_department',
      )
      .in('employee_account_id', batch) as {
        data: EmployeeProfileRow[] | null;
        error: { message: string } | null;
      };

    if (error) {
      throw new Error(
        `تعذرت قراءة ملفات الموظفين: ${error.message}`,
      );
    }

    for (const row of data ?? []) {
      if (typeof row.employee_account_id !== 'string') {
        continue;
      }

      profiles.set(row.employee_account_id, row);
    }
  }

  return profiles;
}

/**
 * ORIGINAL RESOLVER
 *
 * Resolve the three current display fields for employees_master rows.
 *
 * Identity path:
 * employees_master.national_id
 *   -> current person_identifiers(kind = national_id)
 *   -> employee_accounts(account_id = 1)
 *   -> employee_account_profiles
 *
 * employee_code is deliberately never read or used.
 *
 * Every input master row receives one result. Missing profile data returns
 * null fields and a status; it never removes the employee from the result.
 *
 * Read-only: this function performs SELECT operations only.
 *
 * Kept for app/api/employee/[id]/route.ts and other existing callers.
 */
export async function resolveEmployeeProfileFields(
  masterRows: readonly EmployeeMasterIdentity[],
): Promise<Map<string, EmployeeProfileResolution>> {
  const results = new Map<
    string,
    EmployeeProfileResolution
  >();

  const eligibleRows: Array<{
    masterEmployeeId: string;
    nationalId: string;
  }> = [];

  for (const row of masterRows) {
    if (row.account_id !== TARGET_ACCOUNT_ID) {
      results.set(
        row.id,
        emptyResolution(row.id, 'wrong_account'),
      );
      continue;
    }

    const nationalId = nidDigits(row.national_id);

    if (
      typeof nationalId !== 'string' ||
      nationalId.length !== 14
    ) {
      results.set(
        row.id,
        emptyResolution(row.id, 'invalid_national_id'),
      );
      continue;
    }

    eligibleRows.push({
      masterEmployeeId: row.id,
      nationalId,
    });
  }

  if (eligibleRows.length === 0) {
    return results;
  }

  const owners = await readCurrentNationalIdOwners(
    eligibleRows.map((row) => row.nationalId),
  );

  const uniquelyResolved: Array<{
    masterEmployeeId: string;
    nationalId: string;
    personId: string;
  }> = [];

  for (const row of eligibleRows) {
    const personIds = owners.get(row.nationalId);

    if (!personIds || personIds.size === 0) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'person_not_found',
        ),
      );
      continue;
    }

    if (personIds.size !== 1) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'ambiguous_person',
        ),
      );
      continue;
    }

    const personId = [...personIds][0];

    if (!personId) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'person_not_found',
        ),
      );
      continue;
    }

    uniquelyResolved.push({
      ...row,
      personId,
    });
  }

  const accounts = await readAccountsForPeople(
    uniquelyResolved.map((row) => row.personId),
  );

  const uniquelyAccounted: Array<{
    masterEmployeeId: string;
    personId: string;
    employeeAccountId: string;
  }> = [];

  for (const row of uniquelyResolved) {
    const accountIds = accounts.get(row.personId);

    if (!accountIds || accountIds.size === 0) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'account_not_found',
          row.personId,
        ),
      );
      continue;
    }

    if (accountIds.size !== 1) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'ambiguous_account',
          row.personId,
        ),
      );
      continue;
    }

    const employeeAccountId = [...accountIds][0];

    if (!employeeAccountId) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'account_not_found',
          row.personId,
        ),
      );
      continue;
    }

    uniquelyAccounted.push({
      masterEmployeeId: row.masterEmployeeId,
      personId: row.personId,
      employeeAccountId,
    });
  }

  const profiles = await readProfiles(
    uniquelyAccounted.map(
      (row) => row.employeeAccountId,
    ),
  );

  for (const row of uniquelyAccounted) {
    const profile = profiles.get(row.employeeAccountId);

    if (!profile) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'profile_not_found',
          row.personId,
          row.employeeAccountId,
        ),
      );
      continue;
    }

    results.set(row.masterEmployeeId, {
      master_employee_id: row.masterEmployeeId,
      status: 'matched',
      person_id: row.personId,
      employee_account_id: row.employeeAccountId,
      fields: {
        current_job_title: cleanField(
          profile.current_job_title,
        ),
        current_region: cleanField(
          profile.current_region,
        ),
        current_department: cleanField(
          profile.current_department,
        ),
      },
    });
  }

  return results;
}

/**
 * LIST RESOLVER
 *
 * Uses PostgREST resource embedding to resolve the same fields with
 * substantially fewer network round trips than the original resolver.
 *
 * Identity comparison remains:
 *
 *   nidDigits(masterRow.national_id) === person_identifiers.value
 *
 * The database value is never normalized in SQL or in this function.
 *
 * The master table remains the source of list membership. Every supplied
 * master row receives a resolution, including rows with no matching
 * person/account/profile.
 *
 * Read-only: SELECT operations only.
 */
export async function resolveEmployeeListProfileFields(
  masterRows: readonly EmployeeMasterIdentity[],
): Promise<Map<string, EmployeeProfileResolution>> {
  const results = new Map<string, EmployeeProfileResolution>();

  const eligibleRows: Array<{
    masterEmployeeId: string;
    nationalId: string;
  }> = [];

  for (const row of masterRows) {
    if (row.account_id !== TARGET_ACCOUNT_ID) {
      results.set(
        row.id,
        emptyResolution(row.id, 'wrong_account'),
      );
      continue;
    }

    // Must match the old resolver's normalization exactly.
    const nationalId = nidDigits(row.national_id);

    if (
      typeof nationalId !== 'string' ||
      nationalId.length !== 14
    ) {
      results.set(
        row.id,
        emptyResolution(row.id, 'invalid_national_id'),
      );
      continue;
    }

    eligibleRows.push({
      masterEmployeeId: row.id,
      nationalId,
    });
  }

  if (eligibleRows.length === 0) {
    return results;
  }

  /*
   * Read current national identifiers that have an employee account
   * on account 1, together with their optional profile.
   *
   * The profile relationship is intentionally NOT !inner so that an
   * employee account without a profile is still returned.
   *
   * Ordering is on the top-level person_identifiers.id.
   */
  const embeddedRows = await fetchAllRows<EmbeddedIdentifierRow>(
    (from, to) =>
      embeddedDb
        .from('person_identifiers')
        .select(`
          id,
          value,
          person_id,
          persons!inner (
            employee_accounts!inner (
              id,
              account_id,
              employee_account_profiles (
                current_job_title,
                current_region,
                current_department
              )
            )
          )
        `)
        .eq('kind', 'national_id')
        .eq('is_current', true)
        .eq('persons.employee_accounts.account_id', TARGET_ACCOUNT_ID)
        .order('id', { ascending: true })
        .range(from, to),
    PAGE_SIZE,
  );

  /*
   * Index the embedded rows by the exact database identifier value.
   * Sets below preserve detection of unexpected duplicate owners or
   * multiple employee accounts instead of silently choosing one.
   */
  const embeddedByNid = new Map<
    string,
    Array<{
      personId: string;
      accounts: EmbeddedAccountRow[];
    }>
  >();

  for (const row of embeddedRows) {
    if (
      typeof row.value !== 'string' ||
      typeof row.person_id !== 'string'
    ) {
      continue;
    }

    const accounts = Array.isArray(row.persons?.employee_accounts)
      ? row.persons.employee_accounts.filter(
          (account) =>
            account.account_id === TARGET_ACCOUNT_ID &&
            typeof account.id === 'string',
        )
      : [];

    const existing = embeddedByNid.get(row.value) ?? [];

    existing.push({
      personId: row.person_id,
      accounts,
    });

    embeddedByNid.set(row.value, existing);
  }

  /*
   * Valid master NIDs absent from the filtered embedding are checked
   * separately. This distinguishes person_not_found from
   * account_not_found without reading all identifiers a second time.
   */
  const missingNids = new Set<string>();

  for (const row of eligibleRows) {
    const matches = embeddedByNid.get(row.nationalId);

    if (!matches || matches.length === 0) {
      missingNids.add(row.nationalId);
      continue;
    }

    const personIds = new Set(
      matches.map((match) => match.personId),
    );

    if (personIds.size !== 1) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'ambiguous_person',
        ),
      );
      continue;
    }

    const personId = [...personIds][0];

    if (!personId) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'person_not_found',
        ),
      );
      continue;
    }

    const matchingAccounts = matches.flatMap(
      (match) => match.accounts,
    );

    const accountIds = new Set(
      matchingAccounts.map((account) => account.id),
    );

    if (accountIds.size === 0) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'account_not_found',
          personId,
        ),
      );
      continue;
    }

    if (accountIds.size !== 1) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'ambiguous_account',
          personId,
        ),
      );
      continue;
    }

    const employeeAccountId = [...accountIds][0];

    if (!employeeAccountId) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'account_not_found',
          personId,
        ),
      );
      continue;
    }

    const account = matchingAccounts.find(
      (candidate) => candidate.id === employeeAccountId,
    );

    const profile = account?.employee_account_profiles ?? null;

    if (!profile) {
      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'profile_not_found',
          personId,
          employeeAccountId,
        ),
      );
      continue;
    }

    results.set(row.masterEmployeeId, {
      master_employee_id: row.masterEmployeeId,
      status: 'matched',
      person_id: personId,
      employee_account_id: employeeAccountId,
      fields: {
        current_job_title: cleanField(
          profile.current_job_title,
        ),
        current_region: cleanField(
          profile.current_region,
        ),
        current_department: cleanField(
          profile.current_department,
        ),
      },
    });
  }

  /*
   * Fallback for valid master NIDs absent from the account-1 embedding.
   *
   * This reads only those missing NIDs and preserves the original
   * distinction:
   * - no current identifier -> person_not_found
   * - identifier exists but no account-1 embedding -> account_not_found
   */
  if (missingNids.size > 0) {
    const owners = await readCurrentNationalIdOwners(
      [...missingNids],
    );

    for (const row of eligibleRows) {
      if (!missingNids.has(row.nationalId)) {
        continue;
      }

      const personIds = owners.get(row.nationalId);

      if (!personIds || personIds.size === 0) {
        results.set(
          row.masterEmployeeId,
          emptyResolution(
            row.masterEmployeeId,
            'person_not_found',
          ),
        );
        continue;
      }

      if (personIds.size !== 1) {
        results.set(
          row.masterEmployeeId,
          emptyResolution(
            row.masterEmployeeId,
            'ambiguous_person',
          ),
        );
        continue;
      }

      const personId = [...personIds][0];

      results.set(
        row.masterEmployeeId,
        emptyResolution(
          row.masterEmployeeId,
          'account_not_found',
          personId ?? null,
        ),
      );
    }
  }

  /*
   * Completeness invariant:
   * every input master row must have exactly one map entry.
   */
  for (const row of masterRows) {
    if (!results.has(row.id)) {
      throw new Error(
        `Employee list profile resolver produced no decision for master row ${row.id}`,
      );
    }
  }

  return results;
}
