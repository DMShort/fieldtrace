# Windows app (local mode) browser test, run against the launcher (tests/e2e/local_app.sh):
# first-run setup page → sign in → add a person with a set-password link (no email) → they set a password →
# manager makes a new set-password link for a signed-in person (recorded in the audit trail) → sign-in page has
# no email options.
import asyncio, os, json
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54380')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
LIC = open(os.environ.get('FT_LOCAL_LICENCE', '/tmp/local-lic.txt')).read().strip()
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))

async def ctx(br):
    c = await br.new_context(viewport={'width': 1280, 'height': 900}, timezone_id='Australia/Perth')
    pg = await c.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    return pg

async def sign_in(pg, email, pw):
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', pw)
    await pg.click('button:has-text("Sign in")')

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        kim = await ctx(br)
        # First-run setup page
        await kim.goto(B); await kim.wait_for_selector('text=Set up Fieldtrace')
        await kim.screenshot(path=f'{SHOTS}/local-setup.png', full_page=True)
        await kim.fill('#licence', 'not a key'); await kim.fill('#name', 'Kim Taylor'); await kim.fill('#email', 'kim@kestrel.test')
        await kim.fill('#pw', 'kestrel-pass-1'); await kim.fill('#pw2', 'kestrel-pass-2'); await kim.click('#go')
        check('mismatched passwords caught', 'match' in await kim.inner_text('#msg'))
        await kim.fill('#pw2', 'kestrel-pass-1'); await kim.click('#go'); await kim.wait_for_timeout(800)
        check('bad licence key refused', 'licence' in (await kim.inner_text('#msg')).lower(), await kim.inner_text('#msg'))
        await kim.fill('#licence', LIC); await kim.click('#go')
        await kim.wait_for_selector('input[type=email]', timeout=30000)
        check('setup hands over to the sign-in page', True)
        check('no email sign-in link button', await kim.locator('button:has-text("Email me a sign-in link")').count() == 0)
        check('no "different database" button', await kim.locator('text=Use a different database').count() == 0)
        await kim.click('text=Forgot password?')
        check('forgot password points to the administrator', 'administrator' in await kim.inner_text('.signin'))

        await sign_in(kim, 'kim@kestrel.test', 'kestrel-pass-1')
        await kim.wait_for_selector('nav', timeout=15000); await kim.wait_for_timeout(800)
        body = await kim.inner_text('body')
        check('admin lands in their company', 'Kestrel Inspection' in body, body[:300])

        # Add a person: link instead of email
        await kim.goto(f'{B}/people'); await kim.click('button:has-text("Add person")'); await kim.wait_for_selector('.modal')
        check('add-person option reads as a link, not an email', await kim.locator('.modal >> text=Make a link for them to set a password').count() == 1)
        await kim.locator('.modal label.field:has-text("Full name") input').fill('Lee Park')
        await kim.locator('.modal label.field:has-text("Email") input').fill('lee@kestrel.test')
        await kim.click('.modal-foot >> text=Add'); await kim.wait_for_selector('.invite-notice', timeout=10000)
        note = await kim.inner_text('.invite-notice')
        check('local invite message explains there is no email', 'no email' in note, note)
        link = await kim.get_attribute('.invite-notice a', 'href')
        check('link label is plain', 'Open the set-password page' in note, note)

        lee = await ctx(br)
        await lee.goto(link); await lee.wait_for_selector('text=Welcome — choose a password', timeout=10000)
        await lee.fill('input[autocomplete=new-password] >> nth=0', 'lee-pass-123'); await lee.fill('input[autocomplete=new-password] >> nth=1', 'lee-pass-123')
        await lee.click('button:has-text("Save password")'); await lee.wait_for_selector('nav', timeout=10000)
        check('new person sets a password and gets in', 'Kestrel Inspection' in await lee.inner_text('body'))

        # Forgotten password: manager makes a set-password link
        await kim.goto(f'{B}/people'); await kim.click('text=Lee Park'); await kim.wait_for_selector('.invite-status', timeout=10000)
        check('signed-in person offers a set-password link', 'Forgotten password?' in await kim.inner_text('.invite-status'))
        await kim.click('.invite-status button'); await kim.wait_for_selector('.invite-status a', timeout=10000)
        await kim.screenshot(path=f'{SHOTS}/local-reset-link.png')
        reset = await kim.get_attribute('.invite-status a', 'href')
        check('reset link is a recovery link', 'type=recovery' in reset, reset[:80])
        lee2 = await ctx(br)
        await lee2.goto(reset); await lee2.wait_for_selector('input[autocomplete=new-password]', timeout=10000)
        await lee2.fill('input[autocomplete=new-password] >> nth=0', 'lee-new-pass-9'); await lee2.fill('input[autocomplete=new-password] >> nth=1', 'lee-new-pass-9')
        await lee2.click('button:has-text("Save password")'); await lee2.wait_for_selector('nav', timeout=10000)
        lee3 = await ctx(br); await sign_in(lee3, 'lee@kestrel.test', 'lee-new-pass-9'); await lee3.wait_for_selector('nav', timeout=10000)
        check('new password works', True)
        # Lee (technician) can't make links for others
        await lee3.goto(f'{B}/people'); await lee3.wait_for_timeout(1000)
        if await lee3.locator('text=Kim Taylor').count():
            await lee3.click('text=Kim Taylor'); await lee3.wait_for_timeout(1000)
        check('technician gets no set-password button', await lee3.locator('.invite-status button').count() == 0)

        await kim.goto(f'{B}/audit'); await kim.wait_for_timeout(1500)
        check('link recorded in the audit trail', 'Set-password link issued by Kim Taylor' in await kim.inner_text('body'))
        for pg in (kim, lee, lee2, lee3):
            check(f'no page errors', not pg.errs, pg.errs)
        await br.close()
    for r in results: print(*r)
    print(f"{sum(r[0]=='PASS' for r in results)} passed, {sum(r[0]=='FAIL' for r in results)} failed")

asyncio.run(main())
