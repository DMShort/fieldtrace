# Report permissions browser test (fresh demo data):
# manager gives a technician review rights per method → technician submits to a named reviewer →
# review queue → only the assigned reviewer can approve → issue permission → technician opens a
# report revision with a reason → raw data revision with edit log → client copy says what it supersedes.
import asyncio, os, subprocess
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
DB = os.environ.get('PGADMIN', 'postgres://postgres@localhost:5433') + '/' + os.environ.get('FT_DB', 'fieldtrace_dev')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))

def sql(q):
    return subprocess.run(['psql', DB, '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', q], capture_output=True, text=True, check=True).stdout.strip()

# Casey's completed UT thickness results on the Digester job, in a draft report (set up directly).
SETUP = """
update public.company_members m set user_id = u.id from auth.users u where lower(u.email) = lower(m.invite_email) and m.user_id is null;
select set_config('request.jwt.claims', json_build_object('sub', (select user_id from public.company_members where invite_email = 'casey@demo.fieldtrace'), 'role', 'authenticated')::text, false);
do $$
declare ws uuid; rep uuid; co uuid; job uuid; item uuid;
begin
  select id, company_id into job, co from public.jobs where title like 'Digester 3%';
  select id into item from public.job_pack_items where job_id = job order by seq limit 1;
  ws := public.start_worksheet(item);
  update public.worksheets set content = content || '{"temperature":"24","couplant":"Gel","probe":"5 MHz dual","cal_block":"Step wedge","cal_check":"OK / OK"}' where id = ws;
  insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (co, ws, 1, '{"location":"A1","value":"12.1"}');
  insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) select co, ws, id from public.equipment where serial_no = 'TG5-40912';
  perform public.complete_worksheet(ws);
  insert into public.reports (company_id, job_id, title) values (co, job, 'Digester 3 — shell thickness') returning id into rep;
  insert into public.report_sections (company_id, report_id, worksheet_id, seq) values (co, rep, ws, 1);
end $$;
select id from public.reports where title = 'Digester 3 — shell thickness';
"""

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h}, timezone_id='Australia/Perth')
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def modal(pg, reason, cta):
    await pg.wait_for_selector('.modal')
    await pg.locator('.modal label.field:has(span:text-is("Reason")) >> input').fill(reason)
    await pg.click(f'.modal-foot >> text="{cta}"'); await pg.wait_for_timeout(800)

async def main():
    rep = subprocess.run(['psql', DB, '-Atq', '-v', 'ON_ERROR_STOP=1'], input=SETUP, capture_output=True, text=True, check=True).stdout.strip().splitlines()[-1]
    url = f'{B}/reports/{rep}'
    async with async_playwright() as p:
        br = await p.chromium.launch()
        sam = await session(br, 'manager@demo.fieldtrace')

        # Manager makes Jordan a UT reviewer ---------------------------------------------------------
        await sam.click('nav >> text=Technicians'); await sam.click('text=Jordan Lee'); await sam.wait_for_selector('.report-perms')
        perms = await sam.inner_text('.report-perms')
        check('technician defaults: write only', '✔ Write reports' in perms and '✕ Review reports' in perms and '✕ Issue reports' in perms, perms)
        await sam.click('.report-perms >> text=Change…'); await sam.wait_for_selector('.modal')
        await sam.locator('.modal label.check:has-text("Review reports") input').check()
        await modal(sam, 'Senior tech — approved reviewer by QA manager', 'Save')
        check('review permission granted', '✔ Review reports' in await sam.inner_text('.report-perms'))
        check('no methods yet warning', 'No methods yet' in await sam.inner_text('.report-perms'))
        await sam.click('.report-perms >> text=+ Add method'); await sam.wait_for_selector('.modal')
        await sam.select_option('.modal select', 'UT')
        check('add-method shows the certificate check', 'can review UT straight away' in await sam.inner_text('.modal'), await sam.inner_text('.modal'))
        await modal(sam, 'Level 2 UT, 3 years on digesters', 'Add')
        perms = await sam.inner_text('.report-perms')
        check('UT listed as reviewable today', 'UT' in perms and 'can review today' in perms, perms)
        await sam.screenshot(path=f'{SHOTS}/perm-person.png', full_page=True)

        # Technician submits to a named reviewer -------------------------------------------------------
        casey = await session(br, 'casey@demo.fieldtrace')
        await casey.goto(url); await casey.wait_for_selector('.workflow'); await casey.wait_for_timeout(700)
        opts = await casey.locator('.reviewer-pick option').all_inner_texts()
        check('reviewer choices: anyone, or authorised named reviewers', opts == ['Any authorised reviewer', 'Jordan Lee', 'Sam Patel'], opts)
        await casey.select_option('.reviewer-pick', label='Jordan Lee')
        await casey.click('button:has-text("Submit for review")'); await casey.wait_for_timeout(800)
        check('waiting for the chosen reviewer', 'Waiting for Jordan Lee to review' in await casey.inner_text('.workflow'))
        check('technician cannot approve', await casey.locator('.workflow >> button:has-text("Approve")').count() == 0)

        await sam.goto(url); await sam.wait_for_selector('.workflow'); await sam.wait_for_timeout(700)
        wf = await sam.inner_text('.workflow')
        check('other reviewers see it is assigned elsewhere', 'Assigned to another reviewer' in wf and await sam.locator('.workflow >> button:has-text("Approve")').count() == 0, wf)
        check('manager can change the reviewer', await sam.locator('text=Change reviewer…').count() == 1)

        jordan = await session(br, 'tech@demo.fieldtrace')
        await jordan.wait_for_timeout(600)
        q = await jordan.inner_text('.review-queue') if await jordan.locator('.review-queue').count() else ''
        check('in the reviewer\'s queue on the dashboard', 'Digester 3 — shell thickness' in q and 'assigned to you' in q, q)
        await jordan.screenshot(path=f'{SHOTS}/perm-queue.png')
        await jordan.click('.review-queue a'); await jordan.wait_for_selector('.workflow'); await jordan.wait_for_timeout(600)
        await jordan.click('.workflow >> button:has-text("Approve")'); await jordan.click('.modal-foot >> text=Approve'); await jordan.wait_for_timeout(800)
        check('approved by the assigned reviewer', 'Reviewed by Jordan Lee' in await jordan.inner_text('.workflow'))
        check('reviewer without issue permission cannot issue', await jordan.locator('text=Issue to client…').count() == 0)

        await sam.reload(); await sam.wait_for_selector('.workflow'); await sam.wait_for_timeout(500)
        await sam.click('text=Issue to client…'); await sam.fill('.modal input', 'Westbay QA'); await sam.click('.modal-foot >> text=Issue'); await sam.wait_for_timeout(900)
        check('issued by someone with issue permission', 'Issued' in await sam.inner_text('.workflow'))

        # Technician edits the issued report: new revision with a reason ------------------------------
        await casey.reload(); await casey.wait_for_selector('.workflow'); await casey.wait_for_timeout(500)
        await casey.click('text=Edit — new revision…'); await casey.fill('.modal input', 'Surface temperature recorded wrongly (24 → 26 °C)')
        await casey.click('.modal-foot >> text=Open revision'); await casey.wait_for_timeout(800)
        note = await casey.inner_text('.rev-note')
        check('revision 1 opened by the technician, reason shown', 'Revision 1' in note and 'supersedes Rev 0' in note and 'Casey Nguyen' in note, note)

        # Raw data revision + edit log ------------------------------------------------------------------
        await casey.click('.card:has(h3:text-is("Results in this report")) a >> nth=0'); await casey.wait_for_selector('.workflow'); await casey.wait_for_timeout(500)
        await casey.click('text=Edit — new raw data revision…'); await casey.fill('.modal input', 'Temperature transcription error')
        await casey.click('.modal-foot >> text=Open revision'); await casey.wait_for_timeout(800)
        check('raw data Rev 1 opened with reason', 'Raw data Rev 1' in await casey.inner_text('.workflow') and 'Temperature transcription error' in await casey.inner_text('.workflow'))
        inp = casey.locator('label.field:has-text("Surface temperature") >> input').first
        await inp.fill('26'); await inp.blur(); await casey.wait_for_timeout(700)
        await casey.click('button:has-text("Submit for reporting")'); await casey.wait_for_timeout(900)
        await casey.click('.edit-log summary'); await casey.wait_for_timeout(400)
        log = await casey.inner_text('.edit-log')
        check('edit log: before submission and Rev 1 sections', 'BEFORE SUBMISSION' in log.upper() and 'RAW DATA REV 1' in log.upper(), log)
        check('edit log: old and new value with who and why', 'Surface temperature: 24 → 26' in log and 'Casey Nguyen' in log and 'Temperature transcription error' in log, log)
        check('edit log: submission recorded', 'Submitted for reporting' in log)
        await casey.screenshot(path=f'{SHOTS}/perm-edit-log.png', full_page=True)

        # Through review again, then the client copy says what it supersedes ---------------------------
        await casey.goto(url); await casey.wait_for_selector('.workflow'); await casey.wait_for_timeout(700)
        await casey.click('button:has-text("Submit for review")'); await casey.wait_for_timeout(800)
        await sam.reload(); await sam.wait_for_selector('.workflow'); await sam.wait_for_timeout(600)
        await sam.click('.workflow >> button:has-text("Approve")'); await sam.click('.modal-foot >> text=Approve'); await sam.wait_for_timeout(800)
        await sam.click('text=Issue to client…'); await sam.fill('.modal input', 'Westbay QA'); await sam.click('.modal-foot >> text=Issue'); await sam.wait_for_timeout(900)
        await sam.click('text=Open client copy (PDF)'); await sam.wait_for_selector('.paper'); await sam.wait_for_timeout(500)
        sup = await sam.inner_text('.p-supersedes') if await sam.locator('.p-supersedes').count() else ''
        check('client copy: supersedes Rev 0, with reason and who', 'supersedes revision 0' in sup and 'Surface temperature recorded wrongly' in sup and 'Casey Nguyen' in sup, sup)
        paper = await sam.inner_text('.paper')
        check('client copy still has no edit log or audit wording', not any(w in paper for w in ['Edit log', 'transcription error', 'audit']), paper[:200])
        await sam.screenshot(path=f'{SHOTS}/perm-client-rev1.png', full_page=True)
        await sam.go_back(); await sam.wait_for_selector('.workflow'); await sam.wait_for_timeout(400)
        await sam.click('.issued-list summary')
        check('earlier issue marked superseded', 'superseded' in await sam.inner_text('.issued-list'))

        # Company raises the review level to Level 3 ------------------------------------------------------
        await sam.click('nav >> text=Technicians'); await sam.click('text=Reviews need Level 2+')
        await sam.click('.modal >> text="Level 3"'); await modal(sam, 'QP-07 rev 4: Level 3 reviews only', 'Save')
        check('review level shown as Level 3', await sam.locator('text=Reviews need Level 3+').count() == 1)
        await sam.click('text=Jordan Lee'); await sam.wait_for_selector('.report-perms'); await sam.wait_for_timeout(500)
        check('Level 2 reviewer flagged once Level 3 is required', 'Level 2 — needs 3' in await sam.inner_text('.report-perms'), await sam.inner_text('.report-perms'))

        # Phone
        m = await session(br, 'tech@demo.fieldtrace', 390, 844)
        await m.goto(url); await m.wait_for_selector('.workflow'); await m.wait_for_timeout(500)
        check('phone: report page has no sideways scroll', await m.evaluate('document.documentElement.scrollWidth') <= 390)

        errs = sam.errs + casey.errs + jordan.errs + m.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
