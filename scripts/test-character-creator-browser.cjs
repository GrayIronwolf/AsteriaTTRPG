/* Run with Playwright after the build. All data is the loopback-only fixture. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES ?
  path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright') : 'playwright');
require('./local-static-server.js');
const base = `http://127.0.0.1:${process.argv[2] || 8123}/?reactFixture=1`;
const output = process.env.FORGE_SCREENSHOT_DIR || '/tmp/asteria-creator';
fs.mkdirSync(output,{recursive:true});
const sizes = [[1440,1000],[1920,1080],[1366,768],[1024,768],[768,1024],[844,390],[390,844],[360,800]];
const records = [], errors = [];

async function inspect(page,stage){
  await page.locator('.forge-creation-shell').waitFor();
  await page.evaluate(async()=>{
    await Promise.all(document.getAnimations().filter(animation=>animation.effect?.getComputedTiming().endTime<1500)
      .map(animation=>animation.finished.catch(()=>{})));
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  });
  const data = await page.evaluate(()=>{
    const root=document.querySelector('.forge-creation-shell');
    const rect=node=>{
      const {top,left,width,height,right,bottom}=node.getBoundingClientRect();
      return {top,left,width,height,right,bottom};
    };
    const boxes=selector=>[...root.querySelectorAll(selector)].map(rect).filter(r=>r.width>0&&r.height>0);
    // Cards in different scrollports can have intersecting off-screen
    // coordinates. Check all siblings and the scrollports themselves separately.
    const catalogues=boxes('.forge-catalogue-grid');
    const groups=[...root.querySelectorAll('.forge-catalogue-grid')].map(el=>[...el.querySelectorAll('.forge-illustrated')].map(rect));
    const clipped=[...root.querySelectorAll('.forge-panel-scroll,button,summary,.phase3-card,.phase3-pick-card,.forge-choice-copy,.forge-inspection,.forge-emblem,.forge-slot,.forge-profile,table')]
      .filter(n=>n.clientWidth && (n.scrollWidth>n.clientWidth+2 ||
        (n.matches('.forge-illustrated,[data-forge-tier]') && n.scrollHeight>n.clientHeight+2)))
      .map(n=>[n.className,n.clientWidth,n.scrollWidth,n.innerText.slice(0,32)]);
    return {width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,
      panels:boxes('.forge-creation-panel'),cards:boxes('.forge-choice'),catalogues,groups,footer:boxes('.forge-creation-footer')[0],
      clipped,step:root.querySelector('[aria-current="step"]')?.innerText};
  });
  const tag=`${stage} ${data.width}x${data.height}`;
  assert.ok(!data.overflow,tag);
  assert.deepEqual(data.clipped,[],tag+' clipped content');
  assert.equal(data.panels.length,3);
  for(const group of data.groups){
    for(const card of group) assert.ok(card.height>=100 && card.width>=94,tag+' portrait too small '+JSON.stringify(card));
  }
  for(const list of [data.panels,data.cards,data.catalogues,...data.groups]){
    for(const [i,a] of list.entries()){
      assert.ok(a.left>=-1&&a.right<=data.width+1,tag);
      for(const b of list.slice(i+1))assert.ok(a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top,tag+' overlap');
    }
  }
  if(data.width>1100){
    assert.ok(data.panels[0].right<=data.panels[1].left && data.panels[1].right<=data.panels[2].left,tag);
    assert.ok(data.footer.bottom<=data.height+1,tag+' footer off screen '+data.footer.bottom);
  }
  records.push({...data,stage});
}

async function capture(page,label){
  const art=page.locator('.forge-art img, .forge-live-portrait img');
  // Wait for painted artwork even when a catalogue render replaces the buttons.
  await page.waitForFunction(()=>[...document.querySelectorAll('.forge-art img, .forge-live-portrait img')]
    .every(el=>el.getBoundingClientRect().top>=innerHeight || el.complete && el.naturalWidth>0));
  if(label.startsWith('families-'))assert.ok(await art.count()>0,'Expected illustrated families');
  if(label.startsWith('race-'))assert.equal(await art.count(),7,'Undien cards and the live portrait');
  await art.evaluateAll(images=>Promise.all(images.filter(img=>img.getBoundingClientRect().top<innerHeight).map(img=>img.decode())));
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  // Chromium may still composite the fallback on the first frame after decode.
  // Only export a stable frame, including the website header and sticky controls.
  const options={fullPage:page.viewportSize().width<=1100};
  let previous=await page.screenshot(options);
  for(let frame=0;frame<6;frame++){
    await page.waitForTimeout(250);
    const current=await page.screenshot(options);
    if(current.equals(previous)){
      fs.writeFileSync(path.join(output,`${label}.png`),current);
      return;
    }
    previous=current;
  }
  throw new Error('Screenshot did not settle for '+label);
}

async function open(browser,width,height){
  const touch=width<=1100;
  const page=await browser.newPage({viewport:{width,height},isMobile:touch,hasTouch:touch,reducedMotion:'reduce'});
  page.setDefaultTimeout(12000);
  page.on('pageerror',err=>{console.error(err.message);errors.push(err.message);});
  await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await page.goto(base,{waitUntil:'networkidle'});
  await page.waitForFunction(()=>window.AsteriaGameplay&&window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
  await page.evaluate(()=>window.AsteriaGameplay.openCharacterCreator());
  await page.locator('.forge-creation-shell').waitFor();
  return page;
}

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  let p;
  try{
    for(const [width,height] of sizes){
      p=await open(browser,width,height);
      const touch=width<=1100;
      const act=selector=>touch?p.locator(selector).tap():p.locator(selector).click();
      const label=`${width}x${height}`;
      const next=p.locator('[data-phase3-forge-next]');
      const preview=p.locator('[data-forge-panel=preview]');
      const nav=p.locator('[data-forge-panel=nav]');
      const current=()=>p.evaluate(()=>window.AsteriaGameplay.state().drafts.characterCreator);
      assert.equal(await p.locator('[data-phase3-step]').count(),11);
      assert.equal(await nav.evaluate(n=>n.open),!touch);
      assert.equal(await preview.evaluate(n=>n.open),!touch);
      assert.ok(await next.isDisabled());
      assert.ok(await p.locator('[data-phase3-step="10"]').isDisabled());
      await inspect(p,'families');
      await capture(p,'families-'+label);
      const family='[data-forge-race-family="Undien Races"]';
      const race='[data-phase3-race="flowborn-undien"]';
      if(touch) await act(family);
      else {
        await p.locator(family).focus();
        await p.keyboard.press('Enter');
      }
      assert.equal(await p.locator('[data-phase3-race]').count(),6);
      assert.ok(await next.isDisabled());
      if(touch) await act(race);
      else {
        await p.locator(race).focus();
        await p.keyboard.press('Space');
      }
      assert.ok(await next.isEnabled());
      assert.equal(await p.locator(race).getAttribute('aria-pressed'),'true');
      assert.match(await p.locator('.forge-selected-race').innerText(),/Common - Aquatic/);
      assert.match(await p.locator('[data-forge-live-preview]').textContent(),/Flowborn Undien/);
      assert.equal(await p.locator('.forge-live-stats>div').count(),9);
      await inspect(p,'race');
      await capture(p,'race-'+label);
      if(width===1440 || width===390){
        await act('[data-forge-view-details]');
        await p.locator('.forge-selected-race').waitFor();
        await capture(p,'race-details-'+label);
      }
      if(touch){
        await preview.locator('summary').tap();
        await act('[data-phase3-race="abyssborn-undien"]');
        assert.ok(await preview.evaluate(n=>n.open));
        assert.match(await preview.innerText(),/Abyssborn Undien/);
        if(width===390 || width===768){
          await preview.evaluate(el=>el.scrollIntoView({block:'center'}));
          await capture(p,'preview-'+label);
        }
        await preview.locator('summary').tap();
        await nav.locator('summary').tap();
        await act('[data-forge-save-draft]');
        assert.match(await p.locator('#forgeDraftStatus').textContent(),/saved on this device/);
        await nav.locator('summary').tap();
      }
      await act('.forge-choice [data-forge-race-info="flowborn-undien"]');
      const dialog=p.locator('dialog[open]');
      await dialog.waitFor();
      assert.match(await dialog.innerText(),/Flowborn Undien/);
      if(touch) await act('[data-phase3-close-detail]');
      else await p.keyboard.press('Escape');
      await dialog.waitFor({state:'detached'});
      assert.equal(await p.evaluate(()=>document.activeElement.dataset.forgeRaceInfo),'flowborn-undien');
      await act('[data-phase3-forge-prev]');
      await p.locator('[data-forge-find]').fill('Ice Elf');
      assert.equal(await p.locator('[data-forge-race-family]:visible').count(),1);
      await act('[data-forge-race-family="Elf Races"]');
      assert.equal((await current()).raceSlug,'');
      assert.ok(await next.isDisabled());
      await act('[data-phase3-race="ice-elf"]');
      assert.match(await p.locator('.forge-selected-race').innerText(),/Unavailable/);
      await act('[data-phase3-forge-next]');
      await p.locator('[data-phase3-class="fighter"]').waitFor();
      await inspect(p,'class');
      if(touch) assert.ok(!(await nav.evaluate(n=>n.open)));
      assert.ok(await next.isDisabled());
      assert.equal(await p.locator('[data-phase3-class]').count(),await p.evaluate(()=>window.AsteriaContent.entries('class').filter(e=>e.playable&&!e.gmOnly).length));
      const filter=p.locator('[data-forge-class-category]');
      await filter.selectOption({label:'Religious Classes'});
      const search=p.locator('[data-phase3-forge-search=class]');
      await search.fill('Cler');
      assert.equal(await p.locator('[data-phase3-class]').count(),1);
      await search.fill('');
      await filter.selectOption('');
      await act('[data-phase3-class="cleric"]');
      await p.waitForFunction(()=>window.AsteriaContent.domainsReady(['religion','talent']));
      assert.equal(await p.locator('[role=tab]').filter({hasText:/^T[1-5]$/}).count(),5);
      await inspect(p,'selected class');
      assert.equal(await p.locator('[data-forge-tier].asteria-menu-button').count(),0);
      await capture(p,'classes-'+label);
      const tier=n=>p.locator('[data-forge-tier="'+n+'"]');
      if(!touch){
        await tier(1).focus();
        await p.keyboard.press('ArrowLeft');
        assert.equal(await tier(5).getAttribute('aria-selected'),'true');
        await p.keyboard.press('Home');
        assert.equal(await tier(1).getAttribute('aria-selected'),'true');
        assert.ok(await tier(1).evaluate(el=>el===document.activeElement && getComputedStyle(el).outlineStyle!=='none'));
      }
      for(const n of [2,3,4,5,1]){
        await act('[data-forge-tier="'+n+'"]');
        assert.equal(await tier(n).getAttribute('aria-selected'),'true');
      }
      await p.locator('.forge-talents [data-forge-codex]').first().click();
      await p.locator('dialog[open]').waitFor();
      assert.equal(await p.locator('dialog button').count(),1);
      await p.keyboard.press('Escape');
      await act('.forge-profile [data-forge-codex]');
      await p.locator('dialog[open]').waitFor();
      await act('[data-phase3-close-detail]');
      await act('[data-phase3-class-mode=multi]');
      await act('[data-phase3-class=cleric]');
      assert.ok(await next.isDisabled());
      await act('[data-phase3-class=paladin]');
      assert.equal((await current()).extraClassSlugs[0],'paladin');
      await act('[data-forge-inspect-class=cleric]');
      await inspect(p,'dual classes');
      await capture(p,'multiclass-'+label);
      await act('[data-phase3-forge-next]');
      assert.ok(await next.isDisabled());
      assert.ok(await p.locator('[data-phase3-step="2"]').isDisabled());
      await inspect(p,'pantheons');
      await capture(p,'pantheons-'+label);
      const pantheon='[data-forge-pantheon="Pantheon of Elements"]';
      await act(pantheon);
      await act('[data-forge-pantheon-back]');
      assert.equal(await p.locator('[data-phase3-class-patron-card]').count(),0);
      await act(pantheon);
      const god='[data-phase3-class-patron-card=abyrath]';
      await p.locator('[data-phase3-patron-search]').fill('abyrath');
      assert.equal(await p.locator('[data-phase3-class-patron-card]').count(),1);
      await p.locator('[data-phase3-patron-search]').fill('');
      await act(god);
      assert.ok(await next.isDisabled());
      assert.deepEqual((await current()).classPatrons,{});
      if(width===390 || width===1440){
        await p.reload({waitUntil:'networkidle'});
        await p.waitForFunction(()=>window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
        await p.evaluate(()=>window.AsteriaGameplay.openCharacterCreator());
        await p.locator('.forge-divinity').waitFor();
        assert.equal(await p.locator(god).getAttribute('aria-pressed'),'true');
      }
      await inspect(p,'patron');
      await act('.forge-divinity [data-forge-codex]');
      await p.locator('dialog[open]').waitFor();
      await act('[data-phase3-close-detail]');
      await p.locator('.forge-divinity').evaluate(el=>el.scrollIntoView({block:'center'}));
      await capture(p,'patron-'+label);
      await act('[data-forge-confirm]');
      assert.ok(await next.isDisabled());
      await act(pantheon);
      await act(god);
      await act('[data-forge-confirm]');
      assert.deepEqual((await current()).classPatrons,{cleric:'abyrath',paladin:'abyrath'});
      assert.ok(await next.isEnabled());
      assert.equal((await p.locator('[data-forge-live-preview]').textContent()).match(/Abyrath/g).length,2);
      await act('[data-phase3-forge-next]');
      await p.locator('[data-phase3-detail=name]').waitFor();
      await act('[data-phase3-forge-prev]');
      if(width===1440 || width===390){
        await p.setViewportSize({width:width===390?844:768,height:width===390?390:1024});
        await inspect(p,'patron after resize');
        await p.setViewportSize({width,height});
        assert.equal((await current()).classPatrons.cleric,'abyrath');
      }
      await act('[data-forge-tab="Class"]');
      await act('[data-phase3-class-mode=single]');
      assert.deepEqual((await current()).classPatrons,{cleric:'abyrath'});
      await act('[data-phase3-class="fighter"]');
      assert.deepEqual((await current()).classPatrons,{});
      assert.equal(await p.locator('[data-forge-tab="Patron"]').count(),0);
      await act('[data-phase3-forge-next]');
      await p.locator('[data-phase3-detail=name]').waitFor();
      if(width===1440||width===360){

        await p.locator('[data-phase3-detail=name]').fill('Mira');
        assert.match(await p.locator('.forge-live-name').textContent(),/Mira/);
        await inspect(p,'identity');
        if(touch) await nav.locator('summary').tap();
        await act('[data-forge-save-draft]');
        await act('[data-forge-my-characters]');
        await p.locator('.character-forge-hub').waitFor();
        assert.equal(await p.locator('[data-forge-character-id=mira]').count(),0);
        await p.reload({waitUntil:'networkidle'});
        await p.waitForFunction(()=>window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
        await p.evaluate(()=>window.AsteriaGameplay.openCharacterCreator());
        assert.equal(await p.locator('[data-phase3-detail=name]').inputValue(),'Mira');
        await act('[data-phase3-forge-next]');
        await act('[data-forge-social=skilled]');
        await act('[data-phase3-origin=scholar]');
        await p.locator('[data-phase3-origin-field=backstory]').fill('North coast');
        await inspect(p,'origin');
        await act('[data-phase3-forge-next]');
        await p.locator('[data-phase3-characteristic=constitution]').waitFor();
        for(const field of await p.locator('[data-phase3-characteristic]').all())await field.fill('10');
        await p.locator('[data-phase3-characteristic=constitution]').fill('18');
        assert.match(await p.locator('[data-forge-live-preview] .forge-resource-hp').textContent(),/190 \/ 190/);
        await inspect(p,'stats');
        await act('[data-phase3-forge-next]');
        await p.locator('[data-phase3-magic]').first().waitFor();
        await inspect(p,'magic');
        const {bindTestAffinity}=await import('./forge-affinity-fixture.mjs');
        await bindTestAffinity(p);
        await p.locator('[data-phase3-magic]').first().press('Enter');
        await act('[data-phase3-forge-next]');
        await p.locator('[data-phase3-skill]').first().waitFor();
        await inspect(p,'skills');
        for(let i=0;i<6;i++){
          const card=p.locator('[data-phase3-skill][aria-pressed=false]').first();
          if(!await card.count())await act('[aria-label="Next skills"]');
          await card.press('Space');
          await p.locator('.skill-summary li[data-filled=true]').nth(i).waitFor();
        }
        await act('[data-phase3-forge-next]');
        await p.locator('.forge-affinity-handoff').waitFor();
        assert.equal(await p.locator('.forge-affinity-handoff [data-source=selected]').count(),6);
        assert.ok(await next.isDisabled());
        for(const kind of ['skills','magic']){
          await act('#af-tab-'+kind);
          for(const card of await p.locator('.af-card').all()){
            if(await card.getAttribute('data-locked')==='true')continue;
            for(const field of await card.locator('[data-phase3-affinity-value]').all())await field.fill('53');
            await card.locator('[data-phase3-affinity-lock]').click();
            await card.locator('[data-phase3-affinity-lock]').waitFor({state:'detached'});
          }
          await inspect(p,'affinity-'+kind);
        }
        assert.ok(await next.isEnabled());
        await act('[data-phase3-forge-next]');
        await p.locator('[data-forge-scroll=stage] .forge-language-stage').waitFor();
        assert.equal(await p.locator('[data-forge-belief]').count(),6);
        assert.equal(await p.locator('[data-forge-language=""]').getAttribute('aria-pressed'),'true');
        assert.ok(await next.isEnabled());
        await inspect(p,'languages');
        await act('[data-phase3-forge-next]');
        // The catalogue is lazy-loaded on entry. Wait for the actual grants before checking for a fixed size.
        await p.locator('.eq-universal').waitFor();
        const meals=p.locator('[data-forge-gear-field=ration]');
        if(await meals.count()){
          assert.ok(await next.isDisabled());
          await meals.selectOption({label:'Medium'});
          assert.match(await p.locator('.eq-universal').textContent(),/Medium Food Ration ×3/);
        }
        await act('[data-forge-gear="pack|"]');
        assert.ok(await next.isEnabled());
        assert.equal(await p.locator('[data-forge-gear="pack|"][aria-pressed=true]').count(),1);
        await inspect(p,'equipment');
        await act('[data-phase3-forge-next]');
        const save=p.locator('[data-phase3-save-character]');
        await save.waitFor();
        assert.equal(await save.count(),1);
        assert.ok(await save.isEnabled());
        await inspect(p,'review');
        const forgedId=await p.evaluate(()=>window.AsteriaGameplay.state().drafts.characterCreator.originCreationId);
        assert.ok(forgedId);
        const forgedCard=p.locator(`[data-forge-character-id="${forgedId}"]`);
        await save.click();
        const confirmation=p.locator('dialog.rf-dialog[open]');
        await confirmation.waitFor();
        await p.keyboard.press('Escape');
        assert.equal(await forgedCard.count(),0);
        await save.click();
        await act('[data-decision=confirm]');
        await p.locator('[data-decision=dashboard]').waitFor();
        assert.match(await confirmation.textContent(),/Character forged/);
        assert.equal(await confirmation.locator('button').count(),3);
        await p.screenshot({path:path.join(output,'confirmed-'+label+'.png')});
        await act('[data-decision=gallery]');
        await forgedCard.waitFor();
        assert.equal(await forgedCard.count(),1);
        assert.equal(await p.locator('.rf-unfinished').count(),0);
        const stored=()=>p.evaluate(id=>JSON.parse(JSON.stringify(window.chars[id])),forgedId);
        const first=await stored();
        assert.deepEqual(first.talents,{});assert.deepEqual(first.spells,[]);assert.equal(first.level,0);assert.equal(first.backstory.backstory,'North coast');
        assert.deepEqual(first.coins,{silver:30});
        assert.equal(first.startingEquipment.spent,0);
        assert.equal(first.startingEquipment.pack,null);
        assert.ok(first.inventory.some(i=>i.catalogId==='waterskin' && i.qty===1));
        assert.ok(first.inventory.some(i=>i.catalogId.endsWith('food-ration') && i.qty===3));
        assert.deepEqual(first.languages,first.startingLanguages.racial);
        assert.equal(first.startingLanguages.additional,'');
        assert.equal(first.originTitle,'Scholar');
        await p.evaluate(id=>{window.chars[id].level=17;window.chars[id].coins={silver:33};},forgedId);
        await act(`[data-forge-character-id="${forgedId}"] summary`);
        await act(`[data-forge-edit-character="${forgedId}"]`);
        assert.match(await p.locator('.forge-live-summary').textContent(),/Level17/);
        if(touch) await nav.locator('summary').tap();
        await act('[data-phase3-step="1"]');
        await p.locator('.forge-rule-note').waitFor();
        assert.equal(await p.locator('[data-phase3-class],[data-phase3-class-mode],[data-forge-change]').count(),0);
        await act('[data-phase3-step="10"]');
        await act('[data-forge-review-edit="2"]');
        await p.locator('[data-phase3-detail=name]').fill('Mira Vale');
        await act('footer [data-forge-tab=Review]');
        assert.equal(await save.textContent(),'Save Character');
        await save.click();
        await forgedCard.waitFor();
        const edited=await stored();
        assert.equal(edited.name,'Mira Vale');
        assert.equal(edited.level,17);
        assert.equal(edited.coins.silver,33);
        for(const key of ['inventory','equipment','skillProgress','affinityRolls','characteristics'])assert.deepEqual(edited[key],first[key],key);
      }
      console.log('PASS',label);
      await p.close();
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(output,'measurements.json'),JSON.stringify(records,null,2));
  }catch(error){
    if(p && !p.isClosed()){
      await p.screenshot({path:path.join(output,'failure.png'),fullPage:true});
      console.error(await p.locator('.forge-creation-shell').innerText({timeout:500}).then(t=>t.slice(0,750)).catch(()=>''));
    }
    throw error;
  }finally{
    await browser.close();
  }
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
