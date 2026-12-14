#!/usr/bin/env bash
# Runs the migrations + smoke test on a throw-away plain PostgreSQL database.
# Usage: DBURL=postgres://user@host:port/dbname supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
node tools/fieldtrace-admin.mjs migrate --db-url "$DBURL"
psql "$DBURL" -X -v ON_ERROR_STOP=1 -f supabase/tests/smoke.sql
