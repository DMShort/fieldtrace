# Thickness grids: set up a pipe / vessel-shell grid, paste and type readings into it, see the colour map and the
# 3D view, and check the grid readings land in the reading list (so history and the report list still work).
import asyncio, os, subprocess
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
DB = os.environ.get('FT_DB', 'postgres://postgres@localhost:5433/fieldtrace_dev')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:300]))
def sql(q): return subprocess.run(['psql', DB, '-Atc', q], capture_output=True, text=True).stdout.strip()

async def session(br, email, w=1280, h=900):
    ctx = await br.new_context(viewport={'width': w, 'height': h})
    pg = await ctx.new_page(); pg.errs = []
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.wait_for_selector('input[type=email]')
    await pg.fill('input[type=email]', email); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('text=Expiring and expired')
    return pg

async def blur_fill(pg, label, val):
    inp = pg.locator(f'label.field:has(span:text-is("{label}")) >> input').first
    await inp.fill(val); await inp.blur(); await pg.wait_for_timeout(400)

async def main():
    job = sql("select j.id from jobs j join job_pack_items p on p.job_id = j.id where p.scope like 'Digester 3 shell%'")
    async with async_playwright() as p:
        br = await p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        sam = await session(br, 'manager@demo.fieldtrace')
        await sam.goto(f'{B}/jobs/{job}'); await sam.wait_for_selector('text=Job pack')
        item = sam.locator('.pack-item:has-text("Digester 3 shell")')
        await item.locator('text=Start results').click(); await sam.wait_for_selector('text=Details and test conditions'); await sam.wait_for_timeout(800)
        ws_url = sam.url
        await blur_fill(sam, 'Nominal thickness (mm)', '12')
        await blur_fill(sam, 'Minimum allowable (mm)', '10.5')

        # Set up: vessel shell, 4 stations x 6 positions, 3 m OD
        await sam.click('text=Set up a grid…'); await sam.wait_for_selector('.modal >> text=Pipe / vessel shell')
        await sam.locator('.modal label.field:has-text("Number of stations") input').fill('4')
        await sam.locator('.modal label.field:has-text("positions round the pipe") input').fill('6')
        await sam.locator('.modal label.field:has-text("Outside diameter") input').fill('3000')
        await sam.locator('.modal label.field:has-text("Distance between stations") input').fill('400')
        await sam.click('.modal-foot >> text=Save layout'); await sam.wait_for_selector('.tg-entry', timeout=10000)
        heads = await sam.locator('.tg-entry thead th').all_inner_texts()
        check('6 positions labelled in degrees round the shell', heads[1:] == ['0°', '60°', '120°', '180°', '240°', '300°'], heads)
        check('4 stations', await sam.locator('.tg-entry tbody tr').count() == 4)

        # Paste a block, then type one reading
        await sam.click('text=Paste grid')
        await sam.fill('.modal textarea', '12.1\t12.0\t11.9\t12.2\t12.0\t12.1\n11.8\t11.2\t10.9\t11.6\t11.9\t12.0\n11.9\t10.8\t10.2\t11.1\t11.8\t12.0\n12.0\t11.7\t11.4\t11.9\t12.1\t12.2')
        check('paste preview counts the readings', '24 readings' in await sam.inner_text('.modal'))
        await sam.click('.modal-foot >> text=Fill 24 cells'); await sam.wait_for_timeout(1500)
        n = sql(f"select count(*) from worksheet_rows r join worksheets w on w.id = r.worksheet_id where w.job_id = '{job}' and r.data ? 'gr'")
        check('24 grid readings saved as worksheet rows', n == '24', n)
        cell = sam.locator('.tg-entry input[data-r="2"][data-c="2"]')
        await cell.fill('10.3'); await cell.press('Enter'); await sam.wait_for_timeout(1000)
        focused = await sam.evaluate("document.activeElement.dataset.r + ',' + document.activeElement.dataset.c")
        check('Enter moves along the row', focused == '2,3', focused)
        v = sql(f"select r.data->>'value' || ' / ' || (r.data->>'location') from worksheet_rows r join worksheets w on w.id = r.worksheet_id where w.job_id = '{job}' and r.data->>'gr' = '2' and r.data->>'gc' = '2'")
        check('typed reading updates the same row, named by station and position', v == '10.3 / Station 3 · 120°', v)
        await sam.locator('.tg-entry input[data-r="3"][data-c="5"]').fill('9.9'); await sam.locator('.tg-entry input[data-r="0"][data-c="0"]').focus(); await sam.wait_for_timeout(900)
        summ = await sam.inner_text('.summary')
        check('below-minimum readings counted (10.3 and 9.9)', '2 below minimum' in summ, summ)
        bg = await sam.locator('.tg-entry td:has(input[data-r="3"][data-c="5"])').evaluate('e => getComputedStyle(e).backgroundColor')
        check('below-minimum cell shown red', bg == 'rgb(180, 35, 24)', bg)
        lst = await sam.locator('table.tbl.grid input[data-col=location]').evaluate_all('els => els.map(e => e.value)')
        check('grid readings also in the reading list', 'Station 4 · 300°' in lst and 'Station 1 · 0°' in lst, lst[:4])
        await sam.screenshot(path=f'{SHOTS}/tg-entry.png', full_page=True)

        await sam.click('.tg .tabs >> text=Colour map'); await sam.wait_for_selector('.tg-map:not(.tg-entry)')
        check('colour map shows readings', '10.30' in await sam.inner_text('.tg-map'))
        await sam.click('.tg .tabs >> text=3D view'); await sam.wait_for_selector('[data-testid=thickness-3d] canvas', timeout=15000); await sam.wait_for_timeout(1500)
        box = await sam.locator('[data-testid=thickness-3d]').bounding_box()
        check('3D view drawn', box and box['height'] > 300)
        note = await sam.inner_text('.tg-3d-bar')
        check('3D view states the exaggeration', 'true scale' in note, note)
        await sam.locator('[data-testid=thickness-3d]').screenshot(path=f'{SHOTS}/tg-3d.png')
        await sam.mouse.move(box['x'] + box['width'] * 0.5, box['y'] + box['height'] * 0.45); await sam.wait_for_timeout(500)

        # Layout change renames the readings; shrinking below readings is refused
        await sam.click('text=Grid layout…')
        await sam.locator('.modal label.field:has-text("Number of stations") input').fill('3')
        await sam.click('.modal-foot >> text=Save layout'); await sam.wait_for_timeout(500)
        check('can\'t shrink the grid under existing readings', 'outside a 3 × 6 grid' in await sam.inner_text('.modal'))
        await sam.locator('.modal label.field:has-text("Number of stations") input').fill('4')
        await sam.locator('.modal label.field:has-text("Rows are called") input').fill('Course')
        await sam.click('.modal-foot >> text=Save layout'); await sam.wait_for_timeout(2000)
        loc = sql(f"select r.data->>'location' from worksheet_rows r join worksheets w on w.id = r.worksheet_id where w.job_id = '{job}' and r.data->>'gr' = '0' and r.data->>'gc' = '0'")
        check('renaming rows renames the readings', loc == 'Course 1 · 0°', loc)
        # Header edits keep the layout
        await blur_fill(sam, 'Surface temperature (°C)', '24')
        g = sql(f"select content->'grid'->>'rows' from worksheets where job_id = '{job}' and template = 'ut_thickness' and voided_at is null")
        check('saving the details keeps the grid', g == '4', g)

        # Report preview (before issuing) shows the map and the 3D picture, marked as a preview
        rid = sql(f"""with r as (insert into reports (company_id, job_id, title) select company_id, id, 'Digester 3 thickness survey' from jobs where id = '{job}' returning id, company_id)
          insert into report_sections (company_id, report_id, worksheet_id, seq) select r.company_id, r.id, w.id, 1 from r, worksheets w where w.job_id = '{job}' and w.template = 'ut_thickness' and w.voided_at is null returning report_id""").splitlines()[0]
        await sam.goto(f'{B}/reports/{rid}'); await sam.wait_for_selector('.workflow')
        check('report page offers a preview before issuing', await sam.locator('text=Preview client copy').count() == 1)
        await sam.click('text=Preview client copy'); await sam.wait_for_selector('.paper.preview'); await sam.wait_for_selector('.tg-figure img >> nth=0', timeout=15000)
        paper = await sam.inner_text('.paper')
        check('preview says not issued', 'Not issued (preview)' in paper)
        check('preview has the thickness map', 'Thickness map (mm)' in paper and '10.30' in paper and '9.90' in paper)
        check('preview has 3D pictures from both sides of the pipe', await sam.locator('.tg-figure img').count() == 2 and await sam.locator('.tg-figure img').first.evaluate('i => i.naturalWidth') > 500)
        check('no send button on a preview', await sam.locator('text=Send to client').count() == 0)
        n_issues = sql(f"select count(*) from report_issues where report_id = '{rid}'")
        check('previewing issues nothing', n_issues == '0', n_issues)
        await sam.screenshot(path=f'{SHOTS}/tg-preview.png', full_page=True)
        async with sam.expect_download(timeout=30000) as dl:
            await sam.click('button:has-text("Download PDF")')
        d = await dl.value; path = await d.path()
        pdf = open(path, 'rb').read()
        check('preview PDF made, with the 3D picture', len(pdf) > 50000 and b'/Image' in pdf, len(pdf))
        check('preview PDF is named as a preview', 'PREVIEW' in d.suggested_filename, d.suggested_filename)
        import shutil; shutil.copy(path, f'{SHOTS}/tg-preview.pdf')

        # Plate on a phone
        ph = await session(br, 'manager@demo.fieldtrace', 390, 844)
        await ph.goto(ws_url); await ph.wait_for_selector('.tg-entry'); await ph.wait_for_timeout(500)
        wide = await ph.evaluate('document.documentElement.scrollWidth')
        check('phone: page doesn\'t scroll sideways (grid scrolls in its box)', wide <= 392, wide)
        await ph.screenshot(path=f'{SHOTS}/tg-phone.png', full_page=True)
        for pg in (sam, ph): check('no page errors', not pg.errs, pg.errs)
        await br.close()
    for r in results: print(*r)
    print(f"{sum(r[0]=='PASS' for r in results)} passed, {sum(r[0]=='FAIL' for r in results)} failed")

asyncio.run(main())
