/* Local browser acceptance against real page renderers, with synthetic account
   data and the existing loopback-only React fixture. No cloud writes. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright'):'playwright');
require('./local-static-server.js');
const base=`http://127.0.0.1:${process.argv[2]||8123}/?reactFixture=1`;
const output=process.env.FORGE_SCREENSHOT_DIR||'/tmp/asteria-forge-qa';
fs.mkdirSync(output,{recursive:true});
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
 const errors=[];
 async function page(touch=false){
  const p=await browser.newPage({viewport:{width:1440,height:1000},hasTouch:touch,isMobile:touch});p.setDefaultTimeout(15000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  await p.goto(base,{waitUntil:'networkidle'});
  await p.waitForFunction(()=>window.AsteriaReactMigration?.available&&window.AsteriaFirebase?.getUser?.()?.uid==='player-demo');
  await p.evaluate(()=>{
   window.AsteriaAuthBridge.setSession({uid:'player-demo',username:'Forge QA',characters:['kael']},{uid:'player-demo',email:'preview@asteria.local'});
   const template=window.chars.kael;
   ['Tharrnak','Fletcher','Elowen of the Northern Stars','Ravenna','Mako','Zeravyn'].forEach((name,index)=>{
    const id=`forge-qa-${index}`;window.chars[id]={...structuredClone(template),id,name,ownerUid:'player-demo',klass:index===2?'Artificer / Ranger':'Artificer'};
   });
   const campaign=window.campaigns[0];
   campaign.image='assets/menus/forge-campaign-map-book.avif';
   for(let index=0;index<6;index++)window.campaigns.push({...structuredClone(campaign),id:`forge-campaign-${index}`,name:`Altarin Expedition ${index+1}`,...(index===5?{ownerUid:'another-gm',gmId:'another-gm',gmUids:['another-gm'],roles:{'player-demo':'player'},playerUids:['player-demo']}:{})});
   window.saveAccountState();window.saveAsteriaState();
  });return p;
 }
 const p=await page();
 const records=[];
 async function open(kind){await p.evaluate(kind=>window.AsteriaWorkspace.openDashboard(kind),kind);await p.locator('.forge-character-card').first().waitFor();}
 for(const [width,height] of [[360,800],[390,844],[768,1024],[1024,768],[1440,1000],[1920,1080],[800,360],[844,390]]){
  await p.setViewportSize({width,height});
  for(const kind of ['characters','campaigns']){
   await open(kind);
   const layout=await p.evaluate(()=>{
    const cards=[...document.querySelectorAll('#workspace .forge-character-card')];
    const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
    const nav=document.querySelector('#workspace .asteria-account-sidebar');
    const button=nav.querySelector('button');const account=document.querySelector('#asteriaAccountPage .asteria-account-sidebar button[aria-selected="false"]');
    const style=e=>{const s=getComputedStyle(e);return ['fontFamily','fontSize','fontWeight','paddingTop','paddingBottom','backgroundImage','borderTopWidth','textAlign'].map(k=>[k,s[k]]);};
    const shell=document.querySelector('.campaign-forge-page');
    return {overflow:document.documentElement.scrollWidth>innerWidth, cards:cards.map(rect),gallery:rect(cards[0].parentElement),galleryDisplay:getComputedStyle(cards[0].parentElement).display,nav:rect(nav),navStyle:style(button),accountStyle:style(account),outer:shell?{border:getComputedStyle(shell).borderTopWidth,background:getComputedStyle(shell).backgroundImage,shadow:getComputedStyle(shell).boxShadow}:null};
   });
   assert.equal(layout.overflow,false,`${kind} overflow ${width}x${height}`);
   assert.equal(layout.cards.length,7);assert.equal(layout.galleryDisplay,'flex');
   if(width<=760)for(const card of layout.cards)assert.ok(Math.abs(card.x+card.width/2-layout.gallery.x-layout.gallery.width/2)<1,'mobile card centred');
   const expected=width<=760?220:210;
   for(const c of layout.cards){assert.ok(Math.abs(c.width-expected)<1,`${kind} card width ${c.width} at ${width}`);assert.ok(Math.abs(c.width/c.height-.7)<.002);assert.ok(c.x>=0&&c.right<=width);}
   for(let i=0;i<layout.cards.length;i++)for(let j=i+1;j<layout.cards.length;j++){const a=layout.cards[i],b=layout.cards[j];assert.ok(a.right<=b.x||b.right<=a.x||a.bottom<=b.y||b.bottom<=a.y,'cards must not overlap');}
   const columns=layout.cards.filter(c=>Math.abs(c.y-layout.cards[0].y)<1).length;
   if(width<=760)assert.equal(columns,1);if(width===1920)assert.equal(columns,6);
   if(width>720)assert.ok(layout.nav.right<=layout.gallery.x,'desktop navigation stays to the left');
   else assert.ok(layout.nav.bottom<=layout.gallery.y,'mobile navigation stays above the gallery');
   assert.deepEqual(layout.navStyle,layout.accountStyle,'navigation typography/spacing must use Account rules');
   if(layout.outer)assert.deepEqual(layout.outer,{border:'0px',background:'none',shadow:'none'});
   assert.equal(await p.locator('#workspace input[type="search"],#auth-workspace-search,#auth-workspace-sort,#auth-workspace-mode-filter,.forge-character-open,#aaaForgeSideMenu,[data-auth-workspace-tab]').count(),0);
   assert.equal(await p.locator('#workspace .asteria-account-sidebar').count(),1);
   assert.equal(await p.locator('#clean-filters:visible,#workspace-tabs:visible').count(),0);
   await p.screenshot({path:path.join(output,`${kind}-${width}x${height}.png`),fullPage:true});
   records.push({page:kind,width,height,cardWidth:layout.cards[0].width,cardHeight:layout.cards[0].height,columns});
  }
 }
 console.log('PASS: all 16 gallery/orientation layouts, identical cards, Account styles, no overflow/overlap and six desktop columns.');
 await p.setViewportSize({width:390,height:844});await open('characters');
 // A narrow resizable content area must retain visible cards within its bounds.
 await p.locator('.forge-character-gallery').evaluate(e=>e.style.width='180px');
 assert.equal(Math.round(await p.locator('.forge-character-card').first().evaluate(e=>e.getBoundingClientRect().width)),180);
 await open('characters');
 const original=await p.evaluate(()=>structuredClone(window.chars.kael));
 await p.locator('[data-forge-character-id="kael"] summary').click();
 assert.equal(await p.locator('.react-character-dashboard:visible').count(),0);
 await p.locator('[data-forge-card-colour-settings="kael"]').click();
 await p.locator('[data-forge-colour-picker]').fill('#cc9933');
 await p.screenshot({path:path.join(output,'character-colour-mobile.png'),fullPage:true});
 await p.locator('[data-forge-colour-save]').click();
 const changed=await p.evaluate(()=>structuredClone(window.chars.kael));
 // Dashboard timestamps may update when the card re-renders; gameplay is immutable.
 for(const key of ['inventory','skills','hp','sp','mp','xp','ownerUid','campaignId','level'])assert.deepEqual(changed[key],original[key],key);
 assert.equal(changed.cardColour,'#cc9933');
 assert.equal(await p.locator('[data-forge-character-id="kael"]').evaluate(e=>e.style.getPropertyValue('--character-card-colour')),'#cc9933');
 await p.locator('[data-forge-character-id="kael"] summary').click();await p.locator('[data-forge-edit-character="kael"]').click();
 await p.locator('.phase3-creator').waitFor();
 await p.locator('[data-forge-panel=nav]:not([open]) summary').click();
 await p.locator('[data-forge-my-characters]').click();
 p.once('dialog',dialog=>dialog.dismiss());await p.locator('[data-forge-character-id="forge-qa-0"] summary').click();await p.locator('[data-forge-delete-character="forge-qa-0"]').click();
 assert.equal(await p.locator('[data-forge-character-id="forge-qa-0"]').count(),1);
 p.once('dialog',dialog=>dialog.accept());await p.locator('[data-forge-delete-character="forge-qa-0"]').click();
 assert.equal(await p.locator('[data-forge-character-id="forge-qa-0"]').count(),0);
 await p.locator('[data-forge-new-character]').click();await p.locator('.phase3-creator').waitFor();
 assert.ok(await p.locator('[data-forge-panel=nav]').evaluate(el=>el.open),'expanded creation navigation is retained');
 await p.locator('[data-forge-my-characters]').click();
 await p.locator('[data-forge-character-id="kael"]').press('Enter');await p.locator('.react-character-dashboard').waitFor();
 await open('characters');await p.locator('[data-forge-character-id="kael"]').dblclick();await p.locator('.react-character-dashboard').waitFor();
 console.log('PASS: character creation/edit views, colour save/data preservation, delete/cancel, and keyboard/mouse dashboard opening.');
 await open('campaigns');
 assert.deepEqual(await p.locator('.asteria-account-sidebar button').filter({visible:true}).allTextContents(),['Forge A Campaign','My Campaigns','Join A Campaign']);
 await p.getByRole('button',{name:'Forge A Campaign',exact:true}).click();await p.locator('#workspaceCampaignName').fill('Forge QA Created Campaign');await p.locator('#workspaceCampaignPartySize').fill('5');
 await p.locator('#workspaceCreateCampaignBtn').click();await p.locator('.forge-campaign-card').filter({hasText:'Forge QA Created Campaign'}).waitFor();
 assert.equal(await p.evaluate(()=>window.campaigns.find(c=>c.name==='Forge QA Created Campaign').ownerUid),'player-demo');
 await p.getByRole('button',{name:'Join A Campaign',exact:true}).click();await p.locator('#workspaceJoinCampaignCode').waitFor();await p.locator('#workspaceJoinCampaignCode').fill('123456789012');
 await p.getByRole('button',{name:'My Campaigns',exact:true}).click();
 const gm=p.locator('.forge-campaign-card').filter({hasText:'Shadows of Elarion'});await gm.locator('summary').click();await gm.locator('[data-campaign-action="details"]').click();await p.locator('#workspace-campaign-return').waitFor();
 assert.equal(await p.locator('#clean-grid.forge-campaign-gallery').count(),0);
 await p.screenshot({path:path.join(output,'campaign-management-mobile.png'),fullPage:true});
 await p.locator('#workspace-campaign-return').click();
 const player=p.locator('.forge-campaign-card').filter({hasText:'Altarin Expedition 6'});
 assert.match(await player.innerText(),/Player Campaign/);await player.locator('summary').click();assert.equal(await player.locator('[data-campaign-action="invitations"]').count(),0);
 await player.locator('[data-campaign-action="details"]').click();assert.equal(await p.locator('#workspaceCampaignDetailImage').count(),0);
 await p.locator('#workspace-campaign-return').click();await p.locator('.forge-campaign-card').filter({hasText:'Shadows of Elarion'}).press('Enter');await p.locator('.react-gm-dashboard').waitFor();
 console.log('PASS: campaign creation, Join UCN view, gallery, GM/Player management permissions and GM dashboard opening.');
 await p.close();
 const touch=await page(true);await touch.setViewportSize({width:390,height:844});await touch.evaluate(()=>window.AsteriaWorkspace.openDashboard('characters'));await touch.locator('[data-forge-character-id="kael"] .forge-character-image').tap();await touch.locator('.react-character-dashboard').waitFor();
 await touch.evaluate(()=>window.AsteriaWorkspace.openDashboard('campaigns'));await touch.locator('.forge-campaign-card').filter({hasText:'Shadows of Elarion'}).locator('.forge-character-image').tap();await touch.locator('.react-gm-dashboard').waitFor();await touch.close();
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'dimensions.json'),JSON.stringify(records,null,2));
 await browser.close();console.log('PASS: touch activation of both cards and no browser page errors.');process.exit(0);
})().catch(error=>{console.error(error);process.exit(1)});
