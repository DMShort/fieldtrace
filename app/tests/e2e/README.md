# Browser tests

Run against the local dev server with the demo company loaded
(see docs/DEVELOPMENT.md). Needs Python + Playwright
(`pip install playwright && playwright install chromium`).

```bash
tools/dev-reset.sh                         # fresh demo data first (PGADMIN=...)
python app/tests/e2e/job_pack.py           # job pack, field changes, PT worksheet
python app/tests/e2e/combined_report.py    # combined report → review → issue → PDF → revise (run after job_pack.py)
```

`FT_URL` overrides the server address, `FT_SHOTS` where screenshots go.
Run them in order on freshly reset demo data.
