# Equipment & consumables register browser test (fresh demo data).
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

        await sam.click('nav >> text=Equipment'); await sam.wait_for_selector('table.tbl tbody tr'); await sam.wait_for_timeout(400)
        await sam.select_option('.toolbar select', 'attention'); await sam.wait_for_timeout(300)
        att = await sam.inner_text('table.tbl')
        check('"Needs attention" shows out-of-cal yoke and gauge due soon', 'Y7-2231' in att and 'TG5-40912' in att and 'FD200-11873' not in att, att)
        await sam.select_option('.toolbar select', 'all')

        # Add equipment with its calibration
        await sam.click('button:has-text("Add equipment")')
        await sam.fill('.modal label:has-text("Type") >> input', 'UV lamp')
        await sam.fill('.modal label:has-text("Serial no.") >> input', 'UVL-0091')
        await sam.fill('.modal label:has-text("Make") >> input', 'Example Lighting')
        await sam.check('.modal label.pill:has-text("MT") >> input'); await sam.check('.modal label.pill:has-text("PT") >> input')
        await sam.fill('.modal label:has-text("Calibrated on") >> input', '2026-12-01'); await sam.wait_for_timeout(150)
        await sam.fill('.modal label:has-text("Certificate no.") >> input', 'PCL-61000')
        await sam.click('.modal-foot >> text=Save'); await sam.wait_for_timeout(700)
        row = sam.locator('tr:has-text("UVL-0091")')
        check('new item listed, in service, cal due in 12 months', await row.count() == 1 and 'In service' in await row.inner_text() and '01/12/2027' in await row.inner_text(), await row.inner_text() if await row.count() else '')

        # Detail: quarantine, assign
        await row.locator('a').click(); await sam.wait_for_selector('text=Calibration'); await sam.wait_for_timeout(400)
        check('detail shows usable', await sam.locator('text=Usable on worksheets').count() == 1)
        await sam.click('text=Change status…'); await sam.select_option('.modal select', 'quarantined')
        await sam.fill('.modal input', 'Cracked filter glass'); await sam.click('.modal-foot >> text=Save'); await sam.wait_for_timeout(700)
        check('quarantined → not usable', await sam.locator("text=Can't be used on worksheets").count() == 1 and await sam.locator('.badge:has-text("Quarantined")').count() == 1)
        check('status history shows reason', 'Cracked filter glass' in await sam.inner_text('.card:has(h3:text-is("Status changes"))'))
        await sam.click('text=Change status…'); await sam.select_option('.modal select', 'in_service')
        await sam.fill('.modal input', 'Filter glass replaced, UV output checked 1850 µW/cm²'); await sam.click('.modal-foot >> text=Save'); await sam.wait_for_timeout(700)
        await sam.click('text=Assign…'); await sam.select_option('.modal select', label='Casey Nguyen'); await sam.click('.modal-foot >> button:has-text("Assign")'); await sam.wait_for_timeout(700)
        check('assigned to Casey', 'Casey Nguyen' in await sam.inner_text('.card:has(h3:text-is("Held by"))'))
        await sam.click('text=+ Record calibration')
        await sam.fill('.modal label:has-text("Certificate no.") >> input', 'PCL-61500'); await sam.click('.modal-foot >> text=Save'); await sam.wait_for_timeout(700)
        check('second calibration recorded', await sam.locator('.card:has(h3:text-is("Calibration")) tbody tr').count() == 2)
        await sam.screenshot(path=f'{SHOTS}/equipment-detail.png', full_page=True)

        # Consumables
        await sam.click('nav >> text=Equipment'); await sam.click('role=tab[name="Consumables"]'); await sam.wait_for_timeout(400)
        check('expired developer batch shown as expired', 'Expired' in await sam.inner_text('tr:has-text("DEV-1180")'))
        await sam.click('button:has-text("Add batch")')
        await sam.fill('.modal label:has-text("Product") >> input', 'Fluorescent magnetic ink')
        await sam.fill('.modal label:has-text("Batch no.") >> input', 'FMI-0333')
        await sam.fill('.modal label:has-text("Expiry") >> input', '2027-11-30')
        await sam.check('.modal label.pill:has-text("MT") >> input'); await sam.click('.modal-foot >> text=Save'); await sam.wait_for_timeout(700)
        check('batch added', await sam.locator('tr:has-text("FMI-0333")').count() == 1)

        # Technician view
        await casey.click('nav >> text=Equipment'); await casey.wait_for_selector('table.tbl tbody tr'); await casey.wait_for_timeout(300)
        check('technician cannot add equipment', await casey.locator('button:has-text("Add equipment")').count() == 0)
        await casey.select_option('.toolbar select', 'mine'); await casey.wait_for_timeout(300)
        mine = await casey.inner_text('table.tbl')
        check('"Assigned to me" lists the new UV lamp', 'UVL-0091' in mine, mine)
        await casey.locator('tr:has-text("UVL-0091") a').click(); await casey.wait_for_selector('text=Calibration')
        check('technician sees no edit buttons on detail', await casey.locator('text=Change status…').count() == 0 and await casey.locator('text=+ Record calibration').count() == 0)

        m = await session(br, 'manager@demo.fieldtrace', 390, 844)
        await m.goto(B + '/equipment'); await m.wait_for_selector('table.tbl'); await m.wait_for_timeout(400)
        check('phone: page itself does not scroll sideways', await m.evaluate('document.documentElement.scrollWidth') <= 390)

        errs = sam.errs + casey.errs + m.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
