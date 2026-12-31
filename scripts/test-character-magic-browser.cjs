/* Loopback-only production browser tests for the Magic Elements stage. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?
  path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright');
require('./local-static-server.js');
const site='http://127.0.0.1:'+(process.argv[2]||8680);
const dest=process.env.FORGE_SCREENSHOT_DIR || '/tmp/asteria-elements';
const sizes=[[1440,1000],[390,844],[1920,1080],[360,800],[1366,768],[1024,768],[768,1024],[844,390]];
const errors=[],reports=[];
fs.mkdirSync(dest,{recursive:true});
async function fixture(special){
  const {runtime,fillCharacteristics}=await import('./character-forge-runtime.mjs');
  const {api,click,storage}=runtime();
  click({forgeRaceFamily:'Undien Races'});
  click({phase3Race:'flowborn-undien'});
  api.navigateForge('Class');
  click({phase3Class:special?'mancer':'druid'});
  click({phase3ClassMode:'multi'});
  click({phase3Class:special?'cleric':'ranger'});
  if(special){
    api.goForgeTab(1);
    click({forgePantheon:'Pantheon of Elements'});
    click({phase3ClassPatronCard:'ignaros'});
    click({forgeConfirm:'cleric'});
  }
  const d=api.draft();
  Object.assign(d.details,{name:'Aeloria',nickname:'The Tidewalker'});
  Object.assign(d,{socialClass:'common',originSlug:'guard'});
  fillCharacteristics(d,16);
  api.navigateForge('Magic');
  assert.equal(api.stage(),'Magic');
  const key=[...storage.keys()].find(k=>k.includes('.draft.'));
  return {key:key.replace('owner','player-demo'),value:JSON.stringify({...d,ownerUid:'player-demo'})};
}
async function snap(p,label,selector){
  if(selector)await p.locator(selector).evaluate(n=>{
    if(n.classList.contains('element-band')){
      n.scrollIntoView({block:'start'});
      const scroller=n.closest('[data-forge-scroll]');
      if(scroller.scrollHeight>scroller.clientHeight)scroller.scrollBy(0,-12);
      else window.scrollBy(0,-74);
    }else n.scrollIntoView({block:'center'});
  });
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('[data-forge-live-preview] img')].map(n=>n.decode()));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  await p.waitForTimeout(180);
  await p.screenshot({path:path.join(dest,label+'.png')});
}
async function run(p,width,height,seed,special){
  const touch=width<=1100,label=(special?'Mancer-':'')+width+'x'+height;
  const loc=sel=>p.locator(sel);
  const act=sel=>touch?loc(sel).tap():loc(sel).click();
  const card=name=>'.phase3-magic-card[data-phase3-magic="'+name+' Magic"]';
  const current=()=>p.evaluate(()=>window.AsteriaGameplay.state().drafts.characterCreator);
  const next=loc('[data-phase3-forge-next]');
  const open=async()=>{
    await p.waitForFunction(()=>window.AsteriaGameplay && window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
    await p.evaluate(()=>window.AsteriaGameplay.openCharacterCreator());
    await loc('.forge-elements').waitFor();
  };
  p.setDefaultTimeout(36000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await p.addInitScript(({key,value})=>{if(!localStorage.getItem(key))localStorage.setItem(key,value);},seed);
  await p.goto(site+'/?reactFixture=1',{waitUntil:'networkidle'});
  await open();
  assert.equal(await loc('[data-phase3-step]').count(),11);
  assert.equal(await loc('[aria-current=step]').getAttribute('data-phase3-step'),'5');
  assert.equal(await loc('.element-grid .phase3-magic-card').count(),19);
  assert.equal(await loc('.element-grid [data-seal]').count(),19);
  assert.ok(await next.isDisabled());
  const seedTypes=special?[]:['Earth Magic'];
  await act(card('Water'));
  if(!special)await act(card('Earth'));
  assert.deepEqual((await current()).magicTypes,seedTypes);
  if(!touch){
    await loc(card('Life')).focus();await p.keyboard.press('Space');
    assert.ok(await loc(card('Life')).evaluate(e=>e.matches(':focus-visible')));
  }else await act(card('Life'));
  await act(card('Fire'));
  await act('[data-forge-magic-info=abyssal]');
  assert.match(await loc('[data-element-detail]').textContent(),/Abyssal Magic/);
  await act('.element-inspection summary');
  await loc('.element-inspection details[open]').waitFor();
  assert.deepEqual((await current()).magicTypes,[...seedTypes,'Life Magic','Fire Magic']);
  await act('.element-grid [data-forge-magic-info=earth]');
  if(special){
    await act(card('Earth'));await act(card('Spirit'));await act(card('Light'));
    assert.ok(await next.isDisabled());
    await loc('[data-phase3-mancer-advantage]').selectOption('Life Magic');
    assert.ok(await next.isDisabled());
    await loc('[data-phase3-patron-magic=cleric]').selectOption('Fire Magic');
    assert.ok(await next.isEnabled());
    assert.match(await loc('.forge-element-preview').textContent(),/Cleric patron/);
  }
  await loc('.forge-stage-title').evaluate(n=>{n.closest('[data-forge-scroll]').scrollTop=0;window.scrollTo(0,0);});
  await snap(p,'Elements-'+label);
  if(touch)await snap(p,'Cards-'+label,'.element-band[aria-label="Basic Elements"]');
  await snap(p,'Selection-'+label,'.element-bottom');
  const geometry=await loc('.forge-elements').evaluate(root=>{
    const rect=n=>{const {top,left,bottom,right,width,height}=n.getBoundingClientRect();return {top,left,bottom,right,width,height};};
    const list=q=>[...document.querySelectorAll(q)].filter(n=>n.getBoundingClientRect().width);
    const clipped=list('.element-panel,.element-frame,.element-slot,.phase3-magic-card,.phase3-magic-card b,.element-inspect,.forge-creation-stepper button,.element-choices label,.element-check,.forge-creation-footer button').filter(n=>
      n.scrollWidth>n.clientWidth+2 || n.scrollHeight>n.clientHeight+2).map(n=>[n.className,n.innerText.slice(0,30),n.clientWidth,n.scrollWidth,n.clientHeight,n.scrollHeight]);
    return {overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,clipped,
      panels:list('.forge-creation-panel').map(rect),cards:list('.element-frame').map(rect),
      sections:list('.element-panel').map(rect),seals:list('.element-frame .element-seal').map(rect)};
  });
  assert.equal(geometry.overflow,false,label);
  assert.deepEqual(geometry.clipped,[],label);
  assert.equal(geometry.cards.length,19);
  for(const r of geometry.seals)assert.ok(r.width>=32 && Math.abs(r.width-r.height)<1,label);
  for(const boxes of [geometry.panels,geometry.cards,geometry.sections]){
    for(const [i,a] of boxes.entries()){
      assert.ok(a.left>=-1 && a.right<=width+1,label);
      for(const b of boxes.slice(i+1)) assert.ok(a.right<=b.left+1 || b.right<=a.left+1 ||
        a.bottom<=b.top+1 || b.bottom<=a.top+1,label+' overlap');
    }
  }
  reports.push({label,...geometry});
  if(!special){
    assert.match(await loc('[data-element-count]').textContent(),/3 selected · 2 remaining/);
    await act(card('Abyssal'));await act(card('Light'));await act(card('Space'));
    assert.equal((await current()).magicTypes.length,5);
    assert.ok(await next.isEnabled());
    await act('.element-slots [data-phase3-magic="Light Magic"]');
    assert.ok(await next.isDisabled());
    await act(card('Light'));
  }
  const before=await current();
  assert.ok(Object.values(before.affinityRolls.magic).every(r=>!r.locked && r.value===''));
  await p.setViewportSize({width:height,height:width});await p.setViewportSize({width,height});
  if(touch){
    await act('[data-forge-panel=preview] summary');
    assert.ok(await loc('.forge-element-preview').isVisible());
    await act('[data-forge-panel=preview] summary');
    await act('[data-forge-panel=nav] summary');
  }
  await act('[data-forge-save-draft]');
  await p.reload({waitUntil:'networkidle'});await open();
  const after=await current();
  for(const key of ['magicTypes','classPatrons','patronMagicTypes','mancerAdvantageMagicType','characteristicRolls'])assert.deepEqual(after[key],before[key],key);
  await next.click();
  await loc('[data-phase3-skill]').first().waitFor();
  await act('[data-phase3-forge-prev]');
  await loc('.forge-elements').waitFor();
  assert.deepEqual((await current()).magicTypes,before.magicTypes);
  console.log('PASS',label);
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    const regular=await fixture(false), special=await fixture(true);
    for(const [width,height,isSpecial] of [...sizes,[1440,1000,true],[390,844,true]]){
      const p=await browser.newPage({viewport:{width,height},isMobile:width<=1100,hasTouch:width<=1100,reducedMotion:width===1440?'no-preference':'reduce'});
      try{await run(p,width,height,isSpecial?special:regular,isSpecial);}
      catch(e){await p.screenshot({path:path.join(dest,'failure.png')});throw e;}
      await p.close();
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(dest,'measurements.json'),JSON.stringify(reports,null,2));
  }finally{await browser.close();}
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
