# Sales page, demo sign-in, enquiries and the vendor console (fresh demo data).
# Needs the app built with the test licence key:  LICENCE_PUBLIC_KEY=$(cat /tmp/ftkeys/good.pub) npm run build
# and a local sign-in for the vendor:  node tools/dev-server.mjs --db-url … add-user david.short60@outlook.com fieldtrace
import asyncio, os, subprocess
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
KEYS = os.environ.get('FT_KEYS', '/tmp/ftkeys')
DB = os.environ.get('PGADMIN', 'postgres://postgres@localhost:5433') + '/' + os.environ.get('FT_DB', 'fieldtrace_dev')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))
def psql(q):
    r = subprocess.run(['psql', DB, '-Atq', '-v', 'ON_ERROR_STOP=1'], input=q, capture_output=True, text=True)
    if r.returncode: raise SystemExit('psql: ' + r.stderr)
    return r.stdout.strip()

async def main():
    subprocess.run(['node', 'tools/dev-server.mjs', '--db-url', DB, 'add-user', 'david.short60@outlook.com', 'fieldtrace'], check=True, capture_output=True)
    async with async_playwright() as p:
        br = await p.chromium.launch()
        errs = []
        def newpage(ctx):
            async def f():
                pg = await ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e))); return pg
            return f()

        # Sales page, signed out ------------------------------------------------------------------------
        ctx = await br.new_context(viewport={'width': 1280, 'height': 900}); pg = await newpage(ctx)
        await pg.goto(B); await pg.wait_for_selector('input[type=email]')
        await pg.click('text=New to Fieldtrace?'); await pg.wait_for_selector('.s-hero h1')
        body = await pg.inner_text('.sales')
        check('sales page: modules, traceability, pricing, hosting options', all(x in body for x in
              ['Quotes & invoices', 'Timesheets', 'hash', 'Price on request', 'Windows app', 'Works with no signal']), body[:300])
        await pg.screenshot(path=f'{SHOTS}/sales-page.png', full_page=True)
        f = pg.locator('.s-form')
        await f.locator('label:has-text("Your name") input').fill('Lee Talbot')
        await f.locator('label:has-text("Company") input').fill('Kwinana Inspection')
        await f.locator('label:has-text("Email") input').fill('Lee@KwinanaInspection.example')
        await f.locator('label:has-text("Technicians") select').select_option('6–15')
        await f.locator('label:has-text("Hosting") select').select_option('hosted')
        await f.locator('label.chk:has-text("Timesheets") input').check()
        await f.locator('textarea').fill('UT and MT mostly. Want to replace spreadsheets.')
        await f.locator('button:has-text("Send")').click(); await pg.wait_for_selector('text=Thanks, Lee.')
        check('enquiry sent and stored', psql("select email || '|' || hosting || '|' || array_to_string(modules, ',') from public.sales_enquiries") == 'lee@kwinanainspection.example|hosted|timesheets')

        # Demo button
        await pg.click('button.s-demo:has-text("Sam")'); await pg.wait_for_selector('text=Expiring and expired', timeout=15000)
        check('demo button signs in as the demo manager', 'Coastline NDT (Demo)' in await pg.inner_text('.topbar') and 'Demo company' in await pg.inner_text('body'))
        check('demo manager has no vendor console', await pg.locator('text=Vendor console').count() == 0)
        await pg.goto(f'{B}/vendor'); await pg.wait_for_timeout(800)
        check('vendor page not reachable for others', await pg.locator('.vendor').count() == 0)

        m = await (await br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True)).new_page()
        await m.goto(f'{B}/welcome'); await m.wait_for_selector('.s-hero h1'); await m.wait_for_timeout(400)
        check('sales page fits a phone', await m.evaluate('document.documentElement.scrollWidth') <= 390)
        await m.screenshot(path=f'{SHOTS}/sales-phone.png')

        # Vendor console ------------------------------------------------------------------------------------
        v = await newpage(await br.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True))
        await v.goto(B); await v.wait_for_selector('input[type=email]')
        await v.fill('input[type=email]', 'david.short60@outlook.com'); await v.fill('input[type=password]', 'fieldtrace')
        await v.click('button:has-text("Sign in")'); await v.wait_for_selector('.vendor', timeout=15000)
        check('vendor with no company lands on the vendor console', 'Hosted customers' in await v.inner_text('.vendor'))
        check('customers list shows the demo', 'Coastline NDT (Demo)' in await v.inner_text('.vendor .tbl'))
        await v.click('text=+ New customer'); await v.wait_for_selector('.modal')
        mo = v.locator('.modal')
        await mo.locator('label:has-text("Company name") input').fill('Pilbara Inspection Services')
        await mo.locator('label:has-text("Admin name") input').fill('Morgan Hale')
        await mo.locator('label:has-text("Admin email") input').fill('ops@pilbarais.example')
        await mo.locator('label:has-text("Seats") input').fill('12')
        await mo.locator('label.chk:has-text("Timesheets") input').check(); await mo.locator('label.chk:has-text("Quotes & invoices") input').check()
        await v.click('.modal-foot >> text=Create account'); await v.wait_for_selector('.notice', timeout=15000)
        note = await v.inner_text('.notice')
        check('customer created and admin invited', 'Pilbara Inspection Services created' in note and 'Invite emailed to ops@pilbarais.example' in note, note)
        row = v.locator('tr:has-text("Pilbara Inspection Services")')
        chips = await row.inner_text()
        check('new customer: base + chosen modules with trial end', 'Reports' in chips and 'Timesheets' in chips and 'Quotes & invoices' in chips and 'Equipment' not in chips, chips)
        await row.click(); await v.wait_for_selector('.modal .vmods')
        await v.locator('input[aria-label="Equipment on"]').check()
        await v.click('text=+1 year on active modules')
        await v.locator('.modal label:has-text("Reason") input').fill('Paid annual — INV-0001')
        await v.click('.modal-foot >> text=/Save \\d+ change/'); await v.wait_for_selector('.modal', state='detached')
        await v.wait_for_timeout(600)
        check('modules switched on and extended a year', psql("""select count(*) from public.company_modules cm join public.companies c on c.id = cm.company_id
            where c.name = 'Pilbara Inspection Services' and cm.active and cm.valid_until > current_date + 360""") == '4')
        # The invited admin can sign in and set up
        link = None
        for line in open('/tmp/devserver.log').read().splitlines()[::-1]:
            if 'invite link for ops@pilbarais.example' in line: link = line.split(': ', 1)[1]; break
        a = await newpage(await br.new_context())
        await a.goto(link); await a.wait_for_selector('text=choose a password', timeout=10000)
        await a.fill('input[type=password] >> nth=0', 'Pilbara2027!'); await a.fill('input[type=password] >> nth=1', 'Pilbara2027!')
        await a.click('button:has-text("Save password")'); await a.wait_for_timeout(3000)
        check('new customer admin signs in to their own company', 'Pilbara Inspection Services' in await a.inner_text('body'))

        # Licence keys
        await v.click('.tabbar >> text=Licence keys')
        await v.locator('.keyload input[type=file]').set_input_files(f'{KEYS}/wrong.pem')
        await v.locator('label:has-text("Company (as it should appear)") input').fill('Goldfields NDT')
        await v.locator('label.chk:has-text("Timesheets") input').check()
        await v.click('button:has-text("Issue key")'); await v.wait_for_timeout(800)
        check('a key that does not match the app is refused', 'right signing key' in await v.inner_text('.vendor') and psql('select count(*) from public.issued_licences') == '0')
        await v.locator('.keyload input[type=file]').set_input_files(f'{KEYS}/good.pem'); await v.wait_for_timeout(300)
        await v.locator('label:has-text("Installation") select').select_option('local')
        await v.click('button:has-text("Issue key")'); await v.wait_for_selector('.keyout')
        token = await v.locator('.keyout textarea').input_value()
        dec = subprocess.run(['node', 'tools/fieldtrace-admin.mjs', 'decode', token], capture_output=True, text=True).stdout
        check('issued key decodes with the right contents', '"company": "Goldfields NDT"' in dec and '"deployment": "local"' in dec and 'timesheets' in dec, dec[:300])
        check('issued key registered', psql("select company_name || '|' || deployment || '|' || issued_by from public.issued_licences") == 'Goldfields NDT|local|david.short60@outlook.com')
        check('signing key never sent to the server', psql("select count(*) from public.issued_licences where token like '%PRIVATE%'") == '0')
        await v.screenshot(path=f'{SHOTS}/vendor-licences.png', full_page=True)

        # Enquiries + log
        await v.click('.tabbar >> text=Enquiries'); await v.wait_for_selector('.enq-item')
        check('enquiry visible to the vendor', 'Kwinana Inspection' in await v.inner_text('.enq-item'))
        await v.locator('.enq-item select').select_option('contacted'); await v.wait_for_timeout(600)
        check('enquiry status updated', psql('select status from public.sales_enquiries') == 'contacted')
        await v.click('.tabbar >> text=Log'); await v.wait_for_selector('.history li')
        log = await v.inner_text('.history')
        check('vendor log lists account, invite and module changes', 'Created Pilbara Inspection Services' in log and 'Invite emailed' in log and 'Paid annual' in log, log[:400])

        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
