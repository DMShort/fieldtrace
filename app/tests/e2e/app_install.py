# Installable app: manifest and service worker, every built file kept for offline (3D, PDF, import),
# opens with no signal, phone tab bar and menu, "Get the app" QR page, install offers on Android and iPhone.
import asyncio, os, json
from playwright.async_api import async_playwright

B = os.environ.get('FT_URL', 'http://127.0.0.1:54321')
SHOTS = os.environ.get('FT_SHOTS', '/tmp')
results = []
def check(name, cond, detail=''):
    results.append(('PASS' if cond else 'FAIL', name, '' if cond else str(detail)[:300]))
ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36'
IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'

async def phone(br, ua):
    ctx = await br.new_context(viewport={'width': 390, 'height': 844}, user_agent=ua, is_mobile=True, has_touch=True, device_scale_factor=2)
    pg = await ctx.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    await pg.goto(B); await pg.fill('input[type=email]', 'tech@demo.fieldtrace'); await pg.fill('input[type=password]', 'fieldtrace')
    await pg.click('button:has-text("Sign in")'); await pg.wait_for_selector('.appbar')
    return ctx, pg

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch()
        ctx, pg = await phone(br, ANDROID)
        man = await pg.evaluate("fetch('/manifest.webmanifest').then(r => r.json())")
        check('manifest: standalone, icons incl. maskable, shortcuts', man['display'] == 'standalone' and any(i.get('purpose') == 'maskable' for i in man['icons']) and len(man['shortcuts']) == 3)
        await pg.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null", timeout=20000) if False else None
        await pg.evaluate("navigator.serviceWorker.ready")
        await pg.wait_for_timeout(2500)
        cached = await pg.evaluate("""(async () => { const ks = await caches.keys(); const c = await caches.open(ks.find(k => k.startsWith('ft-shell-'))); return (await c.keys()).map(r => new URL(r.url).pathname); })()""")
        check('3D view, PDF and import code kept on the device', any('scene3d' in u for u in cached) and any('pdfmake' in u for u in cached) and any('read-excel-file' in u for u in cached), [u for u in cached if 'assets' in u])

        # Phone layout
        check('bottom tabs on a phone', await pg.locator('.appbar').is_visible() and not await pg.locator('.sidenav').is_visible())
        await pg.click('.appbar >> text=Jobs'); await pg.wait_for_url('**/jobs')
        check('tab goes to Jobs', '/jobs' in pg.url)
        await pg.click('.appbar >> text=More'); await pg.wait_for_selector('.sidenav', state='visible')
        await pg.screenshot(path=f'{SHOTS}/app-menu.png')
        await pg.click('.sidenav >> text=Get the app'); await pg.wait_for_selector('.getapp-qr img')
        check('menu closes after choosing', not await pg.locator('.sidenav').is_visible())
        check('Get the app page has a QR code', (await pg.locator('.getapp-qr img').get_attribute('src')).startswith('data:image/png'))
        await pg.screenshot(path=f'{SHOTS}/app-getapp.png', full_page=True)
        wide = await pg.evaluate('document.documentElement.scrollWidth')
        check('no sideways scroll on a phone', wide <= 392, wide)

        # Android: the browser's install offer turns into an Install button
        await pg.goto(B); await pg.wait_for_selector('.install-nudge')
        await pg.evaluate("""(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => { window.__prompted = true; return Promise.resolve(); };
          e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); })()""")
        await pg.wait_for_selector('.install-nudge button:has-text("Install")')
        await pg.click('.install-nudge button:has-text("Install")'); await pg.wait_for_timeout(300)
        check('Install opens the browser\'s install prompt', await pg.evaluate('window.__prompted === true'))
        check('nudge gone once installed', await pg.locator('.install-nudge').count() == 0)

        # Opens with no signal
        await ctx.set_offline(True)
        await pg.goto(B + '/jobs'); await pg.wait_for_selector('.appbar', timeout=15000)
        body = await pg.inner_text('body')
        check('opens with no signal', 'Fieldtrace' in body, body[:200])
        await pg.screenshot(path=f'{SHOTS}/app-offline.png')
        await ctx.set_offline(False)

        # iPhone: share-sheet instructions; Not now is remembered
        ictx, ip = await phone(br, IPHONE)
        await ip.wait_for_selector('.install-nudge')
        t = await ip.inner_text('.install-nudge')
        check('iPhone told to use Share → Add to Home Screen', 'Add to Home Screen' in t, t)
        await ip.screenshot(path=f'{SHOTS}/app-iphone.png')
        await ip.click('.install-nudge >> text=Not now'); await ip.reload(); await ip.wait_for_selector('.appbar'); await ip.wait_for_timeout(500)
        check('"Not now" remembered', await ip.locator('.install-nudge').count() == 0)

        # Desktop: no tabs, no nudge
        d = await (await br.new_context(viewport={'width': 1280, 'height': 900})).new_page()
        await d.goto(B); await d.fill('input[type=email]', 'tech@demo.fieldtrace'); await d.fill('input[type=password]', 'fieldtrace')
        await d.click('button:has-text("Sign in")'); await d.wait_for_selector('.sidenav')
        check('desktop: side menu, no bottom tabs, no nudge', await d.locator('.sidenav').is_visible() and not await d.locator('.appbar').is_visible() and await d.locator('.install-nudge').count() == 0)
        for x in (pg, ip): check('no page errors', not x.errs, x.errs)
        await br.close()
    for r in results: print(*r)
    print(f"{sum(r[0]=='PASS' for r in results)} passed, {sum(r[0]=='FAIL' for r in results)} failed")

asyncio.run(main())
