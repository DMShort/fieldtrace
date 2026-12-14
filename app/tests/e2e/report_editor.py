import asyncio
from playwright.async_api import async_playwright
import os
B=os.environ.get('FT_URL','http://127.0.0.1:54321')
SHOTS=os.environ.get('FT_SHOTS','/tmp')
async def login(pg, email):
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]',email); await pg.fill('input[type=password]','fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired'); await pg.wait_for_timeout(400)
results=[]
def check(name, cond): results.append(('PASS' if cond else 'FAIL', name))
async def main():
    async with async_playwright() as p:
        br=await p.chromium.launch(); errs=[]
        pg=await br.new_page(viewport={'width':1280,'height':900})
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await login(pg,'casey@demo.fieldtrace')
        await pg.click('nav >> text=Jobs'); await pg.click('text=Digester 3 nozzle welds'); await pg.wait_for_selector('text=+ New report')
        await pg.click('text=+ New report'); await pg.fill('.modal input','Digester 3 shell — thickness survey (run 2)'); await pg.click('.modal-foot >> text=Create')
        await pg.wait_for_selector('text=Report details'); await pg.wait_for_timeout(500)
        check('report created with number', '-R0' in await pg.inner_text('h1'))
        # header fields
        async def fill(label, val):
            inp = pg.locator(f'label:has-text("{label}") >> input').first
            await inp.fill(val); await inp.blur(); await pg.wait_for_timeout(250)
        await fill('Component / item','Digester 3 shell, course 2')
        await fill('Material','Carbon steel A516-70')
        await fill('Nominal thickness','12')
        await fill('Minimum allowable','10.5')
        await fill('Procedure','CN-UT-002 Rev 3')
        await fill('Probe','Dual 5 MHz 10 mm')
        check('"Saved" shown after edits', await pg.locator('text=/Saved \\d/').count() == 1)
        # equipment
        await pg.click('text=+ Add equipment'); await pg.wait_for_selector('.modal')
        usable = await pg.locator('.modal button:has-text("Use")').count()
        blocked = await pg.locator('.modal >> text=/Cal expired/').count()
        check('equipment picker blocks out-of-cal item', blocked >= 1 and usable >= 1)
        first = await pg.inner_text('.modal li >> nth=0')
        check('technician\'s own kit listed first', 'assigned to you' in first)
        await pg.click('.modal button:has-text("Use") >> nth=0'); await pg.wait_for_timeout(500)
        # readings: 5 rows then enter values with Enter key
        await pg.click('text=+ 5 rows'); await pg.wait_for_selector('input[data-col="val"][data-row="4"]')
        await pg.click('input[data-col="val"][data-row="0"]')
        for v in ['11.92','11.85','10.31','11.7','12.04']:
            await pg.keyboard.type(v); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(150)
        await pg.wait_for_timeout(600)
        locs = [await pg.input_value(f'input[data-col="loc"][data-row="{i}"]') for i in range(5)]
        check('locations auto-numbered P1..P5', locs == ['P1','P2','P3','P4','P5'])
        check('below-minimum reading flagged', await pg.locator('tr.lowrow').count() == 1)
        # paste
        await pg.click('text=Paste from spreadsheet'); await pg.fill('.modal textarea','N1\t11.6\nN2\t10,9\tpitting\nN3\t\tNo access - lagging')
        check('paste preview counts', '2 values, 1 without a value' in await pg.inner_text('.modal'))
        await pg.click('.modal-foot >> text=Add 3 readings'); await pg.wait_for_timeout(800)
        check('pasted rows added (8 total)', await pg.locator('input[data-col="loc"]').count() == 8)
        # remove a row
        await pg.click('tbody tr:has(input[value="P5"]) >> button[title="Remove row"]'); await pg.wait_for_timeout(700)
        check('row removed (7 left)', await pg.locator('input[data-col="loc"]').count() == 7)
        # bad value
        await pg.fill('input[data-col="val"][data-row="0"]','abc'); await pg.locator('input[data-col="val"][data-row="0"]').blur(); await pg.wait_for_timeout(300)
        check('non-number refused with message', await pg.locator('text=/isn\'t a number/').count() == 1)
        await pg.fill('input[data-col="val"][data-row="0"]','11.92'); await pg.locator('input[data-col="val"][data-row="0"]').blur(); await pg.wait_for_timeout(400)
        check('error clears once corrected', await pg.locator("text=/isn't a number/").count() == 0)
        summ = await pg.inner_text('.summary')
        check('summary min 10.31 / max 12.04? (P5 removed → max 11.92)', '10.31' in summ and '11.92' in summ)
        check('sign panel ready (no problems)', await pg.locator('text=Ready to sign').count() == 1)
        await pg.screenshot(path=f'{SHOTS}/m2-editor.png', full_page=True)
        # reload persists
        await pg.reload(); await pg.wait_for_selector('text=Report details'); await pg.wait_for_timeout(800)
        check('values persisted after reload', await pg.input_value('label:has-text("Material") >> input') == 'Carbon steel A516-70' and await pg.locator('input[data-col="loc"]').count() == 7)
        # mobile glove-friendly
        m=await br.new_page(viewport={'width':390,'height':844}); await login(m,'casey@demo.fieldtrace')
        await m.goto(pg.url); await m.wait_for_selector('text=Thickness readings'); await m.wait_for_timeout(600)
        check('mobile: no sideways scroll', await m.evaluate('document.documentElement.scrollWidth') <= 390)
        await m.locator('text=Thickness readings').scroll_into_view_if_needed(); await m.screenshot(path=f'{SHOTS}/m2-mobile.png')
        print('URL', pg.url)
        check('no page errors', not errs)
        for r in results: print(*r)
        print(sum(1 for r in results if r[0]=='PASS'),'passed,',sum(1 for r in results if r[0]=='FAIL'),'failed', errs)
        if any(r[0]=='FAIL' for r in results): raise SystemExit(1)
        await br.close()
asyncio.run(main())
