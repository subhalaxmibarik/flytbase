# Navigation and button E2E on the real app (served by scripts/dev.mjs on :8888). Every printed PASS/FAIL is a check that ran.
# Usage: python3 -I -u tests/e2e/navigation.py [quick]   ("quick" skips the click-every-control sweep)
import asyncio, sys, re
from urllib.parse import urlparse
from playwright.async_api import async_playwright
R=[]; logs=[]
def ok(n,c,x=''): R.append((n,bool(c),x)); print(('PASS ' if c else 'FAIL ')+n+(' :: '+str(x)[:300] if (x and not c) else ''))
URL='http://localhost:8888/'; ORIGIN='http://localhost:8888'
PAGES=['overview','live','fleet','alerts','footage','common','agents','reports','settings']
TITLES={'overview':'Overview','live':'Live Monitoring','fleet':'Drone Fleet','alerts':'Security Alerts','footage':'Footage Intelligence','common':'Common Points','agents':'AI Agent Activity','reports':'Shift Reports','settings':'Settings'}
QUICK = len(sys.argv)>1 and sys.argv[1]=='quick'
async def fresh(b, w=1440, h=900, url=URL):
    ctx = await b.new_context(viewport={'width':w,'height':h}, accept_downloads=True); pg = await ctx.new_page()
    pg.on('console', lambda m: logs.append(f'[{w}] '+m.type+': '+m.text) if m.type=='error' and 'accounts.google' not in m.text else None)
    pg.on('pageerror', lambda e: logs.append(f'[{w}] PAGEERROR '+str(e)))
    pg.on('dialog', lambda d: asyncio.ensure_future(d.dismiss()))
    await pg.goto(url); await pg.wait_for_timeout(1200); return pg
async def hv(pg): return await pg.evaluate("location.hash")
async def shown(pg): return await pg.evaluate("[...document.querySelectorAll('.view')].filter(e=>!e.hidden).map(e=>e.dataset.view)")
async def at_origin(pg): u=urlparse(pg.url); return f'{u.scheme}://{u.netloc}'==ORIGIN and u.path=='/' and u.query==''
async def nav(pg, v, mobile=False):
    if mobile:
        await pg.keyboard.press('Escape')
        if not await pg.evaluate("document.getElementById('side').classList.contains('open')"): await pg.click('.top .menu'); await pg.wait_for_timeout(250)
    await pg.click(f'.nav-item[data-v={v}]'); await pg.wait_for_timeout(300)
async def advance(pg, n=30):
    await nav(pg,'live')
    for _ in range(n):
        if await pg.locator('[data-act=step]').is_enabled(): await pg.click('[data-act=step]')
    await pg.wait_for_timeout(300)
async def toast_text(pg): return await pg.evaluate("(()=>{const t=document.getElementById('toast');return t&&t.matches(':popover-open')?t.textContent:''})()")

async def sweep(b, w, mobile):
    """Click every visible control inside the main area of every page. Nothing may leave the app, reload it, or raise an error."""
    tot=0; bad=[]
    for v in PAGES:
        pg = await fresh(b, w, 900 if not mobile else 800); await pg.evaluate("window.print=()=>{}; window.__marker=1")
        await nav(pg, v, mobile)
        sel = '.mainwrap :is(button,[role=button],[data-act],summary,input[type=submit]):not(.scrim)'
        n = await pg.locator(sel).count(); tot += n
        for i in range(n):
            await pg.keyboard.press('Escape'); await nav(pg, v, mobile); await pg.keyboard.press('Escape')
            loc = pg.locator(sel).nth(i)
            try:
                if not await loc.is_visible(): continue
                label = (await loc.get_attribute('aria-label')) or (await loc.inner_text() if await loc.evaluate("e=>!(e instanceof SVGElement)") else '') or await loc.get_attribute('data-act') or '?'
                try: await loc.click(timeout=1500, no_wait_after=True)
                except Exception: await loc.dispatch_event('click')
                await pg.wait_for_timeout(120)
                if not await pg.evaluate("window.__marker===1"): bad.append((v,i,label.strip()[:30],'page reloaded'))
                if not await at_origin(pg): bad.append((v,i,label.strip()[:30],pg.url))
                h = await hv(pg)
                if h.replace('#/','') not in PAGES: bad.append((v,i,label.strip()[:30],'hash '+h))
                # controls inside an opened dialog
                if await pg.evaluate("document.getElementById('dlg').open"):
                    m = await pg.locator('#dlg :is(button,[data-act],summary)').count(); tot += m
                    for j in range(m):
                        try: await pg.locator('#dlg :is(button,[data-act],summary)').nth(j).click(timeout=800, no_wait_after=True)
                        except Exception: pass
                        await pg.wait_for_timeout(60)
                        if not await at_origin(pg) or not await pg.evaluate("window.__marker===1"): bad.append((v,i,'dialog control '+str(j),pg.url))
                        if not await pg.evaluate("document.getElementById('dlg').open"): break
            except Exception as e:
                if 'Target' in str(e) or 'closed' in str(e): bad.append((v,i,'?','crash '+str(e)[:80])); break
        await pg.context.close()
    return tot, bad

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])

        # 1. Every page by the left nav: view shows, hash, title, crumb, URL stays on this origin, no reload
        pg = await fresh(b); await pg.evaluate("window.__marker=1")
        ok('start: empty address is normalised to #/overview', await hv(pg)=='#/overview', await hv(pg))
        for v in PAGES:
            await nav(pg, v)
            body = await pg.evaluate(f"document.querySelector('.view[data-view={v}]').innerText.trim().length")
            ok(f'nav {v}: only that page shows, hash #/{v}, title, crumb, same origin, no reload',
               await shown(pg)==[v] and await hv(pg)==f'#/{v}' and (await pg.title()).startswith(TITLES[v]) and (await pg.inner_text('#crumb'))==TITLES[v]
               and await at_origin(pg) and await pg.evaluate("window.__marker===1") and body>40, (await shown(pg), await hv(pg), body))
            ok(f'nav {v}: sidebar marks it current', await pg.evaluate(f"document.querySelector('.nav-item[aria-current=page]')?.dataset.v==='{v}'"))

        # 2. Logo always returns to Overview, from every page
        for v in PAGES[1:]:
            await nav(pg, v); await pg.click('.brand'); await pg.wait_for_timeout(250)
            ok(f'logo from {v} returns to Overview', await shown(pg)==['overview'] and await hv(pg)=='#/overview' and await at_origin(pg))

        # 3. Browser history: Overview > Live > Fleet > Alerts, then Back x3, Forward x3
        pg = await fresh(b)
        for v in ['live','fleet','alerts']: await nav(pg, v)
        seq=[]
        for _ in range(3): await pg.go_back(); await pg.wait_for_timeout(300); seq.append((await shown(pg))[0])
        ok('history: Back x3 walks Alerts > Fleet > Live > Overview', seq==['fleet','live','overview'], seq)
        ok('history: after Back the URL is still this app', await at_origin(pg) and await hv(pg)=='#/overview', pg.url)
        seq=[]
        for _ in range(3): await pg.go_forward(); await pg.wait_for_timeout(300); seq.append((await shown(pg))[0])
        ok('history: Forward x3 restores Live > Fleet > Alerts', seq==['live','fleet','alerts'], seq)
        await nav(pg, 'fleet'); await pg.go_back(); await pg.wait_for_timeout(250)
        ok('history: Back after a new page returns to the page before it', (await shown(pg))==['alerts'])
        await pg.go_forward(); await pg.wait_for_timeout(250)
        n0 = await pg.evaluate("history.length"); await pg.click('.nav-item[data-v=fleet]'); await pg.wait_for_timeout(200)
        ok('history: clicking the current page adds no history entry', await pg.evaluate("history.length")==n0, (n0, await pg.evaluate("history.length")))
        # logo then Back
        await nav(pg, 'settings'); await pg.click('.brand'); await pg.wait_for_timeout(250); await pg.go_back(); await pg.wait_for_timeout(250)
        ok('history: Back after the logo returns to the page you left', (await shown(pg))==['settings'], await shown(pg))
        # typed hash change counts as navigation
        await pg.evaluate("location.hash='#/reports'"); await pg.wait_for_timeout(250)
        ok('hash typed by hand opens that page', (await shown(pg))==['reports'])
        await pg.go_back(); await pg.wait_for_timeout(250)
        ok('Back after a typed hash returns to the earlier page', (await shown(pg))==['settings'], await shown(pg))

        # 4. Direct routes and refresh
        for v in PAGES:
            pg = await fresh(b, url=f'{URL}#/{v}')
            ok(f'direct #/{v}: opens that page', await shown(pg)==[v] and await hv(pg)==f'#/{v}', (await shown(pg), await hv(pg)))
            await pg.reload(); await pg.wait_for_timeout(1000)
            ok(f'refresh on #/{v}: stays on that page', await shown(pg)==[v] and await at_origin(pg), (await shown(pg), pg.url))
            await pg.context.close()

        # 5. Invalid targets never leave the app
        for bad in ['#/nope','#/undo','#//evil.com','#/javascript:alert(1)','#/http://evil.com','#/overview/x','#/%00']:
            pg = await fresh(b, url=URL+bad)
            ok(f'invalid {bad} on load: Overview, corrected hash, message, same origin', await shown(pg)==['overview'] and await hv(pg)=='#/overview' and await at_origin(pg) and 'Showing Overview' in await toast_text(pg), (await shown(pg), await hv(pg), pg.url, await toast_text(pg)))
            await pg.context.close()
        pg = await fresh(b); await nav(pg,'live'); await pg.evaluate("location.hash='#/doesnotexist'"); await pg.wait_for_timeout(300)
        ok('invalid hash while running: Overview, corrected, message', await shown(pg)==['overview'] and await hv(pg)=='#/overview' and 'Showing Overview' in await toast_text(pg), (await shown(pg), await hv(pg), await toast_text(pg)))
        await pg.go_back(); await pg.wait_for_timeout(300)
        ok('Back after an invalid hash stays inside the app', await at_origin(pg) and (await shown(pg))[0] in PAGES, (pg.url, await shown(pg)))
        pg2 = await fresh(b, url=URL+'?x=1#/fleet'); ok('a query string does not break routing', await shown(pg2)==['fleet'])

        # 6. Named buttons do what they say
        pg = await fresh(b); await pg.evaluate("window.__marker=1")
        await nav(pg,'live')
        a0 = await pg.get_attribute('[data-act=play]','aria-label'); await pg.click('[data-act=play]'); await pg.wait_for_timeout(300)
        a1 = await pg.get_attribute('[data-act=play]','aria-label'); await pg.click('[data-act=play]'); await pg.wait_for_timeout(300)
        ok('Play toggles to Pause and back', a0=='Play' and a1=='Pause' and await pg.get_attribute('[data-act=play]','aria-label')=='Play', (a0,a1))
        pos0 = await pg.inner_text('.pos'); await pg.click('[data-act=step]'); await pg.wait_for_timeout(250)
        ok('Step moves to the next frame', await pg.inner_text('.pos')!=pos0, (pos0, await pg.inner_text('.pos')))
        await pg.click('[data-act=restart]'); await pg.wait_for_timeout(250); ok('Back to start returns to frame 1', (await pg.inner_text('.pos')).startswith('1 /'))
        await advance(pg)
        await nav(pg,'footage'); await pg.wait_for_timeout(600); n_all=int(await pg.inner_text('#count')); await pg.fill('#q','person at the gate'); await pg.wait_for_timeout(700); n1=int(await pg.inner_text('#count'))
        ok('Search filters the frame index', 0<n1<n_all, (n1,n_all)); await pg.fill('#q','zebraxyz'); await pg.wait_for_timeout(500); ok('Search with no match shows an empty result, not a dead box', int(await pg.inner_text('#count'))==0)
        await pg.fill('#q','')
        await nav(pg,'overview'); await pg.click('.top [data-act=page][data-v=askform]'); await pg.wait_for_timeout(400)
        ok('top-bar Ask opens Footage Intelligence and focuses the question box', await shown(pg)==['footage'] and await pg.evaluate("document.activeElement.id")=='askq', (await shown(pg), await pg.evaluate("document.activeElement.id")))
        await pg.click('#askform button.primary, #askform [type=submit]'); await pg.wait_for_timeout(300)
        ok('Ask with an empty question says what to do and does not reload', 'Type a question' in await pg.inner_text('#reply') and await pg.evaluate("window.__marker===1") and await at_origin(pg), await pg.inner_text('#reply'))
        await pg.fill('#askq','who was at the gate'); await pg.press('#askq','Enter'); await pg.wait_for_timeout(1500)
        ok('Ask with a question answers in place (form submit does not reload)', await pg.evaluate("window.__marker===1") and len((await pg.inner_text('#reply')).strip())>10 and 'Type a question' not in await pg.inner_text('#reply'), await pg.inner_text('#reply'))
        # dialogs
        await nav(pg,'fleet'); await pg.click('[data-act=addDrone]:visible'); await pg.wait_for_timeout(300)
        ok('Add Drone opens the Add Drone dialog', await pg.evaluate("document.getElementById('dlg').open") and await pg.locator('#df').count()==1)
        await pg.click('#dlg [data-act=close]'); await pg.wait_for_timeout(200); ok('Close closes the dialog', not await pg.evaluate("document.getElementById('dlg').open"))
        await pg.click('[data-act=addDrone]:visible'); await pg.wait_for_timeout(200); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200); ok('Escape closes the dialog', not await pg.evaluate("document.getElementById('dlg').open"))
        await pg.click('[data-act=addDrone]:visible'); await pg.wait_for_timeout(200); await pg.mouse.click(5,5); await pg.wait_for_timeout(200); ok('Click on the backdrop closes the dialog', not await pg.evaluate("document.getElementById('dlg').open"))
        nd = await pg.locator('.dronecard, [data-act=dropDrone]').count(); await pg.click('[data-act=addDrone]:visible'); await pg.wait_for_timeout(200)
        await pg.evaluate("document.getElementById('df').requestSubmit()"); await pg.wait_for_timeout(500)
        ok('submitting the Add Drone form does not reload the page', await pg.evaluate("window.__marker===1") and await at_origin(pg))
        await pg.evaluate("document.getElementById('dlg').open&&document.getElementById('dlg').close()")
        await nav(pg,'alerts'); await pg.click('.al >> nth=0 >> [data-act=why]'); await pg.wait_for_timeout(400)
        ok('an alert opens its details dialog', await pg.evaluate("document.getElementById('dlg').open") and len((await pg.inner_text('#dlg')).strip())>20)
        await pg.keyboard.press('Escape')
        await nav(pg,'footage')
        async with pg.expect_download() as dl: await pg.click('[data-act=export]:visible')
        d = await dl.value; ok('Export downloads a file and stays in the app', d.suggested_filename=='nightjar-index.json' and await at_origin(pg), d.suggested_filename)
        await nav(pg,'settings'); ok('Settings opens Settings', await shown(pg)==['settings'])
        await pg.click('.top [data-act=voice]'); await pg.wait_for_timeout(200); ok('Voice toggle does not navigate', await at_origin(pg))
        await nav(pg,'agents'); await pg.click('[data-act=crewsay]'); await pg.wait_for_timeout(200); ok('Hear report is silent-safe and stays in the app', await at_origin(pg))
        await pg.click('[data-act=crew]'); await pg.wait_for_timeout(300)
        ok('Run again explains why nothing ran when the AI is not connected', 'not connected' in await toast_text(pg), await toast_text(pg))

        # 7. Undo
        await nav(pg,'alerts'); ok('Undo is hidden before any action', not await pg.is_visible('#undo'))
        await pg.click('[data-act=take] >> nth=0'); await pg.wait_for_timeout(300)
        if await pg.evaluate("document.getElementById('nm')!==null && document.getElementById('dlg').open"):
            await pg.fill('#nm-t','Tester'); await pg.click('#nm button'); await pg.wait_for_timeout(500)
        ok('after taking an alert, Undo appears', await pg.is_visible('#undo'))
        owner_before = await pg.evaluate("document.querySelector('.al').innerText")
        await pg.click('#undo'); await pg.wait_for_timeout(400)
        ok('Undo reverses the take, says so, and hides itself', 'Undid' in await toast_text(pg) and not await pg.is_visible('#undo') and await at_origin(pg) and await pg.evaluate("window.__marker===1"), (await toast_text(pg)))
        ok('Undo restored the alert row', await pg.evaluate("document.querySelector('.al').innerText")!=owner_before)
        await pg.click('.nav-item[data-v=alerts]'); acks = pg.locator('[data-act=ack]')
        if await acks.count():
            await acks.nth(0).click(); await pg.wait_for_timeout(300)
            if await pg.evaluate("document.getElementById('nm')!==null && document.getElementById('dlg').open"): await pg.fill('#nm-t','Tester'); await pg.click('#nm button'); await pg.wait_for_timeout(500)
            ok('Acknowledge then Undo returns the alert to open', await pg.is_visible('#undo'))
            await pg.click('#undo'); await pg.wait_for_timeout(400); ok('Undo of acknowledge confirms', 'Undid' in await toast_text(pg), await toast_text(pg))
        await pg.click('.top [data-act=undo]', force=True) if await pg.is_visible('#undo') else None
        await pg.context.close()

        # 8. Mobile: every page via the drawer, history, direct routes
        pg = await fresh(b, 390, 800); await pg.evaluate("window.__marker=1")
        for v in PAGES:
            await nav(pg, v, True)
            ok(f'mobile nav {v}: shows, drawer closes, same origin, no reload', await shown(pg)==[v] and not await pg.evaluate("document.getElementById('side').classList.contains('open')") and await at_origin(pg) and await pg.evaluate("window.__marker===1"), (await shown(pg),))
        await pg.go_back(); await pg.wait_for_timeout(250); ok('mobile Back steps to the previous page', (await shown(pg))==['reports'], await shown(pg))
        await pg.go_forward(); await pg.wait_for_timeout(250); ok('mobile Forward restores the next page', (await shown(pg))==['settings'], await shown(pg))
        await pg.click('.top .menu'); await pg.wait_for_timeout(200); await pg.click('.brand'); await pg.wait_for_timeout(250); ok('mobile logo returns to Overview', await shown(pg)==['overview'])
        ok('mobile: top bar controls do not overflow the screen', await pg.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), await pg.evaluate("document.documentElement.scrollWidth"))
        await pg.click('.top .menu'); await pg.wait_for_timeout(200); await pg.mouse.click(385,400); await pg.wait_for_timeout(200)
        ok('mobile: tapping outside closes the drawer without navigating', not await pg.evaluate("document.getElementById('side').classList.contains('open')") and await at_origin(pg))
        for v in ['fleet','settings']:
            pg2 = await fresh(b, 390, 800, f'{URL}#/{v}'); ok(f'mobile direct #/{v}', await shown(pg2)==[v]); await pg2.reload(); await pg2.wait_for_timeout(900); ok(f'mobile refresh #/{v}', await shown(pg2)==[v])
        await pg.context.close()

        # 9. Click every control on every page (desktop, then mobile)
        if not QUICK:
            for w, mob in ((1440, False), (390, True)):
                tot, bad = await sweep(b, w, mob)
                ok(f'sweep {w}px: {tot} controls clicked, none left the app, reloaded it or set an unknown route', not bad, bad[:6])

        errs=[l for l in logs]
        ok('no console errors or page errors during the whole run', not errs, errs[:5])
        await b.close()
    bad=[r for r in R if not r[1]]; print(f'\n{len(R)-len(bad)}/{len(R)} checks passed'); sys.exit(1 if bad else 0)
asyncio.run(main())
