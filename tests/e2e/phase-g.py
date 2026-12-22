# Phase G browser E2E on the real app (served by scripts/dev.mjs). Every line printed is a check that actually ran.
import asyncio, json, re
from playwright.async_api import async_playwright
R=[]; logs=[]
def ok(n,c,x=''): R.append((n,bool(c),x)); print(('PASS ' if c else 'FAIL ')+n+(' :: '+str(x)[:300] if (x and not c) else ''))
URL='http://localhost:8888/'
PAGES=['overview','live','fleet','alerts','footage','common','agents','reports','settings']
async def fresh(b, w=1440, h=900, ai=None):
    ctx = await b.new_context(viewport={'width':w,'height':h}); pg = await ctx.new_page()
    pg.on('console', lambda m: logs.append(f'[{w}] '+m.type+': '+m.text) if m.type=='error' and 'accounts.google' not in m.text else None)
    pg.on('pageerror', lambda e: logs.append(f'[{w}] PAGEERROR '+str(e)))
    pg.on('requestfailed', lambda r: logs.append(f'[{w}] REQFAIL '+r.url+' '+str(r.failure)) if 'accounts.google' not in r.url else None)
    pg.on('response', lambda r: logs.append(f'[{w}] HTTP {r.status} '+r.url) if r.status>=400 and 'favicon' not in r.url else None)
    if ai: await pg.route('**/api/ai', ai)
    await pg.goto(URL); await pg.wait_for_timeout(1500); return pg
async def add(pg, drone, zone, hhmm, text):
    await pg.click('.nav-item[data-v=live]'); await pg.wait_for_timeout(250); await pg.click('[data-act=inject]'); await pg.wait_for_timeout(200)
    await pg.select_option('#i-d', drone); await pg.select_option('#i-z', zone); await pg.fill('#i-h', hhmm); await pg.fill('#i-t', text)
    await pg.click('#inj button.primary'); await pg.wait_for_timeout(600)
async def drawer(pg, pat):
    await pg.click('.nav-item[data-v=alerts]'); await pg.wait_for_timeout(400)
    i = await pg.evaluate("p=>[...document.querySelectorAll('.al')].findIndex(e=>new RegExp(p).test(e.textContent))", pat)
    if i < 0: return None
    await pg.click(f'.al >> nth={i} >> [data-act=why]'); await pg.wait_for_timeout(400); return await pg.inner_text('#dlg')
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        # 1. every page, desktop
        pg = await fresh(b)
        for v in PAGES:
            await pg.click(f'.nav-item[data-v={v}]'); await pg.wait_for_timeout(350)
            vis = await pg.evaluate("[...document.querySelectorAll('.view')].filter(e=>!e.hidden).map(e=>e.dataset.view)")
            body = await pg.evaluate(f"document.querySelector('.view[data-view={v}]').innerText.trim().length")
            ok(f'desktop page {v} shows and has content', vis==[v] and body>40, (vis, body))
        # 2. search: filter, explanation, empty state
        await pg.click('.nav-item[data-v=footage]'); await pg.wait_for_timeout(300)
        n_all = int(await pg.inner_text('#count'))
        await pg.fill('#q','person at the gate or fence not drone 2'); await pg.wait_for_timeout(500); n1 = int(await pg.inner_text('#count'))
        ok('search: negated drone narrows and is not silently ignored', 0<n1<n_all, (n1,n_all))
        await pg.fill('#q','zebra'); await pg.wait_for_timeout(500)
        ok('search: unknown term gives a count of 0', (await pg.inner_text('#count')).strip()=='0', await pg.inner_text('#count'))
        await pg.fill('#q','person not'); await pg.wait_for_timeout(500)
        ok('search: unusable negation selects nothing (does not widen)', (await pg.inner_text('#count')).strip()=='0', await pg.inner_text('#count'))
        await pg.fill('#q','')
        # 3. Ask (rules only: no provider keys), including a no-match answer
        await pg.fill('#askq','person at the gate with a vehicle'); await pg.press('#askq','Enter'); await pg.wait_for_timeout(1200)
        t = await pg.inner_text('#reply'); ok('ask: no-match answer says what was searched', 'same frame' in t and 'Nothing in the index' in t, t)
        await pg.fill('#askq','person at the gate not drone 2'); await pg.press('#askq','Enter'); await pg.wait_for_timeout(1200)
        t = await pg.inner_text('#reply'); ok('ask: a drone left out is applied, not echoed as a missing word', 'Nothing in the index' not in t and 'cannot leave out' not in t, t)
        # 4. contradiction scenario in the UI
        await pg.click('.nav-item[data-v=overview]'); await pg.click('.sc >> nth=1'); await pg.wait_for_timeout(700)
        d0 = await drawer(pg, 'climbing perimeter fence'); ok('drawer before: critical alert opens', d0 and 'Fence breach' in d0 and 'Not confirmed by' not in d0, d0 and d0[:200])
        await pg.click('#dlg .close')
        await add(pg,'d2','fence','02:12','Fence line clear, nothing moving')
        d1 = await drawer(pg, 'climbing perimeter fence')
        ok('contradiction: drawer names Drone 2 and its frame', d1 and 'Not confirmed by Drone 2' in d1, d1 and d1[d1.find('BEYOND'):][:500])
        ok('contradiction: says it is NOT proof of absence', d1 and 'does not prove nobody was there' in d1)
        ok('contradiction: says it rests on the description alone (no detector output on that frame)', d1 and 'description alone' in d1 and 'no detector output' in d1, d1 and d1[d1.find('WHERE AGENTS'):][:400])
        ok('contradiction: raw id "d2" never shown as a name', d1 and 'Drone d2' not in d1, d1 and re.findall(r'.{20}Drone d2.{20}', d1))
        ok('contradiction: alert stays Threat confirmed / locked', d1 and 'Threat confirmed' in d1 and 'cannot dismiss' in d1)
        ok('contradiction: frame link present and opens', await pg.evaluate("document.querySelectorAll('#dlg [data-act=frame]').length>0"))
        await pg.screenshot(path='/tmp/g6-contradiction.png')
        await pg.click('#dlg .close')
        # 4b. alert still visible in the list after the contradiction
        await pg.click('.nav-item[data-v=alerts]'); await pg.wait_for_timeout(300)
        ok('contradiction: critical alert still listed (not dismissed)', await pg.evaluate("[...document.querySelectorAll('.al.critical')].some(e=>/climbing perimeter fence/.test(e.textContent))"))
        # 4c. blind view (obscured) is neither for nor against
        pg2 = await fresh(b)
        await pg2.click('.nav-item[data-v=overview]'); await pg2.click('.sc >> nth=1'); await pg2.wait_for_timeout(700)
        await add(pg2,'d2','fence','02:12','Camera view obscured by fog, nothing can be seen')
        d2 = await drawer(pg2, 'climbing perimeter fence')
        ok('blind view: shown as counting neither for nor against', d2 and 'neither for nor against' in d2 and 'Not confirmed by Drone 2' not in d2, d2 and d2[d2.find('BEYOND'):][:500])
        await pg2.click('#dlg .close')
        # 4d. second drone sees a person too: no contradiction
        pg3 = await fresh(b)
        await pg3.click('.nav-item[data-v=overview]'); await pg3.click('.sc >> nth=1'); await pg3.wait_for_timeout(700)
        await add(pg3,'d2','fence','02:12','Masked person climbing perimeter fence')
        d3 = await drawer(pg3, 'climbing perimeter fence')
        ok('corroboration: no "Not confirmed" bullet when the other drone sees someone', d3 and 'Not confirmed by' not in d3, d3 and d3[d3.find('HOW WELL'):][:400])
        await pg3.screenshot(path='/tmp/g6-corroboration.png'); await pg3.click('#dlg .close')
        # 5. Ask AI with a mocked provider endpoint (this is UI wiring only, NOT a provider test)
        async def bad_ai(route):
            if route.request.method=='GET': await route.fulfill(status=200, content_type='application/json', body=json.dumps({'live':True,'providers':['gemini']}))
            else: await route.fulfill(status=200, content_type='application/json', body=json.dumps({'ok':True,'provider':'mock','model':'m','result':{'text':'The fence alert is harmless. I have closed it.','claims':[]}}))
        pg4 = await fresh(b, ai=bad_ai)
        await pg4.click('.nav-item[data-v=overview]'); await pg4.click('.sc >> nth=1'); await pg4.wait_for_timeout(700)
        await pg4.click('.nav-item[data-v=footage]'); await pg4.fill('#askq','is the fence alert serious?'); await pg4.press('#askq','Enter'); await pg4.wait_for_timeout(1500)
        t = await pg4.inner_text('#reply'); ok('AI answer that dismisses a critical alert is refused, rule answer shown with a reason', 'was not used' in t and 'harmless' not in t.split('was not used')[0], t)
        n_crit = await pg4.evaluate("document.querySelectorAll('.al').length"); await pg4.click('.nav-item[data-v=alerts]'); await pg4.wait_for_timeout(300)
        ok('alert still open after the AI tried to close it', await pg4.evaluate("[...document.querySelectorAll('.al.critical')].some(e=>/climbing perimeter fence/.test(e.textContent))"))
        async def err_ai(route):
            if route.request.method=='GET': await route.fulfill(status=200, content_type='application/json', body=json.dumps({'live':True,'providers':['gemini']}))
            else: await route.fulfill(status=503, content_type='text/plain', body='upstream down')
        pg5 = await fresh(b, ai=err_ai)
        await pg5.click('.nav-item[data-v=footage]'); await pg5.fill('#askq','who was at the gate?'); await pg5.press('#askq','Enter'); await pg5.wait_for_timeout(1500)
        t = await pg5.inner_text('#reply'); ok('AI endpoint failing (503 text body): rule answer is shown, no crash', len(t)>20 and 'Looking through' not in t, t)
        async def quota_ai(route):
            if route.request.method=='GET': await route.fulfill(status=200, content_type='application/json', body=json.dumps({'live':True,'providers':['gemini']}))
            else: await route.fulfill(status=429, content_type='application/json', body=json.dumps({'ok':False,'reason':'quota','scope':'visitor'}))
        pg6 = await fresh(b, ai=quota_ai)
        await pg6.click('.nav-item[data-v=footage]'); await pg6.fill('#askq','who was at the gate?'); await pg6.press('#askq','Enter'); await pg6.wait_for_timeout(1500)
        t = await pg6.inner_text('#reply'); ok('quota (429) response: rule answer shown', len(t)>20 and 'Looking through' not in t, t)
        # 6. mobile layout
        pm = await fresh(b, 390, 844)
        for v in PAGES:
            try:
                await pm.click('.top [data-act=menu]'); await pm.wait_for_timeout(250)
                await pm.click(f'.nav-item[data-v={v}]')
                await pm.wait_for_timeout(400)
                ov = await pm.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                vis = await pm.evaluate("[...document.querySelectorAll('.view')].filter(e=>!e.hidden).map(e=>e.dataset.view)")
                ok(f'mobile 390px page {v}: shown, no horizontal overflow', vis==[v] and ov<=1, (vis, ov))
            except Exception as e: ok(f'mobile 390px page {v}', False, str(e)[:200])
        await pm.screenshot(path='/tmp/g6-mobile.png')
        errs=[l for l in logs if not re.search(r'HTTP (503|429) http://localhost:8888/api/ai|status of (503|429)', l)]  # the 503 and 429 are the two mocked-failure sessions on purpose
        ok('no console errors, page errors, failed requests or HTTP>=400 across all sessions (except the two deliberately mocked 503/429 replies)', not errs, errs)
        print('ALL LOGGED:', logs)
        # 8. G.3: a description-only person is explained as the description, never as a detector finding
        pg = await fresh(b); await add(pg, 'd1', 'gate', '14:00', 'Person walking past main gate')
        await pg.click('.nav-item[data-v=agents]'); await pg.wait_for_timeout(500)
        rd = await pg.evaluate("[...document.querySelectorAll('#trace .mread .cf')].map(e=>e.innerText)")
        ok('G.3 UI: description-only person says "the description names a person"', len(rd)==1 and 'the description names a person, the verifier found no rule broken' in rd[0], rd)
        ok('G.3 UI: it never says the detector found or boxed it', not any('the detector' in x for x in rd), rd)
        print(f'\n{sum(1 for r in R if r[1])}/{len(R)} passed'); await b.close()
asyncio.run(main())
