# Flexible result items: row defaults (weld on 6" Sch 40 pipe, welder, WPS), per-row details (bolts, area),
# through to the client copy (fresh demo data).
import asyncio, os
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

async def fill(pg, scope, label, val):
    inp = pg.locator(f'{scope} label.field:has(span:text-is("{label}")) >> input').first
    await inp.fill(val); await inp.blur(); await pg.wait_for_timeout(200)

async def pick(pg, scope, label, val):
    await pg.locator(f'{scope} label.field:has(span:text-is("{label}")) >> select').first.select_option(val); await pg.wait_for_timeout(200)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')
        casey = await session(br, 'casey@demo.fieldtrace')
        alex = await session(br, 'admin@demo.fieldtrace')

        await sam.click('nav >> text=Jobs'); await sam.click('text=Crane beam fabrication — MT'); await sam.wait_for_selector('.pack')
        job = sam.url
        await sam.click('text=+ Add >> nth=0'); await sam.check('.modal >> text=Casey Nguyen'); await sam.click('.modal-foot >> button:has-text("Add")'); await sam.wait_for_timeout(400)
        await sam.click('text=+ From library'); await sam.click('.modal li:has-text("MT — structural welds")'); await sam.fill('.modal input', 'Pipe rack PR-2 — welds, bolts and column'); await sam.click('.modal-foot >> text=Add to pack'); await sam.wait_for_timeout(500)

        await casey.goto(job); await casey.wait_for_selector('.pack-item')
        await casey.locator('.pack-item:has-text("Pipe rack PR-2") >> text=Start results').click(); await casey.wait_for_selector('text=Details and test conditions'); await casey.wait_for_timeout(500)

        # Defaults for new rows
        check('defaults panel open on an empty sheet', await casey.locator('text=Defaults for new rows').count() == 1)
        types = await casey.locator('.defaults .typechips button').all_inner_texts()
        check('item types offered', types == ['Weld', 'Pipe', 'Plate', 'Area / structure', 'Bolt / fastener', 'Component'], types)
        await casey.click('.defaults .typechips >> text=Weld'); await casey.wait_for_timeout(200)
        D = '.defaults'
        await pick(casey, D, 'Joint', 'Butt'); await pick(casey, D, 'On', 'Pipe')
        await pick(casey, D, 'NPS', '6"')
        check('NPS fills OD', await casey.locator(f'{D} label.field:has(span:text-is("OD (mm)")) >> input').input_value() == '168.3')
        await pick(casey, D, 'Schedule', '40'); await fill(casey, D, 'Wall thickness (mm)', '7.11')
        await fill(casey, D, 'Welder ID', 'W12'); await fill(casey, D, 'WPS', 'WPS-012'); await fill(casey, D, 'Date welded', '2026-12-12')
        check('plate thickness hidden for a pipe weld', await casey.locator(f'{D} label.field:has(span:text-is("Thickness (mm)"))').count() == 0)
        await casey.click('text=Save defaults'); await casey.wait_for_timeout(700)
        line = await casey.inner_text('.defaults')
        check('defaults summarised', 'Butt weld · 6" Sch 40 (168.3 × 7.11) · Welder W12 · WPS-012 · welded 12/12/2026' in line, line)

        await casey.click('text=+ 5 rows'); await casey.wait_for_timeout(900)
        cells = await casey.locator('.details-cell').all_inner_texts()
        check('new rows start with the defaults', len(cells) == 5 and all('Welder W12' in c for c in cells), cells)

        # Row 4 → bolts, row 5 → area of the structure
        await casey.locator('.details-cell button').nth(3).click(); await casey.wait_for_selector('.modal')
        await casey.click('.modal .typechips >> text=Bolt / fastener')
        await fill(casey, '.modal', 'Size', 'M24'); await fill(casey, '.modal', 'Length (mm)', '90'); await fill(casey, '.modal', 'Grade', '8.8'); await fill(casey, '.modal', 'Qty', '8')
        check('switching to bolts drops the weld details', 'Welder' not in await casey.inner_text('.modal'))
        await casey.click('.modal-foot >> text=Save'); await casey.wait_for_timeout(600)
        await casey.locator('.details-cell button').nth(4).click(); await casey.wait_for_selector('.modal')
        await casey.click('.modal .typechips >> text=Area / structure')
        await fill(casey, '.modal', 'Area / member ref.', 'Column C4, north flange'); await fill(casey, '.modal', 'Grid / extent', '300 × 300 mm at EL 4.2 m')
        await casey.click('.modal-foot >> text=Save'); await casey.wait_for_timeout(600)
        cells = await casey.locator('.details-cell').all_inner_texts()
        check('row details updated', '8 × M24 × 90 gr 8.8' in cells[3] and 'Column C4' in cells[4] and 'Welder W12' in cells[0], cells)

        ids = ['W1', 'W2', 'W3', 'Base plate bolts', 'C4 flange']
        for i, v in enumerate(ids):
            el = casey.locator(f'[data-col="item"][data-row="{i}"]'); await el.fill(v); await el.blur(); await casey.wait_for_timeout(200)
            await casey.locator(f'[data-col="indication"][data-row="{i}"]').select_option('None'); await casey.wait_for_timeout(200)
            await casey.locator(f'[data-col="result"][data-row="{i}"]').select_option('Accept'); await casey.wait_for_timeout(200)

        # Test conditions, consumables, equipment
        await pick(casey, '', 'Magnetisation technique', 'Prods'); await pick(casey, '', 'Current type', 'AC')
        for k, v in [('Field indicator / strength check', 'Flux indicator — clear'), ('Surface temperature (°C)', '24'), ('White light at surface (lx)', '850')]:
            await fill(casey, '', k, v)
        for b in ['MI-7731', 'WCP-2210']:
            await casey.click('.card:has(h3:has-text("Consumables")) >> text=+ From register'); await casey.click(f'.modal li:has-text("{b}") >> button:has-text("Use")'); await casey.wait_for_timeout(400)
        await casey.click('.card:has(h3:text-is("Equipment")) >> text=+ From register'); await casey.click('.modal li:has-text("LM2-7781") >> button:has-text("Use")'); await casey.wait_for_timeout(400)
        await casey.fill('.card:has(h3:text-is("Equipment")) input[placeholder^="Or type"]', 'Prod unit, S/N PU-1, cal due 06/2027'); await casey.click('.card:has(h3:text-is("Equipment")) >> button:has-text("Add")'); await casey.wait_for_timeout(500)
        await casey.wait_for_timeout(400)
        check('defaults survive later header edits', 'Welder W12' in await casey.inner_text('.defaults'), await casey.inner_text('.defaults'))
        await casey.screenshot(path=f'{SHOTS}/flexible-items.png', full_page=True)
        check('ready to complete', await casey.locator("text=Everything's recorded").count() == 1, await casey.inner_text('.workflow'))
        await casey.click('button:has-text("Submit for reporting")'); await casey.wait_for_timeout(900)
        check('defaults panel hidden once locked', await casey.locator('.defaults').count() == 0)

        # Report → issue → client copy
        await sam.goto(job); await sam.wait_for_selector('.pack-item'); await sam.click('text=+ New report'); await sam.wait_for_selector('.modal input[type=checkbox]')
        await sam.click('.modal-foot >> text=Create report'); await sam.wait_for_selector('text=Results in this report'); await sam.wait_for_timeout(400)
        await sam.click('button:has-text("Submit for review")'); await sam.wait_for_timeout(800)
        await sam.click('button:has-text("Approve")'); await sam.click('.modal-foot >> button:has-text("Approve")'); await sam.wait_for_timeout(800)
        await alex.goto(sam.url); await alex.wait_for_selector('.workflow'); await alex.click('text=Issue to client…'); await alex.fill('.modal input', 'Client'); await alex.click('.modal-foot >> button:has-text("Issue")'); await alex.wait_for_timeout(900)
        await alex.click('text=Open client copy (PDF)'); await alex.wait_for_selector('.paper'); await alex.wait_for_timeout(400)
        paper = await alex.inner_text('.paper')
        check('client copy: weld details under each weld', paper.count('Butt weld · 6" Sch 40 (168.3 × 7.11) · Welder W12 · WPS-012 · welded 12/12/2026') == 3, paper[:800])
        check('client copy: bolts and area described', '8 × M24 × 90 gr 8.8' in paper and 'Column C4, north flange · 300 × 300 mm at EL 4.2 m' in paper)
        check('client copy: no internal defaults text', 'row_defaults' not in paper and 'New rows start' not in paper)
        await alex.screenshot(path=f'{SHOTS}/flexible-items-client.png', full_page=True)

        errs = sam.errs + casey.errs + alex.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
