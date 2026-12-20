# Raw data browser test (fresh demo data): technician records a failing check (fail shown live, saved as fail),
# links this morning's passing check on a worksheet, applies the approved uncertainty budget, edits a reading;
# cell history shows who changed what; the issued report and its PDF quote the uncertainty; manager sees budgets;
# without the module the page is locked.
import asyncio, os, subprocess
from playwright.async_api import async_playwright
from pypdf import PdfReader

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
DB = os.environ.get('PGADMIN', 'postgres://postgres@localhost:5433') + '/' + os.environ.get('FT_DB', 'fieldtrace_dev')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))
def psql(q):
    r = subprocess.run(['psql', DB, '-Atq', '-v', 'ON_ERROR_STOP=1'], input=q, capture_output=True, text=True)
    if r.returncode: raise SystemExit('psql: ' + r.stderr)
    return r.stdout.strip()
def as_user(email):
    return f"select set_config('request.jwt.claims', json_build_object('sub', (select user_id from public.company_members where invite_email = '{email}'), 'role', 'authenticated')::text, false);\n"

async def session(br, email):
    ctx = await br.new_context(viewport={'width': 1280, 'height': 900}, timezone_id='Australia/Perth', accept_downloads=True)
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def main():
    psql("update public.company_members m set user_id = u.id from auth.users u where lower(u.email) = lower(m.invite_email) and m.user_id is null;")
    ws = psql(as_user('casey@demo.fieldtrace') + """
      select public.start_worksheet((select id from public.job_pack_items where job_id = (select id from public.jobs where title like 'Digester 3%') order by seq limit 1));""").splitlines()[-1]
    psql(f"""insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) select company_id, '{ws}', id from public.equipment where serial_no = 'TG5-40912';
             insert into public.worksheet_rows (company_id, worksheet_id, seq, data) select company_id, '{ws}', 1, '{{"location":"A1","value":"12.1"}}' from public.worksheets where id = '{ws}';""")
    async with async_playwright() as p:
        br = await p.chromium.launch()
        casey = await session(br, 'casey@demo.fieldtrace')

        # A failing check for the yoke
        await casey.goto(f'{B}/raw-data'); await casey.wait_for_selector('text=Verification checks')
        check('this morning’s checks listed', 'Thickness gauge' in await casey.inner_text('.list') and 'Pass' in await casey.inner_text('.list'))
        await casey.click('text=Record a check'); await casey.wait_for_selector('.modal')
        await casey.select_option('.modal select >> nth=0', label='AC yoke Magnetic Co Y-7 s/n Y7-2231')
        check('yoke preset: lift test at least 4.5 kg', await casey.locator('.modal input[aria-label="Check point"]').first.input_value() == 'Lift test (AC)'
              and await casey.locator('.modal select[aria-label="Pass if"]').first.input_value() == 'at_least')
        await casey.fill('.modal input[aria-label="Reading"]', '3.8')
        check('fail shown live', await casey.locator('.modal .check-verdict >> text=Fail').count() == 1)
        await casey.click('.modal button:has-text("Save check")'); await casey.wait_for_selector('.modal', state='detached')
        check('saved as a fail', psql("select passed from public.equipment_verifications v join public.equipment e on e.id = v.equipment_id where e.serial_no = 'Y7-2231' order by v.created_at desc limit 1") == 'f')

        # Worksheet panel
        await casey.goto(f'{B}/worksheets/{ws}'); await casey.wait_for_selector('.ws-rawdata')
        check('worksheet warns: no before-use check linked', 'no before-use check linked' in await casey.inner_text('.ws-rawdata'))
        await casey.click('.ws-rawdata button:has-text("Link today’s check as before")'); await casey.wait_for_selector('.ws-rawdata >> text=Before:')
        check('this morning’s check linked as the before check', 'pass' in await casey.inner_text('.ws-rawdata') and 'no before-use check linked' not in await casey.inner_text('.ws-rawdata'))
        await casey.select_option('.ws-rawdata select[aria-label="Use budget"]', index=1); await casey.wait_for_selector('.ws-rawdata >> text=±0.060 mm')
        check('uncertainty from the approved budget', psql(f"select content ->> 'uncertainty' from public.worksheets where id = '{ws}'").startswith('±0.060 mm (k = 2, about 95 %) — UT thickness'))
        psql(as_user('casey@demo.fieldtrace') + f"update public.worksheet_rows set data = '{{\"location\":\"A1\",\"value\":\"12.4\"}}' where worksheet_id = '{ws}';")
        await casey.reload(); await casey.wait_for_selector('.ws-rawdata')
        await casey.click('.ws-rawdata button:has-text("Cell history")'); await casey.wait_for_selector('.cell-hist')
        h = await casey.inner_text('.cell-hist')
        check('cell history: reading 12.1 → 12.4 by Casey', 'Reading' in h and '12.1' in h and '12.4' in h and 'Casey Nguyen' in h, h)
        await casey.keyboard.press('Escape')

        # Through to the issued report
        fill = """update public.worksheets set content = content || '{"temperature":"24","couplant":"Gel","probe":"5 MHz dual","cal_block":"Step wedge SW-05","cal_check":"2.50 / 12.50 mm OK before and after"}' where id = '%s';""" % ws
        psql(as_user('casey@demo.fieldtrace') + fill + f"select public.complete_worksheet('{ws}');"
             + f"insert into public.reports (company_id, job_id, title) select company_id, job_id, 'Digester 3 — uncertainty' from public.worksheets where id = '{ws}';"
             + f"insert into public.report_sections (company_id, report_id, worksheet_id, seq) select company_id, (select id from public.reports where title = 'Digester 3 — uncertainty'), '{ws}', 1 from public.worksheets where id = '{ws}';"
             + "select public.submit_report((select id from public.reports where title = 'Digester 3 — uncertainty'));"
             + as_user('manager@demo.fieldtrace')
             + "select public.review_report((select id from public.reports where title = 'Digester 3 — uncertainty'), true);"
             + "select public.issue_report((select id from public.reports where title = 'Digester 3 — uncertainty'), 'Westbay QA');")
        rep = psql("select r.id || '/issued/' || i.id from public.reports r join public.report_issues i on i.report_id = r.id where r.title = 'Digester 3 — uncertainty'")
        sam = await session(br, 'manager@demo.fieldtrace')
        await sam.goto(f'{B}/reports/{rep}'); await sam.wait_for_selector('.paper')
        check('issued report quotes the measurement uncertainty', 'Measurement uncertainty' in await sam.inner_text('.paper') and '±0.060 mm' in await sam.inner_text('.paper'))
        async with sam.expect_download(timeout=60000) as dl:
            await sam.click('button:has-text("Download PDF")')
        text = '\n'.join(pg.extract_text() for pg in PdfReader(await (await dl.value).path()).pages)
        flat = ' '.join(text.split())
        check('and so does its PDF', 'Measurement uncertainty' in flat and '0.060 mm' in flat, flat[:600])

        await sam.goto(f'{B}/raw-data'); await sam.click('text=Uncertainty budgets'); await sam.wait_for_selector('.budget-u')
        check('budget list shows U', '±0.060 mm' in await sam.inner_text('.list'))

        # Module off: locked
        psql("update public.company_modules set active = false where module_key = 'raw_data'")
        await sam.goto(f'{B}/raw-data'); await sam.wait_for_timeout(1200)
        check('without the module the page is locked', await sam.locator('text=Record a check').count() == 0)
        await sam.goto(f'{B}/worksheets/{ws}'); await sam.wait_for_timeout(1200)
        check('and worksheets have no raw data panel', await sam.locator('.ws-rawdata').count() == 0)
        psql("update public.company_modules set active = true where module_key = 'raw_data'")

        errs = casey.errs + sam.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
