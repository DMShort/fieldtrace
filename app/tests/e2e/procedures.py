# Procedures register browser test (fresh demo data): register list, revise → limits → controlled copy → approve
# (Level 3) → old revision superseded and library moved; external L3 approval; client-first job pack picker;
# procedure limits on the worksheet; technician sees the register read-only.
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
PDF = b'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h}, timezone_id='Australia/Perth')
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')
        await sam.click('nav >> text=Procedures'); await sam.wait_for_selector('.tbl')
        body = await sam.inner_text('.tbl')
        check('register lists current procedures with client', 'CN-UT-002 Rev 3' in body and 'WA-UT-004 Rev 2' in body and 'Westbay Alumina' in body and 'CN-UT-002 Rev 2' not in body, body)
        await sam.click('text=Show superseded and withdrawn'); await sam.wait_for_timeout(300)
        check('superseded revision shown on request', 'CN-UT-002 Rev 2' in await sam.inner_text('.tbl'))

        # Revise CN-UT-002
        await sam.click('tr:has-text("CN-UT-002 Rev 3")'); await sam.wait_for_selector('.workflow')
        await sam.click('button:has-text("New revision…")'); await sam.fill('.modal label:has-text("What\'s changing") input', 'Temperature range tightened to 0–45 °C')
        await sam.click('.modal-foot >> text=Create draft'); await sam.wait_for_selector('text=CN-UT-002 Rev 4'); await sam.wait_for_timeout(500)
        check('draft revision 4 created', 'Draft' in await sam.inner_text('.workflow'))
        await sam.fill('input[aria-label="Surface temperature min"]', '0'); await sam.locator('input[aria-label="Surface temperature min"]').blur(); await sam.wait_for_timeout(500)
        await sam.fill('input[aria-label="Surface temperature max"]', '45'); await sam.locator('input[aria-label="Surface temperature max"]').blur(); await sam.wait_for_timeout(600)
        check('procedure limit set', psql("select min_value || '-' || max_value from public.procedure_rules r join public.procedures p on p.id = r.procedure_id where p.number = 'CN-UT-002' and p.revision = '4' and r.voided_at is null") == '0-45')
        await sam.locator('.record-files input[type=file]').set_input_files([{'name': 'CN-UT-002 Rev 4.pdf', 'mimeType': 'application/pdf', 'buffer': PDF}])
        await sam.wait_for_selector('.file-chip:has-text("CN-UT-002 Rev 4.pdf")', timeout=10000)
        check('controlled copy attached', True)
        await sam.click('button:has-text("Approve…")'); await sam.wait_for_selector('.modal')
        await sam.wait_for_timeout(600)
        check('Sam approves as himself (UT Level 3)', 'You hold a current UT Level 3' in await sam.inner_text('.modal'), await sam.inner_text('.modal'))
        await sam.click('.modal-foot >> text=Approve'); await sam.wait_for_timeout(800)
        wf = await sam.inner_text('.workflow')
        check('approved and locked', 'Current revision' in wf and 'Sam Patel' in wf and await sam.locator('input[aria-label="Surface temperature max"]').count() == 0, wf)
        check('controlled copy locked', await sam.locator('.record-files input[type=file]').count() == 0)
        check('Rev 3 superseded, library moved to Rev 4', psql("select status from public.procedures where number = 'CN-UT-002' and revision = '3'") == 'superseded'
              and psql("select procedure from public.technique_library where name = 'UT thickness survey — pressure equipment'") == 'CN-UT-002 Rev 4')
        await sam.screenshot(path=f'{SHOTS}/procedure-page.png', full_page=True)

        # Library: client set-ups
        await sam.click('nav >> text=Technique library'); await sam.wait_for_selector('.list')
        lib = await sam.inner_text('.list')
        check('library shows client set-ups', 'UT thickness — Westbay (WA-UT-004)' in lib and 'Westbay Alumina' in lib, lib[:300])
        await sam.click('button:has-text("Add technique")'); await sam.wait_for_selector('.modal')
        await sam.locator('.modal label.field:has-text("Name") input').fill('PT — Westbay stainless')
        await sam.locator('.modal select').first.select_option('PT')
        await sam.wait_for_timeout(400)
        check('no approved PT procedure: hint to add one', 'No approved PT procedures yet' in await sam.inner_text('.modal'))
        await sam.click('.modal-foot >> text=Cancel')

        # Job pack picker on the Westbay job
        job = psql("select id from public.jobs where title like 'Digester 3%'")
        await sam.goto(f'{B}/jobs/{job}'); await sam.wait_for_selector('text=+ From library')
        await sam.click('text=+ From library'); await sam.wait_for_selector('.modal .picklist')
        pick = (await sam.inner_text('.modal')).replace('FOR WESTBAY ALUMINA', 'For Westbay Alumina').replace('COMPANY-WIDE', 'Company-wide')
        check('picker: Westbay set-ups first, other clients hidden', pick.index('For Westbay Alumina') < pick.index('Company-wide') and 'UT thickness — Westbay' in pick
              and 'Harbour Fab' not in pick and 'for other clients' in pick, pick[:500])
        await sam.click('.modal li:has-text("UT thickness — Westbay")'); await sam.fill('.modal label:has-text("What to test") input', 'Nozzle N6')
        await sam.click('.modal-foot >> text=Add to pack'); await sam.wait_for_timeout(800)
        check('added with the register procedure', psql("select procedure || '|' || (procedure_id is not null) from public.job_pack_items where scope = 'Nozzle N6'") == 'WA-UT-004 Rev 2|true')
        await sam.screenshot(path=f'{SHOTS}/procedure-picker.png')

        # Admin without L3: external approval
        alex = await session(br, 'admin@demo.fieldtrace')
        await alex.goto(f'{B}/procedures'); await alex.click('button:has-text("New procedure")'); await alex.wait_for_selector('.modal')
        await alex.locator('.modal label:has-text("Procedure number") input').fill('cn-pt-009')
        await alex.locator('.modal label:has-text("Title") input').fill('PT — stainless welds')
        await alex.locator('.modal label:has-text("Method") select').select_option('PT')
        await alex.click('.modal-foot >> text=Save draft'); await alex.wait_for_selector('text=CN-PT-009 Rev 1')
        await alex.click('button:has-text("Approve…")'); await alex.wait_for_selector('.modal')
        check('no L3: approve disabled until external L3 entered', 'don\'t hold a current PT Level 3' in await alex.inner_text('.modal') and await alex.locator('.modal-foot button:has-text("Approve")').is_disabled())
        await alex.fill('.modal input', 'J. Citizen, AINDT L3 PT #3-4471'); await alex.click('.modal-foot >> text=Approve'); await alex.wait_for_timeout(800)
        check('external Level 3 shown on the procedure', 'J. Citizen, AINDT L3 PT #3-4471' in await alex.inner_text('.workflow'))

        # Technician: worksheet limits from the client procedure; register read-only
        casey = await session(br, 'casey@demo.fieldtrace')
        await casey.goto(f'{B}/jobs/{job}'); await casey.wait_for_selector('.pack-item')
        await casey.locator('.pack-item:has-text("Digester 3 shell") button:has-text("Start")').first.click()
        await casey.wait_for_selector('text=Details and test conditions')
        temp = casey.locator('label.field:has-text("Surface temperature") input')
        hint = await casey.locator('label.field:has-text("Surface temperature") small').inner_text()
        check('worksheet shows the client procedure limit', '-10–50' in hint and '(procedure)' in hint, hint)
        await temp.fill('55'); await temp.blur(); await casey.wait_for_timeout(900)
        check('out of the procedure range is flagged', 'Out of range' in await casey.locator('label.field:has-text("Surface temperature") small').inner_text())
        await casey.goto(f'{B}/procedures'); await casey.wait_for_selector('.tbl')
        check('technician can read the register but not add', await casey.locator('button:has-text("New procedure")').count() == 0)
        await casey.click('tr:has-text("WA-UT-004")'); await casey.wait_for_selector('.workflow')
        check('technician: no approve/revise buttons', await casey.locator('button:has-text("New revision")').count() == 0)

        m = await session(br, 'manager@demo.fieldtrace', 390, 844)
        await m.goto(f'{B}/procedures'); await m.wait_for_timeout(800)
        check('phone: register fits', await m.evaluate('document.documentElement.scrollWidth') <= 392)

        errs = sam.errs + alex.errs + casey.errs + m.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
