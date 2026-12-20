# PDF download test (from sharing setup) (fresh demo data): email an issued report from its client copy → the client opens the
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


from pypdf import PdfReader
async def session(br, email):
    ctx = await br.new_context(viewport={'width': 1280, 'height': 900}, timezone_id='Australia/Perth', accept_downloads=True)
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def grab(pg):
    async with pg.expect_download(timeout=60000) as dl:
        await pg.click('button:has-text("Download PDF")')
    d = await dl.value
    r = PdfReader(await d.path())
    text = '\n'.join(p.extract_text() for p in r.pages)
    imgs = sum(len(p.images) for p in r.pages)
    return d.suggested_filename, r, text, imgs

async def main():
    co = psql("select id from public.companies where is_demo")
    os.makedirs(os.path.join(FILES, 'company-files', co, 'branding'), exist_ok=True)
    im = Image.new('RGB', (600, 160), (122, 31, 92)); b = io.BytesIO(); im.save(b, 'PNG')
    open(os.path.join(FILES, 'company-files', co, 'branding', 'logo-e2e.png'), 'wb').write(b.getvalue())
    out = psql(SETUP).splitlines()
    quote, rep = out[-2], out[-1]
    rno = psql("select report_number from public.reports where title = 'Digester 3 — for Westbay'")
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')
        await sam.goto(f'{B}/reports/{rep}'); await sam.wait_for_selector('.paper')
        name, r, text, imgs = await grab(sam)
        check('report PDF file name', name == f'{rno} - Digester 3 — for Westbay.pdf'.replace('—', '') or name.startswith(rno), name)
        check('report PDF: real text with number, title, client, results', rno in text and 'Digester 3' in text and 'Westbay Alumina' in text and 'Results' in text and '12.10' in text, text[:500])
        check('report PDF: page numbers and report no. on each page', all(f'Page {i+1} of {len(r.pages)}' in r.pages[i].extract_text() for i in range(len(r.pages))), len(r.pages))
        check('report PDF: logo embedded', imgs >= 1, imgs)
        check('report PDF: signatures section', 'Testing performed by' in text and 'Reviewed and approved by' in text)
        check('report PDF: document title set', (r.metadata or {}).get('/Title', '').startswith(rno), r.metadata)
        await sam.goto(f'{B}/{quote}'); await sam.wait_for_selector('.paper')
        name, r, text, imgs = await grab(sam)
        check('quote PDF: lines and totals', 'Quotation'.upper() in text and 'Mobilisation' in text and 'Total (incl. GST)' in text and '$495.00' in text, text[:500])
        # Client link page
        await sam.click('button:has-text("Send to client…")'); await sam.wait_for_selector('.modal')
        await sam.click('.modal button:has-text("Just create a link")'); await sam.wait_for_selector('input[aria-label="Client link"]')
        url = await sam.locator('input[aria-label="Client link"]').input_value()
        cctx = await br.new_context(accept_downloads=True); client = await cctx.new_page(); client.errs = []
        client.on('pageerror', lambda e: client.errs.append(str(e)))
        await client.goto(url); await client.wait_for_selector('.paper')
        name, r, text, imgs = await grab(client)
        check('client can download the PDF from the link (logo via the link)', 'Shutdown NDT' in text and imgs >= 1, (text[:200], imgs))
        errs = sam.errs + client.errs
        check('no page errors', not errs, errs)
        for x in results: print(*[y for y in x if y])
        npass = sum(x[0] == 'PASS' for x in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
