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
    const clipped=[...root.querySelectorAll('.forge-panel-scroll,button,summary,.phase3-card,.phase3-pick-card,.forge-choice-copy,table')]
      .filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+2)
      .map(n=>[n.className,n.clientWidth,n.scrollWidth,n.innerText.slice(0,32)]);
    return {width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,
      panels:boxes('.forge-creation-panel'),cards:boxes('.forge-choice'),footer:boxes('.forge-creation-footer')[0],
      clipped,step:root.querySelector('[aria-current="step"]')?.innerText};
  });
  const tag=`${stage} ${data.width}x${data.height}`;
  assert.ok(!data.overflow,tag);
  assert.deepEqual(data.clipped,[],tag+' clipped content');
  assert.equal(data.panels.length,3);
  for(const list of [data.panels,data.cards]){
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
      assert.equal(await p.locator('[data-phase3-step]').count(),10);
      assert.equal(await nav.evaluate(n=>n.open),!touch);
      assert.equal(await preview.evaluate(n=>n.open),!touch);
      assert.ok(await next.isDisabled());
      assert.ok(await p.locator('[data-phase3-step="9"]').isDisabled());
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
      if(width===1440||width===360){
        await act('[data-phase3-class="cleric"]');
        await act('[data-phase3-forge-next]');
        await p.locator('[data-phase3-class-patron-card]').first().waitFor();
        await inspect(p,'patron');
        await p.locator('[data-phase3-class-patron-card]').first().click();
        await act('[data-forge-tab="Class"]');
        await act('[data-phase3-class="fighter"]');
        assert.equal(await p.locator('[data-forge-tab="Patron"]').count(),0);
        await act('[data-phase3-forge-next]');
        await p.locator('[data-phase3-magic]').first().waitFor();
        await inspect(p,'magic');
        await p.locator('[data-phase3-magic]').first().press('Enter');
        await act('[data-phase3-forge-next]');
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
        await act('[data-phase3-origin=scholar]');
        await p.locator('[data-phase3-origin-field=backstory]').fill('North coast');
        await inspect(p,'origin');
        await act('[data-phase3-forge-next]');
        await p.locator('[data-phase3-characteristic=constitution]').fill('18');
        assert.match(await p.locator('.forge-resource-hp').textContent(),/190 \/ 190/);
        await inspect(p,'stats');
        await act('[data-phase3-forge-next]');
        await p.locator('[data-phase3-skill]').first().waitFor();
        await inspect(p,'skills');
        for(let i=0;i<4;i++)await p.locator('[data-phase3-skill]').nth(i).click();
        await act('[data-phase3-forge-next]');
        await p.locator('[data-phase3-affinity-value]').fill('53');
        await act('[data-phase3-affinity-lock]');
        await inspect(p,'affinity');
        await act('[data-phase3-forge-next]');
        await p.locator('[data-forge-scroll=stage] .forge-facts').waitFor();
        await inspect(p,'languages');
        await act('[data-phase3-forge-next]');
        await act('[data-phase3-pack=explorer-pack]');
        await inspect(p,'equipment');
        await act('[data-phase3-forge-next]');
        const save=p.locator('[data-phase3-save-character]');
        await save.waitFor();
        assert.equal(await save.count(),1);
        assert.ok(await save.isEnabled());
        await inspect(p,'review');
        await save.click();
        await p.locator('[data-forge-character-id=mira]').waitFor();
        const stored=()=>p.evaluate(()=>JSON.parse(JSON.stringify(window.chars.mira)));
        const first=await stored();
        assert.equal(first.level,0);assert.equal(first.backstory.backstory,'North coast');
        await p.evaluate(()=>{window.chars.mira.level=17;window.chars.mira.coins={silver:33};});
        await act('[data-forge-character-id=mira] summary');
        await act('[data-forge-edit-character=mira]');
        assert.match(await p.locator('.forge-live-summary').textContent(),/Level17/);
        if(touch) await nav.locator('summary').tap();
        await act('[data-phase3-step="9"]');
        await p.locator('[data-phase3-detail=name]').fill('Mira Vale');
        assert.equal(await save.textContent(),'Save Character');
        await save.click();
        await p.locator('[data-forge-character-id=mira]').waitFor();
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
