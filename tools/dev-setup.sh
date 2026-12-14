#!/usr/bin/env bash
# Fresh local database with the demo company, then start the local API + app.
#   DBURL=postgres://postgres@localhost:5432/fieldtrace_dev tools/dev-setup.sh
# Demo sign-ins (password "fieldtrace"): admin@ / manager@ / tech@demo.fieldtrace
set -euo pipefail
cd "$(dirname "$0")/.."
node tools/fieldtrace-admin.mjs migrate --db-url "$DBURL"
psql "$DBURL" -q -v ON_ERROR_STOP=1 -c "select 1 from public.companies where is_demo" | grep -q 1 \
  || psql "$DBURL" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
for u in admin manager tech casey riley; do node tools/dev-server.mjs --db-url "$DBURL" add-user "$u@demo.fieldtrace" fieldtrace; done
echo "Build the app (cd app && npm run build) then:"
echo "  node tools/dev-server.mjs --db-url \"$DBURL\" --static app/dist   → http://127.0.0.1:54321"
