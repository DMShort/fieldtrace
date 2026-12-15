# Invites browser test: manager adds a person with an invite → link → set password → linked to the company;
# send / resend from the person's page; forgot password; technicians can't invite.
import asyncio, os, re, time
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
LOG = os.environ.get('FT_SERVER_LOG', '/tmp/devserver.log')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))

async def ctx(br, w=1280, h=900):
    c = await br.new_context(viewport={'width': w, 'height': h}, timezone_id='Australia/Perth')
    pg = await c.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    return pg

async def sign_in(pg, email, pw='fieldtrace'):
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', pw)
    await pg.click('button:has-text("Sign in")')

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await ctx(br); await sign_in(sam, 'manager@demo.fieldtrace'); await sam.wait_for_selector('text=Expiring and expired')

        # Add a person with an invite
        await sam.click('nav >> text=Technicians'); await sam.click('button:has-text("Add person")'); await sam.wait_for_selector('.modal')
        await sam.locator('.modal label.field:has-text("Full name") input').fill('Morgan Reid')
        await sam.locator('.modal label.field:has-text("Email") input').fill('morgan@demo.fieldtrace')
        check('invite ticked by default', await sam.locator('.modal label:has-text("Email them an invite") input').is_checked())
        await sam.click('.modal-foot >> text=Add'); await sam.wait_for_selector('.invite-notice', timeout=10000)
        note = await sam.inner_text('.invite-notice')
        check('invite sent on adding', 'Invite sent to morgan@demo.fieldtrace' in note, note)
        link = await sam.get_attribute('.invite-notice a', 'href')

        # The invited person opens the link and sets a password
        morgan = await ctx(br)
        await morgan.goto(link); await morgan.wait_for_selector('text=Welcome — choose a password', timeout=10000)
        check('invite link opens the set-password page for them', 'morgan@demo.fieldtrace' in await morgan.inner_text('.signin'))
        await morgan.screenshot(path=f'{SHOTS}/invite-set-password.png')
        await morgan.fill('input[autocomplete=new-password] >> nth=0', 'short'); await morgan.fill('input[autocomplete=new-password] >> nth=1', 'short')
        await morgan.click('button:has-text("Save password")')
        check('weak password refused', 'at least 8' in await morgan.inner_text('.signin'))
        await morgan.fill('input[autocomplete=new-password] >> nth=0', 'harbour-tide-42'); await morgan.fill('input[autocomplete=new-password] >> nth=1', 'harbour-tide-42')
        await morgan.click('button:has-text("Save password")'); await morgan.wait_for_selector('text=Expiring and expired', timeout=10000)
        check('lands in the company after setting a password', 'Coastline NDT' in await morgan.inner_text('body'))
        m2 = await ctx(br); await sign_in(m2, 'morgan@demo.fieldtrace', 'harbour-tide-42')
        await m2.wait_for_selector('text=Expiring and expired', timeout=10000)
        check('signs in with the new password', True)

        await sam.goto(f'{B}/people'); await sam.click('text=Morgan Reid'); await sam.wait_for_selector('.report-perms'); await sam.wait_for_timeout(400)
        check('signed-in person no longer shows as invited', await sam.locator('.invite-status').count() == 0)

        # Add without an invite, then send and resend from their page
        await sam.goto(f'{B}/people'); await sam.click('button:has-text("Add person")'); await sam.wait_for_selector('.modal')
        await sam.locator('.modal label.field:has-text("Full name") input').fill('Pat Kim')
        await sam.locator('.modal label.field:has-text("Email") input').fill('pat@demo.fieldtrace')
        await sam.locator('.modal label:has-text("Email them an invite") input').uncheck()
        await sam.click('.modal-foot >> text=Add'); await sam.wait_for_timeout(800)
        await sam.click('text=Pat Kim'); await sam.wait_for_selector('.invite-status')
        check('no invite yet shown', 'No invite sent' in await sam.inner_text('.invite-status'))
        await sam.click('.invite-status >> text=Send invite'); await sam.wait_for_selector('.invite-status >> text=Invite sent to pat@demo.fieldtrace')
        await sam.reload(); await sam.wait_for_selector('.invite-status')
        await sam.click('.invite-status >> text=Resend invite'); await sam.wait_for_timeout(800)
        await sam.reload(); await sam.wait_for_selector('.invite-status'); await sam.wait_for_timeout(300)
        check('resend counted', '(2 times)' in await sam.inner_text('.invite-status'), await sam.inner_text('.invite-status'))

        # Technicians can't invite
        casey = await ctx(br); await sign_in(casey, 'casey@demo.fieldtrace'); await casey.wait_for_selector('text=Expiring and expired')
        await casey.goto(f'{B}/people'); await casey.click('text=Pat Kim'); await casey.wait_for_selector('.invite-status')
        check('technician sees status but no send button', await casey.locator('.invite-status button').count() == 0)
        pat = await casey.evaluate("location.pathname.split('/').pop()")
        tok = await casey.evaluate("JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.includes('auth-token')))).access_token")
        r = await casey.evaluate(f"fetch('{B}/functions/v1/invite-member', {{method: 'POST', headers: {{'Content-Type': 'application/json', Authorization: 'Bearer {tok}', apikey: 'x'}}, body: JSON.stringify({{member_id: '{pat}'}})}}).then(r => r.status)")
        check('technician invite refused by the server', r >= 400, r)

        # Forgot password
        anon = await ctx(br); await anon.goto(B); await anon.wait_for_selector('input[type=email]')
        mark = os.path.getsize(LOG)
        await anon.fill('input[type=email]', 'jordan@nowhere.example'); await anon.click('text=Forgot password?'); await anon.wait_for_timeout(500)
        await anon.fill('input[type=email]', 'tech@demo.fieldtrace'); await anon.click('text=Forgot password?'); await anon.wait_for_timeout(800)
        check('same reply whether or not the address exists', 'If that address has an account' in await anon.inner_text('.signin'))
        with open(LOG) as f: f.seek(mark); tail = f.read()
        m = re.search(r'password reset link for tech@demo\.fieldtrace: (\S+)', tail)
        check('reset link issued (printed locally instead of emailed)', bool(m) and 'nowhere.example' not in tail, tail[-300:])
        if m:
            await anon.goto(m.group(1)); await anon.wait_for_selector('text=Choose a new password', timeout=10000)
            check('reset link opens the set-password page', True)

        errs = sam.errs + morgan.errs + m2.errs + casey.errs + anon.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
