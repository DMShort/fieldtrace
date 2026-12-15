# Company test-condition limits browser test (fresh demo data).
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

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')
        casey = await session(br, 'casey@demo.fieldtrace')

        await sam.click('nav >> text=Test limits'); await sam.wait_for_selector('table.limits'); await sam.click('role=tab[name="PT inspection"]'); await sam.wait_for_timeout(500)
        wl = sam.locator('tr:has-text("White light at surface"):has-text("Colour contrast")')
        check('default visible white light ≥ 500 lx', '≥ 500' in await wl.inner_text() and 'Default' in await wl.inner_text())
        await wl.locator('text=Change…').click(); await sam.fill('.modal label:has-text("Minimum") >> input', '1000')
        check('no looser warning when tightening', await sam.locator('.modal >> text=looser than the default').count() == 0)
        check('save disabled until a reason is given', await sam.locator('.modal-foot >> button:has-text("Save")').is_disabled())
        await sam.fill('.modal input[placeholder^="e.g. CN-PT"]', 'Client spec WA-QS-11 cl. 4.2'); await sam.click('.modal-foot >> text=Save'); await sam.wait_for_timeout(700)
        wl = sam.locator('tr:has-text("White light at surface"):has-text("Colour contrast")')
        check('company limit shown with the default beside it', '≥ 1000' in await wl.inner_text() and 'Company' in await wl.inner_text() and 'Default: required, ≥ 500' in await wl.inner_text(), await wl.inner_text())

        st = sam.locator('tr:has-text("Surface temperature")')
        await st.locator('text=Change…').click(); await sam.fill('.modal label:has-text("Maximum") >> input', '60')
        check('looser warning shown', await sam.locator('.modal >> text=looser than the default').count() == 1)
        await sam.fill('.modal input[placeholder^="e.g. CN-PT"]', 'Procedure qualified to 60 °C, CN-PT-001 App. B'); await sam.click('.modal-foot >> text=Save'); await sam.wait_for_timeout(700)
        check('looser limit flagged in the table', 'looser than default' in await sam.locator('tr:has-text("Surface temperature")').inner_text())

        await sam.locator('tr:has-text("Excess removal")').locator('text=Require…').click()
        await sam.fill('.modal input[placeholder^="e.g. CN-PT"]', 'CN-PT-001 cl. 7.1'); await sam.click('.modal-foot >> text=Save'); await sam.wait_for_timeout(700)
        check('new requirement added', 'Yes' in await sam.locator('tr:has-text("Excess removal")').inner_text())
        await sam.screenshot(path=f'{SHOTS}/limits.png', full_page=True)

        # Technician sees the company limits on a worksheet
        await sam.click('nav >> text=Jobs'); await sam.click('text=Crane beam fabrication — MT'); await sam.wait_for_selector('.pack')
        job_url = sam.url
        await sam.click('text=+ Add >> nth=0'); await sam.check('.modal >> text=Casey Nguyen'); await sam.click('.modal-foot >> button:has-text("Add")'); await sam.wait_for_timeout(400)
        await sam.click('text=+ From library'); await sam.click('.modal li:has-text("PT — stainless")'); await sam.fill('.modal input', 'Bracket welds'); await sam.click('.modal-foot >> text=Add to pack'); await sam.wait_for_timeout(500)
        await casey.goto(job_url); await casey.wait_for_selector('.pack-item')
        await casey.locator('.pack-item:has-text("Bracket welds") >> text=Start results').click(); await casey.wait_for_selector('text=Details and test conditions'); await casey.wait_for_timeout(500)
        await casey.select_option('label.field:has(span:text-is("Penetrant system")) >> select', 'Colour contrast (visible)'); await casey.wait_for_timeout(400)
        inp = casey.locator('label.field:has(span:text-is("White light at surface (lx)")) >> input'); await inp.fill('780'); await inp.blur(); await casey.wait_for_timeout(500)
        check('worksheet hint uses the company limit', await casey.locator('text=/Out of range — Required · ≥ 1000/').count() == 1)
        check('company-required field marked and listed', await casey.locator('label.field:has(span:text-is("Excess removal")) >> b.req').count() == 1
              and 'record the excess removal' in (await casey.inner_text('.problems')).lower(), await casey.inner_text('.workflow'))
        inp = casey.locator('label.field:has(span:text-is("Surface temperature (°C)")) >> input'); await inp.fill('55'); await inp.blur(); await casey.wait_for_timeout(500)
        check('55 °C accepted under the company range', 'Surface temperature is' not in await casey.inner_text('.workflow'))

        # Back to default
        await sam.goto(B + '/limits'); await sam.click('role=tab[name="PT inspection"]'); await sam.wait_for_timeout(400)
        await sam.locator('tr:has-text("White light at surface"):has-text("Colour contrast")').locator('text=Change…').click()
        await sam.fill('.modal input[placeholder^="e.g. CN-PT"]', 'Client spec withdrawn'); await sam.click('.modal-foot >> text=Back to default'); await sam.wait_for_timeout(700)
        check('back to default', 'Default' in await sam.locator('tr:has-text("White light at surface"):has-text("Colour contrast")').inner_text())
        await casey.reload(); await casey.wait_for_selector('text=Details and test conditions'); await casey.wait_for_timeout(700)
        check('worksheet back on the default limit (780 lx OK)', await casey.locator('text=/Out of range/').count() == 0)

        await sam.goto(B + '/audit'); await sam.wait_for_selector('tbody tr'); await sam.wait_for_timeout(400)
        audit = await sam.inner_text('table.audit')
        check('limit changes in the audit trail with reasons', 'WA-QS-11' in audit and 'Client spec withdrawn' in audit, audit[:300])

        errs = sam.errs + casey.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
