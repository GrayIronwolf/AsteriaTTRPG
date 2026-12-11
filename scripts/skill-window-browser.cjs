// Run with a local Firestore emulator and a built website, e.g.
// firebase emulators:exec --project demo-asteria --only firestore "node scripts/skill-window-browser.cjs"
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { FieldValue, getFirestore } = require('firebase-admin/firestore');
const { randomUUID } = require('node:crypto');

async function verify() {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^(127\.0\.0\.1|localhost):\d+$/);
  const { executeAction } = await import('../functions/handler.mjs');
  const port = Number(process.argv[2] || 8123);
  const base = 'http://127.0.0.1:' + port;
  require('./local-static-server.js');
  const app = initializeApp({projectId:'demo-asteria-skill-window'});
  const db = getFirestore(app);
  const campaign = db.doc('campaigns/demo-campaign');
  const student = campaign.collection('characters').doc('kael');
  const privateCopy = db.doc('users/player-demo/characters/kael');
  const sheet = {id:'kael', ownerUid:'player-demo', name:'Kael',
    skills:[{name:'Archery', rankName:'Initiate', costs:{sp:2}},
      {name:'Athletics',rankName:'Novice'}, {name:'History',rankName:'Master'}, {name:'Smithing',rankName:'Grandmaster'}],
    skillAffinities:{Archery:{locked:true,value:99,rank:'Grandmaster'},History:{locked:true,value:90,rank:'Master'}},
    skillProgress:{archery:{rankName:'Initiate',target:0,techniquesByRank:{
      Initiate:{name:'Range Finder',description:'**Effects**\n- Judge distance.\n---'}
    }}}};
  const teacher = {id:'lyra',name:'Lyra',ownerUid:'player-lyra',selectedSkills:[{name:'Archery',rankName:'Master'}]};
  const session = campaign.collection('liveSession').doc('current');
  await Promise.all([
    campaign.set({ownerUid:'gm-demo',playerUids:['player-demo','player-lyra'],party:['kael','lyra'],playerCharacterLinks:{kael:'player-demo',lyra:'player-lyra'}}),
    student.set(sheet), privateCopy.set(sheet), campaign.collection('characters').doc('lyra').set(teacher),
    session.set({status:'active'}),
    campaign.collection('systems').doc('gmWorkspace').set({world:{npcs:[
      {id:'tutor',name:'Tutor',trainerAvailable:true,trainerSkills:[{skill:'Archery',rank:'Master'}]}]}})
  ]);
  const call = (action,args) => executeAction(db,'player-demo',{action,args,requestId:randomUUID()},()=>FieldValue.serverTimestamp());
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const errors = [];
    page.on('pageerror', error => {errors.push(error.message); console.error(error.stack);});
    page.on('console', msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,1800));});
    page.setDefaultTimeout(12000);
    await page.route('**/*', route => new URL(route.request().url()).origin===base ? route.continue() : route.abort());
    await page.exposeFunction('callTraining',call);
    const openDashboard = async () => {
      await page.goto(base+'/?reactFixture=1');
      await page.waitForFunction(()=>window.AsteriaReactMigration?.available && window.AsteriaFirebase?.getUser()?.uid==='player-demo');
      const saved = (await student.get()).data();
      await page.evaluate(async ({saved,teacher})=>{
        const api=window.AsteriaFirebase;
        await api.saveCharacter('kael',saved);
        await api.saveCharacter('lyra',{...teacher,skills:teacher.selectedSkills});
        api.listSkillTrainers=(...args)=>window.callTraining('listSkillTrainers',args);
        api.rollSkillAffinity=(...args)=>window.callTraining('rollSkillAffinity',args);
        api.rollSkillTraining=(...args)=>window.callTraining('rollSkillTraining',args);
        window.AsteriaReactMigration.openCharacter('demo-campaign','kael');
      },{saved,teacher});
      await page.getByRole('button',{name:'Find dashboard page'}).click();
      await page.getByRole('region',{name:'Find dashboard pages'}).getByRole('button',{name:'Open Skills',exact:true}).click();
    };
    const openSkill = name => page.getByRole('button',{name:new RegExp('^'+name+',')}).dblclick();
    const dialog=page.getByRole('dialog');
    const close=()=>dialog.getByRole('button',{name:'Close dialog'}).click();
    const self=dialog.getByRole('button',{name:'Self Training',exact:true});
    const taught=dialog.getByRole('button',{name:'Teacher Training',exact:true});
    await openDashboard().catch(async error=>{console.error((await page.locator('body').innerText()).slice(-1800));throw error;});
    await openSkill('Athletics');
    assert.equal(await self.isDisabled(),true);
    const roll=dialog.getByRole('button',{name:'Roll Skill Affinity (D100)'});
    await roll.click();
    await dialog.locator('dt').filter({hasText:'D100 Skill Affinity'}).locator('..').getByText(/^(?:100|[1-9][0-9]?)$/).waitFor();
    const savedAffinity=(await student.get()).data().skillAffinityResults.athletics;
    assert.deepEqual((await privateCopy.get()).data().skillAffinityResults.athletics,savedAffinity);
    assert.equal(await dialog.getByRole('tab',{name:'Novice'}).getAttribute('data-current-rank'),'true');
    await close(); await openDashboard(); await openSkill('Athletics');
    assert.equal(await roll.count(),0);await close();
    for (const [width,height] of [[390,844],[768,1024],[1440,1000]]) {
      await page.setViewportSize({width,height}); await openSkill('Archery');
      await dialog.getByText(/Secondary Characteristic: Agility/).waitFor();
      const description=await dialog.locator('.asteria-mastery-description').innerText();
      assert.match(description,/particularly demanding techniques/i);
      assert.doesNotMatch(description,/\*\*|GM Notes|Maximum Techniques Known|Steady Draw|^#/m);
      assert.doesNotMatch(await dialog.locator('.asteria-mastery-technique').innerText(),/\*\*|---/);
      assert.equal(await self.isEnabled(),true); assert.equal(await taught.isEnabled(),true);
      const tabs=dialog.getByRole('tab');
      assert.equal(await tabs.count(),8);
      const geometry=await tabs.evaluateAll(nodes=>nodes.map(node=>{
        const r=node.getBoundingClientRect(), span=node.querySelector('span');
        const range=document.createRange(); range.selectNodeContents(span);
        return {top:r.top,height:r.height,width:r.width,label:range.getBoundingClientRect().width,lines:range.getClientRects().length};
      }));
      assert.equal(new Set(geometry.map(r=>r.top)).size,1);
      assert.ok(geometry.every(r=>r.height>=44 && r.height<=60 && r.lines===1 && r.label<=r.width),JSON.stringify(geometry));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await tabs.last().click();
      await dialog.getByText('Rank locked',{exact:true}).waitFor();
      assert.equal(await dialog.locator('.asteria-mastery-description').count(),0);
      assert.equal(await dialog.locator('.asteria-mastery-resources span').count(),3);
      assert.match(await dialog.locator('.resource-sp').innerText(),/SP\s+2/);
      assert.equal(await self.count(),0);
      await tabs.first().click(); assert.equal(await taught.count(),0);
      await close(); console.log('PASS skill layout and rank navigation at '+width+'px');
    }
    for(const [name,reason] of [['History',/D100 Skill Affinity/],['Smithing',/Grandmaster is the highest/]]) {
      await openSkill(name); assert.ok(await self.isDisabled()); assert.ok(await taught.isDisabled());
      await dialog.locator('.asteria-mastery-training-notice').filter({hasText:reason}).waitFor(); await close();
      assert.equal((await call('rollSkillTraining',['demo-campaign','kael',name,'self',''])).ok,false);
    }
    for (const teacherId of ['lyra','npc:tutor']) {
      await openSkill('Archery'); await taught.click();
      await dialog.getByRole('combobox').selectOption(teacherId);
      await dialog.getByRole('button',{name:'Roll D20 Training Check'}).click();
      await dialog.waitFor({state:'hidden'});
    }
    await openDashboard(); await openSkill('Archery');
    await dialog.getByText(/in 2 attempts/).waitFor();
    assert.deepEqual((await privateCopy.get()).data().skillProgress,(await student.get()).data().skillProgress);
    assert.deepEqual((await student.get()).data().skillAffinities,sheet.skillAffinities);
    await self.click(); await dialog.getByRole('button',{name:'Roll D20 Training Check'}).click();
    await dialog.waitFor({state:'hidden'});
    assert.equal((await student.get()).data().skillProgress.archery.training.mode,'self');
    await session.update({status:'paused'});
    await page.evaluate(()=>window.AsteriaFirebase.pauseLiveSession());
    await openSkill('Archery'); assert.ok(await self.isDisabled()); assert.ok(await taught.isDisabled());
    await dialog.getByText(/active campaign session/).waitFor();
    assert.equal((await call('rollSkillTraining',['demo-campaign','kael','Archery','self',''])).ok,false);
    await close(); assert.deepEqual(errors,[]);
    console.log('PASS self, player and NPC training, Firestore refresh, historical caps and paused session');
    const legacyProgress={name:'Alchemy',rank:4,rankName:'Journeyman',successes:0,target:20,updatedAt:''};
    const affinity={skills:{alchemy:{value:50,rank:'Journeyman',locked:true}}};
    const legacy={...sheet,skills:{Alchemy:1},character:{skills:['Alchemy']},skillProgress:{alchemy:legacyProgress},affinityRolls:affinity};
    await page.exposeFunction('callGMReview',(action,args)=>executeAction(db,'gm-demo',{action,args,requestId:randomUUID()},()=>FieldValue.serverTimestamp()));
    for(const width of [390,1440]){
      await Promise.all([student.set(legacy),privateCopy.set(legacy)]);
      await page.setViewportSize({width,height:900});
      await page.goto(base+'/?reactFixture=1');
      await page.waitForFunction(()=>window.AsteriaReactMigration?.available && window.AsteriaFirebase?.getUser()?.uid==='player-demo');
      await page.evaluate(()=>{
        for(const action of ['reconcileLegacySkillRanks','auditLegacySkillRanks','correctLegacySkillRank'])
          window.AsteriaFirebase[action]=(...args)=>window.callGMReview(action,args);
        window.AsteriaReactMigration.openGM('demo-campaign');
      });
      await page.getByRole('button',{name:'Find dashboard page'}).click();
      await page.getByRole('button',{name:'Open GM Character Tools',exact:true}).click();
      const audit=page.getByRole('button',{name:'Audit Selected Character'});
      await audit.click();
      const correct=page.getByRole('button',{name:'Confirm Novice Correction'});
      await correct.waitFor();
      assert.equal(await correct.isDisabled(),true);
      await page.getByRole('textbox',{name:'GM evidence'}).fill('Checked original sheet and session history.');
      page.once('dialog',d=>d.dismiss());await correct.click();
      assert.equal((await student.get()).data().skillProgress.alchemy.rank,4);
      page.once('dialog',d=>d.accept());await correct.click();
      await page.getByText('Skill restored to Novice; affinity preserved.',{exact:true}).waitFor();
      await audit.click();
      await page.getByText('No matching legacy promotion records found.').waitFor();
      for(const ref of [student,privateCopy]){
        const row=(await ref.get()).data();
        assert.equal(row.skillProgress.alchemy.rankName,'Novice');
        assert.deepEqual(row.affinityRolls,affinity);
        assert.equal(row.skillAffinityCorrections.length,1);
      }
      console.log('PASS GM audit, cancel, confirm and re-audit at '+width+'px');
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); await deleteApp(app); }
}
verify().then(()=>process.exit(0)).catch(error=>{console.error(error);process.exit(1);});
