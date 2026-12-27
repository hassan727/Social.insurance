#!/usr/bin/env bash
# Proves the import batch RPC in ONE transaction that is rolled back at the end,
# so it can be run against any database (including production) with zero residue.
#
#   PGHOST=... PGUSER=... PGPASSWORD=... ./scripts/check-import-batch-rpc.sh
#
# It checks: claim, commit, idempotent retry, gap refusal, foreign-lease refusal,
# table whitelist, and resuming from the committed cursor.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for m in 20261227000001_import_lifecycle 20261227000002_commit_import_batch; do
  sed -e '1,/^BEGIN;$/d' -e '/^COMMIT;$/d' "supabase/migrations/$m.sql" > "$tmp/$m.sql"
done
{
  echo 'BEGIN;'
  cat "$tmp/20261227000001_import_lifecycle.sql"
  cat "$tmp/20261227000002_commit_import_batch.sql"
  sed -e '1,/^BEGIN;$/d' scripts/check-import-batch-rpc.sql | sed -e '/^ROLLBACK;$/d'
  echo 'ROLLBACK;'
} | psql -v ON_ERROR_STOP=1 -q
