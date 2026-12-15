# Quotes & invoices browser test (fresh demo data): quote from the rate card → send → accept (job + pack) →
# approved time → invoice from the job → issue → tax invoice PDF → payment → credit note; prices hidden from technicians.
import asyncio, os, subprocess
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

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h}, timezone_id='Australia/Perth')
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def blur_fill(pg, loc, v):
    await loc.fill(v); await loc.blur(); await pg.wait_for_timeout(450)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')

        # Quote ------------------------------------------------------------------------------------------
        await sam.click('nav >> text=Quotes & invoices'); await sam.click('button:has-text("New quote")'); await sam.wait_for_selector('.modal')
        await sam.locator('.modal label.field:has-text("Client") select').select_option(label='Harbour Fabrication')
        await sam.locator('.modal label.field:has-text("Title") input').fill('Spool S-200 weld NDT')
        await sam.click('.modal-foot >> text=Create'); await sam.wait_for_selector('.lines'); await sam.wait_for_timeout(500)
        check('quote numbered', 'Q-' in await sam.inner_text('h1'), await sam.inner_text('h1'))
        await sam.click('text=+ From rate card'); await sam.click('.modal li:has-text("ordinary time") >> text=Add'); await sam.wait_for_timeout(600)
        await sam.click('text=+ From rate card'); await sam.click('.modal li:has-text("Mobilisation") >> text=Add'); await sam.wait_for_timeout(600)
        await blur_fill(sam, sam.locator('.lines-tbl tbody tr').nth(0).locator('input[aria-label=Quantity]'), '16')
        await sam.click('.lines >> text=+ Line'); await sam.wait_for_timeout(600)
        row = sam.locator('.lines-tbl tbody tr').nth(2)
        await blur_fill(sam, row.locator('input[aria-label=Description]'), 'UT of butt welds W1–W12')
        await row.locator('select[aria-label=Unit]').select_option('lot'); await sam.wait_for_timeout(400)
        await blur_fill(sam, row.locator('input[aria-label=Rate]'), '1200')
        await row.locator('select[aria-label="Adds to job pack"]').select_option(label='Adds to job pack: UT — Welds'); await sam.wait_for_timeout(500)
        await blur_fill(sam, sam.locator('.lines-tbl tbody tr').nth(2).locator('input[aria-label="What to test"]'), 'Spool S-200 butt welds W1–W12')
        foot = await sam.inner_text('.lines-tbl tfoot')
        check('quote totals: $3,650 + GST = $4,015', '$3,650.00' in foot and '$365.00' in foot and '$4,015.00' in foot, foot)
        await sam.screenshot(path=f'{SHOTS}/commercial-quote.png', full_page=True)
        await sam.click('button:has-text("Send to client…")'); await sam.fill('.modal input', 'Harbour Fab purchasing'); await sam.click('.modal-foot >> text=Send'); await sam.wait_for_timeout(800)
        check('sent: locked', 'Sent' in await sam.inner_text('.workflow') and await sam.locator('.lines-tbl input').count() == 0)
        await sam.click('.workflow >> text=Rev 0'); await sam.wait_for_selector('.paper')
        paper = await sam.inner_text('.paper')
        check('quote copy: quotation, client, total, terms', 'Quotation' in paper and 'Harbour Fabrication' in paper and '$4,015.00' in paper and 'Minimum 4 hours' in paper, paper[:500])
        await sam.screenshot(path=f'{SHOTS}/commercial-quote-paper.png', full_page=True)
        await sam.go_back(); await sam.wait_for_selector('.workflow')
        await sam.click('button:has-text("Client accepted…")'); await sam.locator('.modal label.field:has-text("Client PO") input').fill('PO-77120')
        await sam.click('.modal-foot >> text=Accept and create job'); await sam.wait_for_selector('.pack-item', timeout=10000); await sam.wait_for_timeout(500)
        job_url = sam.url
        body = await sam.inner_text('body')
        check('accepted → job with PO and the quoted technique in the pack', 'PO-77120' in body and 'Spool S-200 butt welds W1–W12' in body, body[:600])

        # Approved time on the job (set up directly) --------------------------------------------------------
        job_id = job_url.rstrip('/').split('/')[-1]
        casey = await session(br, 'casey@demo.fieldtrace')
        psql(f"insert into public.job_members (job_id, member_id, company_id) select '{job_id}', id, company_id from public.company_members where invite_email = 'casey@demo.fieldtrace';")
        psql(as_user('casey@demo.fieldtrace') + f"""
          insert into public.time_entries (company_id, member_id, job_id, activity, started_at, ended_at, source)
          select m.company_id, m.id, '{job_id}', v.a::public.time_activity, v.s::timestamptz, v.e::timestamptz, 'manual' from public.company_members m,
            (values ('travel', '2026-12-14 06:00+08', '2026-12-14 07:00+08'), ('on_site', '2026-12-14 07:00+08', '2026-12-14 17:00+08'),
                    ('on_site', '2026-12-12 08:00+08', '2026-12-12 12:00+08')) v(a, s, e)
           where m.invite_email = 'casey@demo.fieldtrace';
          select public.submit_week('2026-12-07'); select public.submit_week('2026-12-14');""")
        psql(as_user('manager@demo.fieldtrace') + """
          select public.review_week((select id from public.company_members where invite_email = 'casey@demo.fieldtrace'), '2026-12-07', true);
          select public.review_week((select id from public.company_members where invite_email = 'casey@demo.fieldtrace'), '2026-12-14', true);""")

        # Invoice ---------------------------------------------------------------------------------------------
        await sam.reload(); await sam.wait_for_selector('.job-commercial'); await sam.wait_for_timeout(600)
        check('job shows approved time waiting to be invoiced', '15.00 h of approved time' in await sam.inner_text('.job-commercial'), await sam.inner_text('.job-commercial'))
        await sam.click('.job-commercial >> text=Create invoice'); await sam.wait_for_selector('.lines'); await sam.wait_for_timeout(600)
        descs = ' | '.join(await sam.locator('.lines-tbl input[aria-label=Description]').evaluate_all('els => els.map(e => e.value)'))
        foot = await sam.inner_text('.lines-tbl tfoot')
        check('draft invoice: quoted lot items + timesheet hours by band (hourly quote line not double-charged)',
              'Mobilisation' in descs and 'UT of butt welds' in descs and 'Travel (Casey' in descs and 'ordinary (Casey' in descs
              and 'overtime (Casey' in descs and 'weekend (Casey' in descs and 'Inspection — ordinary time' not in descs, descs)
        check('invoice total $3,905 + GST = $4,295.50', '$3,905.00' in foot and '$4,295.50' in foot, foot)
        await sam.click('button:has-text("Issue…")'); await sam.fill('.modal input', 'ap@harbourfab.example'); await sam.click('.modal-foot >> text=Issue'); await sam.wait_for_timeout(900)
        h1 = await sam.inner_text('h1')
        check('issued with a tax invoice number', 'INV-' in h1 and 'Issued' in await sam.inner_text('.page-head, .pagehead, body'), h1)
        check('issued invoice locked', await sam.locator('.lines-tbl input').count() == 0)
        await sam.click('text=Open tax invoice (PDF)'); await sam.wait_for_selector('.paper')
        paper = await sam.inner_text('.paper')
        check('tax invoice: ABN, GST, total due, how to pay, PO, job', all(x in paper for x in ['Tax invoice', 'ABN 00 000 000 000', 'GST', '$4,295.50', 'How to pay', 'PO-77120', 'FT-']), paper[:700])
        await sam.screenshot(path=f'{SHOTS}/commercial-invoice-paper.png', full_page=True)
        await sam.emulate_media(media='print'); pdf = await sam.pdf(path=f'{SHOTS}/commercial-invoice.pdf', format='A4', print_background=True); await sam.emulate_media(media='screen')
        check('invoice PDF produced', len(pdf) > 15_000, len(pdf))
        await sam.go_back(); await sam.wait_for_selector('.workflow')
        await sam.click('button:has-text("Record payment…")'); await sam.locator('.modal label.field:has-text("Payment reference") input').fill('EFT 88213')
        await sam.click('.modal-foot >> text=Mark paid'); await sam.wait_for_timeout(800)
        check('payment recorded', 'Paid' in await sam.inner_text('.workflow'))
        await sam.click('button:has-text("Credit note…")'); await sam.fill('.modal input', 'Weekend hours charged in error')
        await sam.click('.modal-foot >> text=Draft credit note'); await sam.wait_for_selector('text=Draft credit note', timeout=10000); await sam.wait_for_timeout(500)
        await sam.click('button:has-text("Issue…")'); await sam.click('.modal-foot >> text=Issue'); await sam.wait_for_timeout(900)
        check('credit note issued with its own number', 'CN-' in await sam.inner_text('h1'), await sam.inner_text('h1'))
        await sam.click('text=Open credit note (PDF)'); await sam.wait_for_selector('.paper')
        cpaper = await sam.inner_text('.paper')
        check('credit note: names the invoice, reason, negative total', 'INV-' in cpaper and 'Weekend hours charged in error' in cpaper and '$4,295.50' in cpaper and '-' in cpaper, cpaper[:600])
        await sam.goto(f'{B}/commercial'); await sam.click('.tabbar >> text=Invoices'); await sam.wait_for_timeout(600)
        lst = await sam.inner_text('.tbl')
        check('invoice list: credited invoice and credit note', 'Credited' in lst and 'credit' in lst, lst)

        # Rate cards
        await sam.click('.tabbar >> text=Rate cards'); await sam.wait_for_selector('.rate-add')
        await sam.locator('.rate-add select[aria-label=Type]').select_option(label='Equipment')
        await sam.fill('.rate-add input[aria-label=Description]', 'PAUT kit hire'); await sam.locator('.rate-add select[aria-label=Unit]').select_option('day')
        await sam.fill('.rate-add input[aria-label=Rate]', '380'); await sam.click('.rate-add >> text=Add'); await sam.wait_for_timeout(600)
        check('rate item added', 'PAUT kit hire' in await sam.inner_text('.grid-side'))

        # Technicians don't see prices
        await casey.goto(job_url); await casey.wait_for_selector('.pack-item'); await casey.wait_for_timeout(500)
        check('technician: no prices on the job', await casey.locator('.job-commercial').count() == 0)
        await casey.goto(f'{B}/commercial'); await casey.wait_for_timeout(600)
        check('technician: quotes page explains prices are restricted', 'visible to managers and office' in await casey.inner_text('body'))

        m = await session(br, 'manager@demo.fieldtrace', 390, 844)
        await m.goto(f'{B}/commercial'); await m.wait_for_timeout(800)
        check('phone: no sideways scroll on the list', await m.evaluate('document.documentElement.scrollWidth') <= 390)

        errs = sam.errs + casey.errs + m.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
