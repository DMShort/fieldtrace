#!/usr/bin/env bash
# Runs local_app.py against the Windows app launcher on Linux (plain Postgres 16 binaries).
# Needs: app built (npm run build with LICENCE_PUBLIC_KEY), a local licence in /tmp/local-lic.txt signed by
# the key in FT_PUBLIC_KEY_FILE. Runs the launcher as the postgres user (Postgres won't run as root).
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../../.." && pwd)
DATA=${FT_LOCAL_DATA:-/tmp/ft-local-e2e}; KEY=${FT_PUBLIC_KEY_FILE:-/tmp/ftkeys/good.pub}
rm -rf "$DATA"; pkill -f "launcher.mjs.*$DATA" 2>/dev/null || true
su postgres -s /bin/bash -c "cd /tmp && nohup node $root/desktop/launcher.mjs --data-dir $DATA --public-key-file $KEY --no-window > $DATA.out 2>&1 &"
for i in $(seq 60); do curl -sf http://127.0.0.1:54380/ >/dev/null && break; sleep 1; done
python3 "$here/local_app.py"; rc=$?
pkill -TERM -f "launcher.mjs.*$DATA" || true; sleep 2
exit $rc
