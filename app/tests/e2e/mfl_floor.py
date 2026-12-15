# MFL tank floor worksheet → report → client copy (fresh demo data).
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

async def cell(pg, col, row, val, select=False):
    el = pg.locator(f'[data-col="{col}"][data-row="{row}"]')
    if select: await el.select_option(val)
    else: await el.fill(val); await el.blur()
    await pg.wait_for_timeout(250)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')
        casey = await session(br, 'casey@demo.fieldtrace')
        alex = await session(br, 'admin@demo.fieldtrace')

        await sam.click('nav >> text=Jobs'); await sam.click('text=Economiser tube thickness survey'); await sam.wait_for_selector('.pack')
        job = sam.url
        await sam.click('text=+ Add >> nth=0'); await sam.check('.modal >> text=Casey Nguyen'); await sam.click('.modal-foot >> button:has-text("Add")'); await sam.wait_for_timeout(400)
        await sam.click('text=+ From library'); await sam.click('.modal li:has-text("MFL — tank floor scan")'); await sam.fill('.modal input', 'TK-104 floor — full scan'); await sam.click('.modal-foot >> text=Add to pack'); await sam.wait_for_timeout(500)

        await casey.goto(job); await casey.wait_for_selector('.pack-item')
        await casey.locator('.pack-item:has-text("TK-104") >> text=Start results').click(); await casey.wait_for_selector('text=Details and test conditions'); await casey.wait_for_timeout(500)
        found = [await casey.locator(f'label.field:has(span:text-is("{l}"))').count() for l in ['Tank ID', 'Reporting threshold (% wall loss)', 'Calibration plate', 'Floor coverage scanned (%)', 'Prove-up method']]
        check('MFL sheet has tank-floor fields', found == [1] * 5, found)
        for k, v in [('Tank ID', 'TK-104'), ('Nominal plate thickness (mm)', '6'), ('Scanner', 'Floormap-X S/N FMX-2207'), ('Reporting threshold (% wall loss)', '20'),
                     ('Calibration plate', 'CP-02 6 mm, 20/40/60% pits'), ('Sensitivity check', '20% pit detected start/mid/end'), ('Floor coverage scanned (%)', '91'),
                     ('Prove-up method', 'UT thickness of all indications ≥ 20%')]:
            await fill(casey, k, v)
        await casey.click('.card:has(h3:text-is("Equipment")) >> text=+ From register'); await casey.click('.modal li:has-text("FMX-2207") >> button:has-text("Use")'); await casey.wait_for_timeout(400)
        await casey.click('.card:has(h3:text-is("Equipment")) >> text=+ From register'); await casey.click('.modal li:has-text("CP-02") >> button:has-text("Use")'); await casey.wait_for_timeout(400)
        await casey.click('text=+ 1 row'); await casey.wait_for_timeout(400); await casey.click('text=+ 1 row'); await casey.wait_for_timeout(500)
        for col, val, sel in [('item', 'P7', False), ('location', '1200 / 3400', False), ('side', 'Bottom', True), ('loss', '45', False), ('remaining', '3.3', False), ('result', 'Repair', True)]:
            await cell(casey, col, 0, val, sel)
        for col, val, sel in [('item', 'P9', False), ('location', '800 / 600', False), ('side', 'Top', True), ('loss', '22', False), ('remaining', '4.7', False), ('result', 'Monitor', True)]:
            await cell(casey, col, 1, val, sel)
        await casey.locator('label.field:has(span:text-is("Limitations")) >> textarea').fill('300 mm annular band at shell not scannable — checked by UT.'); await casey.locator('label.field:has(span:text-is("Limitations")) >> textarea').blur(); await casey.wait_for_timeout(500)
        check('repair row highlighted and counted', await casey.locator('tr.lowrow').count() == 1 and '1 reject / repair' in await casey.inner_text('.summary'))
        check('ready to complete', await casey.locator("text=Everything's recorded").count() == 1, await casey.inner_text('.workflow'))
        await casey.screenshot(path=f'{SHOTS}/mfl-worksheet.png', full_page=True)
        await casey.click('button:has-text("Submit for reporting")'); await casey.wait_for_timeout(900)

        await sam.goto(job); await sam.wait_for_selector('.pack-item'); await sam.click('text=+ New report'); await sam.wait_for_selector('.modal input[type=checkbox]')
        await sam.fill('.modal input >> nth=0', 'TK-104 floor — MFL inspection report'); await sam.click('.modal-foot >> text=Create report'); await sam.wait_for_selector('text=Results in this report'); await sam.wait_for_timeout(500)
        await sam.click('button:has-text("Submit for review")'); await sam.wait_for_timeout(800)
        await sam.click('button:has-text("Approve")'); await sam.click('.modal-foot >> button:has-text("Approve")'); await sam.wait_for_timeout(800)
        url = sam.url
        await alex.goto(url); await alex.wait_for_selector('.workflow'); await alex.click('text=Issue to client…'); await alex.fill('.modal input', 'Southern Power — Integrity'); await alex.click('.modal-foot >> button:has-text("Issue")'); await alex.wait_for_timeout(900)
        await alex.click('text=Open client copy (PDF)'); await alex.wait_for_selector('.paper'); await alex.wait_for_timeout(400)
        paper = await alex.inner_text('.paper')
        check('client copy: MFL columns and values', all(x in paper for x in ['Prove-up UT (mm)', 'Est. loss (%)', 'Bottom', '3.3', 'Repair', 'Monitor']), paper[:600])
        check('client copy: MFL set-up recorded', all(x in paper for x in ['Reporting threshold', '20 % wall loss', 'CP-02', '91 %', 'FMX-2207']))
        check('client copy: limitation shown', 'annular band' in paper)
        await alex.emulate_media(media='print'); await alex.pdf(path=f'{SHOTS}/mfl-report.pdf', format='A4', print_background=True); await alex.emulate_media(media='screen')

        errs = sam.errs + casey.errs + alex.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
