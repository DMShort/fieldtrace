# Branding & export browser test (fresh demo data): admin sets logo, colour, footer and accreditation on the Company
# page (live preview) → an issued UT report carries logo, colour, footer and the accreditation (UT accredited) →
# changing branding afterwards leaves the issued copy alone; a sent quote is branded without accreditation;
# full data export ZIP (records, documents, files, audit with chain check) is downloaded and recorded.
import asyncio, io, json, os, subprocess, zipfile
from PIL import Image
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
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
def png(w, h, colour):
    im = Image.new('RGBA', (w, h), (0, 0, 0, 0)); im.paste(colour, (0, h // 4, w, 3 * h // 4))
    b = io.BytesIO(); im.save(b, 'PNG'); return b.getvalue()

ISSUE = """
update public.company_members m set user_id = u.id from auth.users u where lower(u.email) = lower(m.invite_email) and m.user_id is null;
""" + as_user('casey@demo.fieldtrace') + """
do $$
declare ws uuid; co uuid; job uuid; item uuid; rep uuid;
begin
  select id, company_id into job, co from public.jobs where title like 'Digester 3%';
  select id into item from public.job_pack_items where job_id = job order by seq limit 1;
  ws := public.start_worksheet(item);
  update public.worksheets set content = content || '{"temperature":"24","couplant":"Gel","probe":"5 MHz dual","cal_block":"Step wedge","cal_check":"OK / OK"}' where id = ws;
  insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (co, ws, 1, '{"location":"A1","value":"12.1"}');
  insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) select co, ws, id from public.equipment where serial_no = 'TG5-40912';
  perform public.complete_worksheet(ws);
  insert into public.reports (company_id, job_id, title) values (co, job, 'Digester 3 — branded') returning id into rep;
  insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (co, rep, ws, 1);
  perform public.submit_report(rep);
end $$;
""" + as_user('manager@demo.fieldtrace') + """
select public.review_report((select id from public.reports where title = 'Digester 3 — branded'), true);
select public.issue_report((select id from public.reports where title = 'Digester 3 — branded'), 'Westbay QA');
"""

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h}, timezone_id='Australia/Perth', accept_downloads=True)
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        casey = await session(br, 'casey@demo.fieldtrace')
        check('technicians have no Company page', await casey.locator('nav a[href="/company"]').count() == 0)

        alex = await session(br, 'admin@demo.fieldtrace')
        await alex.wait_for_selector('text=Hours this week')
        check('manager overview on the admin dashboard (reporting, hours, money)', await alex.locator('.overview .card:has-text("Money")').count() == 1 and await alex.locator('.overview .card:has-text("Reporting")').count() == 1)
        check('technicians don\'t get the manager overview', await casey.locator('.overview').count() == 0)
        await alex.click('nav a[href="/company"]'); await alex.wait_for_selector('text=Branding on documents')
        await alex.locator('input[aria-label="Logo file"]').set_input_files({'name': 'logo.png', 'mimeType': 'image/png', 'buffer': png(600, 160, (11, 83, 148, 255))})
        await alex.wait_for_function("!!document.querySelector('.brand-preview img.p-logo')?.naturalWidth", timeout=15000)
        check('logo uploaded and shown in the preview', psql("select logo_path like id || '/%' from public.companies where is_demo") == 't')
        await alex.fill('input[aria-label="Brand colour hex"]', '#0b5394')
        await alex.locator('.card:has-text("Branding on documents") textarea').fill('Results relate only to the items tested. Acme NDT Pty Ltd.')
        prev = await alex.locator('.brand-preview .paper').get_attribute('style') or ''
        check('preview follows the colour and footer live', '#0b5394' in prev and 'Results relate only' in await alex.inner_text('.brand-preview'), prev)
        await alex.click('button:has-text("Save branding")'); await alex.wait_for_timeout(600)
        check('branding saved', psql("select brand_colour || '|' || left(report_footer, 14) from public.companies where is_demo") == '#0b5394|Results relate')

        acc = alex.locator('.card:has-text("Accredited techniques")')
        await acc.locator('textarea').fill('Accredited for compliance with ISO/IEC 17025 – Testing. Accreditation No. 12345.')
        await acc.get_by_role('checkbox', name='UT', exact=True).check()
        await acc.locator('input[aria-label="Mark file"]').set_input_files({'name': 'mark.png', 'mimeType': 'image/png', 'buffer': png(200, 200, (0, 0, 0, 255))})
        await alex.wait_for_timeout(1200)
        await acc.locator('button:has-text("Save accreditation")').click(); await alex.wait_for_timeout(600)
        check('accreditation saved (UT, mark)', psql("select accredited_methods::text || '|' || (accreditation_logo_path is not null) from public.companies where is_demo") == '{UT}|true')
        await alex.screenshot(path=f'{SHOTS}/branding-company.png', full_page=True)

        # Issued report carries the brand
        psql(ISSUE)
        rep = psql("select r.id || '/issued/' || i.id from public.reports r join public.report_issues i on i.report_id = r.id where r.title = 'Digester 3 — branded'")
        await alex.goto(f'{B}/reports/{rep}'); await alex.wait_for_selector('.paper')
        await alex.wait_for_function("!!document.querySelector('.paper img.p-logo')?.naturalWidth", timeout=15000)
        style = await alex.locator('article.paper').first.get_attribute('style') or ''
        txt = await alex.inner_text('article.paper')
        check('issued report: logo, colour, footer', '#0b5394' in style and 'Results relate only to the items tested' in txt, style)
        check('issued report: accreditation statement and mark (UT is accredited)', 'Accreditation No. 12345' in txt and await alex.locator('.p-accred img').count() == 1, txt[:300])
        check('issued copy still verifies', psql(as_user('manager@demo.fieldtrace') + "select public.verify_issue(i.id) from public.report_issues i join public.reports r on r.id = i.report_id where r.title = 'Digester 3 — branded'").splitlines()[-1] == 't')
        await alex.screenshot(path=f'{SHOTS}/branding-report.png', full_page=True)

        # Later changes don't touch the issued copy
        psql("update public.companies set brand_colour = '#aa0000', accredited_methods = '{}' where is_demo")
        await alex.reload(); await alex.wait_for_selector('.paper'); await alex.wait_for_timeout(500)
        style = await alex.locator('article.paper').first.get_attribute('style') or ''
        check('changing branding later leaves the issued report as issued', '#0b5394' in style and 'Accreditation No. 12345' in await alex.inner_text('article.paper'), style)
        psql("update public.companies set brand_colour = '#0b5394', accredited_methods = '{UT}' where is_demo")

        # Sent quote: branded, never accredited
        qi = psql(as_user('manager@demo.fieldtrace') + """
          insert into public.quotes (company_id, client_id, title, rate_card_id, valid_until)
            select c.company_id, c.id, 'Branded quote', (select id from public.rate_cards where client_id is null limit 1), current_date + 30 from public.clients c where c.name = 'Harbour Fabrication';
          insert into public.quote_lines (company_id, quote_id, seq, kind, description, quantity, unit, rate)
            select company_id, id, 1, 'mobilisation', 'Mobilisation', 1, 'lot', 450 from public.quotes where title = 'Branded quote';
          select 'quotes/' || id || '/sent/' || public.send_quote(id, 'Harbour Fab') from public.quotes where title = 'Branded quote';""").splitlines()[-1]
        await alex.goto(f'{B}/{qi}'); await alex.wait_for_selector('.paper')
        await alex.wait_for_function("!!document.querySelector('.paper img.p-logo')?.naturalWidth", timeout=15000)
        qt = await alex.inner_text('article.paper')
        check('sent quote: logo and footer, no accreditation', 'Results relate only' in qt and 'Accreditation No.' not in qt, qt[:300])

        # Full data export
        await alex.goto(f'{B}/company'); await alex.wait_for_selector('text=Export all data')
        async with alex.expect_download(timeout=60000) as dl:
            await alex.click('button:has-text("Export all data (ZIP)")')
        d = await dl.value
        path = f'{SHOTS}/fieldtrace-export.zip'; await d.save_as(path)
        check('export file name', d.suggested_filename.startswith('Fieldtrace export') and d.suggested_filename.endswith('.zip'), d.suggested_filename)
        z = zipfile.ZipFile(path); names = z.namelist()
        jobs = json.loads(z.read('records/jobs.json'))
        check('records as CSV and JSON', 'records/jobs.csv' in names and any(j['title'].startswith('Digester 3') for j in jobs) and 'records/companies.json' in names)
        issues = [n for n in names if n.startswith('documents/report_issues/')]
        doc = json.loads(z.read(issues[0])) if issues else {}
        import hashlib
        check('issued report in documents/ with its hash', issues and doc.get('content_hash') and doc['snapshot']['company'].get('brand_colour') == '#0b5394', issues)
        check('logo and mark files included', sum(1 for n in names if n.startswith('files/branding/')) == 2, [n for n in names if n.startswith('files/')])
        audit = json.loads(z.read('audit/audit_trail.json'))
        check('audit trail included, oldest first, with names', len(audit) > 20 and audit[0]['id'] < audit[-1]['id'] and any(a['user_name'] for a in audit))
        check('README explains the export and the chain check', b'verified intact' in z.read('README.txt'))
        csv = z.read('records/companies.csv').decode('utf-8-sig')
        check('CSV opens in a spreadsheet (BOM, header row)', csv.splitlines()[0].startswith('id,') or ',name,' in csv.splitlines()[0], csv[:120])
        await alex.wait_for_selector('text=Downloaded:')
        check('export recorded with chain check', psql("select count(*) || '|' || bool_and(audit_chain_ok) || '|' || bool_and(finished_at is not null) from public.data_exports") == '1|true|true')
        check('export shown in history', 'records' in await alex.inner_text('.export-hist'))

        errs = casey.errs + alex.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
