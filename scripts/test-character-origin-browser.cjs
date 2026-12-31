/* Run against the built site in a loopback-only account fixture. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?
  path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright');
require('./local-static-server.js');
const site='http://127.0.0.1:'+(process.argv[2]||8270);
const dest=process.env.FORGE_SCREENSHOT_DIR || '/tmp/asteria-origin';
const sizes=[[1440,1000],[1920,1080],[1366,768],[1024,768],[768,1024],[844,390],[390,844],[360,800]];
const errors=[],reports=[];
fs.mkdirSync(dest,{recursive:true});
async function inspect(page,name){
  const result=await page.evaluate(()=>{
    const root=document.querySelector('.forge-origin');
    const rect=n=>{const {top,bottom,left,right,width,height}=n.getBoundingClientRect();return {top,bottom,left,right,width,height};};
    const list=sel=>[...root.querySelectorAll(sel)].filter(n=>n.getBoundingClientRect().width);
    const boxes=list('.identity-box').map(rect);
    const controls=list('input,textarea,select,button,summary').map(rect);
    const clipped=list('.identity-box,button,.origin-cards,.origin-column,.origin-pairs').filter(n=>
      n.scrollWidth>n.clientWidth+2 || n.scrollHeight>n.clientHeight+2).map(n=>[n.className,n.innerText.slice(0,40)]);
    return {width:innerWidth,height:innerHeight,boxes,controls,clipped,
      overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,
      footer:rect(document.querySelector('.forge-creation-footer'))};
  });
  assert.equal(result.overflow,false,name);
  assert.deepEqual(result.clipped,[],name+' clipped items');
  assert.equal(result.boxes.length,6);
  for(const rows of [result.boxes,result.controls]){
    for(const [i,a] of rows.entries()){
      assert.ok(a.left>=-1 && a.right<=result.width+1,name);
      for(const b of rows.slice(i+1)) assert.ok(a.right<=b.left+1 || b.right<=a.left+1 ||
        a.bottom<=b.top+1 || b.bottom<=a.top+1,name+' overlap '+JSON.stringify([a,b]));
    }
  }
  if(result.width>=1366) assert.ok(result.boxes[1].right<result.boxes[2].left);
  if(result.width<=390) for(let i=1;i<6;i++) assert.ok(result.boxes[i].top>=result.boxes[i-1].bottom);
  reports.push({name,...result});
}
async function snap(p,label){
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.forge-origin img')].map(n=>n.decode()));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  await p.waitForTimeout(280);
  await p.screenshot({path:path.join(dest,label+'.png')});
}
async function run(p,width,height){
  const touch=width<=1100;
  const label=width+'x'+height;
  const loc=selector=>p.locator(selector);
  const act=selector=>touch?loc(selector).tap():loc(selector).click();
  const current=()=>p.evaluate(()=>window.AsteriaGameplay.state().drafts.characterCreator);
  const next=loc('[data-phase3-forge-next]');
  const open=async()=>{
    await p.waitForFunction(()=>window.AsteriaGameplay && window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
    await p.evaluate(()=>window.AsteriaGameplay.openCharacterCreator());
    await loc('.forge-creation-shell').waitFor();
  };
  p.setDefaultTimeout(18000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await p.goto(site+'/?reactFixture=1',{waitUntil:'networkidle'});
  await open();
  await act('[data-forge-race-family="Undien Races"]');
  await act('[data-phase3-race=flowborn-undien]');
  await next.click();
  await act('[data-phase3-class=cleric]');
  await next.click();
  await act('[data-forge-pantheon="Pantheon of Elements"]');
  await act('[data-phase3-class-patron-card=azrakar]');
  await act('[data-forge-confirm=cleric]');
  await next.click();
  await loc('.forge-appearance').waitFor();
  const name=loc('[data-phase3-detail=name]');
  await name.fill('Aeloria');
  await loc('[data-phase3-detail=nickname]').fill('The Tidewalker');
  await next.click();
  await loc('.forge-origin').waitFor();
  assert.equal(await loc('[data-forge-social]').count(),6);
  assert.equal(await loc('.origin-approval:visible').count(),6);
  assert.equal(await loc('.requires-gm:visible').count(),2);
  assert.ok(await next.isDisabled());
  const choose='[data-forge-social=skilled]';
  if(touch)await act(choose);
  else{
    await loc(choose).focus();await p.keyboard.press('Space');
    assert.ok(await loc(choose).evaluate(n=>n.matches(':focus-visible') && getComputedStyle(n).outlineStyle!=='none'));
  }
  assert.equal(await loc(choose).getAttribute('aria-pressed'),'true');
  await act('[data-phase3-origin=scholar]');
  const live=loc('[data-forge-live-preview]');
  assert.match(await live.textContent(),/30 Silver Marks/);
  const stage=loc('[data-forge-scroll=stage]');
  await stage.evaluate(e=>{for(let n=e;n;n=n.parentElement)n.scrollTop=0;});
  await snap(p,'Origin-'+label);
  await inspect(p,label+' cards');
  await act('[data-forge-social=upper]');
  assert.ok(await next.isDisabled());
  assert.equal(await loc('[data-phase3-origin=scholar]').count(),0);
  await act('[data-phase3-origin=custom]');
  const field=k=>loc(`[data-phase3-origin-field=${k}]`);
  await field('customName').fill('    ');
  assert.ok(await next.isDisabled());
  await field('customName').fill('Court Envoy');
  await field('customDescription').fill('I carried letters across the realm.');
  assert.ok(await next.isEnabled());
  assert.match(await live.textContent(),/Court Envoy/);
  assert.match(await live.textContent(),/20 Gold Crowns · Locked/);
  const birth=k=>loc(`[data-birth=${k}]`);
  await birth('mode').selectOption('catalogue');
  await birth('realm').selectOption({label:'Astria'});
  await birth('continent').selectOption({label:'Raemar'});
  await birth('territory').selectOption({label:'Palladium'});
  await birth('settlement').selectOption({label:'Greystone'});
  assert.match(await live.textContent(),/Greystone, Palladium, Raemar, Astria/);
  await act('[data-kin-add=siblings]');
  await loc('[data-kin=siblings][data-prop=name]').fill('Mira');
  await field('motivation').fill('The road beckons.\nI want to see the world.');
  await inspect(p,label+' custom');
  await loc('.origin-column .origin-status').evaluate(n=>n.scrollIntoView({block:'center'}));
  await snap(p,'Wealth-'+label);
  await birth('realm').selectOption({label:'Avalon'});
  assert.equal(await birth('settlement').inputValue(),'');
  await birth('mode').selectOption('unknown');
  assert.equal((await current()).origin.birthplace,'Unknown');
  await birth('mode').selectOption('custom');
  await birth('custom').fill('A ship at sea');
  const saved=await current();
  const nav=loc('[data-forge-panel=nav]');
  if(!(await nav.evaluate(n=>n.open)))await act('[data-forge-panel=nav] summary');
  await act('[data-forge-save-draft]');
  if(touch){
    const preview=loc('[data-forge-panel=preview]');
    if(!(await preview.evaluate(n=>n.open)))await act('[data-forge-panel=preview] summary');
    assert.ok(await live.isVisible());
    await p.setViewportSize({width:height,height:width});
    assert.equal(await field('customName').inputValue(),'Court Envoy');
    await p.setViewportSize({width,height});
  }
  await act('[data-phase3-forge-prev]');
  await next.click();
  assert.equal(await birth('custom').inputValue(),'A ship at sea');
  if(width===1440 || width===390){
    await p.reload({waitUntil:'networkidle'});
    await open();
    await loc('.forge-origin').waitFor();
    assert.deepEqual((await current()).origin,saved.origin);
    assert.deepEqual((await current()).family_tree,saved.family_tree);
    assert.equal((await current()).originCreationId,saved.originCreationId);
    assert.equal((await current()).socialClass,'upper');
  }
  await act('[data-kin-remove=siblings]');
  assert.equal((await current()).family_tree.siblings.length,0);
  await next.click();
  await loc('[data-phase3-characteristic=constitution]').waitFor();
  const cards=loc('[data-stat-card]');
  assert.deepEqual(await p.evaluate(()=>[0,19,20,39,40,59,60,79,80,99,100].map(value=>[
    window.tierOf(value),window.cleanTierBonus(value),window.AsteriaForgeStats.characteristicTier(value).modifier
  ])),[0,0,1,1,2,2,3,3,4,4,5].map(n=>['Tier '+['0','I','II','III','IV','V'][n],n,n]));
  const manual=k=>loc('[data-phase3-characteristic='+k+']');
  assert.equal(await cards.count(),9);
  assert.ok(await next.isDisabled());
  assert.ok(await loc('[data-phase3-step="10"]').isDisabled());
  await p.waitForSelector('#toast.show',{state:'hidden'});
  await snap(p,'Rolls-'+label);
  const roll=loc('[data-stat-roll=strength]');
  if(touch)await roll.tap();
  else {
    await manual('strength').focus();
    await p.keyboard.press('Shift+Tab');
    assert.ok(await roll.evaluate(el=>el.matches(':focus-visible')));
    await roll.press('Enter');
  }
  await loc('[data-stat-replay=strength]').waitFor();
  assert.equal(await manual('strength').inputValue(),'24');
  assert.equal(await loc('[data-stat-card=strength] output').textContent(),'22');
  assert.ok(!await manual('strength').isEditable());
  await act('[data-stat-replay=strength]');
  await loc('dialog.forge-dice-dialog').waitFor();
  assert.match(await loc('.forge-dice-dialog').textContent(),/6 \+ 6 \+ 6 \+ 6 = 24/);
  if(width===1440){
    await loc('.forge-dice-dialog .asteria-advanced-dice-tray').waitFor();
    await snap(p,'Dice-'+label);
  }
  if(touch)await act('.forge-dice-dialog button');
  else await p.keyboard.press('Escape');
  await manual('dexterity').fill('19');
  assert.equal(await manual('dexterity').getAttribute('aria-invalid'),'true');
  assert.ok(await next.isDisabled());
  for(const [key,n] of Object.entries({dexterity:15,agility:16,constitution:18,endurance:16,intelligence:14,wisdom:15,charisma:13})){
    if(touch)await manual(key).tap();
    await manual(key).fill(String(n));
  }
  assert.ok(await next.isDisabled());
  await manual('luck').pressSequentially('12');
  assert.ok(await next.isEnabled());
  for(const [k,n] of [['hp',190],['sp',180],['mp',160]]){
    const text=await loc('.forge-resource-'+k).allTextContents();
    assert.equal(text.length,2);
    for(const line of text)assert.ok(line.includes(n+' / '+n));
  }
  const history=(await current()).characteristicRolls;
  assert.equal(history.strength.source,'server-digital');
  assert.equal(history.luck.source,'manual');
  await p.setViewportSize({width:height,height:width});
  await p.setViewportSize({width,height});
  await act('[data-phase3-forge-prev]');
  await next.click();
  if(width===1440 || width===390){
    await p.reload({waitUntil:'networkidle'});
    await open();
    await cards.first().waitFor();
  }
  assert.deepEqual((await current()).characteristicRolls,history);
  await p.evaluate(async()=>{
    await document.fonts.ready;
    const art=new Image(); art.src='assets/ui/forge/characteristics.webp'; await art.decode();
    const stage=document.querySelector('[data-forge-scroll=stage]');
    stage.scrollTop=0;
    document.querySelector('.forge-stage-heading').scrollIntoView({block:'start'});
    stage.scrollTop=0;
  });
  await p.waitForSelector('#toast.show',{state:'hidden'});
  await snap(p,'Characteristics-'+label);
  const geometry=await p.evaluate(()=>{
    const root=document.querySelector('.forge-stats');
    const list=selector=>[...root.querySelectorAll(selector)];
    const rect=node=>{
      const {left,right,top,bottom,width,height}=node.getBoundingClientRect();
      return {left,right,top,bottom,width,height};
    };
    return {overflow:document.documentElement.scrollWidth>innerWidth+1 || root.scrollWidth>root.clientWidth+1,
      cards:list('[data-stat-card]').map(rect),controls:list('button,input,output').map(rect),
      clipped:list('h3,.stat-top,.stat-math,button,input,.stat-plate span,.stat-message,.stat-frame-body,.stat-limits,.forge-live-resources>div')
        .filter(n=>n.scrollWidth>n.clientWidth+2 || n.scrollHeight>n.clientHeight+2).map(n=>[n.className,n.textContent.trim().slice(0,50)])};
  });
  assert.equal(geometry.overflow,false,label);
  assert.deepEqual(geometry.clipped,[],label+' clipped Stage 5');
  const cols=geometry.cards.filter(c=>c.top===geometry.cards[0].top).length;
  if(width>=1366)assert.equal(cols,3);
  if(width<=390)assert.equal(cols,1);
  for(const group of [geometry.cards,geometry.controls]){
    for(const [i,a] of group.entries()){
      assert.ok(a.width>0 && a.height>0 && a.left>=0 && a.right<=width+1);
      for(const b of group.slice(i+1))assert.ok(a.right<=b.left+1 || b.right<=a.left+1 ||
        a.bottom<=b.top+1 || b.bottom<=a.top+1,label+' overlapping Stage 5 controls');
    }
  }
  reports.push({name:'Characteristics-'+label,cols,...geometry});
  if(width<=390)await loc('.stat-info section:last-child').evaluate(node=>node.scrollIntoView({block:'center'}));
  else await loc('.stat-info').evaluate(node=>node.scrollIntoView({block:'center'}));
  await snap(p,'Resources-'+label);
  await next.click();
  await loc('.forge-elements').waitFor();
  assert.ok(await next.isDisabled());
  for(const magic of ['Fire Magic','Infernal Magic'])await act('.phase3-magic-card[data-phase3-magic="'+magic+'"]');
  await loc('[data-phase3-patron-magic="cleric"]').selectOption('Infernal Magic');
  await next.click();
  await loc('[data-phase3-skill]').first().waitFor();
  await act('[data-phase3-forge-prev]');
  await loc('.forge-elements').waitFor();
  await act('[data-phase3-forge-prev]');
  assert.deepEqual((await current()).characteristicRolls,history);
  console.log('PASS',label);
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    for(const [width,height] of sizes){
      const page=await browser.newPage({viewport:{width,height},isMobile:width<=1100,hasTouch:width<=1100,reducedMotion:width===1440?'no-preference':'reduce'});
      try{await run(page,width,height);}
      catch(e){console.error(await page.locator('[data-forge-upload-message]').allTextContents());await page.screenshot({path:path.join(dest,'failure.png')});throw e;}
      await page.close();
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(dest,'measurements.json'),JSON.stringify(reports,null,2));
  }finally{await browser.close();}
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
