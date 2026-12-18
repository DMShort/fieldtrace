# Sending to clients browser test (fresh demo data): email an issued report from its client copy → the client opens the
# link with no account (logo via the shared-file route, fingerprint check) → sender sees it was opened → withdraw;
# quote link only; technicians get no Send button; client page on a phone.
import asyncio, io, os, subprocess
from PIL import Image
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
FILES = os.environ.get('FT_FILES', os.path.join(os.path.dirname(__file__), '..', '..', '..', '.fieldtrace-files'))
DB = os.environ.get('PGADMIN', 'postgres://postgres@localhost:5433') + '/' + os.environ.get('FT_DB', 'fieldtrace_dev')
LOG = os.environ.get('FT_DEVLOG', '/tmp/devserver.log')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))
def psql(q):
    r = subprocess.run(['psql', DB, '-Atq', '-v', 'ON_ERROR_STOP=1'], input=q, capture_output=True, text=True)
    if r.returncode: raise SystemExit('psql: ' + r.stderr)
    return r.stdout.strip()
def as_user(email):
    return f"select set_config('request.jwt.claims', json_build_object('sub', (select user_id from public.company_members where invite_email = '{email}'), 'role', 'authenticated')::text, false);\n"

SETUP = """
update public.company_members m set user_id = u.id from auth.users u where lower(u.email) = lower(m.invite_email) and m.user_id is null;
select set_config('ft.change_reason', 'Test logo', false);
update public.companies set logo_path = id || '/branding/logo-e2e.png', brand_colour = '#7a1f5c' where is_demo;
update public.clients set billing_email = 'qa@westbay.example' where name = 'Westbay Alumina';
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
  insert into public.reports (company_id, job_id, title) values (co, job, 'Digester 3 — for Westbay') returning id into rep;
  insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (co, rep, ws, 1);
  perform public.submit_report(rep);
end $$;
""" + as_user('manager@demo.fieldtrace') + """
select public.review_report((select id from public.reports where title = 'Digester 3 — for Westbay'), true);
select public.issue_report((select id from public.reports where title = 'Digester 3 — for Westbay'), 'Westbay QA');
insert into public.quotes (company_id, client_id, title, rate_card_id, valid_until)
  select c.company_id, c.id, 'Shutdown NDT', (select id from public.rate_cards where client_id is null limit 1), current_date + 30 from public.clients c where c.name = 'Harbour Fabrication';
insert into public.quote_lines (company_id, quote_id, seq, kind, description, quantity, unit, rate)
  select company_id, id, 1, 'mobilisation', 'Mobilisation', 1, 'lot', 450 from public.quotes where title = 'Shutdown NDT';
select 'quotes/' || id || '/sent/' || public.send_quote(id, 'Harbour Fab') from public.quotes where title = 'Shutdown NDT';
select r.id || '/issued/' || i.id from public.reports r join public.report_issues i on i.report_id = r.id where r.title = 'Digester 3 — for Westbay';
"""

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h}, timezone_id='Australia/Perth')
    await ctx.add_init_script("window.__mailto = []; window.open = (u) => { window.__mailto.push(String(u)); return null; };")
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def main():
    errs_extra = []
    co = psql("select id from public.companies where is_demo")
    os.makedirs(os.path.join(FILES, 'company-files', co, 'branding'), exist_ok=True)
    im = Image.new('RGB', (600, 160), (122, 31, 92)); b = io.BytesIO(); im.save(b, 'PNG')
    open(os.path.join(FILES, 'company-files', co, 'branding', 'logo-e2e.png'), 'wb').write(b.getvalue())
    out = psql(SETUP).splitlines()
    quote, rep = out[-2], out[-1]
    logpos = os.path.getsize(LOG) if os.path.exists(LOG) else 0
    async with async_playwright() as p:
        br = await p.chromium.launch()
        casey = await session(br, 'casey@demo.fieldtrace')
        await casey.goto(f'{B}/reports/{rep}'); await casey.wait_for_selector('.paper')
        check('technicians have no Send button', await casey.locator('text=Send to client').count() == 0)

        sam = await session(br, 'manager@demo.fieldtrace')
        await sam.goto(f'{B}/reports/{rep}'); await sam.wait_for_selector('.paper')
        await sam.click('button:has-text("Send to client…")'); await sam.wait_for_selector('.modal')
        check('client billing email filled in', await sam.locator('.modal label:has-text("To") input').input_value() == 'qa@westbay.example')
        await sam.fill('.modal label:has-text("CC") input', 'not an email')
        check('bad address blocks sending', await sam.locator('.modal button:has-text("Write email")').is_disabled())
        await sam.fill('.modal label:has-text("CC") input', 'priya@westbay.example')
        await sam.fill('.modal textarea', 'Hi Priya, Digester 3 report attached.')
        await sam.click('.modal button:has-text("Write email")'); await sam.wait_for_selector('.modal >> text=email app should now have')
        url = await sam.locator('input[aria-label="Client link"]').input_value()
        check('sent: link shown', url.startswith(B + '/d/') and len(url.split('/d/')[1]) == 64, url)
        await sam.click('.modal button:has-text("Done")'); await sam.wait_for_selector('.send-history')
        hist = await sam.inner_text('.send-history')
        check('history: email written to, not opened yet', 'Email written to qa@westbay.example' in hist and 'priya@westbay.example' in hist and 'Not opened yet' in hist, hist)
        from urllib.parse import unquote
        mails = await sam.evaluate('window.__mailto')
        m0 = unquote(mails[0]) if mails else ''
        check('opens the user\'s own mail app: to, cc, subject, message and link filled in',
              len(mails) == 1 and m0.startswith('mailto:qa@westbay.example?cc=priya@westbay.example') and 'Report FT-' in m0 and 'Hi Priya, Digester 3 report attached.' in m0 and url in m0, m0)
        log = open(LOG, 'rb').read()[logpos:].decode('utf-8', 'replace') if os.path.exists(LOG) else ''
        check('nothing goes through Fieldtrace\'s server as email', '[email]' not in log and '/functions/v1/send-document' not in log)
        check('recorded in the audit trail', psql("select count(*) from audit.log where reason = 'Email drafted in mail app to qa@westbay.example'") == '1')

        # The client, no account
        cctx = await br.new_context(viewport={'width': 1280, 'height': 900}); client = await cctx.new_page(); client.errs = []
        client.on('pageerror', lambda e: client.errs.append(str(e)))
        await client.goto(url); await client.wait_for_selector('.paper')
        await client.wait_for_function("!!document.querySelector('.paper img.p-logo')?.naturalWidth", timeout=15000)
        t = await client.inner_text('body')
        check('client sees the report as issued, verified, branded', 'Digester 3 — for Westbay' in t and 'Unchanged since issue' in t and 'Coastline NDT (Demo)' in t
              and '#7a1f5c' in (await client.locator('article.paper').get_attribute('style') or ''), t[:300])
        check('no sign-in, no app navigation', await client.locator('nav').count() == 0 and await client.locator('input[type=password]').count() == 0)
        await client.screenshot(path=f'{SHOTS}/sharing-client.png', full_page=True)
        r = await client.request.get(f"{B}/functions/v1/shared-file?t={url.split('/d/')[1]}&p={co}/branding/other.png")
        check('files not on the document are refused', r.status == 404, r.status)

        await sam.reload(); await sam.wait_for_selector('.send-history'); await sam.wait_for_timeout(400)
        check('sender sees it was opened', 'Opened 1×' in await sam.inner_text('.send-history'))

        # Phone
        m = await (await br.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True)).new_page()
        await m.goto(url); await m.wait_for_selector('.paper'); await m.wait_for_timeout(600)
        check('client page usable on a phone', 'Print / Save as PDF' in await m.inner_text('.paper-tools'))

        # Withdraw
        sam.once('dialog', lambda d: asyncio.ensure_future(d.accept('Sent to the wrong person')))
        await sam.click('.send-history button:has-text("Withdraw")'); await sam.wait_for_timeout(800)
        check('withdrawn with reason', 'Withdrawn' in await sam.inner_text('.send-history') and 'Sent to the wrong person' in await sam.inner_text('.send-history'))
        await client.goto(url); await client.wait_for_selector('text=Document unavailable')
        check('withdrawn link stops working', 'withdrawn' in await client.inner_text('body'))

        # Quote: link only
        await sam.goto(f'{B}/{quote}'); await sam.wait_for_selector('.paper')
        await sam.click('button:has-text("Send to client…")'); await sam.wait_for_selector('.modal')
        await sam.click('.modal button:has-text("Just create a link")'); await sam.wait_for_selector('input[aria-label="Client link"]')
        qurl = await sam.locator('input[aria-label="Client link"]').input_value()
        await sam.click('.modal button:has-text("Done")')
        await client.goto(qurl); await client.wait_for_selector('.paper')
        qt = await client.inner_text('body')
        check('client sees the quote as sent', 'Shutdown NDT' in qt and 'Quote' in qt and 'Unchanged since issue' in qt, qt[:300])
        check('quote history: link created', 'Link created' in await sam.inner_text('.send-history'))

        # Admin turns client links off
        alex = await session(br, 'admin@demo.fieldtrace')
        await alex.goto(f'{B}/company'); await alex.wait_for_selector('text=Sharing with clients')
        alex.once('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await alex.locator('input[aria-label="Allow client links"]').click(); await alex.wait_for_selector('text=Client links are off')
        check('admin turns client links off', psql("select client_links from public.companies where is_demo") == 'f')
        await client.goto(qurl); await client.wait_for_selector('text=Document unavailable')
        check('links already sent stop working', 'withdrawn' in await client.inner_text('body'))
        await sam.goto(f'{B}/{quote}'); await sam.wait_for_selector('.paper'); await sam.wait_for_timeout(500)
        check('no Send button, PDF hint instead', await sam.locator('text=Send to client').count() == 0 and await sam.locator('text=Client links off').count() == 1)
        check('history says the links are off', 'Links off' in await sam.inner_text('.send-history'))
        alex.errs and errs_extra.extend(alex.errs)

        errs = casey.errs + sam.errs + client.errs + errs_extra
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
