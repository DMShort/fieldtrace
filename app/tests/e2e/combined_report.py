# Milestone 3 browser test: combined job report from several worksheets → submit → return → fix →
# approve → issue → client copy (PDF) → revision. Runs after job_pack.py (uses the crane beam job).
import asyncio, os, re
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:500]))

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h})
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def fill(pg, label, val):
    inp = pg.locator(f'label.field:has(span:text-is("{label}")) >> input').first
    await inp.fill(val); await inp.blur(); await pg.wait_for_timeout(250)

async def use(pg, card, row):
    await pg.click(f'.card:has(h3:has-text("{card}")) >> text=+ From register')
    await pg.click(f'.modal li:has-text("{row}") >> button:has-text("Use")'); await pg.wait_for_timeout(450)

async def open_job(pg):
    await pg.goto(B + '/jobs'); await pg.click('text=Crane beam fabrication — MT'); await pg.wait_for_selector('.pack-item'); await pg.wait_for_timeout(400)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')
        casey = await session(br, 'casey@demo.fieldtrace')
        alex = await session(br, 'admin@demo.fieldtrace')

        # Manager adds a UT item; technician completes UT and the B3 PT ---------------------------
        await open_job(sam)
        await sam.click('text=+ From library'); await sam.click('.modal li:has-text("UT thickness survey")')
        await sam.fill('.modal input', 'CB-1 web thickness'); await sam.click('.modal-foot >> text=Add to pack'); await sam.wait_for_timeout(500)

        await open_job(casey)
        await casey.locator('.pack-item:has-text("CB-1 web thickness") >> text=Start results').click(); await casey.wait_for_selector('text=Thickness readings')
        for k, v in [('Nominal thickness (mm)', '10'), ('Minimum allowable (mm)', '9'), ('Surface temperature (°C)', '24'), ('Couplant', 'Glycerine gel'),
                     ('Probe', 'Dual 5 MHz 10 mm'), ('Calibration / reference block', '5-step CN-RB-03'), ('Calibration check before / after', '3.00 / 10.00 mm OK before and after')]:
            await fill(casey, k, v)
        await use(casey, 'Equipment', 'TG5-40912')
        await casey.click('text=Paste from spreadsheet'); await casey.fill('.modal textarea', 'W1\t9.92\nW2\t9.85\nW3\t8.71\nW4\t9.60')
        await casey.click('.modal-foot >> button:has-text("Add")'); await casey.wait_for_timeout(800)
        await casey.click('button:has-text("Complete results")'); await casey.wait_for_timeout(900)
        check('UT results completed', await casey.locator('text=/Completed by Casey/').count() == 1, await casey.inner_text('.workflow'))

        await open_job(casey)
        await casey.locator('.pack-item:has-text("Bracket B3") >> text=Start results').click(); await casey.wait_for_selector('text=Details and test conditions'); await casey.wait_for_timeout(400)
        await casey.select_option('label.field:has(span:text-is("Penetrant system")) >> select', 'Colour contrast (visible)'); await casey.wait_for_timeout(300)
        for k, v in [('Surface temperature (°C)', '23'), ('Penetrant dwell time (min)', '10'), ('Development time (min)', '12'), ('White light at surface (lx)', '820')]:
            await fill(casey, k, v)
        for b in ['PEN-2291', 'REM-0412', 'DEV-1302']: await use(casey, 'Consumables', b)
        await use(casey, 'Equipment', 'LM2-7781')
        await casey.click('text=+ 1 row'); await casey.wait_for_timeout(500)
        await casey.fill('[data-col="item"][data-row="0"]', 'B3 heel'); await casey.locator('[data-col="item"][data-row="0"]').blur(); await casey.wait_for_timeout(250)
        await casey.select_option('[data-col="indication"][data-row="0"]', 'None'); await casey.wait_for_timeout(250)
        await casey.select_option('[data-col="result"][data-row="0"]', 'Accept'); await casey.wait_for_timeout(600)
        await casey.click('button:has-text("Complete results")'); await casey.wait_for_timeout(900)
        b3_url = casey.url
        check('B3 PT results completed', await casey.locator('text=/Completed by Casey/').count() == 1, await casey.inner_text('.workflow'))

        # New combined report ---------------------------------------------------------------------------
        await open_job(casey)
        await casey.click('text=+ New report'); await casey.wait_for_selector('.modal input[type=checkbox]'); await casey.wait_for_timeout(300)
        boxes = casey.locator('.modal input[type=checkbox]')
        n = await boxes.count(); checked = sum([await boxes.nth(i).is_checked() for i in range(n)])
        check('all 3 completed results pre-selected', n == 3 and checked == 3, f'{n} / {checked}')
        check('combined report is the default', await casey.locator('.modal input[type=radio]').first.is_checked())
        await casey.click('.modal-foot >> text=Create report'); await casey.wait_for_selector('text=Results in this report'); await casey.wait_for_timeout(600)
        url = casey.url
        check('report has 3 sections', await casey.locator('.card:has(h3:text-is("Results in this report")) li').count() == 3)
        await casey.locator('label.field:has(span:text-is("Summary")) >> textarea').fill('PT of CB-1 found one linear indication at W2 (reject). UT of CB-1 web found one reading below minimum at W3.')
        await casey.locator('label.field:has(span:text-is("Summary")) >> textarea').blur(); await casey.wait_for_timeout(300)
        await casey.locator('label.field:has(span:text-is("Recommendations")) >> textarea').fill('Repair W2 and re-test by PT. Engineering assessment of W3 web thickness.')
        await casey.locator('label.field:has(span:text-is("Recommendations")) >> textarea').blur(); await casey.wait_for_timeout(300)
        await casey.click('button:has-text("Submit for review")'); await casey.wait_for_timeout(900)
        check('submitted', await casey.locator('.wf-submitted').count() == 1)
        check('technician who tested can\'t review', await casey.locator('text=You did some of the testing').count() == 1)

        # Reviewer returns; technician reopens a worksheet and fixes ----------------------------------
        await sam.goto(url); await sam.wait_for_selector('.workflow'); await sam.wait_for_timeout(500)
        await sam.click('text=Return to draft…'); await sam.fill('.modal input', 'B3: add the weld location so the client can find it')
        await sam.click('.modal-foot >> button:has-text("Return")'); await sam.wait_for_timeout(800)
        await casey.goto(b3_url); await casey.wait_for_selector('.workflow'); await casey.wait_for_timeout(400)
        await casey.click('text=Reopen…'); await casey.fill('.modal input', 'Add weld location requested by reviewer'); await casey.click('.modal-foot >> text=Reopen'); await casey.wait_for_timeout(800)
        await casey.fill('[data-col="location"][data-row="0"]', 'North bracket, heel 0–150 mm'); await casey.locator('[data-col="location"][data-row="0"]').blur(); await casey.wait_for_timeout(500)
        await casey.click('button:has-text("Complete results")'); await casey.wait_for_timeout(900)
        await casey.goto(url); await casey.wait_for_selector('.workflow'); await casey.wait_for_timeout(500)
        check('technician sees why it was returned', await casey.locator('text=/Returned by reviewer: B3/').count() == 1)
        await casey.click('button:has-text("Submit for review")'); await casey.wait_for_timeout(900)

        await sam.goto(url); await sam.wait_for_selector('.workflow'); await sam.wait_for_timeout(500)
        await sam.click('button:has-text("Approve")'); await sam.fill('.modal input', 'Reviewed against CN-PT-001 / CN-UT-002')
        await sam.click('.modal-foot >> button:has-text("Approve")'); await sam.wait_for_timeout(800)
        check('approved', await sam.locator('.wf-approved').count() == 1)

        await alex.goto(url); await alex.wait_for_selector('.workflow'); await alex.wait_for_timeout(400)
        await alex.click('text=Issue to client…'); await alex.fill('.modal input', 'Harbour Fab QA'); await alex.click('.modal-foot >> button:has-text("Issue")'); await alex.wait_for_timeout(900)
        check('issued', await alex.locator('.wf-issued').count() == 1)

        # Client copy --------------------------------------------------------------------------------------
        await alex.click('text=Open client copy (PDF)'); await alex.wait_for_selector('.paper'); await alex.wait_for_timeout(500)
        paper = await alex.inner_text('.paper')
        check('one report with a section per technique', paper.count('Penetrant testing —') == 2 and 'Ultrasonic testing — CB-1 web thickness' in paper, re.findall(r'\d\. .*', paper))
        check('summary-of-testing table', 'Summary of testing' in paper and '1 reject' in paper and '1 below minimum' in paper)
        check('test conditions recorded (light, temperature, dwell, development)', all(x in paper for x in ['White light at surface', '820 lx', 'Surface temperature', '10 min', '12 min']))
        check('consumable batches listed', 'PEN-2291' in paper and 'DEV-1302' in paper)
        check('UT calibration check and equipment on the report', 'Calibration check' in paper and 'TG5-40912' in paper)
        check('technicians and reviewer with qualifications', 'Casey Nguyen' in paper and 'Sam Patel' in paper and 'Cert AU-2-3303' in paper and 'Level 3' in paper)
        check('reworked location appears', 'North bracket' in paper)
        banned = [w for w in ['audit', 'void', 'Fieldtrace', 'Returned', 'Technique changed', 'MT not possible', 'Waiting for manager', 'Variation', 'reopen', 'Replaced'] if w.lower() in paper.lower()]
        check('client copy is the report only (no field changes, review notes or audit data)', not banned, banned)
        await alex.screenshot(path=f'{SHOTS}/m3-client-copy.png', full_page=True)
        await alex.emulate_media(media='print')
        pdf = await alex.pdf(path=f'{SHOTS}/m3-combined-report.pdf', format='A4', print_background=True)
        check('PDF produced', len(pdf) > 20_000, len(pdf))
        await alex.emulate_media(media='screen')

        # Revision -----------------------------------------------------------------------------------------
        await sam.goto(url); await sam.wait_for_selector('.workflow'); await sam.wait_for_timeout(400)
        await sam.click('text=Open a revision…'); await sam.fill('.modal input', 'W2 repaired and re-tested'); await sam.click('.modal-foot >> text=Open revision'); await sam.wait_for_timeout(800)
        await casey.goto(url); await casey.wait_for_selector('.workflow'); await casey.wait_for_timeout(400)
        await casey.click('.card:has(h3:text-is("Results in this report")) >> a:has-text("CB-1 fillet welds")'); await casey.wait_for_selector('.workflow'); await casey.wait_for_timeout(400)
        await casey.click('text=Reopen…'); await casey.fill('.modal input', 'Add W2 re-test after repair'); await casey.click('.modal-foot >> text=Reopen'); await casey.wait_for_timeout(800)
        await casey.click('text=+ 1 row'); await casey.wait_for_timeout(500)
        await casey.fill('[data-col="item"][data-row="2"]', 'W2 (after repair)'); await casey.locator('[data-col="item"][data-row="2"]').blur(); await casey.wait_for_timeout(250)
        await casey.select_option('[data-col="indication"][data-row="2"]', 'None'); await casey.wait_for_timeout(250)
        await casey.select_option('[data-col="result"][data-row="2"]', 'Accept'); await casey.wait_for_timeout(600)
        await casey.click('button:has-text("Complete results")'); await casey.wait_for_timeout(900)
        await casey.goto(url); await casey.wait_for_selector('.workflow'); await casey.click('button:has-text("Submit for review")'); await casey.wait_for_timeout(900)
        await sam.goto(url); await sam.wait_for_selector('.workflow'); await sam.click('button:has-text("Approve")'); await sam.click('.modal-foot >> button:has-text("Approve")'); await sam.wait_for_timeout(800)
        await alex.goto(url); await alex.wait_for_selector('.workflow'); await alex.click('text=Issue to client…'); await alex.fill('.modal input', 'Harbour Fab QA')
        await alex.click('.modal-foot >> button:has-text("Issue")'); await alex.wait_for_timeout(900)
        await alex.click('text=Issued copies (2)'); lst = await alex.inner_text('.issued-list')
        check('both revisions listed with reason', 'Rev 1' in lst and 'Rev 0' in lst and 'W2 repaired' in lst, lst)
        await alex.click('.issued-list >> text=Rev 0'); await alex.wait_for_selector('.paper'); p0 = await alex.inner_text('.paper')
        check('rev 0 unchanged', 'after repair' not in p0)
        await alex.go_back(); await alex.wait_for_selector('.workflow'); await alex.click('text=Open client copy (PDF)'); await alex.wait_for_selector('.paper')
        check('rev 1 has the re-test', 'W2 (after repair)' in await alex.inner_text('.paper'))

        # Separate reports option ---------------------------------------------------------------------------
        await open_job(sam)
        await sam.click('text=+ New report'); await sam.wait_for_selector('.modal')
        await sam.check('.modal >> text=A separate report for each'); await sam.click('.modal-foot >> button:has-text("Create 3 reports")'); await sam.wait_for_timeout(1200)
        check('separate option creates one report per technique', await sam.locator('.card:has(h3:text-is("Reports")) li').count() == 4)

        await alex.goto(B + '/audit'); await alex.wait_for_selector('tbody tr'); await alex.click('text=Check integrity'); await alex.wait_for_timeout(700)
        check('audit chain intact', await alex.locator('text=/Audit trail intact/').count() == 1)

        errs = casey.errs + sam.errs + alex.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
