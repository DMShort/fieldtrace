# Technique → sub-technique picker, VACBOX limits, weld-inspection sheets (fresh demo data).
import asyncio, os
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))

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

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')
        casey = await session(br, 'casey@demo.fieldtrace')

        await sam.click('nav >> text=Jobs'); await sam.click('text=Crane beam fabrication — MT'); await sam.wait_for_selector('.pack')
        job = sam.url
        await sam.click('text=+ Add >> nth=0'); await sam.check('.modal >> text=Casey Nguyen'); await sam.click('.modal-foot >> button:has-text("Add")'); await sam.wait_for_timeout(400)

        # Two-step picker
        await sam.click('text=+ Add technique'); await sam.wait_for_selector('.modal')
        techs = await sam.locator('.modal label:has(span:text-is("Technique")) >> select option').all_inner_texts()
        check('all 10 techniques offered', len(techs) == 10 and any('VACBOX' in x for x in techs) and 'Weld inspection' in techs, techs)
        await sam.select_option('.modal label:has(span:text-is("Technique")) >> select', 'UT'); await sam.wait_for_timeout(200)
        subs = await sam.locator('.modal label:has(span:text-is("Sub-technique")) >> select option').all_inner_texts()
        check('UT sub-techniques', subs == ['Thickness', 'Welds', 'Nozzles', 'Nodes', 'T-sections', 'Castings', 'Forgings'], subs)
        await sam.select_option('.modal label:has(span:text-is("Technique")) >> select', 'ET'); await sam.wait_for_timeout(200)
        subs = await sam.locator('.modal label:has(span:text-is("Sub-technique")) >> select option').all_inner_texts()
        check('ET sub-techniques', subs == ['Welds', 'Tubes', 'Forgings', 'Castings'], subs)
        await sam.select_option('.modal label:has(span:text-is("Technique")) >> select', 'WI'); await sam.wait_for_timeout(200)
        subs = await sam.locator('.modal label:has(span:text-is("Sub-technique")) >> select option').all_inner_texts()
        check('Weld inspection sub-techniques', subs == ['Fit-up checks', 'New welds', 'Welder qualification', 'QA / document review'], subs)
        await sam.select_option('.modal label:has(span:text-is("Sub-technique")) >> select', 'wi_fitup')
        await sam.fill('.modal input[placeholder^="e.g. W2 root"]', 'Spool S-201 joints J1–J6'); await sam.click('.modal-foot >> button:has-text("Add")'); await sam.wait_for_timeout(500)
        await sam.click('text=+ From library'); await sam.click('.modal li:has-text("VACBOX — tank floor seams")'); await sam.fill('.modal input', 'TK-104 floor seams'); await sam.click('.modal-foot >> text=Add to pack'); await sam.wait_for_timeout(500)
        pack = await sam.inner_text('.pack')
        check('pack lines show technique and sub-technique', 'VACBOX' in pack and 'Welds / floor seams' in pack and 'Fit-up checks' in pack, pack)

        # VACBOX worksheet
        await casey.goto(job); await casey.wait_for_selector('.pack-item')
        await casey.locator('.pack-item:has-text("TK-104 floor seams") >> text=Start results').click(); await casey.wait_for_selector('text=Details and test conditions'); await casey.wait_for_timeout(400)
        await fill(casey, 'Vacuum (partial) (kPa)', '15')
        check('vacuum below 21 kPa flagged as you type', await casey.locator('text=/Out of range — Required · 21–35 kPa/').count() == 1)
        await fill(casey, 'Vacuum (partial) (kPa)', '24')
        for k, v in [('Hold time per position (s)', '10'), ('Leak test solution', 'Bubble solution'), ('Vacuum box / gauge', 'VB-750-01'), ('Surface temperature (°C)', '26'), ('White light at surface (lx)', '1200')]:
            await fill(casey, k, v)
        await casey.click('.card:has(h3:has-text("Consumables")) >> text=+ From register'); await casey.click('.modal li:has-text("LTS-0810") >> button:has-text("Use")'); await casey.wait_for_timeout(400)
        await casey.click('.card:has(h3:text-is("Equipment")) >> text=+ From register'); await casey.click('.modal li:has-text("VB-750-01") >> button:has-text("Use")'); await casey.wait_for_timeout(400)
        await casey.click('text=+ 1 row'); await casey.wait_for_timeout(400)
        await casey.fill('[data-col="item"][data-row="0"]', 'Lap weld A1–A6'); await casey.locator('[data-col="item"][data-row="0"]').blur(); await casey.wait_for_timeout(250)
        await casey.select_option('[data-col="result"][data-row="0"]', 'Leak'); await casey.wait_for_timeout(500)
        check('a leak counts as a reject', await casey.locator('tr.lowrow').count() == 1)
        check('VACBOX ready to complete', await casey.locator("text=Everything's recorded").count() == 1, await casey.inner_text('.workflow'))
        await casey.screenshot(path=f'{SHOTS}/vacbox.png', full_page=True)
        await casey.click('button:has-text("Submit for reporting")'); await casey.wait_for_timeout(800)
        check('VACBOX completed', await casey.locator('text=/Submitted for reporting by Casey/').count() == 1)

        # Weld inspection fit-up: Casey isn't a weld inspector
        await casey.goto(job); await casey.wait_for_selector('.pack-item')
        await casey.locator('.pack-item:has-text("Fit-up checks") >> text=Start results').click(); await casey.wait_for_selector('text=Details and test conditions'); await casey.wait_for_timeout(400)
        await casey.click('text=+ 1 row'); await casey.wait_for_timeout(500)
        cols = [c.lower() for c in await casey.locator('table.grid th').all_inner_texts()]
        check('fit-up sheet columns', all(c in cols for c in ['root gap (mm)', 'bevel angle (°)', 'hi-lo (mm)', 'preheat (°c)']), cols)
        check('Casey not authorised for weld inspection', 'Not authorised for WI' in await casey.inner_text('.workflow'))

        # Limits page uses the same picker
        await sam.goto(B + '/limits'); await sam.wait_for_selector('.pickcard')
        await sam.select_option('.pickcard select >> nth=0', 'VBOX'); await sam.wait_for_timeout(400)
        vac = await sam.inner_text('tr:has-text("Vacuum (partial)")')
        check('limits page shows VACBOX defaults', '21–35' in vac and 'Default' in vac, vac)

        errs = sam.errs + casey.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
