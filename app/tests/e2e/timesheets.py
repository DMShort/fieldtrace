# Timesheets browser test (fresh demo data): timer, manual and night-shift entries, pay split,
# submit → return → resubmit → approve, CSV exports, pay rules, job hours, phone layout.
import asyncio, os, datetime
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h}, timezone_id='Australia/Perth', accept_downloads=True)
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

# Last week's Monday/Tuesday/Wednesday (Perth), so the test works whatever day it runs.
today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date()
mon = today - datetime.timedelta(days=today.weekday() + 7)
tue, wed = mon + datetime.timedelta(days=1), mon + datetime.timedelta(days=2)
dmy = lambda d: d.strftime('%d/%m/%Y')

async def add_time(pg, day, start, end, activity='On site', notes=''):
    await pg.click('button:has-text("Add time")'); await pg.wait_for_selector('.modal')
    await pg.fill('.modal label:has-text("Date") >> input', day.isoformat())
    await pg.fill('.modal label:has-text("Start") >> input', start)
    await pg.fill('.modal label:has-text("Finish") >> input', end)
    await pg.click(f'.modal .ts-seg >> text="{activity}"')
    if notes: await pg.fill('.modal label:has-text("Notes") >> input', notes)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        casey = await session(br, 'casey@demo.fieldtrace')
        await casey.click('nav >> text=Timesheets'); await casey.wait_for_selector('.ts-timer'); await casey.wait_for_timeout(500)
        check('technician sees only their own time (no approval tabs)', await casey.locator('text=Approvals & export').count() == 0)
        check('only job on the team pre-selected', 'Digester 3' in await casey.locator('.ts-controls select >> option:checked').inner_text())

        # Timer
        await casey.click('.ts-buttons >> text="Travel"'); await casey.wait_for_timeout(700)
        check('timer runs for travel', 'Travel' in await casey.inner_text('.ts-now') and await casey.locator('.ts-clock').count() == 1)
        await casey.wait_for_timeout(1200)
        await casey.click('.ts-buttons >> text="On site"'); await casey.wait_for_timeout(700)
        now = await casey.inner_text('.ts-now')
        check('switching activity: on site running, travel closed', 'On site' in now and await casey.locator('.ts-day.today .act-travel').count() == 1, now)
        await casey.screenshot(path=f'{SHOTS}/timesheets-timer.png', full_page=False)
        await casey.click('.ts-now >> text=Stop'); await casey.wait_for_timeout(600)
        check('stop ends the timer', 'Not on the clock' in await casey.inner_text('.ts-now'))

        # Last week: manual day, night shift, overlap
        await casey.click('button[aria-label="Previous week"]'); await casey.wait_for_timeout(600)
        check('week navigation', f'Week of {dmy(mon)}' in await casey.inner_text('.wnav'))
        await add_time(casey, tue, '07:00', '17:00', notes='Nozzle welds N1–N8')
        await casey.click('.modal-foot >> text=Save'); await casey.wait_for_timeout(800)
        tot = await casey.inner_text('.ts-split')
        check('10 h weekday → 7.60 ordinary, 2.00 OT first, 0.40 OT after', '10.00' in tot and '7.60' in tot and '2.00' in tot and '0.40' in tot, tot)
        await add_time(casey, wed, '22:00', '02:00')
        check('finish before start flagged as next day', await casey.locator('.modal >> text=Next day (night shift)').count() == 1)
        await casey.click('.modal-foot >> text=Save'); await casey.wait_for_timeout(800)
        thu = await casey.inner_text(f'.ts-day:has-text("{dmy(wed + datetime.timedelta(days=1))}")')
        check('night shift split across midnight', '2.00 h worked' in thu, thu)
        await add_time(casey, tue, '09:00', '10:00', activity='Reporting')
        await casey.click('.modal-foot >> text=Save'); await casey.wait_for_timeout(600)
        check('overlapping time refused with a clear message', 'overlaps' in (await casey.inner_text('.modal')).lower())
        await casey.click('.modal-foot >> text=Cancel')

        await casey.click('button:has-text("Submit week")'); await casey.wait_for_timeout(800)
        check('week submitted', await casey.locator('.wnav .badge:has-text("Submitted")').count() == 1 and await casey.locator('button:has-text("Submit week")').count() == 0)

        # Manager: return, then approve
        sam = await session(br, 'manager@demo.fieldtrace')
        await sam.click('nav >> text=Timesheets'); await sam.click('text=Approvals & export'); await sam.wait_for_timeout(800)
        row = sam.locator('.ts-approvals tbody tr:has-text("Casey Nguyen")')
        rt = await row.inner_text() if await row.count() else ''
        check('manager sees Casey submitted with 14 h', 'Submitted' in rt and '14.00' in rt, rt)
        await row.click(); await sam.wait_for_timeout(300)
        check('expanding shows the entries and notes', 'Nozzle welds N1–N8' in await sam.inner_text('.ts-member'))
        await row.locator('text=Return').click()
        await sam.fill('.modal input', 'Tuesday finish was 16:30 per site sign-out'); await sam.click('.modal-foot >> text=Return'); await sam.wait_for_timeout(800)
        check('returned → not submitted', 'Not submitted' in await row.inner_text())

        await casey.reload(); await casey.wait_for_selector('.ts-timer'); await casey.click('button[aria-label="Previous week"]'); await casey.wait_for_timeout(700)
        await casey.locator(f'.ts-day:has-text("{dmy(tue)}") tr.clickable').first.click()
        await casey.fill('.modal label:has-text("Finish") >> input', '16:30'); await casey.click('.modal-foot >> text=Save'); await casey.wait_for_timeout(700)
        check('technician corrects returned time (14 → 13.5 h)', '13.50' in await casey.inner_text('.ts-split'))
        await casey.click('button:has-text("Submit week")'); await casey.wait_for_timeout(700)

        await sam.reload(); await sam.wait_for_selector('.tabbar'); await sam.click('text=Approvals & export'); await sam.wait_for_timeout(800)
        row = sam.locator('.ts-approvals tbody tr:has-text("Casey Nguyen")')
        await row.locator('text=Approve').click(); await sam.wait_for_timeout(800)
        check('approved', 'Approved' in await row.inner_text())
        await row.click(); await sam.wait_for_timeout(300)
        check('approver and time shown', 'Approved by Sam Patel' in await sam.inner_text('.ts-member'))
        await sam.screenshot(path=f'{SHOTS}/timesheets-approvals.png', full_page=True)

        async with sam.expect_download() as dl: await sam.click('button:has-text("Payroll CSV")')
        csv = open(await (await dl.value).path()).read()
        check('payroll CSV has the pay split per day', 'Casey Nguyen' in csv and f',{tue.isoformat()},weekday,9.5,7.6,1.9,0,' in csv and 'Approved' in csv, csv[:300])
        async with sam.expect_download() as dl: await sam.click('button:has-text("Job hours CSV")')
        jcsv = open(await (await dl.value).path()).read()
        check('job hours CSV by job/person/activity', 'Digester 3 nozzle welds,Casey Nguyen,On site,13.5' in jcsv, jcsv)

        # Pay rules + holiday
        await sam.click('.tabbar >> text=Pay rules'); await sam.wait_for_timeout(500)
        await sam.fill('label:has-text("Ordinary hours per weekday") >> input', '8')
        await sam.click('button:has-text("Save pay rules")'); await sam.wait_for_timeout(600)
        await sam.fill('input[aria-label="Holiday date"]', wed.isoformat()); await sam.fill('input[aria-label="Holiday name"]', 'Test holiday')
        await sam.click('.inline-add >> text=Add'); await sam.wait_for_timeout(600)
        check('holiday listed', 'Test holiday' in await sam.inner_text('.card:has(h3:text-is("Public holidays"))'))
        await sam.click('.tabbar >> text=Approvals & export'); await sam.wait_for_timeout(800)
        hdr = await sam.inner_text('.ts-approvals')
        check('new rules apply: 8 + 2 ordinary, 1.5 OT on Tue, Wed night at holiday rate', '10.00' in hdr and '1.50' in hdr and '2.00' in hdr and '1.90' not in hdr, hdr)

        # Job page
        await sam.click('nav >> text=Jobs'); await sam.click('text=Digester 3 nozzle welds'); await sam.wait_for_selector('text=Time on this job'); await sam.wait_for_timeout(500)
        jt = await sam.inner_text('.job-time')
        check('job shows hours by technician and activity', 'Casey Nguyen' in jt and '13.50' in jt and 'travel' in jt.lower(), jt)

        # Phone
        m = await session(br, 'casey@demo.fieldtrace', 390, 844)
        await m.goto(B + '/timesheets'); await m.wait_for_selector('.ts-timer'); await m.wait_for_timeout(500)
        check('phone: no sideways scroll', await m.evaluate('document.documentElement.scrollWidth') <= 390)
        bh = await m.locator('.act-btn').first.bounding_box()
        check('phone: activity buttons big enough for gloves (≥ 48 px)', bh and bh['height'] >= 48, bh)
        await m.screenshot(path=f'{SHOTS}/timesheets-phone.png', full_page=True)

        errs = sam.errs + casey.errs + m.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
