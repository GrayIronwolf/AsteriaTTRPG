/* Run against the built site in a loopback-only account fixture. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?
  path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright');
require('./local-static-server.js');
const site='http://127.0.0.1:'+(process.argv[2]||8674);
const dest=process.env.FORGE_SCREENSHOT_DIR || '/tmp/asteria-skills';
const sizes=[[390,844],[360,800],[390,844,true],[1920,1080,true],[1920,1080],[1440,1000],[1366,768],[1024,768],[768,1024],[844,390]];
const errors=[],reports=[];
fs.mkdirSync(dest,{recursive:true});

// Build the first six stages with the same draft and roll code as the Forge.
async function fixture(){
  const {runtime,fillCharacteristics}=await import('./character-forge-runtime.mjs');
  const {api,click,storage}=runtime();
  click({forgeRaceFamily:'Undien Races'});
  click({phase3Race:'flowborn-undien'});
  api.navigateForge('Class');
  click({phase3Class:'fighter'});
  const d=api.draft();
  Object.assign(d.details,{name:'Aeloria',nickname:'The Tidewalker'});
  Object.assign(d,{socialClass:'common',originSlug:'guard',magicTypes:['Fire Magic']});
  fillCharacteristics(d,16);
  api.navigateForge('Skills');
  assert.equal(api.stage(),'Skills');
  const key=[...storage.keys()].find(k=>k.includes('.draft.'));
  return {key:key.replace('owner','player-demo'),value:JSON.stringify({...d,ownerUid:'player-demo'})};
}
async function snap(p,label){
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('[data-forge-live-preview] img')].map(n=>n.decode()));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  await p.waitForTimeout(280);
  await p.screenshot({path:path.join(dest,label+'.png')});
}
async function run(p,width,height,seed,grants=false){
  const touch=width<=1100;
  const label=(grants?'Racial-fixture-':'')+width+'x'+height;
  const loc=selector=>p.locator(selector);
  const act=selector=>touch?loc(selector).tap():loc(selector).click();
  const current=()=>p.evaluate(()=>window.AsteriaGameplay.state().drafts.characterCreator);
  const next=loc('[data-phase3-forge-next]');
  const open=async()=>{
    await p.waitForFunction(()=>window.AsteriaGameplay && window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
    await p.evaluate(()=>window.AsteriaGameplay.openCharacterCreator());
    await loc('.forge-creation-shell').waitFor();
  };
  p.setDefaultTimeout(35000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());

  await p.addInitScript(({key,value})=>{if(!localStorage.getItem(key))localStorage.setItem(key,value);},seed);
  if(grants)await p.route('**/data/compendium-parts/race-*.json*',async route=>{
    assert.equal(new URL(route.request().url()).origin,site);
    const response=await route.fetch();
    const body=await response.json();
    const race=body.entries.find(entry=>entry.slug==='flowborn-undien');
    if(race)race.metadata.automaticRacialSkills=['Swimming','Acrobatics'];
    await route.fulfill({response,json:body});
  });
  await p.goto(site+'/?reactFixture=1',{waitUntil:'networkidle'});
  await open();
  await loc('[data-phase3-skill]').first().waitFor();
  const history=(await current()).characteristicRolls;
  const picker=loc('.forge-skill-picker');
  const skillCards=picker.locator('.forge-skill-grid .asteria-mastery-card');
  const selected=picker.locator('.skill-summary li[data-filled=true]');
  const search=picker.locator('input[type=search]');
  const first=skillCards.first();
  const counted=async n=>{
    await p.waitForFunction(n=>document.querySelectorAll('.skill-summary li[data-filled=true]').length===n,n);
    assert.equal(await selected.count(),n);
    assert.equal(await next.isEnabled(),n===6);
    assert.match(await loc('[data-forge-live-preview]').textContent(),new RegExp(n+'/6'));
  };
  await counted(0);
  if(grants){
    assert.equal(await picker.locator('[data-racial=true]').count(),2);
    assert.equal(await picker.locator('[data-racial=true] [aria-pressed]').count(),0);
    await picker.locator('[data-racial=true] [data-phase3-skill]').first().press('Enter');
    await loc('[data-forge-preview]').waitFor();
    await p.keyboard.press('Escape');
    await counted(0);
    await search.fill('Swimming');
    assert.equal(await picker.locator('.forge-skill-grid [aria-label^="Select Swimming,"]').count(),0);
  }else await picker.getByText(/does not specify automatic skills/).waitFor();
  assert.equal(await picker.locator('.skill-summary li').count(),6);
  assert.ok(await loc('[data-phase3-step="7"]').isDisabled());
  await search.fill('Archery');
  await first.waitFor();
  if(touch)await picker.locator('.forge-skill-grid [data-skill-info]').first().tap();
  else await first.dblclick();
  const dialog=loc('[role="dialog"]:has([data-forge-preview])');
  await dialog.waitFor();
  assert.equal(await dialog.locator('[role=tab]').count(),8);
  if(touch)await dialog.getByRole('tab',{name:'Grandmaster'}).tap();
  else await dialog.getByRole('tab',{name:'Novice'}).press('End');
  assert.match(await dialog.textContent(),/Grandmaster · \+5/);
  assert.ok(await dialog.locator('.forge-skill-details details').count()>0);
  assert.equal(await dialog.locator('.asteria-mastery-actions').count(),0);
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await snap(p,'Skill-Information-'+label);
  if(touch)await dialog.getByLabel('Close dialog').tap();
  else await p.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await counted(0);
  if(touch)await first.tap();
  else {
    await search.focus();
    await p.keyboard.press('Tab');
    await p.keyboard.press('Tab');
    assert.ok(await first.evaluate(el=>el.matches(':focus-visible')));
    await first.press('Space');
  }
  await counted(1);
  if(!touch){
    await first.click();
    await counted(0);
    await first.click();
    await counted(1);
  }
  assert.equal(await first.getAttribute('aria-pressed'),'true');
  assert.equal(await first.locator('.asteria-mastery-modifier').innerText(),'-2');
  assert.equal(await first.evaluate(el=>el.style.getPropertyValue('--skill-rank-color')),'#92999E');
  await picker.locator('select').selectOption('Combat Skills / Weapon Skills');
  await search.fill('no-match-sentinel');
  await picker.getByText('No skills match these filters.').waitFor();
  await counted(1);
  await p.getByRole('button',{name:'Remove Archery',exact:true}).click();
  await counted(0);
  await picker.getByRole('button',{name:'Clear',exact:true}).click();
  for(const [i,name] of ['Archery','Shield Use','Ambush & Skirmishing','Stealth'].entries()){
    await search.fill(name);
    assert.equal(await first.locator('.asteria-mastery-name').innerText(),name);
    await first.press('Space');
    await counted(i+1);
  }
  await search.fill('');
  await picker.locator('select').selectOption('Combat Skills');
  await first.waitFor();
  await p.evaluate(()=>{
    document.querySelector('[data-forge-scroll=stage]').scrollTop=0;
    document.querySelector('.forge-stage-heading').scrollIntoView({block:'start'});
  });
  await search.evaluate(node=>node.blur());
  await snap(p,'Skills-'+label);
  if(width<=390 || height<=480){
    await picker.locator('.forge-skill-grid').evaluate(grid=>grid.scrollIntoView({block:'center',behavior:'instant'}));
    await snap(p,'Grid-'+label);
  }
  const geometrySkills=await picker.evaluate(root=>{
    const rect=node=>{const {top,bottom,left,right,width,height}=node.getBoundingClientRect();return {top,bottom,left,right,width,height};};
    const get=sel=>[...root.querySelectorAll(sel)].filter(n=>n.getBoundingClientRect().width);
    const clipped=get('.asteria-mastery-name,.asteria-mastery-modifier,.skill-tool,.skill-count,.skill-summary li')
      .filter(node=>node.scrollWidth>node.clientWidth+1 || node.scrollHeight>node.clientHeight+1).map(n=>n.innerText);
    return {cards:get('.asteria-mastery-card').map(rect),controls:get('button,input,select,.asteria-mastery-card').map(rect),
      parts:get('.asteria-mastery-card').map(node=>['.asteria-mastery-name','.asteria-skill-emblem','.asteria-mastery-footer'].map(s=>rect(node.querySelector(s)))),
      widths:[document.documentElement.scrollWidth,innerWidth,root.scrollWidth,root.clientWidth],
      overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,clipped};
  });
  assert.equal(geometrySkills.overflow,false,label+' overflow '+geometrySkills.widths);
  assert.deepEqual(geometrySkills.clipped,[],label+' clipped items');
  for(const c of geometrySkills.cards)assert.ok(Math.abs(c.width/c.height-.7)<.01,label+' card proportion '+JSON.stringify(c));
  for(const [,plate] of geometrySkills.parts)assert.ok(Math.abs(plate.width-plate.height)<1,label+' distorted rune plate '+JSON.stringify(plate));
  for(const group of [geometrySkills.controls,...geometrySkills.parts]){
    for(const [i,a] of group.entries()){
      assert.ok(a.width>0 && a.height>0 && a.left>=-1 && a.right<=width+1,label+' outside viewport');
      for(const b of group.slice(i+1))assert.ok(a.right<=b.left+1 || b.right<=a.left+1 ||
        a.bottom<=b.top+1 || b.bottom<=a.top+1,label+' skill control overlap '+JSON.stringify([a,b]));
    }
  }
  reports.push({name:'Skills-'+label,...geometrySkills});
  await picker.getByRole('button',{name:'Next skills'}).click();
  await counted(4);
  if(width===1440||width===390){
    if(!await loc('[data-forge-panel=nav]').evaluate(n=>n.open))await act('[data-forge-panel=nav] summary');
    await act('[data-forge-save-draft]');
    await p.reload({waitUntil:'networkidle'});
    await open();
    await first.waitFor();
    await counted(4);
    assert.equal(await picker.locator('select').inputValue(),'Combat Skills');
  }
  for(const n of [5,6]){
    await picker.locator('[data-phase3-skill][aria-pressed=false]').first().press('Space');
    await counted(n);
  }
  await picker.locator('[data-phase3-skill][aria-pressed=false]').first().press('Space');
  await counted(6);
  await picker.getByText(/Six selected/).waitFor();
  const picks=(await current()).skills;
  assert.equal(new Set(picks).size,6);
  assert.deepEqual((await current()).affinityRolls.skills,{});
  if(touch){
    await act('[data-forge-panel=preview] summary');
    assert.ok(await loc('[data-forge-live-preview]').isVisible());
    await act('[data-forge-panel=preview] summary');
  }
  await picker.locator('.skill-summary').evaluate(node=>node.scrollIntoView({block:'center'}));
  await snap(p,'Selected-'+label);
  await p.setViewportSize({width:height,height:width});
  await p.setViewportSize({width,height});
  await counted(6);
  assert.deepEqual((await current()).skills,picks);

  await act('[data-phase3-forge-prev]');
  await loc('.forge-elements').waitFor();
  assert.deepEqual((await current()).characteristicRolls,history);
  await next.click();
  await first.waitFor();
  await counted(6);
  const {bindTestAffinity}=await import('./forge-affinity-fixture.mjs');
  await bindTestAffinity(p);
  await next.click();
  await loc('.forge-affinity-handoff').waitFor();
  assert.equal(await loc('.forge-affinity-handoff [data-source=selected]').count(),6);
  assert.equal(await loc('.forge-affinity-handoff [data-source=racial]').count(),grants?2:0);
  console.log('PASS',label);
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    const seed=await fixture();
    for(const [width,height,grants] of sizes){
      const page=await browser.newPage({viewport:{width,height},isMobile:width<=1100,hasTouch:width<=1100,reducedMotion:width===1440?'no-preference':'reduce'});
      try{await run(page,width,height,seed,grants);}
      catch(e){console.error(await page.locator('.forge-note').allTextContents());await page.screenshot({path:path.join(dest,'failure.png')});throw e;}
      await page.close();
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(dest,'measurements.json'),JSON.stringify(reports,null,2));
  }finally{await browser.close();}
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
