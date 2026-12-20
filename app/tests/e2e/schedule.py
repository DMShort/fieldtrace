# Scheduling board browser test (fresh demo data): manager books a qualified tech from an empty day (checks clear),
# books an unqualified one from "Jobs needing people" (warning shown, booked anyway, bar flagged), sets a roster and
# leave (R&R and leave shaded, booking flagged), moves and removes a booking with a reason; technician sees only
# their own schedule; phone list view.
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

async def session(br, email, w=1366, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h}, timezone_id='Australia/Perth')
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def main():
    psql("update public.company_members m set user_id = u.id from auth.users u where lower(u.email) = lower(m.invite_email) and m.user_id is null;")
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')
        await sam.click('nav a[href="/schedule"]'); await sam.wait_for_selector('.sched-grid')
        need = await sam.inner_text('.unstaffed')
        check('jobs needing people listed', 'FT-26-0001' in need and 'FT-26-0002' in need, need)

        # Book Casey (qualified) by tapping an empty day in their row
        row = sam.locator('.sg-row', has=sam.locator('.sg-name:has-text("Casey Nguyen")'))
        await row.locator('.sg-cell').nth(9).click(); await sam.wait_for_selector('.modal')
        check('tapping a day fills in person and date', await sam.locator('.modal select').nth(1).input_value() != '' and await sam.locator('.modal input[type=date]').first.input_value() != '')
        job1 = psql("select id from public.jobs where title like 'Digester 3%'")
        await sam.locator('.modal select').first.select_option(job1)
        await sam.wait_for_selector('.modal .check-box >> text=No clashes')
        check('checks clear for a qualified tech', 'No clashes' in await sam.inner_text('.modal .check-box'))
        await sam.click('.modal button:has-text("Book")'); await sam.wait_for_selector('.modal', state='detached')
        await sam.wait_for_selector('.sg-bar:has-text("FT-26-0001")')
        check('booked: bar on the board, job no longer needs people', await sam.locator('.sg-bar:has-text("FT-26-0001")').count() == 1 and 'FT-26-0001' not in await sam.inner_text('.unstaffed'))
        check('booking put Casey on the job team', psql(f"select count(*) from public.job_members where job_id = '{job1}' and member_id = (select id from public.company_members where invite_email = 'casey@demo.fieldtrace')") == '1')

        # Book Riley (no UT) from the list: warning, book anyway
        await sam.click('.unstaffed li:has-text("FT-26-0002") button:has-text("Book")'); await sam.wait_for_selector('.modal')
        riley = psql("select id from public.company_members where full_name = 'Riley Brooks'")
        await sam.locator('.modal select').nth(1).select_option(riley)
        await sam.wait_for_selector('.modal .warn-list li:has-text("Eye test")')
        await sam.wait_for_timeout(800)
        warn = await sam.inner_text('.modal .check-box')
        check('problem warned before booking (Riley\'s eye test has expired)', 'Eye test expired' in warn, warn)
        check('button says Book anyway', await sam.locator('.modal button:has-text("Book anyway")').count() == 1)
        await sam.click('.modal button:has-text("Book anyway")'); await sam.wait_for_selector('.modal', state='detached')
        await sam.wait_for_selector('.sg-bar.warn:has-text("FT-26-0002")')
        check('flagged bar on the board', await sam.locator('.sg-bar.warn:has-text("FT-26-0002") .sg-warn').count() == 1)

        # Roster + leave for Jordan
        await sam.click('.sg-name:has-text("Jordan Lee")'); await sam.wait_for_selector('.modal >> text=roster and leave')
        mon = await sam.evaluate("(() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString('en-CA'); })()")
        await sam.locator('.modal label:has-text("First day on") input').fill(mon)   # roster from this Monday: 5 on, then 5 R&R inside the 2 weeks shown
        await sam.click('.modal button:has-text("Set roster")'); await sam.wait_for_selector('.modal li:has-text("5/5 5/5 4/4")')
        lf = sam.locator('.modal input[type=date]')
        await lf.nth(1).fill(mon); await lf.nth(2).fill(mon)
        await sam.click('.modal button:has-text("Add leave")'); await sam.wait_for_selector('.modal li:has-text("Annual leave")')
        await sam.click('.modal button[aria-label="Close"], .modal .close') if await sam.locator('.modal button[aria-label="Close"]').count() else await sam.keyboard.press('Escape')
        await sam.wait_for_timeout(700)
        jrow = sam.locator('.sg-row', has=sam.locator('.sg-name:has-text("Jordan Lee")'))
        check('R&R days shaded from the roster', await jrow.locator('.sg-cell.off').count() >= 4, await jrow.locator('.sg-cell.off').count())
        check('leave shaded and labelled', await jrow.locator('.sg-cell.leave').count() == 1 and 'Annual leave' in await jrow.inner_text())
        check('roster shown by the name', '5/5 5/5 4/4' in await sam.inner_text('.sg-name:has-text("Jordan Lee")'))
        check('roster and leave in the audit trail', psql("select count(*) from audit.log where table_name in ('member_rosters', 'member_leave') and action = 'INSERT'") == '2')

        # Move then remove Riley's booking
        await sam.click('.sg-bar:has-text("FT-26-0002")'); await sam.wait_for_selector('.modal')
        d = sam.locator('.modal input[type=date]')
        new_end = await sam.evaluate("(() => { const d = new Date(); d.setDate(d.getDate() + 12); return d.toLocaleDateString('en-CA'); })()")
        await d.nth(1).fill(new_end); await sam.click('.modal button:has-text("Save changes")'); await sam.wait_for_selector('.modal', state='detached')
        check('booking dates changed', psql(f"select ends_on from public.job_bookings where member_id = '{riley}' and voided_at is null") == new_end)
        await sam.click('.sg-bar:has-text("FT-26-0002")'); await sam.wait_for_selector('.modal')
        await sam.click('.modal button:has-text("Remove booking")')
        await sam.locator('.modal label:has-text("Reason") input').last.fill('Riley not ticketed for MT')
        await sam.locator('.modal button:has-text("Remove")').last.click(); await sam.wait_for_timeout(800)
        check('removed with reason, kept in the record', psql(f"select void_reason from public.job_bookings where member_id = '{riley}'") == 'Riley not ticketed for MT'
              and await sam.locator('.sg-bar:has-text("FT-26-0002")').count() == 0)
        await sam.screenshot(path=f'{SHOTS}/schedule-board.png', full_page=True)

        # Technician: own schedule only, list on a phone
        casey = await session(br, 'casey@demo.fieldtrace', 390, 844)
        await casey.click('.appbar a[href="/schedule"]'); await casey.wait_for_selector('.pagehead >> text=My schedule')   # phone: bottom tabs
        await casey.wait_for_selector('text=Nothing booked in these dates', timeout=8000)
        check('phone: nothing this week says so', await casey.locator('text=Nothing booked in these dates').count() == 1)
        await casey.click('button[aria-label="Later"]'); await casey.wait_for_selector('.agenda')
        t = await casey.inner_text('main')
        check('technician: own bookings, nobody else, no planning', 'FT-26-0001' in t and 'Riley' not in t and 'Jordan' not in t and await casey.locator('text=Book someone').count() == 0 and 'Jobs needing people' not in t, t[:300])
        check('phone: list view, no sideways scroll', await casey.evaluate('document.documentElement.scrollWidth') <= 390)

        errs = sam.errs + casey.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
