/* Run on the production bundle with a loopback account and the real action. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?
  path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright');
require('./local-static-server.js');
const site='http://127.0.0.1:'+(process.argv[2]||8700)+'/?reactFixture=1';
const dest=process.env.FORGE_SCREENSHOT_DIR||'/tmp/asteria-equipment';
const sizes=[[1920,1080],[390,844],[1440,1000],[360,800],[768,1024],[1024,768],[1366,768],[844,390],[1920,1440]];
const reports=[],errors=[];
fs.mkdirSync(dest,{recursive:true});
async function fixture(){
  const {runtime,fillCharacteristics,fillSkills}=await import('./character-forge-runtime.mjs');
  const {api,click,storage}=runtime();
  click({forgeRaceFamily:'Undien Races'});click({phase3Race:'flowborn-undien'});
  api.navigateForge('Class');click({phase3Class:'mancer'});click({phase3ClassMode:'multi'});click({phase3Class:'cleric'});
  api.goForgeTab(1);click({forgePantheon:'Pantheon of Elements'});
  click({phase3ClassPatronCard:'ignaros'});click({forgeConfirm:'cleric'});
  const d=api.draft();
  Object.assign(d.details,{name:'Aeloria',nickname:'The Tidewalker'});
  Object.assign(d,{socialClass:'skilled',originSlug:'scholar',
    skills:['Archery','Shield Use','Stealth','Alchemy','Survival','Athletics'],
    magicTypes:['Fire Magic','Air Magic','Light Magic','Earth Magic','Life Magic'],
    patronMagicTypes:{cleric:'Fire Magic'},mancerAdvantageMagicType:'Life Magic'});
  fillCharacteristics(d,16);
  await fillSkills(api,d);
  for(const i of api.selectedAffinityItems(d).filter(i=>i.kind==='magic' && i.fixed==null)){
    await api.affinityAction(d,{op:'confirm',kind:i.kind,key:i.key,method:'manual',faces:i.mode?[21,81]:[21]});
  }
  delete d.equipmentPlan;
  api.navigateForge('Equipment');
  assert.equal(api.stage(),'Equipment');
  const key=[...storage.keys()].find(k=>k.includes('.draft.'));
  return {key:key.replace('owner','player-demo'),value:JSON.stringify({...d,ownerUid:'player-demo'})};
}
async function inspect(p,tag){
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  const data=await p.evaluate(()=>{
    const root=document.querySelector('.forge-equipment');
    const boxes=q=>[...document.querySelectorAll(q)].filter(n=>n.clientWidth).map(n=>n.getBoundingClientRect().toJSON());
    const clipped=[...document.querySelectorAll('.forge-panel-scroll,.lb-frame,.forge-equipment button,.forge-equipment label,.forge-creation-footer button,.eq-totals dd,.eq-items,.eq-grant,.eq-shop-grid,.eq-grid,.eq-cart-line,.eq-pack')]
      .filter(n=>n.clientWidth && (n.scrollWidth>n.clientWidth+2 || n.scrollHeight>n.clientHeight+2 && n.matches('button,label')))
      .map(n=>[n.className,n.clientWidth,n.scrollWidth,n.clientHeight,n.scrollHeight,n.innerText.slice(0,48)]);
    return {overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,
      clipped,panels:boxes('.forge-creation-panel'),tiles:boxes('.lb-frame'),cards:boxes('.eq-shop-grid .ecosystem-item-card'),width:innerWidth};
  });
  reports.push({tag,...data});
  assert.equal(data.overflow,false,tag);
  assert.deepEqual(data.clipped,[],tag);
  for(const boxes of [data.panels,data.tiles,data.cards])for(const [i,a] of boxes.entries()){
    assert.ok(a.left>=-1 && a.right<=data.width+1,tag);
    for(const b of boxes.slice(i+1))assert.ok(a.right<=b.left+1 || b.right<=a.left+1 || a.bottom<=b.top+1 || b.bottom<=a.top+1,tag+' overlap');
  }
}
async function run(p,width,height,seed){
  const label=width+'x'+height,touch=width<=1100;
  const loc=q=>p.locator(q);
  const act=async q=>touch?loc(q).tap():loc(q).click();
  const current=()=>p.evaluate(()=>window.AsteriaGameplay.state().drafts.characterCreator);
  const ready=()=>loc('.forge-equipment').waitFor();
  const next=loc('[data-phase3-forge-next]');
  const snap=async (role,section)=>{
    await p.evaluate(section=>{
      window.scrollTo(0,0);
      const scroll=document.querySelector('[data-forge-scroll=stage]');
      scroll.scrollTop=0;
      if(section)document.querySelector(section).scrollIntoView({block:'start',behavior:'instant'});
      else if(innerWidth<=1100)document.querySelector('.forge-creation-shell').scrollIntoView({block:'start',behavior:'instant'});
    },section);
    await loc('#toast.show').waitFor({state:'hidden'});
    await p.waitForTimeout(240);
    await p.screenshot({path:path.join(dest,role+'-'+label+'.png')});
  };
  p.setDefaultTimeout(22000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await p.addInitScript(({key,value})=>{if(!localStorage.getItem(key))localStorage.setItem(key,value);},seed);
  const open=async()=>{
    await p.waitForFunction(()=>window.AsteriaGameplay && window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
    await p.evaluate(()=>window.AsteriaGameplay.openCharacterCreator());
    await ready();
  };
  await p.goto(site,{waitUntil:'networkidle'});await open();
  assert.equal(await loc('[data-phase3-step]').count(),11);
  const field=key=>loc('[data-forge-gear-field="'+key+'"]');
  const gear=key=>'[data-forge-gear="'+key+'"]';
  const find=async name=>field('search').fill(name);
  const pick=async part=>act('[data-forge-gear^="free|"][data-forge-gear*="'+part+'"]');
  const stage=loc('.forge-equipment');
  assert.ok(await next.isDisabled());
  await inspect(p,'before ration '+label);
  await field('ration').selectOption({label:'Medium'});
  assert.ok(await next.isEnabled());
  assert.ok(await stage.locator('.eq-grant').count()>=2);
  assert.match(await stage.locator('.eq-universal').innerText(),/Medium Food Ration ×3/);
  await pick('bedroll');await pick('flint');await pick('hemp-rope');
  assert.equal(await stage.locator('.eq-choice [aria-pressed=true]').count(),3);
  assert.ok(await loc('[data-forge-gear^="free|"][data-forge-gear*="cooking-pot"]').isDisabled());
  await pick('hemp-rope');await pick('hemp-rope');
  const rope=loc('.eq-choice select[data-forge-gear-field*="hemp-rope"]');
  await rope.selectOption({index:1});
  assert.match(await stage.locator('.eq-free').textContent(),/Hemp Rope - 30 m/);
  await rope.selectOption({index:0});
  await act(gear('pack|'));
  const first=loc('.eq-shop-grid .ecosystem-item-select').first();
  await first.focus();
  await p.keyboard.press('Tab');await p.keyboard.press('Shift+Tab');
  assert.ok(await p.evaluate(()=>document.activeElement.matches('.ecosystem-item-select:focus-visible') && getComputedStyle(document.activeElement).outlineStyle!=='none'));
  await p.keyboard.press('Enter');
  await loc('dialog[open]').waitFor();
  await p.keyboard.press('Escape');
  await loc('dialog[open]').waitFor({state:'hidden'});
  await act(gear('page|1'));await act(gear('page|-1'));
  await field('rarity').selectOption('Uncommon');
  assert.ok(await stage.locator('.ecosystem-rarity').count()>0);
  assert.ok((await stage.locator('.ecosystem-rarity').allTextContents()).every(v=>v==='Uncommon'));
  await field('sort').selectOption('price');
  await find('No such thing');
  assert.match(await stage.innerText(),/No matching items/);
  await act(gear('filters'));
  await field('category').selectOption('Adventuring Gear');
  await find('waterskin');
  await act('.eq-shop [data-forge-gear^="up|"]');
  await act('.eq-shop [data-forge-gear^="add|"]');
  assert.equal((await current()).equipmentPlan.cart[0].qty,2);
  await act('.eq-cart [data-forge-gear^="less|"]');
  await act('.eq-cart [data-forge-gear^="more|"]');
  await act('.eq-cart [data-forge-gear^="remove|"]');
  assert.equal((await current()).equipmentPlan.cart.length,0);
  await act('.eq-shop [data-forge-gear^="add|"]');
  await act(gear('clear'));
  assert.equal((await current()).equipmentPlan.free.length,3);
  await act('.eq-shop [data-forge-gear^="add|"]');
  await find('medium cooking pot');
  await act('.eq-shop [data-forge-gear^="add|"]');
  await find('');
  const before=await current();
  assert.equal(before.equipmentPlan.cart.length,2);
  assert.match(await loc('[data-forge-live-preview]').textContent(),/29 SM 45 CP/);
  await inspect(p,'selections '+label);
  await snap('Equipment');
  await snap('Choices','.eq-free');
  await snap('Shop','.eq-shop');
  await snap('Cart','.eq-cart');
  const nav=loc('[data-forge-panel=nav]');
  if(!await nav.evaluate(n=>n.open))await act('[data-forge-panel=nav]>summary');
  await act('[data-forge-save-draft]');
  assert.match(await loc('#forgeDraftStatus').innerText(),/on this device/);
  await p.setViewportSize({width:height,height:width});
  assert.deepEqual((await current()).equipmentPlan,before.equipmentPlan);
  await p.setViewportSize({width,height});
  await p.reload({waitUntil:'networkidle'});await open();
  assert.deepEqual((await current()).equipmentPlan,before.equipmentPlan);
  assert.deepEqual((await current()).equipmentFilters,before.equipmentFilters);
  assert.deepEqual((await current()).origin,before.origin);
  await inspect(p,'restored '+label);
  const preview=loc('[data-forge-panel=preview]');
  if(!await preview.evaluate(n=>n.open)){
    await act('[data-forge-panel=preview]>summary');
    await loc('[data-forge-live-preview]').waitFor();
    await snap('Preview','.eq-preview');
    await act('[data-forge-panel=preview]>summary');
  }else await snap('Preview','.eq-preview');
  assert.ok(await next.isEnabled());
  await next.click();
  await loc('[data-phase3-save-character]').waitFor();
  assert.match(await loc('.eq-review').textContent(),/29 SM 45 CP/);
  await act('[data-phase3-forge-prev]');await ready();
  assert.deepEqual((await current()).equipmentPlan,before.equipmentPlan);
  assert.deepEqual((await current()).affinityRolls,before.affinityRolls);
  console.log('PASS',label);
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    const seed=await fixture();
    for(const [width,height] of sizes){
      const p=await browser.newPage({viewport:{width,height},isMobile:width<=1100,hasTouch:width<=1100,reducedMotion:width===1440?'no-preference':'reduce'});
      try{await run(p,width,height,seed);}
      catch(error){
        console.error((await p.locator('.eq-error').allTextContents()).join(' '));
        await p.screenshot({path:path.join(dest,'failure.png')});throw error;
      }
      await p.close();
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(dest,'measurements.json'),JSON.stringify(reports,null,2));
  }finally{await browser.close();}
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
