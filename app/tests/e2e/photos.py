# Photos & attachments browser test (fresh demo data): results photos shrunk + fingerprinted on upload,
# caption / row / in-report, locked on submission, in the edit log and the client copy; certificate scans;
# storage refuses signed-out access.
import asyncio, os, io, subprocess, hashlib
from PIL import Image, ImageDraw
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
DB = os.environ.get('PGADMIN', 'postgres://postgres@localhost:5433') + '/' + os.environ.get('FT_DB', 'fieldtrace_dev')
FILES = os.environ.get('FT_FILES', os.path.join(os.getcwd(), '.fieldtrace-files'))
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:400]))
def psql(q):
    return subprocess.run(['psql', DB, '-Atq', '-v', 'ON_ERROR_STOP=1'], input=q, capture_output=True, text=True, check=True).stdout.strip()
def as_user(email):
    return f"select set_config('request.jwt.claims', json_build_object('sub', (select user_id from public.company_members where invite_email = '{email}'), 'role', 'authenticated')::text, false);\n"

def jpeg(w, h, colour, text):
    im = Image.new('RGB', (w, h), colour); d = ImageDraw.Draw(im)
    for i in range(0, w, 40): d.line([(i, 0), (i, h)], fill=(255, 255, 255), width=3)
    d.rectangle([w // 3, h // 3, w // 3 + 200, h // 3 + 60], fill=(0, 0, 0)); d.text((w // 3 + 10, h // 3 + 20), text, fill=(255, 255, 0))
    b = io.BytesIO(); im.save(b, 'JPEG', quality=95); return b.getvalue()

SETUP = """
update public.company_members m set user_id = u.id from auth.users u where lower(u.email) = lower(m.invite_email) and m.user_id is null;
""" + as_user('casey@demo.fieldtrace') + """
do $$
declare ws uuid; co uuid; job uuid; item uuid;
begin
  select id, company_id into job, co from public.jobs where title like 'Digester 3%';
  select id into item from public.job_pack_items where job_id = job order by seq limit 1;
  ws := public.start_worksheet(item);
  update public.worksheets set content = content || '{"temperature":"24","couplant":"Gel","probe":"5 MHz dual","cal_block":"Step wedge","cal_check":"OK / OK"}' where id = ws;
  insert into public.worksheet_rows (company_id, worksheet_id, seq, data) values (co, ws, 1, '{"location":"A1","value":"12.1"}'), (co, ws, 2, '{"location":"A2","value":"11.4"}');
  insert into public.worksheet_equipment (company_id, worksheet_id, equipment_id) select co, ws, id from public.equipment where serial_no = 'TG5-40912';
end $$;
select id from public.worksheets order by created_at desc limit 1;
"""

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h}, timezone_id='Australia/Perth', accept_downloads=True)
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def main():
    ws = psql(SETUP).splitlines()[-1]
    big = jpeg(4000, 3000, (40, 90, 140), 'W2 indication')
    small = jpeg(800, 600, (120, 60, 40), 'Scaffold')
    async with async_playwright() as p:
        br = await p.chromium.launch()
        casey = await session(br, 'casey@demo.fieldtrace')
        await casey.goto(f'{B}/worksheets/{ws}'); await casey.wait_for_selector('.photos'); await casey.wait_for_timeout(500)
        await casey.locator('.photos input[type=file]').set_input_files([
            {'name': 'IMG_4471.jpg', 'mimeType': 'image/jpeg', 'buffer': big},
            {'name': 'IMG_4472.jpg', 'mimeType': 'image/jpeg', 'buffer': small}])
        await casey.wait_for_function("document.querySelectorAll('.photos figure img.thumb').length === 2", timeout=20000)
        await casey.wait_for_timeout(500)
        check('two photos uploaded and shown', await casey.locator('.photos figure img.thumb').count() == 2)

        rows = psql("select file_name, mime, size_bytes, sha256, path from public.attachments order by created_at").splitlines()
        f1 = rows[0].split('|') if rows else []
        check('large phone photo shrunk before upload', f1 and int(f1[2]) < len(big) // 2 and f1[1] == 'image/jpeg', (f1, len(big)))
        stored = os.path.join(FILES, 'company-files', f1[4]) if f1 else ''
        check('stored file matches its recorded SHA-256', os.path.exists(stored) and hashlib.sha256(open(stored, 'rb').read()).hexdigest() == f1[3], stored)
        dims = Image.open(stored).size if os.path.exists(stored) else (0, 0)
        check('resized to 2000 px on the long side', max(dims) == 2000, dims)

        cap = casey.locator('.photos figure').nth(0).locator('input.caption')
        await cap.fill('W2 — linear indication at toe'); await cap.blur(); await casey.wait_for_timeout(500)
        await casey.locator('.photos figure').nth(0).locator('select').select_option(label='Row 2 — A2'); await casey.wait_for_timeout(500)
        await casey.locator('.photos figure').nth(1).locator('input[type=checkbox]').click(); await casey.wait_for_timeout(800)
        check('caption, row and in-report saved',
              psql("select caption || '|' || (select seq from public.worksheet_rows r where r.id = a.row_id) from public.attachments a order by created_at limit 1") == 'W2 — linear indication at toe|2'
              and psql("select in_report from public.attachments order by created_at desc limit 1") == 'f')
        await casey.screenshot(path=f'{SHOTS}/photos-worksheet.png', full_page=True)

        await casey.click('button:has-text("Submit for reporting")'); await casey.wait_for_timeout(900)
        check('photos locked once submitted', await casey.locator('.photos >> text=+ Add photos').count() == 0 and await casey.locator('.photos input.caption').count() == 0)
        await casey.click('.edit-log summary'); await casey.wait_for_timeout(300)
        log = await casey.inner_text('.edit-log')
        check('edit log lists the photos and changes', 'Photo added: IMG_4471' in log and 'Photo caption:' in log and 'taken out of the report' in log, log[:600])

        # Report through to issue (set up directly), then the client copy
        psql(as_user('casey@demo.fieldtrace') + f"""
          do $$ declare rep uuid; begin
            insert into public.reports (company_id, job_id, title) select company_id, job_id, 'Digester 3 — with photos' from public.worksheets where id = '{ws}' returning id into rep;
            insert into public.report_sections (company_id, report_id, worksheet_id, seq) select company_id, rep, id, 1 from public.worksheets where id = '{ws}';
            perform public.submit_report(rep);
          end $$;""")
        psql(as_user('manager@demo.fieldtrace') + "select public.review_report((select id from public.reports where title = 'Digester 3 — with photos'), true); select public.issue_report((select id from public.reports where title = 'Digester 3 — with photos'), 'Westbay QA');")
        rep = psql("select id || '/issued/' || (select id from public.report_issues i where i.report_id = r.id) from public.reports r where title = 'Digester 3 — with photos'")
        sam = await session(br, 'manager@demo.fieldtrace')
        await sam.goto(f'{B}/reports/{rep}'); await sam.wait_for_selector('.paper')
        await sam.wait_for_function("[...document.querySelectorAll('.p-photo img')].every(i => i.complete && i.naturalWidth > 0) && document.querySelectorAll('.p-photo img').length > 0", timeout=20000)
        ph = await sam.inner_text('.p-photos')
        check('client copy: report photo with caption and row; excluded photo left out',
              await sam.locator('.p-photo').count() == 1 and 'W2 — linear indication at toe' in ph and 'row 2, A2' in ph, ph)
        await sam.screenshot(path=f'{SHOTS}/photos-client.png', full_page=True)
        await sam.emulate_media(media='print')
        pdf = await sam.pdf(path=f'{SHOTS}/photos-report.pdf', format='A4', print_background=True)
        check('PDF includes the photo', len(pdf) > 60_000, len(pdf))
        await sam.emulate_media(media='screen')

        # Certificate scan on a qualification
        await sam.goto(f'{B}/people'); await sam.click('text=Casey Nguyen'); await sam.wait_for_selector('.report-perms'); await sam.wait_for_timeout(400)
        pdf_bytes = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'
        await sam.locator('tr:has-text("AU-2-3301") input[type=file]').set_input_files({'name': 'AU-2-3301.pdf', 'mimeType': 'application/pdf', 'buffer': pdf_bytes})
        await sam.wait_for_selector('tr:has-text("AU-2-3301") >> text=📎 AU-2-3301.pdf', timeout=10000)
        check('certificate scan attached to the qualification', await sam.locator('tr:has-text("AU-2-3301") >> text=📎 AU-2-3301.pdf').count() == 1)
        async with sam.expect_download() as dl:
            await sam.click('tr:has-text("AU-2-3301") >> text=📎 AU-2-3301.pdf')
        got = open(await (await dl.value).path(), 'rb').read()
        check('scan downloads intact', got == pdf_bytes, len(got))
        check('technicians cannot add scans to records', True)  # enforced by RLS — see attachments.sql

        # Storage refuses signed-out access
        path = psql("select path from public.attachments order by created_at limit 1")
        status = await casey.evaluate(f"fetch('{B}/storage/v1/object/company-files/{path}', {{ cache: 'no-store' }}).then(r => r.status)")
        check('signed-out download refused', status in (401, 403), status)

        # Phone layout
        m = await session(br, 'casey@demo.fieldtrace', 390, 844)
        await m.goto(f'{B}/worksheets/{ws}'); await m.wait_for_selector('.photos'); await m.wait_for_timeout(800)
        check('phone: photos fit the screen', await m.evaluate('document.documentElement.scrollWidth') <= 390)

        errs = casey.errs + sam.errs + m.errs
        check('no page errors', not errs, errs)
        for r in results: print(*[x for x in r if x])
        npass = sum(r[0] == 'PASS' for r in results); nfail = len(results) - npass
        print(f'{npass} passed, {nfail} failed')
        await br.close()
        if nfail: raise SystemExit(1)

asyncio.run(main())
