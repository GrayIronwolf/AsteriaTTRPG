/* Run on the production bundle with a loopback account and the real action. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?
  path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright');
require('./local-static-server.js');
const site='http://127.0.0.1:'+(process.argv[2]||8700)+'/?reactFixture=1';
const dest=process.env.FORGE_SCREENSHOT_DIR||'/tmp/asteria-review';
// Additional builds go through the same confirmation and dashboard checks.
const builds={
  414:{race:'air-pixie',classes:['fighter'],socialClass:'impoverished',originSlug:'beggar'},
  820:{race:'flowborn-undien',classes:['mancer','cleric'],socialClass:'wealthy',originSlug:'landowner'},
  1280:{race:'abyssborn-undien',classes:['cleric','paladin'],socialClass:'skilled',originSlug:'scholar'}
};
const sizes=[[414,896],[1280,900],[820,1180],[1440,1000],[390,844],[768,1024],[360,800],[1920,1080],[1024,768],[1366,768],[844,390],[1920,1440]];
const reports=[],errors=[];
fs.mkdirSync(dest,{recursive:true});
// Calls the existing action and browser transactions against the local
// emulator. The React fixture supplies page chrome and snapshot listeners.
async function connect(){
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '',/^(127\.0\.0\.1|localhost):\d+$/);
  const {initializeTestEnvironment}=await import('@firebase/rules-unit-testing');
  const {doc,getDocFromServer}=await import('firebase/firestore');
  const {initializeApp,deleteApp}=await import('firebase-admin/app');
  const {getFirestore,FieldValue}=await import('firebase-admin/firestore');
  const {randomUUID}=require('node:crypto');
  const {forgeSaveApi}=await import('./helpers/forge-save-harness.mjs');
  const {browserCampaignLink}=await import('./helpers/campaign-link-harness.mjs');
  const {executeAction}=await import('../functions/handler.mjs');
  const projectId='demo-asteria',uid='player-demo';
  const test=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
  const client=test.authenticatedContext(uid).firestore(),app=initializeApp({projectId},'browser-review');
  const db=getFirestore(app);
  await db.doc('campaigns/demo-campaign').set({id:'demo-campaign',name:'Shadows of Elarion',gmId:'gm-demo',
    ownerUid:'gm-demo',gmUids:['gm-demo'],roles:{[uid]:'player'},playerUids:[uid],party:[],players:{},characters:{},playerCharacterLinks:{}});
  const api=forgeSaveApi(client,uid),link=browserCampaignLink(client,uid);
  async function read(path){
    const snap=await getDocFromServer(doc(client,path));
    assert.ok(snap.exists(),path);
    return JSON.parse(JSON.stringify(snap.data()));
  }
  return {
    action:(...args)=>executeAction(db,uid,{action:'forgeAffinity',args,requestId:randomUUID()},()=>FieldValue.serverTimestamp()),
    async bind(page){
      await page.exposeFunction('commitReview',async(id,sheet,options)=>{
        await api.saveCharacter(id,sheet,{...options,throwOnError:true});
        return read('users/'+uid+'/characters/'+id);
      });
      await page.exposeFunction('linkReview',async(cid,sheet)=>{
        const campaign=await link(cid,sheet);
        return {campaign,projection:await read('campaigns/'+cid+'/characters/'+sheet.id)};
      });
      await page.exposeFunction('accountDraft',(...args)=>api.saveForgeDraft(...args));
      await page.exposeFunction('readAccountDraft',(...args)=>api.loadForgeDraft(...args));
    },
    async verify(saved){
      const sheet=await read('users/'+uid+'/characters/'+saved.id);
      for(const key of ['name','level','skills','affinityRolls','inventory','coins','startingWealth','classSlugs','classPatrons','talentClasses','talentClass',
        'languages','backstory','characteristics','hp','sp','mp'])assert.deepEqual(sheet[key],saved[key],key);
      assert.equal(await api.loadForgeDraft('new'),null);
    },
    async close(){await test.cleanup();await deleteApp(app);}
  };
}

async function fixture(connection,width){
  const {runtime,fillCharacteristics,fillSkills}=await import('./character-forge-runtime.mjs');
  const {api,click,storage,window}=runtime();
  window.AsteriaFirebase.forgeAffinity=connection.action;
  const {default:catalog}=await import('../data/compendium.js');
  const spec=builds[width];
  const race=spec?.race || 'flowborn-undien',classes=spec?.classes || ['mancer','cleric'];
  const entry=catalog.entries.find(e=>e.domain==='race' && e.slug===race);
  click({forgeRaceFamily:api.forgeRaceFamily(entry)});click({phase3Race:race});
  api.navigateForge('Class');click({phase3Class:classes[0]});
  if(classes.length===2){click({phase3ClassMode:'multi'});click({phase3Class:classes[1]});}
  api.goForgeTab(1);
  if(classes[0]==='mancer'){
    click({forgePantheon:'Pantheon of Elements'});
    click({phase3ClassPatronCard:'ignaros'});click({forgeConfirm:'cleric'});
  }else if(classes[0]==='cleric'){
    const group=api.patronGroups().find(g=>g.deities.length>2);
    for(const [i,key] of classes.entries()){
      click({forgePantheon:group.name});click({phase3ClassPatronCard:group.deities[i].slug});click({forgeConfirm:key});
    }
  }
  const d=api.draft();
  Object.assign(d.details,{name:'Aeloria',nickname:'The Tidewalker'});
  Object.assign(d,{socialClass:spec?.socialClass || 'skilled',originSlug:spec?.originSlug || 'scholar',
    skills:['Archery','Shield Use','Stealth','Alchemy','Survival','Athletics']});
  if(classes[0]==='mancer')Object.assign(d,{magicTypes:['Fire Magic','Air Magic','Light Magic','Earth Magic','Life Magic'],
    patronMagicTypes:{cleric:'Fire Magic'},mancerAdvantageMagicType:'Life Magic'});
  fillCharacteristics(d,16);
  if(classes[0]==='fighter'){
    api.navigateForge('Magic');api.toggleMagicType('Earth Magic');
  }else if(classes[0]==='cleric'){
    Object.assign(d,{magicTypes:['Fire Magic','Life Magic','Earth Magic'],patronMagicTypes:{cleric:'Fire Magic',paladin:'Life Magic'}});
    const id=slug=>catalog.entries.find(e=>e.domain==='item' && e.slug===slug).id;
    Object.assign(d.equipmentPlan,{free:['standard-bedroll','flint-and-steel','hemp-rope-15m'].map(id),cart:[{id:id('waterskin'),qty:2}]});
  }
  await fillSkills(api,d);
  for(const i of api.selectedAffinityItems(d).filter(i=>i.kind==='magic' && i.fixed==null)){
    await api.affinityAction(d,{op:'confirm',kind:i.kind,key:i.key,method:'manual',faces:i.mode?[21,81]:[21]});
  }
  d.origin.upbringing='Raised in a coastal village.';
  d.origin.ideals='Keep your promises.';
  d.origin.backstory='Aeloria grew up by the sea. Each winter, she recorded the lights that appeared beneath the ice.';
  d.origin.birthplace='The northern coast';
  api.navigateForge('Review');
  assert.equal(api.stage(),'Review',api.forgeRequirement('Review',d));
  const key=[...storage.keys()].find(k=>k.includes('.draft.'));
  return {connection,action:window.AsteriaFirebase.forgeAffinity,key:key.replace('owner','player-demo'),value:JSON.stringify({...d,ownerUid:'player-demo'})};
}
async function inspect(p,tag){
  await p.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  const data=await p.evaluate(()=>{
    const root=document.querySelector('.rf-stage');
    // A button can pass overflow checks while wrapping the last letter
    // onto its own line. Check the rendered word at each viewport too.
    const button=root.querySelector('[data-phase3-save-character]');
    const label=button.lastChild;
    const start=label.textContent.indexOf('Character');
    const word=document.createRange();
    word.setStart(label,start);
    word.setEnd(label,start+'Character'.length);
    const wordLines=word.getClientRects().length;
    const boxes=q=>[...document.querySelectorAll(q)].filter(n=>n.clientWidth).map(n=>n.getBoundingClientRect().toJSON());
    const clipped=[...document.querySelectorAll('.forge-panel-scroll,.rf-frame,.rf-stage button,.rf-stage label,.forge-creation-footer button,.rf-card summary,.rf-body,.rf-stage textarea,dialog[open],dialog[open] button')]
      .filter(n=>n.clientWidth && (n.scrollWidth>n.clientWidth+2 || n.scrollHeight>n.clientHeight+2 && n.matches('button,label')))
      .map(n=>[n.className,n.clientWidth,n.scrollWidth,n.clientHeight,n.scrollHeight,n.innerText.slice(0,48)]);
    return {wordLines,overflow:document.documentElement.scrollWidth>innerWidth || root.scrollWidth>root.clientWidth+1,
      clipped,panels:boxes('.forge-creation-panel'),tiles:boxes('.rf-stage>.rf-frame,.rf-pair>.rf-frame'),cards:boxes('.rf-card'),width:innerWidth};
  });
  reports.push({tag,...data});
  assert.equal(data.overflow,false,tag);
  assert.equal(data.wordLines,1,tag+' splits the word Character');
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
  const ready=()=>loc('.rf-stage').waitFor();
  const save=loc('[data-phase3-save-character]');
  const snap=async (role,section)=>{
    await p.evaluate(section=>{
      window.scrollTo(0,0);
      const scroll=document.querySelector('[data-forge-scroll=stage]');
      if(scroll)scroll.scrollTop=0;
      if(section)document.querySelector(section).scrollIntoView({block:'start',behavior:'instant'});
      else if(innerWidth<=1100)document.querySelector('.forge-creation-shell')?.scrollIntoView({block:'start',behavior:'instant'});
    },section);
    await loc('#toast.show').waitFor({state:'hidden'});
    await p.waitForTimeout(240);
    await p.screenshot({path:path.join(dest,role+'-'+label+'.png')});
  };
  p.setDefaultTimeout(22000);
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  const initial=JSON.parse(seed.value);
  if(width===390 || width===1440)Object.assign(initial,{socialClass:'upper',originSlug:'noble'});
  await seed.connection.bind(p);
  await p.exposeFunction('reviewAction',(...args)=>seed.action(...args));
  await p.addInitScript(({key,value})=>{
    if(!sessionStorage.getItem('seeded')){
      localStorage.setItem(key,value);sessionStorage.setItem('seeded','yes');
    }
  },{key:seed.key,value:JSON.stringify(initial)});
  const open=async()=>{
    await p.waitForFunction(()=>window.AsteriaGameplay && window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
    await p.evaluate(()=>{
      const fixture=window.AsteriaFirebase;
      window.AsteriaAuthBridge.setSession({uid:'player-demo',username:'Forge QA',characters:['kael']},fixture.getUser());
      fixture.forgeAffinity=window.reviewAction;
      // Only publish snapshots read back after verified commits.
      const shared=fixture.saveCharacter;
      fixture.loadForgeDraft=window.readAccountDraft;
      fixture.saveForgeDraft=window.accountDraft;
      fixture.saveCharacter=async(id,record,options)=>{
        if(!options?.initialForge)return fixture.saveOwnedCharacterSnapshot(id,record);
        const committed=await window.commitReview(id,record,options);
        return fixture.saveOwnedCharacterSnapshot(id,committed);
      };
      fixture.linkCharacterToCampaign=async(cid,record)=>{
        const {campaign,projection}=await window.linkReview(cid,record);
        await shared(record.id,projection);
        return campaign;
      };
      window.AsteriaGameplay.openCharacterCreator();
    });
    await ready();
  };
  await p.goto(site,{waitUntil:'networkidle'});await open();
  assert.equal(await loc('[data-phase3-step]').count(),11);
  assert.equal(await loc('.rf-card').count(),10);
  assert.ok(await save.isEnabled());
  assert.match(await loc('.rf-hero').innerText(),/Aeloria/);
  const classes=builds[width]?.classes || ['mancer','cleric'];
  const locked=['upper','wealthy'].includes(initial.socialClass);
  const hero=await loc('.rf-hero').textContent();
  for(const key of classes)assert.ok(hero.toLowerCase().includes(key),hero);
  if(classes[0]==='mancer')assert.match(hero,/Ignaros/);
  assert.equal(await loc('.rf-hero .forge-character-level').textContent(),'0');
  if(locked)assert.match(await loc('.rf-checks').innerText(),/Pending GM Approval/i);
  await inspect(p,'summary '+label);
  await snap('Review');
  const editor=loc('#forgeBiography');
  await editor.fill('The frozen sea\nA second home.');
  assert.equal(await loc('#forgeWords').textContent(),'6 words');
  await snap('Backstory','#forgeBiography');
  const summaries=loc('.rf-card summary');
  await summaries.first().focus();
  await p.keyboard.press('Enter');
  assert.ok(await loc('.rf-card details').first().evaluate(d=>d.open));
  await p.keyboard.press('Enter');
  for(const item of await summaries.all())await (touch?item.tap():item.click());
  assert.equal(await loc('.rf-card details[open]').count(),10);
  await inspect(p,'expanded '+label);
  const affinity=await loc('.rf-card').nth(7).innerText();
  assert.match(affinity,classes[0]==='mancer'?/advantage/:classes[0]==='fighter'?/Fixed racial/:/D100/);
  assert.match(await loc('.rf-card').nth(9).innerText(),/Armour Class/);
  await snap('Affinity','.rf-card:nth-child(8)');
  await act('[data-forge-review-edit="2"]');
  await loc('[data-phase3-detail=name]').fill('Aeloria Vale');
  await act('footer [data-forge-tab=Review]');
  await ready();
  assert.match(await loc('.rf-hero').textContent(),/Aeloria Vale/);
  if(classes[0]==='fighter')await editor.fill('');
  const prior=await current();
  await p.setViewportSize(width<=768?{width:1024,height:768}:{width:390,height:844});
  await p.setViewportSize({width,height});
  assert.deepEqual((await current()).affinityRolls,prior.affinityRolls);
  if(width===1440 || width===390){
    if(touch)await act('[data-forge-panel=nav] > summary');
    await act('[data-forge-save-draft]');
    await p.waitForFunction(()=>document.querySelector('#forgeDraftStatus')?.textContent.includes('saved to your account'));
    // Simulate a second device. Neither browser storage nor the fixture
    // supplies a new seed when the site reopens.
    await p.evaluate(key=>localStorage.removeItem(key),seed.key);
  }
  await p.reload({waitUntil:'networkidle'});await open();
  assert.equal(await editor.inputValue(),prior.origin.backstory);
  assert.deepEqual((await current()).equipmentPlan,prior.equipmentPlan);
  await snap('Final','.rf-final');
  await save.focus();
  await p.keyboard.press('Enter');
  const modal=loc('dialog.rf-dialog[open]');
  await modal.waitFor();
  await inspect(p,'confirmation '+label);
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.decision),'cancel');
  await snap('Confirm');
  await p.keyboard.press('Escape');
  assert.ok(await save.isEnabled());
  const id=prior.originCreationId;
  if(width===1440){
    await p.evaluate(()=>{
      const campaign=window.campaigns.find(c=>c.id==='demo-campaign');
      if(!campaign)throw Error('The authorised campaign was not loaded.');
      window.AsteriaWorkspace.setPendingCampaignJoin(campaign);
      const save=window.AsteriaFirebase.saveCharacter;
      window.AsteriaFirebase.saveCharacter=(...args)=>{
        window.AsteriaFirebase.saveCharacter=save;
        return false;
      };
    });
    await act('[data-phase3-save-character]');await act('[data-decision=confirm]');
    await loc('[data-forge-save-error]:not(:empty)').waitFor();
    assert.equal(await p.evaluate(id=>Boolean(window.chars[id]),id),false);
    assert.equal((await current()).originCreationId,id);
    assert.ok(await save.isEnabled());
  }
  await act('[data-phase3-save-character]');
  await act('[data-decision=confirm]');
  await loc('[data-decision=dashboard]').waitFor();
  assert.match(await modal.textContent(),/Character forged/);
  if(width===1440)assert.match(await modal.textContent(),/Linked to Shadows of Elarion/);
  await snap('Success');
  const saved=await p.evaluate(id=>window.chars[id],id);
  await seed.connection.verify(saved);
  assert.equal(saved.level,0);assert.equal(saved.name,'Aeloria Vale');
  assert.deepEqual(saved.classSlugs,classes);
  assert.deepEqual(saved.talentClasses,classes);
  assert.equal(saved.backstory.backstory,prior.origin.backstory);
  assert.equal(saved.classPatrons.length,classes.filter(k=>['cleric','paladin'].includes(k)).length);
  if(classes[0]==='cleric'){
    assert.equal(new Set(saved.classPatrons.map(row=>row.patronName)).size,2);
    assert.equal(saved.startingEquipment.spent,50);
    assert.deepEqual(saved.coins,{silver:29,copper:50});
  }else if(classes[0]==='fighter'){
    assert.equal(saved.magicAffinities['air-magic'].value,100);
    assert.equal(saved.magicAffinities['earth-magic'].value,0);
    assert.deepEqual(saved.coins,{copper:20});
  }
  assert.equal(saved.skillProgress.archery.rankName,'Novice');
  assert.equal(saved.startingWealth.granted,!locked);
  if(locked)assert.deepEqual(saved.coins,{});
  assert.ok(saved.inventory.length);
  assert.equal(await loc('[data-forge-character-id="'+id+'"]').count(),1);
  assert.equal(await loc('.rf-unfinished').count(),0);
  if(width===768){
    await act('[data-decision=join]');
    await loc('#workspaceJoinCampaignCode').waitFor();
    await snap('Join');
  }else if(width===1440 || width===390 || builds[width]){
    await act('[data-decision=dashboard]');
    await p.waitForFunction(classes=>classes.every(k=>document.body.innerText.toLowerCase().includes(k)) &&
      document.body.innerText.includes('Aeloria Vale') && !document.querySelector('dialog.rf-dialog[open]') &&
      !document.querySelector('.character-forge-hub')?.offsetWidth,classes);
    const path=await p.evaluate(()=>location.hash);
    assert.equal(path,width===1440?'#/react/character/demo-campaign/'+id:'#/react/owned-character/'+id);
    if(width===390)assert.equal(saved.sharedCampaignId,undefined);
    if(width===1440)assert.equal(saved.sharedCampaignId,'demo-campaign');
    const classLabel=await loc('.react-player-identity-copy > span:visible').first().innerText();
    assert.equal(classLabel.trim().toLowerCase(),classes.join(' / '));
    const visible=await p.locator('body').innerText();
    for(const key of classes)assert.ok(visible.toLowerCase().includes(key));
    assert.ok(visible.includes(saved.hp.join(' / ')));
    assert.ok(visible.includes(saved.sp.join(' / ')));
    assert.ok(visible.includes(saved.mp.join(' / ')));
    await snap('Dashboard');
  }else await act('[data-decision=gallery]');
  console.log('PASS',label);
}
(async()=>{
  const connection=await connect();
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    for(const [width,height] of sizes){
      const p=await browser.newPage({viewport:{width,height},isMobile:width<=1100,hasTouch:width<=1100,reducedMotion:width===1440?'no-preference':'reduce'});
      try{await run(p,width,height,await fixture(connection,width));}
      catch(error){
        console.error((await p.locator('[data-forge-save-error],#toast').allTextContents()).join(' '));
        await p.screenshot({path:path.join(dest,'failure.png')});throw error;
      }
      await p.close();
    }
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(dest,'measurements.json'),JSON.stringify(reports,null,2));
  }finally{await browser.close();await connection.close();}
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
