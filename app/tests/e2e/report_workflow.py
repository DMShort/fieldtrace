# Milestone 3 browser test: sign → return → re-sign → approve → issue → client copy → revise.
# Three people in separate browser sessions: Casey (technician), Sam (reviewer, UT L3), Alex (admin/office).
import asyncio, os, re
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else detail))

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h})
    pg = await ctx.new_page()
    pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def open_report(pg, url):
    await pg.goto(url); await pg.wait_for_selector('.workflow'); await pg.wait_for_timeout(600)

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        casey = await session(br, 'casey@demo.fieldtrace')
        sam = await session(br, 'manager@demo.fieldtrace')
        alex = await session(br, 'admin@demo.fieldtrace')

        # Casey prepares and signs ------------------------------------------------------
        await casey.click('nav >> text=Jobs'); await casey.click('text=Digester 3 nozzle welds'); await casey.wait_for_selector('text=+ New report')
        await casey.click('text=+ New report'); await casey.fill('.modal input', 'Digester 3 lower shell — UT thickness')
        await casey.click('.modal-foot >> text=Create'); await casey.wait_for_selector('text=Report details'); await casey.wait_for_timeout(400)
        url = casey.url
        for label, val in [('Component / item', 'Digester 3 lower shell'), ('Nominal thickness', '12'), ('Minimum allowable', '10.5'), ('Procedure', 'CN-UT-002 Rev 3')]:
            inp = casey.locator(f'label:has-text("{label}") >> input').first
            await inp.fill(val); await inp.blur(); await casey.wait_for_timeout(250)
        await casey.locator('label:has-text("Summary / results") >> textarea').fill('One location below minimum allowable at L3. Recommend engineering assessment.')
        await casey.locator('label:has-text("Summary / results") >> textarea').blur(); await casey.wait_for_timeout(300)
        check('sign blocked until readings + equipment added', await casey.locator('text=No readings recorded').count() == 1 and await casey.locator('button:has-text("Sign and submit")').is_disabled())
        await casey.click('text=+ Add equipment'); await casey.click('.modal button:has-text("Use") >> nth=0'); await casey.wait_for_timeout(500)
        await casey.click('text=Paste from spreadsheet')
        await casey.fill('.modal textarea', 'L1\t11.9\nL2\t11.7\nL3\t10.2\nL4\t11.5\nL5\t\tNo access - scaffold')
        await casey.click('.modal-foot >> button:has-text("Add")'); await casey.wait_for_timeout(900)
        check('ready to sign', await casey.locator('text=Ready to sign').count() == 1)
        await casey.click('button:has-text("Sign and submit")'); await casey.wait_for_timeout(900)
        check('signed → awaiting review', 'Awaiting review' in await casey.inner_text('h1 + p, .pagehead'))
        check('fields locked after signing', await casey.locator('label:has-text("Material") >> input').is_disabled() and await casey.locator('input[data-col="val"]').first.is_disabled())
        check('no add/paste buttons once locked', await casey.locator('text=Paste from spreadsheet').count() == 0)
        check("technician told they can't review own report", await casey.locator("text=You can't review your own report").count() == 1)

        # Sam returns it -------------------------------------------------------------------
        await open_report(sam, url)
        await sam.click('text=Return to draft…'); await sam.fill('.modal input', 'L3 below minimum — take a second reading and add a photo ref')
        await sam.click('.modal-foot >> text=Return to technician'); await sam.wait_for_timeout(800)
        check('reviewer returned to draft', await sam.locator('.wf-draft').count() == 1)

        await open_report(casey, url)
        check('technician sees why it was returned', await casey.locator('text=/Returned by reviewer: L3 below minimum/').count() == 1)
        cmt = casey.locator('tbody tr:has(input[value="L3"]) >> input[data-col="cmt"]')
        await cmt.fill('Confirmed with second reading, photo P-112'); await cmt.blur(); await casey.wait_for_timeout(500)
        await casey.click('button:has-text("Sign and submit")'); await casey.wait_for_timeout(900)
        check('re-signed after fix', await casey.locator('.wf-submitted').count() == 1)

        # Sam approves ---------------------------------------------------------------------
        await open_report(sam, url)
        await sam.click('button:has-text("Approve")'); await sam.fill('.modal input', 'Reviewed against CN-UT-002')
        await sam.click('.modal-foot >> button:has-text("Approve")'); await sam.wait_for_timeout(800)
        check('approved', await sam.locator('.wf-approved').count() == 1)

        # Casey can't issue; Alex issues ---------------------------------------------------------------
        await open_report(casey, url)
        check('technician has no issue button', await casey.locator('text=Issue to client').count() == 0)
        await open_report(alex, url)
        await alex.click('text=Issue to client…'); await alex.fill('.modal input', 'Westbay QA — qa@westbay.example')
        await alex.click('.modal-foot >> button:has-text("Issue")'); await alex.wait_for_timeout(900)
        check('issued', await alex.locator('.wf-issued').count() == 1)
        await alex.screenshot(path=f'{SHOTS}/m3-issued.png', full_page=True)

        # Client copy ----------------------------------------------------------------------------------
        await alex.click('text=Open client copy (PDF)'); await alex.wait_for_selector('.paper'); await alex.wait_for_timeout(500)
        paper = await alex.inner_text('.paper')
        check('client copy: report no. and rev 0', re.search(r'FT-\d\d-0001-R\d\d', paper) is not None and 'Revision\n0' in paper.replace('\t', '\n'))
        check('client copy: readings incl. below minimum', paper.count('Below minimum') >= 2 and 'No access - scaffold' in paper)
        check('client copy: signatures with qualification', 'Casey Nguyen' in paper and 'Sam Patel' in paper and 'Level 3' in paper and 'Cert AU-2-3301' in paper)
        check('client copy: equipment with cal due', 'FD200-11873' in paper)
        banned = [w for w in ['audit', 'hash', 'void', 'Fieldtrace', 'Returned', 'second reading and add a photo', 'uuid'] if w.lower() in paper.lower()]
        check('client copy: report only — no audit, review notes or system data', not banned, str(banned))
        await alex.screenshot(path=f'{SHOTS}/m3-client-copy.png', full_page=True)
        await alex.emulate_media(media='print')
        pdf = await alex.pdf(path=f'{SHOTS}/m3-client-copy.pdf', format='A4', print_background=True)
        check('PDF produced', len(pdf) > 10_000, str(len(pdf)))
        await alex.emulate_media(media='screen')

        # Revision ---------------------------------------------------------------------------------------
        await open_report(sam, url)
        await sam.click('text=Open a revision…'); await sam.fill('.modal input', 'Client asked to add L6 at the manway')
        await sam.click('.modal-foot >> text=Open revision'); await sam.wait_for_timeout(900)
        check('revision 1 opened as draft', await sam.locator('.wf-draft').count() == 1 and 'Rev 1' in await sam.inner_text('.pagehead'))
        await open_report(casey, url)
        await casey.click('text=+ 1 row'); await casey.wait_for_timeout(700)
        last = casey.locator('input[data-col="val"]').last
        await last.fill('11.6'); await last.blur(); await casey.wait_for_timeout(500)
        check('new row numbered L6', await casey.locator('input[value="L6"]').count() == 1)
        await casey.click('button:has-text("Sign and submit")'); await casey.wait_for_timeout(900)
        await open_report(sam, url)
        await sam.click('button:has-text("Approve")'); await sam.click('.modal-foot >> button:has-text("Approve")'); await sam.wait_for_timeout(800)
        await open_report(alex, url)
        await alex.click('text=Issue to client…'); await alex.fill('.modal input', 'Westbay QA'); await alex.click('.modal-foot >> button:has-text("Issue")'); await alex.wait_for_timeout(900)
        await alex.click('text=Issued copies (2)'); await alex.wait_for_timeout(200)
        lst = await alex.inner_text('.issued-list')
        check('both issued revisions listed, with revision reason', 'Rev 1' in lst and 'Rev 0' in lst and 'add L6' in lst, lst)
        await alex.click('.issued-list >> text=Rev 0'); await alex.wait_for_selector('.paper'); await alex.wait_for_timeout(400)
        p0 = await alex.inner_text('.paper')
        check('rev 0 copy unchanged (no L6)', 'L6' not in p0 and 'Revision\n0' in p0.replace('\t', '\n'))
        await alex.go_back(); await alex.wait_for_selector('.workflow'); await alex.click('text=Open client copy (PDF)'); await alex.wait_for_selector('.paper'); await alex.wait_for_timeout(400)
        p1 = await alex.inner_text('.paper')
        check('rev 1 copy has L6', 'L6' in p1 and 'Revision\n1' in p1.replace('\t', '\n'))

        # Audit trail shows the story ---------------------------------------------------------------------
        await alex.goto(B + '/audit'); await alex.wait_for_selector('tbody tr'); await alex.wait_for_timeout(500)
        audit = await alex.inner_text('table.audit')
        check('audit trail records sign/return/approve/issue/revision reasons',
              all(x in audit for x in ['Signed by technician', 'Returned to draft', 'Reviewed against CN-UT-002', 'Issued to Westbay', 'Revision 1: Client asked']), audit[:400])
        await alex.click('text=Check integrity'); await alex.wait_for_timeout(700)
        check('audit chain intact', await alex.locator('text=/Audit trail intact/').count() == 1)

        errs = casey.errs + sam.errs + alex.errs
        check('no page errors', not errs, str(errs))
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
