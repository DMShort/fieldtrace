# Offline field mode browser test (fresh demo data), on a phone-sized screen:
# get a job ready for offline → lose signal → the app still opens → add and fill readings, attach a photo →
# online-only steps say so → reload with no signal keeps everything → signal back: all synced in order,
# audit keeps the time each change was made on site → a change the server refuses is kept, not dropped.
import asyncio, os, io, subprocess, hashlib
from PIL import Image
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
DB = os.environ.get('PGADMIN', 'postgres://postgres@localhost:5433') + '/' + os.environ.get('FT_DB', 'fieldtrace_dev')
FILES = os.environ.get('FT_FILES', os.path.join(os.getcwd(), '.fieldtrace-files'))
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))
def psql(q):
    r = subprocess.run(['psql', DB, '-Atq', '-v', 'ON_ERROR_STOP=1'], input=q, capture_output=True, text=True)
    if r.returncode: raise SystemExit('psql: ' + r.stderr)
    return r.stdout.strip()
def as_user(email):
    return f"select set_config('request.jwt.claims', json_build_object('sub', (select user_id from public.company_members where invite_email = '{email}'), 'role', 'authenticated')::text, false);\n"

def jpeg():
    im = Image.new('RGB', (1200, 900), (30, 120, 90)); b = io.BytesIO(); im.save(b, 'JPEG', quality=90); return b.getvalue()

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        ctx = await br.new_context(viewport={'width': 390, 'height': 844}, timezone_id='Australia/Perth', is_mobile=True, has_touch=True)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto(B); await pg.wait_for_selector('input[type=email]')
        await pg.fill('input[type=email]', 'casey@demo.fieldtrace'); await pg.fill('input[type=password]', 'fieldtrace')
        await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')

        ws = psql(as_user('casey@demo.fieldtrace') + """
          select public.start_worksheet((select i.id from public.job_pack_items i join public.jobs j on j.id = i.job_id
                                          where j.title like 'Digester 3%' and i.template = 'ut_thickness' order by i.seq limit 1));""").splitlines()[-1]
        job = psql("select id from public.jobs where title like 'Digester 3%'")
        sw = await pg.evaluate("navigator.serviceWorker.ready.then(r => !!r.active)")
        check('app installed on the device (service worker active)', sw)

        # Get ready -------------------------------------------------------------------------------------
        await pg.goto(f'{B}/jobs/{job}'); await pg.wait_for_selector('.offline-ready button')
        await pg.click('text=Get ready for offline')
        await pg.wait_for_selector('text=Saved on this device', timeout=90000)
        check('job saved for offline', True)

        # No signal ------------------------------------------------------------------------------------------
        await ctx.set_offline(True)
        await pg.goto(f'{B}/worksheets/{ws}'); await pg.wait_for_selector('text=Thickness readings', timeout=15000)
        check('worksheet opens with no signal (app + data from the device)', True)
        await pg.wait_for_selector('.chip.sync')
        check('top bar shows Offline', 'Offline' in await pg.inner_text('.chip.sync'))

        await pg.click('button:has-text("+ 5 rows")'); await pg.wait_for_selector('tbody tr >> nth=4', timeout=8000)
        vals = ['11.92', '11.88', '10.20', '12.01', '11.75']
        for i, v in enumerate(vals):
            inp = pg.locator(f'input[data-col="value"][data-row="{i}"]')
            await inp.fill(v); await inp.blur(); await pg.wait_for_timeout(250)
        await pg.locator('input[data-col="comment"][data-row="2"]').fill('Pitting near weld'); await pg.locator('input[data-col="comment"][data-row="2"]').blur()
        await pg.wait_for_timeout(500)
        summ = await pg.inner_text('.summary')
        check('readings added offline show straight away (min 10.20)', 'Points 5' in summ.replace('\n', ' ') and '10.20' in summ, summ)
        await pg.locator('.photos input[type=file]').set_input_files([{'name': 'IMG_9001.jpg', 'mimeType': 'image/jpeg', 'buffer': jpeg()}])
        await pg.wait_for_function("document.querySelectorAll('.photos figure img.thumb').length === 1", timeout=15000)
        check('photo taken offline shows (from the device)', True)
        chip = await pg.inner_text('.chip.sync')
        check('changes waiting to sync counted', 'waiting to sync' in chip, chip)
        check('nothing reached the server yet', psql(f"select count(*) from public.worksheet_rows where worksheet_id = '{ws}'") == '0')
        await pg.screenshot(path=f'{SHOTS}/offline-worksheet.png', full_page=True)

        # Timesheet clock with no signal: device time
        await pg.goto(f'{B}/timesheets'); await pg.wait_for_selector('.ts-buttons', timeout=15000)
        await pg.locator('.ts-controls select').select_option(job)
        await pg.click('.ts-buttons >> text=On site'); await pg.wait_for_timeout(800)
        t1 = await pg.evaluate('Date.now()')
        check('clock starts with no signal', 'On site' in await pg.inner_text('.ts-now') and 'Stop' in await pg.inner_text('.ts-now'), await pg.inner_text('.ts-now'))
        await pg.wait_for_timeout(2500)
        await pg.click('.ts-now >> text=Stop'); await pg.wait_for_timeout(800)
        check('clock stops with no signal', 'Not on the clock' in await pg.inner_text('.ts-now'))
        # Online-only step
        await pg.click('button:has-text("Add time")'); await pg.wait_for_selector('.modal')
        await pg.locator(f'.modal select:has(option[value="{job}"])').select_option(job)
        await pg.locator('.modal input[type=date]').fill('2026-12-01')
        await pg.click('.modal-foot button:last-child'); await pg.wait_for_timeout(800)
        check('online-only step says it needs a connection', 'needs a connection' in await pg.inner_text('.modal'), await pg.inner_text('.modal'))
        await pg.click('.modal-foot >> text=Cancel')

        # Reload with no signal
        await pg.goto(f'{B}/worksheets/{ws}'); await pg.wait_for_selector('text=Thickness readings', timeout=15000); await pg.wait_for_timeout(800)
        v2 = await pg.locator('input[data-col="value"][data-row="2"]').input_value()
        check('after reopening offline, readings are still there', float(v2 or 0) == 10.2 and await pg.locator('.photos figure img.thumb').count() == 1, v2)

        # Signal back -------------------------------------------------------------------------------------------
        await ctx.set_offline(False)
        await pg.wait_for_selector('.chip.sync', state='detached', timeout=30000)
        await pg.wait_for_timeout(800)
        got = psql(f"select string_agg(data->>'value', ',' order by seq) from public.worksheet_rows where worksheet_id = '{ws}' and voided_at is null")
        check('synced: all 5 readings in order', [float(x) for x in got.split(',')] == [float(x) for x in vals], got)
        clk = psql(f"""select activity || '|' || round(extract(epoch from ended_at - started_at)) || '|' || (abs(extract(epoch from started_at) * 1000 - {t1}) < 5000)
                        from public.time_entries t join public.company_members m on m.id = t.member_id
                       where m.invite_email = 'casey@demo.fieldtrace' and t.voided_at is null order by t.created_at desc limit 1""").split('|')
        check('synced: clock entry kept the phone\'s start and stop times', clk[0] == 'on_site' and 2 <= int(clk[1]) <= 6 and clk[2] == 'true', clk)
        check('synced: comment kept', psql(f"select data->>'comment' from public.worksheet_rows where worksheet_id = '{ws}' and seq = 3") == 'Pitting near weld')
        a = psql(f"select path || '|' || sha256 from public.attachments where worksheet_id = '{ws}'").split('|')
        fpath = os.path.join(FILES, 'company-files', a[0]) if len(a) == 2 else ''
        check('synced: photo uploaded, fingerprint matches', fpath and os.path.exists(fpath) and hashlib.sha256(open(fpath, 'rb').read()).hexdigest() == a[1], a)
        rec = psql(f"""select count(*) filter (where recorded_at is not null and recorded_at < at), count(*) from audit.log
                        where table_name = 'worksheet_rows' and new_row->>'worksheet_id' = '{ws}'""").split('|')
        check('audit keeps the on-site time of every offline change', rec[0] == rec[1] and int(rec[1]) >= 10, rec)
        check('audit hash chain still intact', psql(f"select count(*) from audit.verify_chain((select company_id from public.worksheets where id = '{ws}'))") == '0')
        await pg.reload(); await pg.wait_for_selector('.edit-log'); await pg.click('.edit-log summary'); await pg.wait_for_timeout(800)
        check('edit log marks changes made offline', 'made offline, synced' in await pg.inner_text('.edit-log'))

        # Refused while offline: worksheet submitted elsewhere meanwhile ----------------------------------------------
        await ctx.set_offline(True)
        inp = pg.locator('input[data-col="value"][data-row="0"]'); await inp.fill('9.99'); await inp.blur(); await pg.wait_for_timeout(500)
        psql(f"select set_config('ft.workflow','on',false); update public.worksheets set status = 'completed', locked_at = now(), completed_at = now() where id = '{ws}';")
        await ctx.set_offline(False)
        await pg.wait_for_selector('.chip.sync.bad', timeout=30000)
        check('refused change is kept and flagged', 'need attention' in await pg.inner_text('.chip.sync.bad') or 'needs attention' in await pg.inner_text('.chip.sync.bad'))
        check('server value unchanged', psql(f"select data->>'value' from public.worksheet_rows where worksheet_id = '{ws}' and seq = 1") == '11.92')
        await pg.click('.chip.sync'); await pg.wait_for_selector('.modal')
        body = await pg.inner_text('.modal')
        check('panel explains what was refused and why', 'result row' in body and 'ocked' in body, body[:400])
        await pg.screenshot(path=f'{SHOTS}/offline-refused.png')
        await pg.click('.modal >> text=Discard…'); await pg.click('.modal >> text=Discard for good'); await pg.wait_for_timeout(500)
        check('discarded: chip gone', await pg.locator('.chip.sync').count() == 0)

        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
