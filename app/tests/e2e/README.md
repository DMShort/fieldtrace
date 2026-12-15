# Browser tests

Run against the local dev server with the demo company loaded
(see docs/DEVELOPMENT.md). Needs Python + Playwright
(`pip install playwright && playwright install chromium`).

```bash
PGADMIN=postgres://postgres@localhost:5432 app/tests/e2e/run_all.sh   # all of them, fresh demo data each time
# or individually after tools/dev-reset.sh:
#   job_pack.py → combined_report.py · equipment.py · limits.py · mfl_floor.py
```

`FT_URL` overrides the server address, `FT_SHOTS` where screenshots go.
Run them in order on freshly reset demo data.
