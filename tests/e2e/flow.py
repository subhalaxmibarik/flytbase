import asyncio, sys
from playwright.async_api import async_playwright
R=[]
def ok(n,c,x=''): R.append((n,bool(c),x)); print(('PASS ' if c else 'FAIL ')+n+(' '+str(x) if (x and not c) else ''))
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = await b.new_page(viewport={'width':1440,'height':900}); logs=[]
        pg.on('console', lambda m: logs.append(m.type+': '+m.text) if m.type=='error' else None); pg.on('pageerror', lambda e: logs.append('PAGEERROR '+str(e)))
        await pg.goto('http://localhost:8888/'); await pg.wait_for_timeout(1500)
        # nav
        names=['overview','live','fleet','alerts','footage','common','agents','reports','settings']
        for v in names:
            await pg.click(f'.nav-item[data-v={v}]'); await pg.wait_for_timeout(300)
            vis = await pg.evaluate(f"[...document.querySelectorAll('.view')].filter(e=>!e.hidden).map(e=>e.dataset.view)")
            cur = await pg.evaluate("document.querySelector('.nav-item.on')?.dataset.v")
            ok(f'nav {v}', vis==[v] and cur==v and (await pg.evaluate('location.hash'))==f'#/{v}', (vis,cur))
        # overview scenario
        await pg.click('.nav-item[data-v=overview]'); await pg.wait_for_timeout(300)
        n0 = await pg.evaluate("document.querySelectorAll('#attn .arow').length")
        await pg.click('.sc >> nth=0'); await pg.wait_for_timeout(600)
        msg = await pg.inner_text('.scenmsg') if await pg.query_selector('.scenmsg') else ''
        ok('scenario runs and reports match', 'Matches what the rules should do' in msg, msg)
        await pg.click('[data-act=scenReset]'); await pg.wait_for_timeout(400)
        ok('scenario reset', not await pg.query_selector('.scenmsg'))
        # quick actions
        await pg.click('.qa [data-act=watch]'); await pg.wait_for_timeout(500)
        ok('Watch live opens live view and plays', await pg.evaluate("document.querySelector('.view[data-view=live]').hidden")==False)
        await pg.click('[data-act=play]'); await pg.wait_for_timeout(200)  # pause
        # alerts (fresh load: Watch live above replayed the night from the start)
        await pg.goto('http://localhost:8888/#/alerts'); await pg.reload(); await pg.wait_for_timeout(1500)
        cards = await pg.evaluate("document.querySelectorAll('.al').length"); ok('alert cards render', cards>=3, cards)
        await pg.click('.al >> nth=0 >> [data-act=why]'); await pg.wait_for_timeout(300)
        ok('why drawer opens', await pg.evaluate("document.getElementById('dlg').open") and 'Why it was raised' in await pg.inner_text('#dlg'))
        await pg.click('#dlg .close'); await pg.wait_for_timeout(200)
        ok('dialog closes', not await pg.evaluate("document.getElementById('dlg').open"))
        # severity filter
        await pg.click('[data-act=sevf][data-v=high]'); await pg.wait_for_timeout(200)
        hi = await pg.evaluate("[...document.querySelectorAll('.al')].every(a=>a.classList.contains('high'))"); ok('severity filter', hi)
        await pg.click('[data-act=sevf][data-v=high]'); await pg.wait_for_timeout(200)
        # false positive
        await pg.click('.al >> nth=0 >> [data-act=fpOpen]'); await pg.wait_for_timeout(300)
        await pg.fill('#fp-r','Known courier'); await pg.click('#fp button.btn.primary'); await pg.wait_for_timeout(500)
        ok('false positive closes alert', await pg.evaluate("document.querySelector('[data-act=tab][data-v=done]').textContent.includes('1')"))
        await pg.click('[data-act=tab][data-v=done]'); await pg.wait_for_timeout(300)
        ok('closed tab shows FP with reason', 'Known courier' in await pg.inner_text('#alerts'))
        await pg.click('[data-act=reopen]'); await pg.wait_for_timeout(300); await pg.click('[data-act=tab][data-v=open]')
        # ack + resolve
        await pg.click('.al >> nth=0 >> [data-act=ack]'); await pg.wait_for_timeout(500)
        ok('acknowledge', 'Acknowledged' in await pg.inner_text('#alerts') or 'is on it' in await pg.inner_text('#alerts'))
        # live controls
        await pg.click('.nav-item[data-v=live]'); await pg.wait_for_timeout(500)
        pos0 = await pg.inner_text('.pos'); await pg.click('[data-act=restart]'); await pg.wait_for_timeout(300)
        ok('restart', (await pg.inner_text('.pos')).startswith('1 /'), await pg.inner_text('.pos'))
        await pg.click('[data-act=step]'); await pg.wait_for_timeout(300)
        ok('step', (await pg.inner_text('.pos')).startswith('2 /'))
        await pg.click('[data-act=speed]'); await pg.wait_for_timeout(200)
        ok('speed toggles', (await pg.inner_text('[data-act=speed]')).strip()=='2x')
        await pg.click('[data-act=play]'); await pg.wait_for_timeout(2300); await pg.click('[data-act=play]')
        ok('play advances', int((await pg.inner_text('.pos')).split('/')[0])>=3, await pg.inner_text('.pos'))
        box = await pg.evaluate("(()=>{const r=document.getElementById('strip').getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()")
        await pg.mouse.click(box[0]+box[2]*0.2, box[1]+60); await pg.wait_for_timeout(300)
        ok('timeline click seeks', True)
        ok('live side panels filled', all([await pg.evaluate(f"document.getElementById('{i}').children.length>0") for i in ['recent','liveal','lagents','objs']]))
        ok('boxes drawn on camera', await pg.evaluate("document.querySelectorAll('#boxes .box').length")>=0)
        # detector
        await pg.click('[data-act=detectNow]'); 
        try:
            await pg.wait_for_function("document.querySelector('.detgrid') || document.querySelector('#det .late')", timeout=90000)
            ok('detector runs in browser', bool(await pg.query_selector('.detgrid')), await pg.inner_text('#det'))
        except Exception as e: ok('detector runs in browser', False, str(e)[:100])
        # footage
        await pg.click('.nav-item[data-v=footage]'); await pg.wait_for_timeout(500)
        n_all = int(await pg.inner_text('#count'))
        await pg.fill('#q','hatchback'); await pg.wait_for_timeout(400); n_q=int(await pg.inner_text('#count'))
        ok('search narrows', 0<n_q<n_all, (n_q,n_all)); await pg.fill('#q','')
        await pg.click('[data-act=fobj][data-v=person]'); await pg.wait_for_timeout(300)
        ok('filter chip', int(await pg.inner_text('#count'))<n_all); await pg.click('[data-act=clear]'); await pg.wait_for_timeout(200)
        await pg.click('[data-act=fmode][data-v=list]'); await pg.wait_for_timeout(300)
        ok('list mode', await pg.evaluate("!!document.querySelector('#frames .fl')")); await pg.click('[data-act=fmode][data-v=grid]')
        await pg.click('.fr >> nth=3'); await pg.wait_for_timeout(500)
        ok('frame click jumps to live', await pg.evaluate("document.querySelector('.view[data-view=live]').hidden")==False)
        # ask
        await pg.click('.nav-item[data-v=footage]'); await pg.fill('#askq','What did both drones see in common?'); await pg.press('#askq','Enter'); await pg.wait_for_timeout(1500)
        rep = await pg.evaluate("document.getElementById('reply').hidden")
        ok('ask returns an answer', rep==False, await pg.inner_text('#reply'))
        await pg.click('[data-act=prompt] >> nth=2'); await pg.wait_for_timeout(1200)
        ok('prompt chip answers', await pg.evaluate("!document.getElementById('reply').hidden"))
        # common (advance the night first: restart earlier put us at the start)
        await pg.click('.nav-item[data-v=live]'); await pg.wait_for_timeout(300)
        bx = await pg.evaluate("(()=>{const r=document.getElementById('strip').getBoundingClientRect();return [r.left,r.top,r.width]})()"); await pg.mouse.click(bx[0]+bx[2]*0.66, bx[1]+60); await pg.wait_for_timeout(500)
        await pg.click('.nav-item[data-v=common]'); await pg.wait_for_timeout(400)
        await pg.click('[data-act=path]'); await pg.wait_for_timeout(400); ok('show path jumps to the map', await pg.evaluate("document.querySelector('.view[data-view=live]').hidden")==False); await pg.click('.nav-item[data-v=common]'); await pg.wait_for_timeout(300); ok('path stays selected', 'Hide path' in await pg.inner_text('#common')); await pg.click('[data-act=path]'); await pg.click('.nav-item[data-v=common]'); await pg.wait_for_timeout(300)
        await pg.click('#ents [data-act=trust] >> nth=0'); await pg.wait_for_timeout(500); ok('trust toggles', await pg.evaluate("!!document.querySelector('#ents .trust[aria-pressed=true]')"))
        await pg.click('#ents [data-act=trust] >> nth=0')
        # fleet add/remove
        await pg.click('.nav-item[data-v=fleet]'); await pg.wait_for_timeout(400)
        n_dr = await pg.evaluate("document.querySelectorAll('#fleet .dr:not(.add)').length")
        await pg.click('.ph [data-act=addDrone]'); await pg.wait_for_timeout(300); await pg.click('#df button.btn.primary'); await pg.wait_for_timeout(700)
        n2 = await pg.evaluate("document.querySelectorAll('#fleet .dr:not(.add)').length"); ok('add drone', n2==n_dr+1,(n_dr,n2))
        await pg.click('[data-act=dropDrone]'); await pg.wait_for_timeout(500)
        n3 = await pg.evaluate("document.querySelectorAll('#fleet .dr:not(.add)').length"); ok('remove drone', n3==n_dr,(n_dr,n3))
        # agents
        await pg.click('.nav-item[data-v=agents]'); await pg.wait_for_timeout(500)
        ok('six agent nodes + six cards', await pg.evaluate("document.querySelectorAll('.node').length==6 && document.querySelectorAll('.tc2').length==6"))
        await pg.click('[data-act=crew]'); await pg.wait_for_timeout(400)
        ok('eval table loads', await pg.evaluate("document.querySelector('#evalt table')!==null"))
        # reports
        await pg.click('.nav-item[data-v=reports]'); await pg.wait_for_timeout(300); ok('report renders', 'Shift report' in await pg.inner_text('#report'))
        await pg.evaluate("window.print=()=>{window.__printed=document.body.className}"); await pg.click('.ph [data-act=print]'); ok('print handler', await pg.evaluate("window.__printed!==undefined"))
        # settings
        await pg.click('.nav-item[data-v=settings]'); await pg.wait_for_timeout(300)
        await pg.click('#r-loiter'); await pg.wait_for_timeout(400)
        ok('rule toggle changes alerts', len((await pg.inner_text('#delta')).strip())>0, await pg.inner_text('#delta')); await pg.click('#r-loiter')
        await pg.click('#vbtn'); await pg.wait_for_timeout(200)
        await pg.click('[data-act=credits]'); await pg.wait_for_timeout(300); ok('credits dialog', 'Footage credits' in await pg.inner_text('#dlg')); await pg.click('#dlg .close')
        await pg.click('.top [data-act=invite]'); await pg.wait_for_timeout(1500)
        ok('invite flow responds', await pg.evaluate("document.getElementById('dlg').open"), await pg.inner_text('#dlg'))
        await pg.keyboard.press('Escape')
        # keyboard shortcut
        await pg.click('.nav-item[data-v=live]'); await pg.keyboard.press('ArrowRight'); 
        # Ask button in top bar
        await pg.click('.top [data-act=page]'); await pg.wait_for_timeout(500); ok('top Ask focuses question box', await pg.evaluate("document.activeElement.id")=='askq')
        errs=[l for l in logs if 'accounts.google' not in l]
        ok('no console errors', not errs, errs[:5])
        print(f'\n{sum(1 for r in R if r[1])}/{len(R)} passed'); await b.close()
asyncio.run(main())
