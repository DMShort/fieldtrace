# Browser tests

Run against the local dev server with the demo company loaded
(see docs/DEVELOPMENT.md). Needs Python + Playwright
(`pip install playwright && playwright install chromium`).

```bash
python app/tests/e2e/report_editor.py      # milestone 2: report editor
python app/tests/e2e/report_workflow.py    # milestone 3: sign → review → issue → revise
```

`FT_URL` overrides the server address, `FT_SHOTS` where screenshots go.
Each run creates new reports on the demo job, so it can be repeated.
