/* Run on the production bundle with a loopback account and the real action. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?
  path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright');
require('./local-static-server.js');
const site='http://127.0.0.1:'+(process.argv[2]||8687)+'/?reactFixture=1';
const dest=process.env.FORGE_SCREENSHOT_DIR||'/tmp/asteria-languages';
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
  Object.assign(d,{socialClass:'common',originSlug:'guard',
    skills:['Archery','Shield Use','Stealth','Alchemy','Survival','Athletics'],
    magicTypes:['Fire Magic','Air Magic','Light Magic','Earth Magic','Life Magic'],
    patronMagicTypes:{cleric:'Fire Magic'},mancerAdvantageMagicType:'Life Magic'});
  fillCharacteristics(d,16);
  await fillSkills(api,d);
  for(const i of api.selectedAffinityItems(d).filter(i=>i.kind==='magic' && i.fixed==null)){
    await api.affinityAction(d,{op:'confirm',kind:i.kind,key:i.key,method:'manual',faces:i.mode?[21,81]:[21]});
  }
  api.navigateForge('Languages');
  assert.equal(api.stage(),'Languages');
  const key=[...storage.keys()].find(k=>k.includes('.draft.'));
  return {key:key.replace('owner','player-demo'),value:JSON.stringify({...d,ownerUid:'player-demo'})};
}
async function inspect(p,tag){
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  const data=await p.evaluate(()=>{
    const root=document.querySelector('.forge-language-stage');
    const boxes=q=>[...document.querySelectorAll(q)].filter(n=>n.clientWidth).map(n=>n.getBoundingClientRect().toJSON());
    const clipped=[...document.querySelectorAll('.forge-panel-scroll,.lb-frame,.forge-language-stage button,.forge-language-stage label,.forge-creation-footer button,.lb-deity,.lb-locked')]
      .filter(n=>n.clientWidth && (n.scrollWidth>n.clientWidth+2 || n.scrollHeight>n.clientHeight+2 && n.matches('button,label')))
      .map(n=>[n.className,n.clientWidth,n.scrollWidth,n.clientHeight,n.scrollHeight,n.innerText.slice(0,48)]);
    return {overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,
      clipped,panels:boxes('.forge-creation-panel'),tiles:boxes('.lb-frame'),cards:boxes('.lb-gods button'),width:innerWidth};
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
  const ready=()=>loc('.forge-language-stage').waitFor();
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
  p.setDefaultTimeout(14000);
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
  assert.ok(await next.isEnabled());
  assert.equal(await loc('.lb-locked').count(),2);
  assert.equal(await loc('[data-forge-language=common]').count(),0);
  await snap('Empty');await inspect(p,'start '+label);
  const original=await current();
  const sprite='[data-forge-language=sprite]';
  await loc(sprite).focus();
  await p.keyboard.press('Tab');
  assert.ok(await p.evaluate(()=>document.activeElement.matches('button.lb-info:focus-visible') && getComputedStyle(document.activeElement).outlineStyle!=='none'));
  await p.keyboard.press('Enter');
  await loc('dialog[open]').waitFor();
  assert.match(await loc('dialog[open]').innerText(),/Cavern Sprite/);
  await p.keyboard.press('Escape');
  await loc('dialog[open]').waitFor({state:'hidden'});
  await act(sprite);
  await act('[data-forge-language=dragmirian]');
  assert.equal((await current()).additionalLanguage,'dragmirian');
  await loc('[data-forge-language-search]').fill('urs');
  assert.equal(await loc('.lb-options .lb-card').count(),1);
  assert.equal((await current()).additionalLanguage,'dragmirian');
  await loc('[data-forge-language-search]').fill('');
  await loc('[data-forge-language-category]').selectOption('pack');
  assert.equal(await loc('.lb-options .lb-card').count(),1);
  await loc('[data-forge-language-category]').selectOption('');
  await act('[data-forge-language=""]');
  assert.equal((await current()).additionalLanguage,'');
  await act('[data-forge-language="fae-tongue"]');
  const group='[data-forge-worship-group="Pantheon of Elements"]';
  const deity=loc('[data-forge-worship-deity]');
  await act('[data-forge-all-pantheons]');
  assert.ok(await loc('.lb-gods button').count()>3);
  await inspect(p,'expanded '+label);
  await act('[data-forge-all-pantheons]');
  assert.equal(await loc('.lb-gods button').count(),3);
  await act(group);
  await deity.selectOption({index:1});
  const chosen=(await current()).origin.worship;
  assert.equal(chosen.relationship,'worshipper');
  await loc('.lb-deity button').first().click();
  await loc('dialog[open]').waitFor();
  assert.ok((await loc('dialog[open]').innerText()).includes(chosen.deityName));
  await p.keyboard.press('Escape');
  await act('[data-forge-worship-group="Aetherion Pantheon"]');
  assert.equal(await deity.inputValue(),'');
  await act(group);
  await deity.selectOption(chosen.deityId);
  await act('[data-forge-relationship=devotee]');
  assert.match(await loc('[data-forge-live-preview]').textContent(),/Devotee/);
  await act('.lb-worship .lb-clear');
  assert.equal((await current()).origin.worship.relationship,'none');
  await act(group);
  await deity.selectOption(chosen.deityId);
  const values={beliefs:'Every tide returns.\nEvery life leaves a trace.',ideals:'Offer shelter to those lost at sea.',moralCode:'Never break a promise made in trust.',traditions:'Light a lantern at the first full moon.',oaths:'I will find my brother’s ship.',superstitions:'A silent gull warns of a storm.'};
  for(const [key,value] of Object.entries(values))await loc('[data-forge-belief='+key+']').fill(value);
  const before=await current();
  assert.deepEqual(before.classPatrons,original.classPatrons);
  assert.deepEqual(before.affinityRolls,original.affinityRolls);
  assert.match(await loc('[data-forge-live-preview]').textContent(),/Fae Tongue/);
  await inspect(p,'filled '+label);
  await snap('Languages');
  if(touch)await snap('Choices','.lb-languages');
  await snap('Worship','.lb-worship');
  await snap('Beliefs','.lb-story');
  const nav=loc('[data-forge-panel=nav]');
  if(!await nav.evaluate(n=>n.open))await act('[data-forge-panel=nav]>summary');
  await act('[data-forge-save-draft]');
  assert.match(await loc('#forgeDraftStatus').innerText(),/on this device/);
  await p.setViewportSize({width:height,height:width});await p.setViewportSize({width,height});
  await p.reload({waitUntil:'networkidle'});await open();
  assert.equal((await current()).additionalLanguage,'fae-tongue');
  assert.deepEqual((await current()).origin,before.origin);
  const preview=loc('[data-forge-panel=preview]');
  if(!await preview.evaluate(n=>n.open)){
    await act('[data-forge-panel=preview]>summary');
    await loc('[data-forge-live-preview]').waitFor();
    await snap('Preview','[data-forge-panel=preview]');
    await act('[data-forge-panel=preview]>summary');
  }
  assert.ok(await next.isEnabled());
  await next.click();await act('[data-phase3-forge-prev]');await ready();
  assert.deepEqual((await current()).origin,before.origin);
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
        console.error((await p.locator('.lb-alert').allTextContents()).join(' '));
        await p.screenshot({path:path.join(dest,'failure.png')});throw error;
      }
      await p.close();
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(dest,'measurements.json'),JSON.stringify(reports,null,2));
  }finally{await browser.close();}
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
