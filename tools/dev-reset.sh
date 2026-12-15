#!/usr/bin/env bash
# Drop and recreate the local demo database (for repeatable browser tests).
#   PGADMIN=postgres://postgres@localhost:5432 tools/dev-reset.sh [dbname]
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${1:-fieldtrace_dev}"
# WITH (FORCE) closes open connections (e.g. a running dev server) so the drop can't silently fail.
psql "$PGADMIN/postgres" -q -v ON_ERROR_STOP=1 -c "drop database if exists $DB with (force)" -c "create database $DB" 2>&1 | grep -v NOTICE || true
psql "$PGADMIN/$DB" -tc "select 1 where not exists (select 1 from pg_namespace where nspname = 'ft')" | grep -q 1 \
  || { echo "✖ $DB was not recreated"; exit 1; }
DBURL="$PGADMIN/$DB" tools/dev-setup.sh > /dev/null
echo "✔ $DB reset with demo data"
