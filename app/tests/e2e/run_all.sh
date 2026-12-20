#!/usr/bin/env bash
# Runs every browser test, each on freshly reset demo data.
#   PGADMIN=postgres://postgres@localhost:5432 app/tests/e2e/run_all.sh   (dev server must be running on that DB)
set -uo pipefail
cd "$(dirname "$0")/../../.."
DB="${FT_DB:-fieldtrace_dev}"
fail=0
curl -sf "${FT_URL:-http://127.0.0.1:54321}/config.json" >/dev/null || { echo "✖ Dev server not reachable at ${FT_URL:-http://127.0.0.1:54321} — start tools/dev-server.mjs first"; exit 1; }
run() { PGADMIN="$PGADMIN" tools/dev-reset.sh "$DB" >/dev/null; for t in "$@"; do printf '%-22s ' "$t"; python3 "app/tests/e2e/$t.py" 2>&1 | tail -1; [ "${PIPESTATUS[0]}" = 0 ] || fail=1; done; }
run job_pack combined_report     # combined_report continues from job_pack
run equipment
run limits
run mfl_floor
run sub_techniques
run flexible_items
run timesheets
run report_permissions
run photos
run invites
run commercial
run offline
run sales
run procedures
run branding
run sharing
run schedule
run accounting
run pdf
run rawdata
run thickness_grid              # needs WebGL (SwiftShader) for the 3D view
run import_data
run app_install
exit $fail
