
import 'server-only';

import { supabaseService } from './supabaseServer';
import { nidDigits } from './identityMatching';

const TARGET_ACCOUNT_ID = 1;
// 400 UUIDs exceed the transport URL limit for PostgREST .in() requests.
// 300 was verified against the same query shape and keeps the request below it.
const CHUNK_SIZE = 300;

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
 * Narrow read-only interface. This module intentionally has no insert,
 * update, upsert, delete, or RPC capability.
 */
const db = supabaseService as unknown as ReadOnlyDatabase;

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
