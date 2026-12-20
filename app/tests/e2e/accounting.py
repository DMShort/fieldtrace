# Accounting export browser test (fresh demo data): an issued invoice (GST and GST-free lines) and its credit note
# → admin sets Xero details → downloads the Xero file (template headings, one row per line, dd/mm/yyyy, credit note
# as positive quantity × negative price, tax labels) → "only not exported" empties → MYOB file (blank line between
# sales, GST amounts) → managers can export but not change the settings.
import asyncio, csv, io, os, subprocess
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
DB = os.environ.get('PGADMIN', 'postgres://postgres@localhost:5433') + '/' + os.environ.get('FT_DB', 'fieldtrace_dev')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:500]))
def psql(q):
    r = subprocess.run(['psql', DB, '-Atq', '-v', 'ON_ERROR_STOP=1'], input=q, capture_output=True, text=True)
    if r.returncode: raise SystemExit('psql: ' + r.stderr)
    return r.stdout.strip()
def as_user(email):
    return f"select set_config('request.jwt.claims', json_build_object('sub', (select user_id from public.company_members where invite_email = '{email}'), 'role', 'authenticated')::text, false);\n"

SETUP = """
update public.company_members m set user_id = u.id from auth.users u where lower(u.email) = lower(m.invite_email) and m.user_id is null;
""" + as_user('manager@demo.fieldtrace') + """
do $$
declare inv uuid; cn uuid; co uuid; job uuid;
begin
  select id, company_id into job, co from public.jobs where title like 'Digester 3%';
  inv := public.create_invoice(job);
  insert into public.invoice_lines (company_id, invoice_id, seq, source, description, quantity, unit, rate, gst) values
    (co, inv, 101, 'manual', 'UT technician, ordinary time', 10, 'hours', 125.50, true),
    (co, inv, 102, 'manual', 'Accommodation, on-charged', 1, 'night', 180, false);
  perform public.issue_invoice(inv, 'ap@westbay.example');
  cn := public.credit_invoice(inv, 'Accommodation charged twice');
  perform public.issue_invoice(cn, 'ap@westbay.example');
end $$;
select string_agg(invoice_number, ',' order by kind desc) from public.invoices where status <> 'draft';
"""

async def session(br, email):
    ctx = await br.new_context(viewport={'width': 1280, 'height': 900}, timezone_id='Australia/Perth', accept_downloads=True)
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    await pg.goto(f'{B}/commercial'); await pg.click('text=Export to accounts'); await pg.wait_for_selector('text=Export invoices')
    return pg

async def grab(pg):
    async with pg.expect_download() as dl:
        await pg.click('button:has-text("Download")')
    d = await dl.value
    return d.suggested_filename, open(await d.path(), encoding='utf-8').read()

async def main():
    nums = psql(SETUP).splitlines()[-1].split(',')
    inv_no, cn_no = nums[0], nums[1]
    async with async_playwright() as p:
        br = await p.chromium.launch()
        alex = await session(br, 'admin@demo.fieldtrace')
        check('settings open for the admin to fill in first', await alex.locator('details.acct-settings[open]').count() == 1)
        await alex.fill('.acct-settings label:has-text("Sales (income) account code") input', '210')
        await alex.click('.acct-settings button:has-text("Save")'); await alex.wait_for_selector('.acct-settings >> text=Saved')
        t = await alex.inner_text('.acct-export')
        check('issued invoice and credit note listed with totals', inv_no in t and cn_no in t and 'credit note' in t, t[:400])

        name, text = await grab(alex)
        rows = list(csv.reader(io.StringIO(text)))
        h = rows[0]; body = [dict(zip(h, r)) for r in rows[1:] if r]
        check('Xero file name and template headings', name.startswith('Xero invoices') and h[0] == '*ContactName' and '*UnitAmount' in h and '*TaxType' in h and len(h) == 27, (name, h))
        inv = [r for r in body if r['*InvoiceNumber'] == inv_no]; cn = [r for r in body if r['*InvoiceNumber'] == cn_no]
        check('one row per line', len(inv) == 2 and len(cn) == 2, len(body))
        ut = next(r for r in inv if r['*Description'].startswith('UT technician'))
        acc = next(r for r in inv if r['*Description'].startswith('Accommodation'))
        check('quantity, unit price, account and GST labels', ut['*Quantity'] == '10' and ut['*UnitAmount'] == '125.5' and ut['*AccountCode'] == '210'
              and ut['*TaxType'] == 'GST on Income' and acc['*TaxType'] == 'GST Free Income' and ut['*Description'] == 'UT technician, ordinary time (hours)', ut)
        check('Australian dates and client details', len(ut['*InvoiceDate']) == 10 and ut['*InvoiceDate'][2] == '/' and ut['*ContactName'] == 'Westbay Alumina' and ut['Currency'] == 'AUD', ut)
        cu = next(r for r in cn if r['*Description'].startswith('UT technician'))
        check('credit note: positive quantity, negative price, refers to the invoice', cu['*Quantity'] == '10' and cu['*UnitAmount'] == '-125.5' and f'Credit for {inv_no}' in cu['Reference'], cu)
        await alex.wait_for_selector('text=Previous exports')
        check('export recorded', 'Previous exports' in await alex.inner_text('.acct-export') and psql("select invoices || '|' || format from public.accounting_exports") == '2|xero')
        await alex.wait_for_selector('text=Nothing new to export')
        check('“only not exported” now empty', True)

        # MYOB
        await alex.reload(); await alex.click('text=Export to accounts'); await alex.wait_for_selector('text=Export invoices')
        check('settings start folded once filled in, summary shows them', await alex.locator('details.acct-settings[open]').count() == 0
              and 'sales account 210' in await alex.inner_text('.acct-settings summary'))
        await alex.click('.acct-settings summary')
        await alex.select_option('.acct-settings select', 'myob')
        await alex.fill('.acct-settings label:has-text("Sales (income) account code") input', '')
        await alex.click('.acct-settings button:has-text("Save")'); await alex.wait_for_timeout(500)
        await alex.locator('.acct-export input[type=checkbox]').uncheck(); await alex.wait_for_selector(f'text={inv_no}')
        check('full list shows the earlier export date', 'exported' in await alex.inner_text('.acct-export table'))
        name, text = await grab(alex)
        lines = text.splitlines()
        rows = list(csv.reader(io.StringIO(text)))
        h = rows[0]
        m = [dict(zip(h, r)) for r in rows[1:] if r]
        ut = next(r for r in m if r['Invoice #'] == inv_no and r['Description'].startswith('UT'))
        check('MYOB headings, default account, GST worked out', name.startswith('MYOB invoices') and h[0] == 'Co./Last Name' and ut['Account #'] == '4-1000'
              and ut['Amount'] == '1255.00' and ut['GST Amount'] == '125.50' and ut['Inc-Tax Amount'] == '1380.50' and ut['Tax Code'] == 'GST', ut)
        check('MYOB: blank line between sales', '' in lines[1:-1], lines[:8])
        cnu = next(r for r in m if r['Invoice #'] == cn_no and r['Description'].startswith('UT'))
        check('MYOB credit note: plain negative amounts', cnu['Amount'] == '-1255.00' and cnu['GST Amount'] == '-125.50', cnu)
        await alex.screenshot(path=f'{SHOTS}/accounting-export.png', full_page=True)

        sam = await session(br, 'manager@demo.fieldtrace')
        check('managers can export but not change the settings', await sam.locator('.acct-settings fieldset[disabled]').count() == 1 and await sam.locator('.acct-settings button:has-text("Save")').count() == 0)

        errs = alex.errs + sam.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
