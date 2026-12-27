/* Run against the built site in a loopback-only account fixture. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?
  path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright');
require('./local-static-server.js');
const site='http://127.0.0.1:'+(process.argv[2]||8260);
const dest=process.env.FORGE_SCREENSHOT_DIR || '/tmp/asteria-identity';
const sizes=[[1440,1000],[1920,1080],[1366,768],[1024,768],[768,1024],[844,390],[390,844],[360,800]];
const errors=[],reports=[];
fs.mkdirSync(dest,{recursive:true});
async function inspect(page,name){
  const result=await page.evaluate(()=>{
    const root=document.querySelector('.forge-appearance');
    const rect=n=>{const {top,bottom,left,right,width,height}=n.getBoundingClientRect();return {top,bottom,left,right,width,height};};
    const list=sel=>[...root.querySelectorAll(sel)].filter(n=>n.getBoundingClientRect().width);
    const boxes=list('.identity-box').map(rect);
    const controls=list('input,textarea,select,button,summary').map(rect);
    const clipped=list('.identity-box,button,.identity-field,.identity-portrait-layout,.identity-measures,.identity-trio,.identity-sample,.identity-frame').filter(n=>
      n.scrollWidth>n.clientWidth+2 || n.scrollHeight>n.clientHeight+2).map(n=>[n.className,n.innerText.slice(0,40)]);
    return {width:innerWidth,height:innerHeight,boxes,controls,clipped,
      overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,
      footer:rect(document.querySelector('.forge-creation-footer'))};
  });
  assert.equal(result.overflow,false,name);
  assert.deepEqual(result.clipped,[],name+' clipped items');
  assert.equal(result.boxes.length,4);
  for(const rows of [result.boxes,result.controls]){
    for(const [i,a] of rows.entries()){
      assert.ok(a.left>=-1 && a.right<=result.width+1,name);
      for(const b of rows.slice(i+1)) assert.ok(a.right<=b.left+1 || b.right<=a.left+1 ||
        a.bottom<=b.top+1 || b.bottom<=a.top+1,name+' overlap '+JSON.stringify([a,b]));
    }
  }
  if(result.width>=1366) assert.ok(result.boxes[0].right<result.boxes[1].left);
  if(result.width<=390) for(let i=1;i<4;i++) assert.ok(result.boxes[i].top>=result.boxes[i-1].bottom);
  reports.push({name,...result});
}
async function snap(p,label){
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.forge-appearance img')].map(n=>n.decode()));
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
  await name.fill('   ');
  assert.ok(await next.isDisabled());
  await name.fill('Aeloria');
  await loc('[data-phase3-detail=nickname]').fill('The Tidewalker');
  await loc('[data-phase3-detail=age]').fill('31');
  await loc('[data-identity-select=gender]').selectOption('Female');
  await loc('[data-identity-select=pronouns]').selectOption('@custom');
  await loc('[data-identity-custom=pronouns]').fill('She / They');
  assert.equal(await loc('[data-forge-range=height]').textContent(),'155–180 cm');
  await loc('[data-phase3-appearance=height]').fill('178');
  await loc('[data-phase3-appearance=weight]').fill('68');
  await loc('[data-identity-select=body_type]').selectOption({index:1});
  const swatch='[data-forge-swatch=eye_colour][data-value=Teal]';
  if(touch) await act(swatch);
  else{
    await loc(swatch).focus();await p.keyboard.press('Space');
    assert.ok(await loc(swatch).evaluate(n=>n.matches(':focus-visible') && getComputedStyle(n).outlineStyle!=='none'));
  }
  assert.equal(await loc(swatch).getAttribute('aria-pressed'),'true');
  await act('[data-forge-swatch=skin_colour][data-value="Pale Teal"]');
  await act('[data-forge-swatch=hair_colour][data-value="Silver"]');
  await loc('[data-identity-select=hair_style]').selectOption('Braided');
  await loc('[data-identity-select=facial_hair]').selectOption('None');
  await loc('[data-identity-select=feature_ears]').selectOption({index:2});
  await loc('[data-identity-select=scars]').selectOption('Minor');
  await loc('[data-phase3-appearance=distinguishing_features]').fill('Silver markings along the cheekbones.');
  assert.ok(await next.isEnabled());
  assert.match(await loc('[data-forge-live-preview]').textContent(),/The Tidewalker/);
  assert.match(await loc('.identity-live').textContent(),/She \/ They/);
  assert.match(await loc('[data-identity-card]').textContent(),/Aeloria/);
  assert.equal(await loc('[data-identity-card] .forge-character-level span').textContent(),'0');
  await inspect(p,label+' identity');
  const stage=loc('[data-forge-scroll=stage]');
  await stage.evaluate(e=>{
    for(let n=e;n;n=n.parentElement) n.scrollTop=0;
  });
  await snap(p,'Identity-'+label);
  await act('.identity-art [data-forge-art="1"]');
  const url=(await current()).appearance.portrait;
  assert.ok(url.endsWith('-male-adult.png'));
  await act('.identity-art [data-forge-art="0"]');
  const zoom=loc('[data-forge-frame=zoom]');
  await zoom.focus();await p.keyboard.press('ArrowRight');
  assert.equal((await current()).appearance.portraitCrop.zoom,101);
  await zoom.fill('138');
  await loc('[data-forge-frame=x]').fill('37');
  await loc('[data-forge-frame=y]').fill('16');
  for(const key of ['.identity-frame img','[data-identity-card] img','.forge-live-portrait img']){
    assert.match(await loc(key).getAttribute('style'),/37% 16%.*scale\(1\.38\)/);
  }
  await loc('[data-forge-frame=y]').fill('4');
  const ratios=await p.evaluate(()=>['.identity-crop-art','[data-identity-card] .forge-character-image'].map(selector=>{
    const {width,height}=document.querySelector(selector).getBoundingClientRect();
    return width/height;
  }));
  assert.ok(Math.abs(ratios[0]-ratios[1])<0.015,'Editor and card must share the same crop');
  if(touch) await loc('.identity-portrait').evaluate(e=>e.scrollIntoView({block:'start'}));
  else await stage.evaluate(e=>{e.scrollTop=e.scrollHeight;});
  await inspect(p,label+' crop');
  await snap(p,'Portrait-'+label);
  const before=await current();
  await act('[data-phase3-random-appearance]');
  const after=await current();
  for(const key of ['details','raceSlug','classSlug','classPatrons','skills','affinityRolls','equipment','characteristics'])assert.deepEqual(after[key],before[key],key);
  assert.deepEqual(after.appearance.portraitCrop,before.appearance.portraitCrop);
  assert.equal(after.appearance.portrait,before.appearance.portrait);
  await act('[data-forge-reset-frame]');
  assert.equal((await current()).appearance.portraitCrop.zoom,100);
  await next.click();
  await act('[data-phase3-forge-prev]');
  assert.equal(await name.inputValue(),'Aeloria');
  if(width===1440 || width===390){
    const prior=(await current()).appearance.portrait;
    const file=loc('[data-forge-file]');
    const status=loc('[data-forge-upload-message]');
    const portraitPath='assets/races/flowborn-undien/flowborn-undien-male-adult.png';
    // Use a fixture only at the network boundary. Bitmap decoding, resize,
    // progress, failure recovery, draft and image rendering are production code.
    await p.evaluate(()=>{
      let calls=0;
      window.AsteriaFirebase.uploadForgePortrait=async(id,file,progress)=>{
        if(!file.size || file.type!=='image/webp') throw Error('Optimisation failed');
        const image=await createImageBitmap(file);
        if(Math.max(image.width,image.height)>1600) throw Error('Oversize');
        image.close();progress(43);
        await new Promise(r=>setTimeout(r,160));
        if(!calls++) throw Error('Simulated interruption');
        progress(100);
        return location.origin+'/assets/races/flowborn-undien/flowborn-undien-male-adult.png';
      };
    });
    await file.setInputFiles({name:'wrong.png',mimeType:'image/png',buffer:Buffer.from('corrupted')});
    await status.filter({hasText:'valid PNG'}).waitFor();
    assert.equal((await current()).appearance.portrait,prior);
    if(!touch) await p.evaluate(async()=>{
      for(const type of ['image/jpeg','image/webp']){
        const canvas=document.createElement('canvas');
        canvas.width=1900;canvas.height=1200;
        const source=await new Promise(resolve=>canvas.toBlob(resolve,type));
        const decoded=await createImageBitmap(await window.AsteriaForgeIdentity.prepare(source));
        if(decoded.width!==1600 || decoded.height!==1011) throw Error('Resize failed '+type);
        decoded.close();
      }
    });
    await file.setInputFiles(portraitPath);
    await status.filter({hasText:'Simulated interruption'}).waitFor();
    assert.equal((await current()).appearance.portrait,prior);
    await file.setInputFiles(portraitPath);
    await status.filter({hasText:'Portrait uploaded'}).waitFor();
    assert.equal((await current()).appearance.portraitSource,'upload');
    await zoom.fill('150');
    await loc('[data-forge-frame=x]').fill('41');
    const area=loc('.identity-frame');
    await area.scrollIntoViewIfNeeded();
    const box=await area.boundingBox();
    await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.down();
    await p.mouse.move(box.x+box.width/2-14,box.y+box.height/2-20,{steps:4});await p.mouse.up();
    assert.notEqual((await current()).appearance.portraitCrop.x,41);
    const saved=await current();
    await p.setViewportSize({width:touch?844:768,height:touch?390:1024});
    assert.equal(await name.inputValue(),'Aeloria');
    await p.setViewportSize({width,height});
    await p.reload({waitUntil:'networkidle'});
    await open();
    await loc('.forge-appearance').waitFor();
    assert.deepEqual((await current()).appearance,saved.appearance);
    assert.deepEqual((await current()).details,saved.details);
    await act('[data-phase3-forge-prev]');
    if(touch && !(await loc('[data-forge-panel=nav]').evaluate(n=>n.open))) await act('[data-forge-panel=nav] summary');
    await act('[data-phase3-step="0"]');
    await act('[data-phase3-forge-prev]');
    await act('[data-forge-race-family="Elf Races"]');
    await act('[data-phase3-race="ice-elf"]');
    if(touch && !(await loc('[data-forge-panel=nav]').evaluate(n=>n.open))) await act('[data-forge-panel=nav] summary');
    await act('[data-phase3-step="2"]');
    await name.waitFor();
    assert.equal((await current()).appearance.portrait,saved.appearance.portrait);
    assert.equal((await current()).details.nickname,'The Tidewalker');
    assert.equal(await loc('.identity-art button').count(),0);
    await inspect(p,label+' generic race with custom portrait');
  }
  console.log('PASS',label);
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    for(const [width,height] of sizes){
      const page=await browser.newPage({viewport:{width,height},isMobile:width<=1100,hasTouch:width<=1100,reducedMotion:'reduce'});
      try{await run(page,width,height);}
      catch(e){console.error(await page.locator('[data-forge-upload-message]').allTextContents());await page.screenshot({path:path.join(dest,'failure.png')});throw e;}
      await page.close();
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(dest,'measurements.json'),JSON.stringify(reports,null,2));
  }finally{await browser.close();}
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
