/* Run on the production bundle with a loopback account and the real action. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?
  path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright');
require('./local-static-server.js');
const site='http://127.0.0.1:'+(process.argv[2]||8687)+'/?reactFixture=1';
const dest=process.env.FORGE_SCREENSHOT_DIR||'/tmp/asteria-affinities';
const sizes=[[1920,1080],[390,844],[1440,1000],[360,800],[768,1024],[1024,768],[1366,768],[844,390]];
const reports=[],errors=[];
fs.mkdirSync(dest,{recursive:true});
async function fixture(){
  const {runtime,fillCharacteristics}=await import('./character-forge-runtime.mjs');
  const {api,click,storage}=runtime();
  click({forgeRaceFamily:'Undien Races'});click({phase3Race:'flowborn-undien'});
  api.navigateForge('Class');click({phase3Class:'mancer'});click({phase3ClassMode:'multi'});click({phase3Class:'cleric'});
  api.goForgeTab(1);click({forgePantheon:'Pantheon of Elements'});
  click({phase3ClassPatronCard:'ignaros'});click({forgeConfirm:'cleric'});
  const d=api.draft();
  Object.assign(d.details,{name:'Aeloria',nickname:'The Tidewalker'});
  Object.assign(d,{socialClass:'common',originSlug:'guard',
    skills:['Archery','Shield Use','Stealth','Alchemy','Survival','Athletics'],
    magicTypes:['Fire Magic','Air Magic','Light Magic','Earth Magic','Life Magic'],
    patronMagicTypes:{cleric:'Fire Magic'},mancerAdvantageMagicType:'Life Magic'});
  fillCharacteristics(d,16);
  api.navigateForge('Affinity Rolls');
  assert.equal(api.stage(),'Affinity Rolls');
  const key=[...storage.keys()].find(k=>k.includes('.draft.'));
  return {key:key.replace('owner','player-demo'),value:JSON.stringify({...d,ownerUid:'player-demo'})};
}
async function inspect(p,tag){
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  const data=await p.evaluate(()=>{
    const root=document.querySelector('.af-root');
    const boxes=q=>[...document.querySelectorAll(q)].filter(n=>n.clientWidth).map(n=>n.getBoundingClientRect().toJSON());
    const clipped=[...document.querySelectorAll('.forge-panel-scroll,.af-control,.af-card,.af-root button,.af-root table,.forge-creation-footer button,.asteria-mastery-card,.asteria-mastery-name')]
      .filter(n=>n.clientWidth && (n.scrollWidth>n.clientWidth+2 || n.scrollHeight>n.clientHeight+2 && n.matches('.asteria-mastery-card,.af-card,.asteria-mastery-name')))
      .map(n=>[n.className,n.clientWidth,n.scrollWidth,n.clientHeight,n.scrollHeight,n.innerText.slice(0,32)]);
    return {overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,
      clipped,panels:boxes('.forge-creation-panel'),tiles:boxes('.af-list>.af-card'),cards:boxes('.af-art .asteria-mastery-card'),width:innerWidth};
  });
  reports.push({tag,...data});
  assert.equal(data.overflow,false,tag);
  assert.deepEqual(data.clipped,[],tag);
  for(const card of data.cards)assert.ok(Math.abs(card.width/card.height-.7)<.018,tag+' aspect');
  for(const boxes of [data.panels,data.tiles])for(const [i,a] of boxes.entries()){
    assert.ok(a.left>=-1 && a.right<=data.width+1,tag);
    for(const b of boxes.slice(i+1))assert.ok(a.right<=b.left+1 || b.right<=a.left+1 || a.bottom<=b.top+1 || b.bottom<=a.top+1,tag+' overlap');
  }
}
async function run(p,width,height,seed){
  const label=width+'x'+height,touch=width<=1100;
  const loc=q=>p.locator(q);
  const act=async q=>touch?loc(q).tap():loc(q).click();
  const current=()=>p.evaluate(()=>window.AsteriaGameplay.state().drafts.characterCreator);
  const ready=()=>loc('.af-root[aria-busy=false]').waitFor();
  const card=(kind,key)=>loc('[data-phase3-affinity-card="'+kind+':'+key+'"]');
  const next=loc('[data-phase3-forge-next]');
  const snap=async role=>{
    await p.evaluate(()=>{window.scrollTo(0,0);document.querySelector('[data-forge-scroll=stage]').scrollTop=0;});
    await loc('#toast.show').waitFor({state:'hidden'});
    await p.waitForTimeout(240);
    await p.screenshot({path:path.join(dest,role+'-'+label+'.png')});
  };
  p.setDefaultTimeout(15000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await p.addInitScript(({key,value})=>{if(!localStorage.getItem(key))localStorage.setItem(key,value);},seed);
  const open=async()=>{
    await p.waitForFunction(()=>window.AsteriaGameplay && window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
    await p.evaluate(()=>{window.AsteriaFirebase.forgeAffinity=window.fixtureAffinity;window.AsteriaGameplay.openCharacterCreator();});
    await ready();
    assert.equal(await loc('.af-error').count(),0);
  };
  const {fixtureAffinity}=await import('./forge-affinity-fixture.mjs');
  const api=fixtureAffinity();
  await p.exposeFunction('fixtureAffinity',(...args)=>api(...args));
  await p.goto(site,{waitUntil:'networkidle'});await open();
  assert.equal(await loc('[data-phase3-step]').count(),11);
  assert.ok(await next.isDisabled());
  assert.equal(await loc('.af-skill').count(),6);
  assert.equal(await loc('.af-chart tbody tr').count(),15);
  await snap('Start');await inspect(p,'start '+label);
  const first=card('skills','archery');
  const field=first.locator('input');
  for(const invalid of ['0','100.5','1e2','101','-5','']){
    await field.fill(invalid);
    assert.ok(await first.locator('.af-confirm').isDisabled());
  }
  await field.fill('100');
  assert.match(await first.innerText(),/Grandmaster/);
  assert.match(await first.locator('.asteria-mastery-card').innerText(),/Novice/i);
  assert.equal(await first.locator('.asteria-mastery-modifier').textContent(),'-2');
  await first.locator('.af-confirm').press('Enter');
  await first.locator('.af-confirm').waitFor({state:'detached'});
  assert.equal(await first.locator('[data-emblem-rank]').getAttribute('data-emblem-rank'),'1');
  const second=card('skills','shield-use');
  await act('[data-phase3-affinity-card="skills:shield-use"] .af-draw');
  await second.locator('.af-replay').waitFor();
  assert.equal(await second.locator('.af-draw').count(),0);
  const history=(await current()).affinityRolls.skills;
  if(width===1440||width===390){
    await second.locator('.af-replay').click();
    await loc('.forge-dice-dialog').waitFor();
    await loc('.forge-dice-dialog button').first().click();
    await loc('.forge-dice-dialog').waitFor({state:'detached'});
  }
  await loc('[aria-label="Filter skills"]').selectOption('todo');
  assert.equal(await loc('.af-skill').count(),5);
  await p.reload({waitUntil:'networkidle'});await open();
  assert.equal(await loc('[aria-label="Filter skills"]').inputValue(),'todo');
  assert.deepEqual((await current()).affinityRolls.skills,history);
  await loc('[aria-label="Filter skills"]').selectOption('all');
  await second.locator('.af-confirm').click();
  await second.locator('.af-confirm').waitFor({state:'detached'});
  for(const [i,name] of ['stealth','alchemy','survival','athletics'].entries()){
    const item=card('skills',name);
    await item.locator('input').fill(String([95,47,75,88][i]));
    await item.locator('.af-confirm').click();
    await item.locator('.af-confirm').waitFor({state:'detached'});
  }
  await snap('Skills');await inspect(p,'skills '+label);
  assert.ok(await next.isDisabled());
  await loc('#af-tab-skills').press('ArrowRight');
  await loc('#af-tab-magic[aria-selected=true]').waitFor();
  assert.equal(await loc('.af-magic').count(),6);
  assert.match(await card('magic','fire-magic').innerText(),/Cleric/);
  await inspect(p,'magic '+label);
  for(const name of ['water','fire','life','air','light','earth']){
    const el=card('magic',name+'-magic');
    const count=name==='water'?1:2;
    assert.equal(await el.locator('input').count(),count);
    await el.locator('input').first().fill('21');
    if(count===2){
      assert.ok(await el.locator('.af-confirm').isDisabled());
      await el.locator('input').last().fill('82');
    }
    await el.locator('.af-confirm').click();
    await el.locator('.af-confirm').waitFor({state:'detached'});
    assert.equal((await current()).affinityRolls.magic[name+'-magic'].value,name==='life'?82:21);
  }
  assert.ok(await next.isEnabled());
  await inspect(p,'confirmed '+label);
  await snap('Magic');
  await act('#af-tab-skills');
  await snap('Complete');
  await loc('.af-progress').evaluate(n=>n.scrollIntoView({block:'center'}));
  await p.screenshot({path:path.join(dest,'Progress-'+label+'.png')});
  assert.match(await loc('[data-progress=all]').innerText(),/12 \/ 12/);
  const locked=(await current()).affinityRolls;
  await p.setViewportSize({width:height,height:width});await p.setViewportSize({width,height});
  await next.click();await act('[data-phase3-forge-prev]');await ready();
  assert.deepEqual((await current()).affinityRolls,locked);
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
        console.error((await p.locator('.af-error').allTextContents()).join(' '));
        await p.screenshot({path:path.join(dest,'failure.png')});throw error;
      }
      await p.close();
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(dest,'measurements.json'),JSON.stringify(reports,null,2));
  }finally{await browser.close();}
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
