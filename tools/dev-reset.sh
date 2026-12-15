#!/usr/bin/env bash
# Drop and recreate the local demo database (for repeatable browser tests).
#   PGADMIN=postgres://postgres@localhost:5432 tools/dev-reset.sh [dbname]
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${1:-fieldtrace_dev}"
psql "$PGADMIN/postgres" -q -c "drop database if exists $DB" -c "create database $DB" 2>&1 | grep -v NOTICE || true
DBURL="$PGADMIN/$DB" tools/dev-setup.sh > /dev/null
echo "✔ $DB reset with demo data"
