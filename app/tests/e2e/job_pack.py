# Milestone 2 browser test: manager builds a job pack from the library; technician changes it on
# site (technique change, supplementary, scope) and completes a PT worksheet with test conditions,
# consumables and equipment; manager reviews the field changes.
import asyncio, os
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)))

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h})
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def blur_fill(pg, label, val):
    inp = pg.locator(f'label.field:has(span:text-is("{label}")) >> input').first
    await inp.fill(val); await inp.blur(); await pg.wait_for_timeout(300)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')
        casey = await session(br, 'casey@demo.fieldtrace')

        # Manager builds the pack ------------------------------------------------------------------
        await sam.click('nav >> text=Jobs'); await sam.click('text=Crane beam fabrication — MT'); await sam.wait_for_selector('text=Job pack')
        job_url = sam.url
        await sam.click('text=+ Add >> nth=0'); await sam.check('.modal >> text=Casey Nguyen'); await sam.click('.modal-foot >> button:has-text("Add")'); await sam.wait_for_timeout(500)
        for lib, scope in [('MT — structural welds', 'Crane beam CB-1 fillet welds'), ('VT — weld visual', 'Crane beam CB-1 all welds')]:
            await sam.click('text=+ From library'); await sam.click(f'.modal li:has-text("{lib}")')
            await sam.fill('.modal input', scope); await sam.click('.modal-foot >> text=Add to pack'); await sam.wait_for_timeout(500)
        items = await sam.locator('.pack-item').count()
        check('manager added 2 techniques from the library', items == 2, items)
        pack = await sam.inner_text('.pack')
        check('library standard / procedure / acceptance carried into the pack', 'AS/NZS 1554.1' in pack and 'CN-MT-001 Rev 5' in pack and 'Table 7.4' in pack)

        # Technician changes the pack on site ------------------------------------------------------
        await casey.goto(job_url); await casey.wait_for_selector('.pack-item'); await casey.wait_for_timeout(400)
        check('technician cannot add from library', await casey.locator('text=+ From library').count() == 0)
        mt = casey.locator('.pack-item:has-text("CB-1 fillet welds")')
        await mt.locator('text=Change technique…').click()
        await casey.select_option('.modal select >> nth=0', 'PT'); await casey.wait_for_timeout(100)
        await casey.fill('.modal input[placeholder^="e.g. CN-PT"]', 'CN-PT-001 Rev 2')
        await casey.fill('.modal input[placeholder^="e.g. Spool"]', 'Brackets on CB-1 are 316 stainless — MT not possible')
        await casey.click('.modal-foot >> text=Change technique'); await casey.wait_for_timeout(700)
        pack = await casey.inner_text('.pack')
        check('MT line kept and marked replaced', 'Replaced' in pack)
        check('PT line shows the change and reason, waiting for manager', 'Technique changed from MT' in pack and '316 stainless' in pack and 'Waiting for manager' in pack)

        await casey.click('text=+ Add technique')
        check('technician must give a reason (no "planned scope" option)', await casey.locator('.modal >> text=Part of the planned scope').count() == 0)
        await casey.fill('.modal input[placeholder^="e.g. W2 root"]', 'Bracket B3 heel weld')
        await casey.fill('.modal input[placeholder^="e.g. Linear"]', 'Client asked on site for B3 heel weld to be added')
        await casey.select_option('.modal select >> nth=0', 'added')
        await casey.click('.modal-foot >> button:has-text("Add")'); await casey.wait_for_timeout(700)
        vt = casey.locator('.pack-item:has-text("all welds")')
        await vt.locator('text=Change scope…').click(); await casey.check('.modal >> text=Not done at all')
        await casey.fill('.modal input[placeholder^="e.g. Scaffold"]', 'Beam already painted before VT — client to advise')
        await casey.click('.modal-foot >> text=Save change'); await casey.wait_for_timeout(700)
        check('scope change: VT marked not done', 'Not done' in await vt.inner_text())
        await casey.screenshot(path=f'{SHOTS}/m2-pack.png', full_page=True)

        # Technician completes PT results --------------------------------------------------------
        pt = casey.locator('.pack-item:has-text("CB-1 fillet welds"):has-text("Technique changed")')
        await pt.locator('text=Start results').click(); await casey.wait_for_selector('text=Details and test conditions'); await casey.wait_for_timeout(700)
        check('worksheet prefilled from pack (procedure, acceptance)',
              await casey.locator('label.field:has(span:text-is("Procedure")) >> input').input_value() == 'CN-PT-001 Rev 2'
              and 'Table 7.4' in await casey.locator('label.field:has(span:text-is("Acceptance criteria")) >> input').input_value())
        probs = await casey.inner_text('.problems')
        check('missing items listed before completion', all(x in probs for x in ['penetrant system', 'No consumables listed', 'No results recorded', 'No equipment listed']), probs)
        await casey.select_option('label.field:has(span:text-is("Penetrant system")) >> select', 'Colour contrast (visible)'); await casey.wait_for_timeout(400)
        await blur_fill(casey, 'Surface temperature (°C)', '22')
        await blur_fill(casey, 'Penetrant dwell time (min)', '10')
        await blur_fill(casey, 'Development time (min)', '10')
        await blur_fill(casey, 'White light at surface (lx)', '300')
        check('low white light flagged as you type', await casey.locator('text=/Out of range — Required · ≥ 500/').count() == 1)
        check('UV not needed for visible penetrant', await casey.locator('label.field:has(span:text-is("UV-A at surface (µW/cm²)")) >> text=Not needed for this set-up').count() == 1)
        await blur_fill(casey, 'White light at surface (lx)', '780')
        check('flag clears when in range', await casey.locator('text=/Out of range/').count() == 0)

        await casey.click('.card:has(h3:has-text("Consumables")) >> text=+ From register'); await casey.wait_for_selector('.modal li:has-text("DEV-1180")')
        check('expired batch shown but not usable', await casey.locator('.modal li:has-text("DEV-1180") >> text=Expired').count() == 1 and await casey.locator('.modal li:has-text("DEV-1180") >> button').count() == 0)
        await casey.click('.modal li:has-text("PEN-2291") >> button:has-text("Use")'); await casey.wait_for_timeout(500)
        for b in ['REM-0412', 'DEV-1302']:
            await casey.click('.card:has(h3:has-text("Consumables")) >> text=+ From register'); await casey.click(f'.modal li:has-text("{b}") >> button:has-text("Use")'); await casey.wait_for_timeout(500)
        check('3 consumables with batch numbers listed', await casey.locator('.card:has(h3:has-text("Consumables")) li').count() == 3)
        await casey.click('.card:has(h3:text-is("Equipment")) >> text=+ From register'); await casey.click('.modal li:has-text("LM2-7781") >> button:has-text("Use")'); await casey.wait_for_timeout(500)

        await casey.click('text=+ 1 row'); await casey.wait_for_timeout(400); await casey.click('text=+ 1 row'); await casey.wait_for_timeout(600)
        await casey.fill('[data-col="item"][data-row="0"]', 'W1'); await casey.locator('[data-col="item"][data-row="0"]').blur(); await casey.wait_for_timeout(300)
        await casey.select_option('[data-col="indication"][data-row="0"]', 'None'); await casey.wait_for_timeout(300)
        await casey.select_option('[data-col="result"][data-row="0"]', 'Accept'); await casey.wait_for_timeout(300)
        await casey.fill('[data-col="item"][data-row="1"]', 'W2'); await casey.locator('[data-col="item"][data-row="1"]').blur(); await casey.wait_for_timeout(300)
        await casey.select_option('[data-col="indication"][data-row="1"]', 'Linear'); await casey.wait_for_timeout(300)
        await casey.fill('[data-col="size"][data-row="1"]', '6'); await casey.locator('[data-col="size"][data-row="1"]').blur(); await casey.wait_for_timeout(300)
        await casey.select_option('[data-col="result"][data-row="1"]', 'Reject'); await casey.wait_for_timeout(800)
        check('reject counted', '1 reject' in await casey.inner_text('.summary'))
        check('ready to complete', await casey.locator("text=Everything's recorded").count() == 1, await casey.inner_text('.workflow'))
        await casey.screenshot(path=f'{SHOTS}/m2-worksheet.png', full_page=True)
        await casey.click('button:has-text("Complete results")'); await casey.wait_for_timeout(900)
        check('completed and locked', await casey.locator('text=/Completed by Casey Nguyen/').count() == 1
              and await casey.locator('[data-col="item"][data-row="0"]').is_disabled())

        await casey.goto(job_url); await casey.wait_for_selector('.pack-item'); await casey.wait_for_timeout(400)
        check('pack item shows Done', 'Done' in await casey.locator('.pack-item:has-text("Technique changed")').inner_text())

        # Manager sees and reviews field changes -------------------------------------------------
        await sam.goto(B); await sam.wait_for_selector('text=Job pack changes from site'); await sam.wait_for_timeout(500)
        dash = await sam.inner_text('.attention')
        check('dashboard lists the 3 field changes with reasons', '3 to review' in dash and 'MT → PT' in dash and 'B3 heel weld' in dash and 'already painted' in dash, dash)
        await sam.screenshot(path=f'{SHOTS}/m2-dashboard.png')
        await sam.goto(job_url); await sam.wait_for_selector('.pack-item')
        await sam.click('.pack-item:has-text("Technique changed") >> text=Mark reviewed…')
        await sam.fill('.modal input', 'Variation V-01 sent: PT in lieu of MT on brackets'); await sam.click('.modal-foot >> text=Mark reviewed'); await sam.wait_for_timeout(700)
        check('change marked reviewed with note', 'Reviewed by manager: Variation V-01' in await sam.inner_text('.pack'))
        await sam.goto(B); await sam.wait_for_selector('text=Job pack changes from site'); await sam.wait_for_timeout(400)
        check('dashboard count drops to 2', '2 to review' in await sam.inner_text('.attention'))

        # Phone layout ------------------------------------------------------------------------------
        m = await session(br, 'casey@demo.fieldtrace', 390, 844)
        await m.goto(job_url); await m.wait_for_selector('.pack-item'); await m.wait_for_timeout(500)
        check('phone: job pack fits the screen', await m.evaluate('document.documentElement.scrollWidth') <= 390)
        await m.locator('.pack').scroll_into_view_if_needed(); await m.screenshot(path=f'{SHOTS}/m2-pack-phone.png')

        errs = sam.errs + casey.errs + m.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
