/* Opt-in browser regressions. Run after npm run build, with Playwright available. */
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES ? path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES,'playwright') : 'playwright');
require('./local-static-server.js');
const base=`http://127.0.0.1:${process.argv[2]||8123}/`;
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{}),args:['--no-sandbox']});
 const errors=[];
 async function page({restoredSession=false,...options}={}){
  const p=await browser.newPage({viewport:{width:1440,height:1000},...options});
  p.setDefaultTimeout(20000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  if(restoredSession) await p.route('**/js/auth-bridge.js*',async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+"\nwindow.AsteriaAuthBridge.setSession({uid:'player-demo',username:'Player',characters:[]},{uid:'player-demo',email:'player@example.com'});"});
  });
  return p;
 }
 // Home Guard discards restored hashes except for invitations. Assert the
 // fresh-entry policy, then follow the requested route inside the running site.
 async function followRoute(p,url,reload=false){
  if(reload)await p.reload({waitUntil:'networkidle'});
  else await p.goto(url,{waitUntil:'networkidle'});
  await p.locator('#home.show').waitFor();
  assert.equal(await p.evaluate(()=>location.hash),'');
  await p.goto(url);
 }
 const guest=await page();const requested=[];guest.on('request',r=>requested.push(r.url()));
 await guest.goto(base,{waitUntil:'networkidle'});
 await guest.waitForFunction(()=>window.AsteriaReactMigration?.available);
 assert.equal(requested.some(url=>url.includes('/compendium-parts/')||/\/data\/compendium(?:-handbook)?\.js/.test(url)),false);
 await guest.evaluate(()=>window.AsteriaLibrary.open({search:'A craftsman learns a trade'}));
 await guest.locator('#compendiumLibrary').getByText('Artificer Discipline',{exact:true}).waitFor();
 assert.equal(requested.some(url=>url.includes('/compendium-parts/')),false);
 await guest.evaluate(()=>window.asteriaHardHome());
 assert.equal(requested.some(url=>url.includes('asteria-react-mountDashboard')||/react-dist\/asteria-react(?:-royal-relic-v2)?\.css/.test(url)),false);
 await guest.getByRole('button',{name:'Open Handbook',exact:true}).click();
 await guest.getByText('Rule of Cool',{exact:true}).dblclick();
 await guest.waitForFunction(()=>document.getElementById('workspace')?.textContent.includes('GM-approved'));
 assert.match(await guest.locator('#workspace').innerText(),/GM-approved/);
 assert.equal(requested.filter(url=>url.includes('/compendium-parts/')).length,1);
 assert.ok(requested.filter(url=>url.includes('/compendium-parts/')).every(url=>url.includes('/handbook-')));
 await guest.evaluate(()=>{const b=document.createElement('button');b.id='dynamic-home';b.textContent='Home';document.body.appendChild(b);});
 await guest.locator('#dynamic-home').evaluate(el=>el.click());
 await guest.locator('#home.show').waitFor();
 await guest.evaluate(()=>{
  const host=document.createElement('div');host.id='dynamic-loading-test';
  host.innerHTML='<button id="dynamic-handbook" data-workspace-section="Asteria Handbook">Read Handbook</button><div id="dynamic-card" class="card" style="position:absolute">Added later</div>';
  document.getElementById('home').appendChild(host);
 });
 // The current static card skin supersedes the mouse-following BorderGlow layer.
 // Check the actual position and rendered decoration on dynamically inserted cards.
 const card=await guest.locator('#dynamic-card').evaluate(el=>{
  const style=getComputedStyle(el);
  return {position:style.position,background:style.backgroundColor,border:style.borderTopWidth,shadow:style.boxShadow};
 });
 assert.equal(card.position,'absolute');
 assert.notEqual(card.background,'rgba(0, 0, 0, 0)');
 assert.ok(parseFloat(card.border)>0);
 assert.notEqual(card.shadow,'none');
 await guest.locator('#dynamic-handbook').evaluate(el=>el.click());
 await guest.getByText('Rule of Cool',{exact:true}).waitFor();
 assert.equal(requested.some(url=>url.includes('asteria-react-mountDashboard')||/react-dist\/asteria-react(?:-royal-relic-v2)?\.css/.test(url)),false);
 console.log('PASS: Home/Handbook avoid dashboard runtime; dynamic Home, workspace controls and card decoration remain functional.');
 await guest.close();

 const restored=await page({restoredSession:true});
 await restored.goto(base,{waitUntil:'networkidle'});
 assert.equal(await restored.evaluate(()=>window.AsteriaAuthBridge.getSession().uid),'player-demo');
 await restored.locator('#home.show').waitFor();
 await restored.reload({waitUntil:'networkidle'});
 await restored.locator('#home.show').waitFor();
 // Emulate the real automatic Firebase character-load event after startup.
 // Its listener must not render Character Forge or remove the Home view.
 await restored.evaluate(()=>window.dispatchEvent(new CustomEvent('asteria:owned-characters-loaded',{detail:{uid:'player-demo'}})));
 await restored.locator('#home.show').waitFor();
 assert.equal(await restored.locator('#workspace.show').count(),0);
 await restored.evaluate(()=>window.AsteriaWorkspace.openDashboard('characters'));
 await restored.locator('#workspace.show .character-forge-hub').waitFor();
 await restored.evaluate(()=>window.AsteriaAuthBridge.setSession({username:'Updated'},{uid:'player-demo'}));
 await restored.locator('#workspace.show .character-forge-hub').waitFor();
 await restored.locator('.asteria-header-brand').evaluate(el=>el.click());
 await restored.locator('#home.show').waitFor();
 assert.equal(await restored.evaluate(()=>window.location.hash),'');
 await restored.evaluate(()=>window.dispatchEvent(new CustomEvent('asteria:owned-characters-loaded',{detail:{uid:'player-demo'}})));
 await restored.locator('#home.show').waitFor();
 assert.equal(await restored.locator('#workspace.show').count(),0);
 // The core shell also supports Home if the early guard is unavailable.
 await restored.evaluate(()=>{window.AsteriaWorkspace.openDashboard('characters');window.asteriaHardHome=null;window.goHome();});
 await restored.locator('#home.show').waitFor();
 console.log('PASS: restored login and reload stay on Home; profile sync preserves Forge; both Home routes return to Home.');
 await restored.close();

 for(const [hash,selector] of [['#/compendium','#compendiumLibrary.show'],['#/join/123456789012','#workspaceJoinCampaignCode']]){
  const saved=await page({restoredSession:true});
  if(hash.includes('/join/')){
   await saved.goto(base+hash,{waitUntil:'networkidle'});
   assert.equal(await saved.evaluate(()=>location.hash),hash);
   await saved.getByRole('button',{name:'Join A Campaign',exact:true}).click();
  }else await followRoute(saved,base+hash);
  await saved.locator(selector).waitFor();
  await saved.evaluate(()=>window.AsteriaAuthBridge.setSession({username:'Updated'},{uid:'player-demo'}));
  await saved.locator(selector).waitFor();
  assert.equal(await saved.evaluate(()=>window.location.hash),hash);
  if(hash.includes('/join/'))assert.equal(await saved.locator(selector).inputValue(),'123456789012');
  await saved.close();
 }
 console.log('PASS: restored login preserves Compendium bookmarks and campaign invitation codes.');

 const mobile=await page();
 await mobile.goto(base,{waitUntil:'networkidle'});
 for(const width of [320,360,390,430,768,900,1024,1440,1920]){
  await mobile.setViewportSize({width,height:900});
  const layout=await mobile.evaluate(()=>{
   const hero=document.querySelector('#home .asteria-home-introduction');
   const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,height:r.height};};
   return {overflow:document.documentElement.scrollWidth>innerWidth,text:rect(hero.querySelector('p:not(.eyebrow)')),buttons:[...document.querySelectorAll('#home button')].filter(el=>el.getClientRects().length).map(rect),label:rect(hero.querySelector('h2'))};
  });
  assert.equal(layout.overflow,false,`Home overflow at ${width}px`);
  assert.ok(layout.text.width>=230,`Home text too narrow at ${width}px`);
  for(const button of layout.buttons){
   assert.ok(button.left>=0&&button.right<=width,`Home button outside ${width}px`);
   if(width<=900)assert.ok(button.height>=44,`Home tap target too short at ${width}px`);
  }
  assert.ok(layout.label.right<=width,`Home title outside ${width}px`);
 }
 console.log('PASS: readable Home, contained title and comfortable phone controls across 320–1920px.');
 await mobile.close();

 const race=await page();const raceParts=[];race.on('request',r=>{if(r.url().includes('/compendium-parts/'))raceParts.push(r.url());});
 const raceRoute=base+'#/compendium/race/cavern-sprite?tab=Racial+Sheet';
 await followRoute(race,raceRoute);
 await race.locator('.codex-tab-window').getByText('Natural Armour Class (NAC): 5',{exact:false}).waitFor();
 assert.equal(raceParts.length,1);assert.ok(raceParts.every(url=>url.includes('/race-')));
 await followRoute(race,raceRoute,true);
 await race.locator('.codex-tab-window').getByText('Natural Armour Class (NAC): 5',{exact:false}).waitFor();
 console.log('PASS: reopening a race link after fresh entry and refresh loads the full sheet and tab.');await race.close();

 const delayed=await page();let releaseContent;
 const contentGate=new Promise(resolve=>{releaseContent=resolve;});
 await delayed.route('**/data/compendium-parts/*.json',async r=>{await contentGate;await r.continue();});
 await delayed.goto(base,{waitUntil:'networkidle'});
 await delayed.evaluate(()=>window.AsteriaUniversalCompendium.openEntryBySlug('Rule of Cool'));
 await delayed.locator('.compendium-loading [role="status"]').waitFor();
 await delayed.evaluate(()=>window.asteriaHardHome());releaseContent();
 await delayed.waitForFunction(()=>window.AsteriaContent.isLoaded('Rule of Cool'));
 await delayed.locator('#home.show').waitFor();
 assert.equal(await delayed.evaluate(()=>window.location.hash),'');
 console.log('PASS: a slow content download cannot pull the user away from Home.');await delayed.close();

 const retry=await page();let failContent=true;
 await retry.route('**/data/compendium-parts/*.json',r=>failContent?r.abort():r.continue());
 await retry.goto(base,{waitUntil:'networkidle'});
 await retry.evaluate(()=>window.AsteriaUniversalCompendium.openEntryBySlug('Rule of Cool'));
 await retry.getByRole('button',{name:'Try again',exact:true}).waitFor();failContent=false;
 await retry.getByRole('button',{name:'Try again',exact:true}).click();
 await retry.locator('.codex-tab-window').getByText('GM-approved',{exact:false}).first().waitFor();
 console.log('PASS: failed content download offers a working retry.');await retry.close();

 const forge=await page();
 await forge.goto(base+'?reactFixture=1',{waitUntil:'networkidle'});
 await forge.waitForFunction(()=>window.AsteriaGameplay&&window.AsteriaReactMigration?.available);
 await forge.evaluate(()=>window.AsteriaGameplay.openCharacterCreator());
 await forge.locator('.phase3-creator').waitFor();
 assert.equal(await forge.evaluate(()=>window.AsteriaContent.domainsReady(['race','class'])),true);
 assert.equal(await forge.evaluate(()=>window.AsteriaContent.domainsReady(['talent'])),false);
 assert.equal(await forge.locator('[data-phase3-step="1"]').isDisabled(),true);
 await forge.locator('[data-forge-race-family]').first().click();
 await forge.locator('[data-phase3-race]').first().click();
 await forge.locator('[data-phase3-step="1"]').click();
 await forge.waitForFunction(()=>window.AsteriaContent.domainsReady(['talent']));
 await forge.locator('.phase3-creator').waitFor();
 assert.ok(await forge.evaluate(()=>window.AsteriaContent.entries('talent').every(entry=>entry.body&&entry.metadata.rankDetails.length===5)));
 console.log('PASS: Forge loads complete racial rules and all five talent ranks before their steps.');await forge.close();

 const p=await page();const chunks=[];p.on('request',r=>{if(r.url().includes('mountDashboard'))chunks.push(r.url());});
 await p.goto(base+'?reactFixture=1',{waitUntil:'networkidle'});
 await p.waitForFunction(()=>window.AsteriaReactMigration?.available&&window.AsteriaFirebase?.getUser()?.uid==='player-demo');
 assert.equal(chunks.length,0);
 await p.evaluate(()=>window.AsteriaReactMigration.openCharacter('demo-campaign','kael'));
 await p.locator('.react-character-dashboard').waitFor();
 await p.getByRole('button',{name:'Inventory',exact:true}).click();
 await p.getByRole('button',{name:'Open Inventory & Equipment',exact:true}).click();
 await p.locator('.react-inventory-workspace').waitFor();
 await p.evaluate(()=>window.AsteriaReactMigration.openGM('demo-campaign'));
 await p.locator('.react-gm-dashboard').waitFor();
 await p.evaluate(()=>window.AsteriaReactMigration.openCharacter('demo-campaign','kael'));
 await p.locator('.react-character-dashboard').waitFor();
 // Production splits the dashboard runtime and its styles into hashed assets.
 assert.equal(chunks.filter(url=>new URL(url).pathname.endsWith('.js')).length,1,chunks.join(', '));
 assert.equal(chunks.filter(url=>new URL(url).pathname.endsWith('.css')).length,1,chunks.join(', '));
 assert.equal(chunks.length,2);
 await p.setViewportSize({width:390,height:844});
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 console.log('PASS: first dashboard load, character/inventory/GM navigation, one runtime load, mobile sizing.');
 await p.close();

 const direct=await page({restoredSession:true});
 await followRoute(direct,base+'?reactFixture=1#/react/owned-character/kael');
 await direct.locator('.react-character-dashboard').waitFor();
 const characterRoute=await direct.evaluate(()=>window.location.hash);
 await direct.evaluate(()=>window.AsteriaAuthBridge.setSession({username:'Updated'},{uid:'player-demo'}));
 await direct.locator('.react-character-dashboard').waitFor();
 assert.equal(await direct.evaluate(()=>window.location.hash),characterRoute);
 console.log('PASS: owned-character route survives profile sync.');await direct.close();

 const slow=await page();let release;
 const gate=new Promise(resolve=>{release=resolve;});
 await slow.route('**/react-dist/asteria-react-mountDashboard*.js',async r=>{await gate;await r.continue();});
 await slow.goto(base+'?reactFixture=1',{waitUntil:'networkidle'});
 await slow.waitForFunction(()=>window.AsteriaReactMigration?.available);
 await slow.evaluate(()=>window.AsteriaReactMigration.openCharacter('demo-campaign','kael'));
 await slow.locator('#asteriaReactRoot [role="status"]').waitFor();
 await slow.evaluate(()=>window.asteriaHardHome());
 const loaded=slow.waitForResponse(r=>r.url().includes('asteria-react-mountDashboard') && r.url().endsWith('.js'));
 release();
 await loaded;
 await slow.waitForTimeout(500);
 assert.equal(await slow.locator('#reactDashboard.show').count(),0);
 assert.equal(await slow.evaluate(()=>window.location.hash),'');
 console.log('PASS: Home navigation during a slow dashboard download stays on Home.');await slow.close();

 const fail=await page();let blocked=true;
 await fail.route('**/react-dist/asteria-react-mountDashboard*.js',r=>blocked?r.abort():r.continue());
 await followRoute(fail,base+'?reactFixture=1#/react/character/demo-campaign/kael');
 await fail.getByRole('button',{name:'Reload dashboard',exact:true}).waitFor();blocked=false;
 await Promise.all([
  fail.waitForEvent('domcontentloaded'),
  fail.getByRole('button',{name:'Reload dashboard',exact:true}).click()
 ]);
 await fail.waitForLoadState('networkidle');
 await fail.waitForFunction(()=>window.AsteriaReactMigration?.available&&window.AsteriaFirebase?.getUser()?.uid==='player-demo');
 await fail.locator('#home.show').waitFor();
 assert.equal(await fail.evaluate(()=>location.hash),'');
 await fail.goto(base+'?reactFixture=1#/react/character/demo-campaign/kael');
 await fail.locator('.react-character-dashboard').waitFor();
 console.log('PASS: failed dashboard download reports a recoverable error; reload succeeds.');await fail.close();
 if(process.env.ASTERIA_PREVIOUS_HTML){
  const previous=require('node:fs').readFileSync(process.env.ASTERIA_PREVIOUS_HTML,'utf8');
  const cached=await page();
  await cached.route(url=>url.pathname==='/',r=>r.fulfill({status:200,contentType:'text/html',body:previous}));
  await cached.goto(base+'?reactFixture=1',{waitUntil:'networkidle'});
  await cached.waitForFunction(()=>window.AsteriaReactMigration?.available);
  await cached.evaluate(()=>window.AsteriaReactMigration.openCharacter('demo-campaign','kael'));
  await cached.getByRole('button',{name:'Inventory',exact:true}).click();
  await cached.getByRole('button',{name:'Open Inventory & Equipment',exact:true}).click();
  await cached.locator('.react-inventory-workspace').waitFor();
  console.log('PASS: cached previous HTML works with retained full data and React assets.');
  await cached.close();
 }
 assert.deepEqual(errors,[]);
 await browser.close();console.log('PASS: no unexpected browser page errors.');process.exit(0);
})().catch(error=>{console.error(error);process.exit(1)});
