#!/usr/bin/env bash
# Runs all database tests on throw-away plain PostgreSQL databases.
# Usage: PGADMIN=postgres://user@host:port supabase/tests/run.sh
#   (needs permission to create and drop databases ft_test_*)
set -euo pipefail
cd "$(dirname "$0")/../.."
BASE="${PGADMIN:?set PGADMIN to a server URL without a database name, e.g. postgres://postgres@localhost:5432}"
psql "$BASE/postgres" -tc "select 1" >/dev/null || { echo "Cannot reach PostgreSQL at $BASE"; exit 1; }
fresh() { psql "$BASE/postgres" -q -c "drop database if exists $1" -c "create database $1" >/dev/null; node tools/fieldtrace-admin.mjs migrate --db-url "$BASE/$1" >/dev/null; }

echo "── smoke (foundation, security rules, audit chain, licences)"
fresh ft_test_smoke
psql "$BASE/ft_test_smoke" -X -q -v ON_ERROR_STOP=1 -f supabase/tests/smoke.sql > /tmp/ft_smoke.out 2>&1 || { cat /tmp/ft_smoke.out; exit 1; }
grep -q "tamper_detected" /tmp/ft_smoke.out && echo "PASS  smoke script completed (expected refusals shown in /tmp/ft_smoke.out)"

echo "── reports workflow"
fresh ft_test_reports
psql "$BASE/ft_test_reports" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
psql "$BASE/ft_test_reports" -X -q -f supabase/tests/reports.sql 2>&1 | grep -v '^$'

echo "── equipment register"
fresh ft_test_equipment
psql "$BASE/ft_test_equipment" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
psql "$BASE/ft_test_equipment" -X -q -f supabase/tests/equipment.sql 2>&1 | grep -v '^$'

echo "── company limits"
fresh ft_test_limits
psql "$BASE/ft_test_limits" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
psql "$BASE/ft_test_limits" -X -q -f supabase/tests/limits.sql 2>&1 | grep -v '^$'

echo "── UT weld / ET / MFL templates"
fresh ft_test_templates
psql "$BASE/ft_test_templates" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
psql "$BASE/ft_test_templates" -X -q -f supabase/tests/templates.sql 2>&1 | grep -v '^$'

echo "── timesheets"
fresh ft_test_timesheets
psql "$BASE/ft_test_timesheets" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
psql "$BASE/ft_test_timesheets" -X -q -f supabase/tests/timesheets.sql 2>&1 | grep -v '^$'

echo "── permissions"
fresh ft_test_permissions
psql "$BASE/ft_test_permissions" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
psql "$BASE/ft_test_permissions" -X -q -f supabase/tests/permissions.sql 2>&1 | grep -v '^$'

echo "── attachments"
fresh ft_test_attachments
psql "$BASE/ft_test_attachments" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
psql "$BASE/ft_test_attachments" -X -q -f supabase/tests/attachments.sql 2>&1 | grep -v '^$'

echo "── commercial"
fresh ft_test_commercial
psql "$BASE/ft_test_commercial" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
psql "$BASE/ft_test_commercial" -X -q -f supabase/tests/commercial.sql 2>&1 | grep -v '^$'

echo "── sales / demo / vendor"
fresh ft_test_sales
psql "$BASE/ft_test_sales" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql
psql "$BASE/ft_test_sales" -X -q -f supabase/tests/sales.sql 2>&1 | grep -v '^$'

echo "── procedures"
fresh ft_test_procedures
psql "$BASE/ft_test_procedures" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_procedures" -X -q -f supabase/tests/procedures.sql 2>&1 | grep -v '^$'
echo "── branding & export"
fresh ft_test_branding
psql "$BASE/ft_test_branding" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_branding" -X -q -f supabase/tests/branding.sql 2>&1 | grep -v '^$'
echo "── manager dashboard"
fresh ft_test_dashboard
psql "$BASE/ft_test_dashboard" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_dashboard" -X -q -f supabase/tests/dashboard.sql 2>&1 | grep -v '^$'
echo "── sending to clients"
fresh ft_test_sharing
psql "$BASE/ft_test_sharing" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_sharing" -X -q -f supabase/tests/sharing.sql 2>&1 | grep -v '^$'
echo "── scheduling"
fresh ft_test_sched
psql "$BASE/ft_test_sched" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_sched" -X -q -f supabase/tests/scheduling.sql 2>&1 | grep -v '^$'
echo "── accounting export"
fresh ft_test_acct
psql "$BASE/ft_test_acct" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_acct" -X -q -f supabase/tests/accounting.sql 2>&1 | grep -v '^$'
echo "── raw data"
fresh ft_test_raw
psql "$BASE/ft_test_raw" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_raw" -X -q -f supabase/tests/raw_data.sql 2>&1 | grep -v '^$'
echo "── seats"
fresh ft_test_seats
psql "$BASE/ft_test_seats" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_seats" -X -q -f supabase/tests/seats.sql 2>&1 | grep -v '^$'
echo "── local links"
fresh ft_test_local
psql "$BASE/ft_test_local" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_local" -X -q -f supabase/tests/local_links.sql 2>&1 | grep -v '^$'
echo "── preview"
fresh ft_test_preview
psql "$BASE/ft_test_preview" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_preview" -X -q -f supabase/tests/preview.sql 2>&1 | grep -v '^$'
echo "── import"
fresh ft_test_import
psql "$BASE/ft_test_import" -q -v ON_ERROR_STOP=1 -f supabase/seed/demo.sql > /dev/null
psql "$BASE/ft_test_import" -X -q -f supabase/tests/import.sql 2>&1 | grep -v '^$'
