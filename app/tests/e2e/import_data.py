# Onboarding import: an admin brings in people from their own Excel sheet (messy headings, a title row),
# certificates with real Excel dates and day-first text dates, equipment from CSV, and clients by pasting.
# Problems are flagged by row before anything is imported; templates download.
import asyncio, os, subprocess, datetime, tempfile
from playwright.async_api import async_playwright
import openpyxl

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
DB = os.environ.get('FT_DB', 'postgres://postgres@localhost:5433/fieldtrace_dev')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:300]))
def sql(q): return subprocess.run(['psql', DB, '-Atc', q], capture_output=True, text=True).stdout.strip()
tmp = tempfile.mkdtemp()

def staff_xlsx():
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Staff'
    ws.append(['Kestrel NDT — staff list Dec 2026'])
    ws.append(['Name', 'E-mail', 'Position', 'Mobile', 'Payroll No'])
    ws.append(['Pat Ng', 'Pat@Kestrel.test', 'Technician', '0400 111 222', 'E7'])
    ws.append(['Lou Reid', 'lou@kestrel.test', 'Supervisor, technician', '0400 333 444', 'E8'])
    ws.append(['Kim Wu', 'kim at kestrel', 'tech', None, 'E9'])
    ws.append([None, None, None, None, None])
    p = f'{tmp}/Staff list.xlsx'; wb.save(p); return p

def certs_xlsx():
    wb = openpyxl.Workbook(); ws = wb.active
    ws.append(['Email', 'Technique', 'Level', 'Cert No', 'Expiry Date'])
    ws.append(['pat@kestrel.test', 'Ultrasonic', 'Level 2', 'A-100', datetime.datetime(2029, 2, 28)])
    ws.append(['pat@kestrel.test', 'MPI', 2, 'A-101', '31/03/2028'])
    ws.append(['lou@kestrel.test', 'DPI', 3, 'A-200', 'Mar 2030'])
    p = f'{tmp}/Certs.xlsx'; wb.save(p); return p

async def main():
    staff, certs = staff_xlsx(), certs_xlsx()
    open(f'{tmp}/equipment.csv', 'w').write('Asset,Item,Manufacturer,Model,Serial Number,Method,Cal Date,Cal Due\nTG-09,Thickness gauge,Olympus,38DL Plus,"210,999",UT,10/02/2026,10/02/2027\nY-04,Yoke,Parker,B-310,Y4402,MPI,05/01/2026,05/07/2026\n')
    async with async_playwright() as p:
        br = await p.chromium.launch()
        ctx = await br.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
        pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(B); await pg.fill('input[type=email]', 'admin@demo.fieldtrace'); await pg.fill('input[type=password]', 'fieldtrace')
        await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
        await pg.click('nav >> text=Import from spreadsheets'); await pg.wait_for_selector('.imp-kinds')
        check('import page lists the kinds', await pg.locator('.imp-kind').count() == 7)

        # People from their own sheet
        await pg.click('.imp-kind:has-text("People")')
        async with pg.expect_download() as dl: await pg.click('text=Download template')
        d = await dl.value
        check('template downloads as .xlsx', d.suggested_filename == 'Fieldtrace import - People.xlsx', d.suggested_filename)
        await d.save_as(f'{tmp}/tpl.xlsx'); tpl = openpyxl.load_workbook(f'{tmp}/tpl.xlsx')
        check('template has the headings and a how-to sheet', [c.value for c in tpl.worksheets[0][1]][:2] == ['Full name *', 'Email *'] and len(tpl.worksheets) == 2)
        await pg.set_input_files('input[type=file]', staff); await pg.wait_for_selector('.imp-map')
        sel = lambda label: pg.locator(f'.imp-map select[aria-label="{label}"]')
        got = [await sel(l).evaluate('s => s.options[s.selectedIndex].text') for l in ('Full name', 'Email', 'Roles', 'Employee no.', 'Phone')]
        check('their headings matched (title row skipped)', got == ['Name', 'E-mail', 'Position', 'Payroll No', 'Mobile'], got)
        prev = await pg.inner_text('.imp-preview')
        badrow = await pg.locator('.imp-preview tr.lowrow td').first.inner_text()
        check('bad email flagged on its spreadsheet row (5)', '"kim at kestrel" isn\'t an email address' in prev and badrow == '5', badrow)
        check('import blocked while a row needs fixing', await pg.locator('button:has-text("Import 3 rows")').is_disabled())
        await pg.screenshot(path=f'{SHOTS}/import-people.png', full_page=True)
        # fix the sheet and choose it again
        wb = openpyxl.load_workbook(staff); wb.active['B5'] = 'kim@kestrel.test'; wb.save(staff)
        await pg.set_input_files('input[type=file]', staff); await pg.wait_for_timeout(500)
        await pg.click('button:has-text("Import 3 rows")'); await pg.wait_for_selector('.imp-done')
        done = await pg.inner_text('.imp-done')
        check('3 people imported', '3 people added' in done, done)
        check('offer to email invites', 'Email sign-in invites' in done)
        r = sql("select string_agg(full_name || ':' || array_to_string(roles, '/') || ':' || coalesce(employee_no,''), ',' order by full_name) from company_members where invite_email like '%@kestrel.test'")
        check('roles read from "Supervisor, technician" and "tech"', r == 'Kim Wu:technician:E9,Lou Reid:reviewer/technician:E8,Pat Ng:technician:E7', r)
        await pg.click('button:has-text("Email sign-in invites")'); await pg.wait_for_selector('text=invites sent', timeout=20000)
        n = sql("select count(*) from company_members where invite_email like '%@kestrel.test' and invited_at is not null")
        check('invites sent to the new people', n == '3', n)

        # Certificates with Excel dates and text dates
        await pg.click('text=Import something else'); await pg.click('.imp-kind:has-text("Certificates")')
        await pg.set_input_files('input[type=file]', certs); await pg.wait_for_selector('.imp-preview')
        await pg.click('button:has-text("Import 3 rows")'); await pg.wait_for_selector('.imp-done')
        r = sql("select string_agg(m.full_name || ' ' || q.method_code || q.level || ' ' || q.expires_on, ', ' order by q.cert_number) from qualifications q join company_members m on m.id = q.member_id where q.cert_number like 'A-%'")
        check('methods (Ultrasonic, MPI, DPI), levels and dates (Excel date, 31/03/2028, Mar 2030) read', r == 'Pat Ng UT2 2029-02-28, Pat Ng MT2 2028-03-31, Lou Reid PT3 2030-03-31', r)

        # Equipment from CSV (quoted serial with a comma)
        await pg.click('text=Import something else'); await pg.click('.imp-kind:has-text("Equipment")')
        await pg.set_input_files('input[type=file]', f'{tmp}/equipment.csv'); await pg.wait_for_selector('.imp-preview')
        await pg.click('button:has-text("Import 2 rows")'); await pg.wait_for_selector('.imp-done')
        check('equipment and calibrations added', '2 equipment added, plus 2 calibration records' in await pg.inner_text('.imp-done'))
        r = sql("select e.serial_no || ' ' || c.due_on from equipment e join calibrations c on c.equipment_id = e.id where e.asset_no = 'TG-09'")
        check('quoted CSV cell and day-first due date', r == '210,999 2027-02-10', r)

        # Clients by pasting, again → skipped
        for again in (False, True):
            await pg.click('text=Import something else'); await pg.click('.imp-kind:has-text("Clients and sites")')
            await pg.click('text=…or paste from a spreadsheet')
            await pg.fill('.imp-paste textarea', 'Customer\tSite\tSite address\nKwinana Fuels\tTank farm\tKwinana Beach\nKwinana Fuels\tWharf\t\n')
            await pg.click('text=Use pasted cells'); await pg.wait_for_selector('.imp-preview')
            await pg.click('button:has-text("Import 2 rows")'); await pg.wait_for_selector('.imp-done')
            t = await pg.inner_text('.imp-done')
        check('pasting the same clients again changes nothing', '0 clients and sites added' in t and '2 already there' in t, t)
        check('client and 2 sites once', sql("select count(*) from sites s join clients c on c.id = s.client_id where c.name = 'Kwinana Fuels'") == '2')

        a = sql("select count(*) from audit.log where reason = 'Imported from Staff list.xlsx'")
        check('audit trail records the file', int(a or 0) >= 3, a)
        # Not for managers
        m = await (await br.new_context()).new_page()
        await m.goto(B); await m.fill('input[type=email]', 'manager@demo.fieldtrace'); await m.fill('input[type=password]', 'fieldtrace')
        await m.click('button:has-text("Sign in")'); await m.wait_for_selector('text=Expiring and expired')
        check('managers don\'t see the import page', await m.locator('nav >> text=Import from spreadsheets').count() == 0)
        check('no page errors', not errs, errs)
        await br.close()
    for r in results: print(*r)
    print(f"{sum(r[0]=='PASS' for r in results)} passed, {sum(r[0]=='FAIL' for r in results)} failed")

asyncio.run(main())
