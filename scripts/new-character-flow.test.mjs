import * as forgeSkills from '../src/state/forgeSkills.mjs';
import {fixtureAffinity} from './forge-affinity-fixture.mjs';
import {fillSkills,fillCharacteristics} from './character-forge-runtime.mjs';
import {forgeStats} from '../js/asteria-forge-characteristics.mjs';
import {forgeOrigin} from '../js/asteria-forge-origin.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import canonical from '../data/compendium.js';
import {buildReactRoute,parseReactRoute} from '../src/app/asteriaRoutes.mjs';

function workspaceMethod(name,dependencies) {
  const source=fs.readFileSync('js/clean-compendium.js','utf8');
  const start=source.indexOf(`  async function ${name}(`);
  const tail=source.slice(start+1),end=tail.search(/\n  (?:async )?function /);
  return Function(...Object.keys(dependencies),`${source.slice(start,start+1+end)};return ${name};`)(...Object.values(dependencies));
}

function linkRuntime(operation,character={id:'ty',ownerUid:'alice',name:'Ty',campaign:'Unassigned'}) {
  const campaign={id:'hello',name:'Hello',party:['old'],players:{alice:{characterIds:['old']}},playerCharacterLinks:{old:'alice'},characters:{old:{ownerUid:'alice'}}};
  const messages=[],saves=[],window={chars:{ty:structuredClone(character)},AsteriaFirebase:{getUser:()=>({uid:'alice'}),isReady:()=>true,linkCharacterToCampaign:operation},toast:message=>messages.push(message)};
  const link=workspaceMethod('linkCharacterToCampaign',{window,console:{warn(){}},findCampaign:()=>campaign,accountKey:()=> 'alice',byId:()=>null,
    storeAccountCampaign:value=>value,persistWorkspaceChange:reason=>saves.push(reason),renderCampaignDetail(){}});
  return {link,window,campaign,messages,saves};
}

test('link UI commits before changing local membership or scheduling background saves',async()=>{
  let finish;
  const h=linkRuntime(()=>new Promise(resolve=>{finish=resolve;}));
  const linking=h.link('hello','ty');
  assert.equal(h.window.chars.ty.sharedCampaignId,undefined);
  assert.deepEqual(h.campaign.party,['old']);assert.deepEqual(h.saves,[]);
  finish({...h.campaign,party:['old','ty']});
  assert.equal((await linking).id,'hello');
  assert.equal(h.window.chars.ty.sharedCampaignId,'hello');
  assert.deepEqual(h.saves,['workspace-character-linked']);
});

test('a failed link leaves an earlier campaign and character association intact',async()=>{
  const h=linkRuntime(async()=>{throw new Error('Connection lost');},{id:'ty',ownerUid:'alice',name:'Ty',campaign:'Previous',sharedCampaignId:'previous',linkedCampaignIds:['previous']});
  const before=JSON.stringify([h.campaign,h.window.chars]);
  assert.equal(await h.link('hello','ty'),null);
  assert.equal(JSON.stringify([h.campaign,h.window.chars]),before);
  assert.deepEqual(h.saves,[]);assert.ok(h.messages.includes('Connection lost'));
});

test('pending Forge campaign join remains available for retry until linking succeeds',async()=>{
  let clears=0,succeed=false;
  const consume=workspaceMethod('consumePendingCampaignJoin',{readPendingCampaignJoin:()=>({campaignId:'hello'}),findCampaign:()=>({id:'hello'}),
    clearPendingCampaignJoin:()=>clears++,linkCharacterToCampaign:async()=>succeed?{id:'hello'}:null});
  assert.equal(await consume('ty'),null);assert.equal(clears,0);
  succeed=true;assert.equal((await consume('ty')).id,'hello');assert.equal(clears,1);
});

function forgeRuntime(saveCharacter) {
  const messages=[],order=[];
  const window={AsteriaForgeSkills:forgeSkills,AsteriaForgeStats:forgeStats,crypto:globalThis.crypto,AsteriaForgeOrigin:forgeOrigin,chars:{},session:{uid:'alice'},ASTERIA_UNIVERSAL_COMPENDIUM_INDEX:canonical,
    AsteriaFirebase:{getUser:()=>({uid:'alice'}),isReady:()=>true,forgeAffinity:fixtureAffinity(canonical.entries,'alice'),saveCharacter},
    AsteriaWorkspace:{consumePendingCampaignJoin:async()=>{order.push('join');return {name:'Hello'};}},
    addEventListener(){},dispatchEvent(){},toast:message=>messages.push(message)};
  const context=vm.createContext({window,document:{readyState:'loading',addEventListener(){},getElementById(){return null;},querySelectorAll(){return [];},body:{dataset:{}}},localStorage:{getItem(){return null;},setItem(){}},CustomEvent:class{},console,URL,URLSearchParams,setTimeout,clearTimeout});
  vm.runInContext(fs.readFileSync('js/asteria-magic-data.js','utf8'),context);
  vm.runInContext(fs.readFileSync('js/character-access.js','utf8'),context);
  vm.runInContext(fs.readFileSync('js/compendium-registry.js','utf8'),context);
  // Content selection/roll validation has its own tests. Exercise the real
  // character construction and asynchronous persistence with valid selections.
  const source=fs.readFileSync('js/asteria-gameplay-systems.js','utf8').replace(/\}\)\(\);\s*$/,`render=()=>{};openCharacterForgeHub=()=>{};window.forgeTest={draft,editForgedCharacter,affinityAction,selectedAffinityItems,saveCharacterFromDraft,affinityRankForValue,normaliseAffinityRecord};})();`);
  vm.runInContext(source,context);
  const draft=window.forgeTest.draft();
  Object.assign(draft,{socialClass:'working',originSlug:'farmhand',raceSlug:'abyssborn-undien',classSlug:'artificer',classMode:'multi',extraClassSlugs:['bloodhunter'],skills:['Perception','Athletics','Stealth','Alchemy','Acrobatics','Tracking']});draft.details.name='Ty';
  draft.magicTypes=['Blood Magic','Life Magic','Earth Magic','Air Magic','Fire Magic'];
  draft.affinityRolls.magic=Object.fromEntries(['blood','life','earth','air','fire','water'].map(slug=>[slug+'-magic',{value:57,locked:true}]));
  fillCharacteristics(draft);
  return {window,messages,order,draft,save:window.forgeTest.saveCharacterFromDraft};
}
async function preparedForge(save){
  const h=forgeRuntime(save);
  await fillSkills(h.window.forgeTest,h.draft);
  return h;
}


test('Milestone 1.1: all 100 D100 skill rolls map to the approved eight-rank bands',()=>{
  const {window}=forgeRuntime(async()=>true);
  const expected=[
    ['Novice',1,10,-2],['Initiate',11,25,-1],['Apprentice',26,45,0],
    ['Journeyman',46,70,1],['Adept',71,85,2],['Expert',86,93,3],
    ['Master',94,98,4],['Grandmaster',99,100,5]
  ];
  for(const [label,min,max,modifier] of expected){
    for(let roll=min;roll<=max;roll++){
      const rank=window.forgeTest.affinityRankForValue(roll,'skills');
      assert.equal(rank.label,label,`D100 ${roll} rank`);
      assert.equal(rank.modifier,modifier,`D100 ${roll} modifier`);
      assert.equal(rank.min,min);
      assert.equal(rank.max,max);
    }
  }
  assert.equal(expected.reduce((total,[,min,max])=>total+max-min+1,0),100);
});

test('Milestone 1.1: magic D100 mapping remains unchanged',()=>{
  const {window}=forgeRuntime(async()=>true);
  const rank=window.forgeTest.affinityRankForValue;
  assert.equal(rank(85,'magic').label,'Master');
  assert.equal(rank(98,'magic').label,'Grandmaster');
  assert.equal(rank(85,'skills').label,'Adept');
  assert.equal(rank(98,'skills').label,'Master');
});

test('Milestone 1.1: locked legacy rolls and ranks remain intact pending migration',()=>{
  const {window}=forgeRuntime(async()=>true);
  const normalize=window.forgeTest.normaliseAffinityRecord;
  const item={kind:'skills',key:'athletics',title:'Athletics',type:'Skill'};
  const legacy=normalize({value:85,locked:true,rank:'Master',rankModifier:3,affinityRange:'85-97'},item);
  assert.equal(legacy.value,85);
  assert.equal(legacy.rank,'Master');
  assert.equal(legacy.rankModifier,3);
  assert.equal(legacy.affinityRange,'85-97');
  assert.equal(legacy.locked,true);
  const modern=normalize({value:85,locked:true,affinityVersion:2},item);
  assert.equal(modern.value,85);
  assert.equal(modern.rank,'Adept');
  assert.equal(modern.rankModifier,2);
  assert.equal(modern.affinityVersion,2);
});

test('Milestone 1.2: older locked caps stay unchanged and display GM review for discrepancies',()=>{
  const {window}=forgeRuntime(async()=>true);
  const item={kind:'skills',key:'athletics',title:'Athletics',type:'Skill'};
  const saved={value:85,locked:true,rank:'Master',rankModifier:3,affinityRange:'85-97'};
  const record=window.forgeTest.normaliseAffinityRecord(saved,item);
  assert.equal(record.value,85);
  assert.equal(record.rank,'Master');
  assert.equal(record.rankModifier,3);
  assert.equal(record.locked,true);
  assert.equal(record.migrationReview.status,'gm-review-required');
  assert.equal(record.migrationReview.historicalRank,'Master');
  assert.equal(record.migrationReview.proposedRank,'Adept');
  assert.equal(record.migrationReview.originalD100,85);
  assert.equal(saved.migrationReview,undefined,'source record must not be mutated');
});

test('Milestone 1.2: older records without rank labels recover the old seven-rank cap',()=>{
  const {window}=forgeRuntime(async()=>true);
  const item={kind:'skills',key:'stealth',title:'Stealth',type:'Skill'};
  const record=window.forgeTest.normaliseAffinityRecord({value:98,locked:true},item);
  assert.equal(record.value,98);
  assert.equal(record.rank,'Grandmaster');
  assert.equal(record.affinityRange,'98-100');
  assert.equal(record.rankModifier,4);
  assert.equal(record.migrationReview.proposedRank,'Master');
});

test('Milestone 1.2: unlock/relock preserves legacy cap rather than opting into Option B',()=>{
  const {window}=forgeRuntime(async()=>true);
  const item={kind:'skills',key:'athletics',title:'Athletics',type:'Skill'};
  const previous={value:85,locked:true,rank:'Master',affinityRange:'85-97',rankModifier:3};
  const unlocked=window.forgeTest.normaliseAffinityRecord({...previous,locked:false},item);
  assert.equal(unlocked.value,85);
  assert.equal(unlocked.rank,'Master');
  assert.equal(unlocked.affinityVersion,1);
  const relocked=window.forgeTest.normaliseAffinityRecord({...unlocked,locked:true},item);
  assert.equal(relocked.value,85);
  assert.equal(relocked.rank,'Master');
  assert.equal(relocked.rankModifier,3);
  assert.equal(relocked.migrationReview.proposedRank,'Adept');
});

test('Milestone 1.2: matching legacy caps do not require review and modern caps stay modern',()=>{
  const {window}=forgeRuntime(async()=>true);
  const item={kind:'skills',key:'archery',title:'Archery',type:'Skill'};
  const same=window.forgeTest.normaliseAffinityRecord({value:95,locked:true,rank:'Master'},item);
  assert.equal(same.rank,'Master');
  assert.equal(same.migrationReview,undefined);
  const modern=window.forgeTest.normaliseAffinityRecord({value:85,locked:true,affinityVersion:2},item);
  assert.equal(modern.rank,'Adept');
  assert.equal(modern.migrationReview,undefined);
  assert.equal(modern.affinityVersion,2);
  const magic=window.forgeTest.normaliseAffinityRecord({value:85,locked:true,rank:'Master'}, {...item,kind:'magic'});
  assert.equal(magic.rank,'Master');
  assert.equal(magic.migrationReview,undefined);
});

test('Forge waits for Firebase before linking and uses the canonical multiclass sheet',async()=>{
  let finish,submitted;
  const h=await preparedForge((id,character)=>{submitted={id,character};return new Promise(resolve=>{finish=resolve;});});
  const saving=h.save();await new Promise(resolve=>setImmediate(resolve));assert.ok(submitted);assert.deepEqual(h.order,[]);
  assert.equal(submitted.character.ownerUid,'alice');assert.equal(submitted.character.klass,'Artificer / Bloodhunter');
  finish(true);await saving;
  assert.deepEqual(h.order,['join']);assert.match(h.messages.at(-1),/Ty linked to Hello/);
});

test('Forge retains the draft and ID when saving fails, without claiming a successful campaign link',async()=>{
  const h=await preparedForge(async()=>false);
  assert.equal(await h.save(),false);const id=h.window.forgeTest.draft().originCreationId;
  assert.ok(id);assert.equal(h.window.forgeTest.draft().details.name,'Ty');assert.equal(h.window.chars[id],undefined);assert.deepEqual(h.order,[]);
  assert.match(h.messages.at(-1),/Firebase could not save/);
  assert.equal(await h.save(),false);assert.deepEqual(Object.keys(h.window.chars),[]);assert.equal(h.window.forgeTest.draft().originCreationId,id);
});

test('Forge loads required rules before constructing or saving a character',async()=>{
  let release,saves=0;
  const h=await preparedForge(async()=>{saves++;return true;});
  h.window.AsteriaContent={...h.window.AsteriaContent,domainsReady:()=>false,ensureDomains:()=>new Promise(resolve=>{release=resolve;})};
  const pending=h.save();
  assert.deepEqual(Object.keys(h.window.chars),[]);assert.equal(saves,0);
  release();await pending;assert.equal(saves,1);
});

test('a failed rule download cannot create an incomplete character snapshot',async()=>{
  let saves=0;
  const h=await preparedForge(async()=>{saves++;return true;});
  h.window.AsteriaContent={...h.window.AsteriaContent,domainsReady:()=>false,ensureDomains:async()=>{throw new Error('Network unavailable');}};
  assert.equal(await h.save(),false);
  assert.deepEqual(Object.keys(h.window.chars),[]);assert.equal(saves,0);
  assert.match(h.messages.at(-1),/rules could not load/);
});

test('owned dashboard routes need no campaign and preserve normal campaign URLs',()=>{
  const owned={type:'owned-character',campaignId:'',characterId:'Ty / Test'};
  assert.deepEqual(parseReactRoute(buildReactRoute(owned)),owned);
  const linked={type:'character',campaignId:'hello',characterId:'old'};
  assert.deepEqual(parseReactRoute(buildReactRoute(linked)),linked);
  assert.throws(()=>buildReactRoute({type:'character',characterId:'ty'}),/campaign ID/);
  assert.throws(()=>buildReactRoute({type:'owned-character'}),/character ID/);
});

function repairUI(operation) {
  const button={disabled:false},status={textContent:''},sheet={hp:[27,200],ownerUid:'alice'};
  const nodes={workspaceRepairCharacterBtn:button,workspaceRepairStatus:status,workspaceRepairCharacter:{value:'mako'}};
  let refreshes=0;
  const window={AsteriaForgeSkills:forgeSkills,AsteriaForgeStats:forgeStats,crypto:globalThis.crypto,AsteriaForgeOrigin:forgeOrigin,chars:{mako:sheet},AsteriaFirebase:{isReady:()=>true,repairCampaignCharacterLink:operation},AsteriaDataSync:{refreshCampaigns:async()=>refreshes++}};
  const repair=workspaceMethod('repairCharacterCampaignLink',{window,byId:id=>nodes[id]});
  return {button,status,sheet,repair,refreshes:()=>refreshes};
}
test('owner link repair UI waits for server verification and leaves saved sheets intact',async()=>{
  let finish;
  const h=repairUI(()=>new Promise(resolve=>{finish=resolve}));const before=JSON.stringify(h.sheet);
  const pending=h.repair('campaign');assert.equal(h.button.disabled,true);assert.equal(h.refreshes(),0);
  finish({ok:true});await pending;assert.equal(h.button.disabled,false);assert.equal(h.refreshes(),1);
  assert.match(h.status.textContent,/Link repaired/);assert.equal(JSON.stringify(h.sheet),before);
});
test('owner link repair UI shows rejection and permits retry without local ownership changes',async()=>{
  const h=repairUI(async()=>({ok:false,error:'Only the existing character owner can repair this link.'}));
  await h.repair('campaign');assert.equal(h.refreshes(),0);assert.equal(h.button.disabled,false);
  assert.match(h.status.textContent,/existing character owner/);assert.equal(h.sheet.ownerUid,'alice');
});

test('Forge edits preserve the private identity and both campaign link formats',async()=>{
  const h=await preparedForge(async()=>true);
  const id=await h.save();
  Object.assign(h.window.chars[id],{sourceCharacterId:id,sharedCampaignId:'legacy',linkedCampaignIds:['legacy','v2'],campaignCharacterIds:{v2:'reserved-id'}});
  h.window.forgeTest.editForgedCharacter(id);
  let submitted;
  h.window.AsteriaFirebase.saveCharacter=async(_id,character)=>{submitted=character;return true;};
  await h.save();
  assert.equal(submitted.ownerUid,'alice');assert.equal(submitted.sourceCharacterId,id);
  assert.equal(submitted.sharedCampaignId,'legacy');
  assert.deepEqual(Array.from(submitted.linkedCampaignIds),['legacy','v2']);
  assert.equal(submitted.campaignCharacterIds?.v2,'reserved-id');
});

test('Forge surfaces actionable permission errors and retries the same character ID',async()=>{
  const ids=[];
  const h=await preparedForge(async(id)=>{ids.push(id);throw Object.assign(new Error('denied'),{code:'permission-denied'});});
  assert.equal(await h.save(),false);
  assert.match(h.messages.at(-1),/Firebase denied the save/);
  h.window.AsteriaFirebase.saveCharacter=async(id)=>{ids.push(id);return true;};
  await h.save();
  assert.equal(ids.length,2);assert.equal(ids[0],ids[1]);
  assert.equal(Object.keys(h.window.chars).length,1);
});

test('Forge waits for authenticated readiness without modifying the draft',async()=>{
  let saves=0;
  const h=await preparedForge(async()=>{saves++;return true;});
  h.window.AsteriaFirebase.isReady=()=>false;
  assert.equal(await h.save(),false);
  assert.equal(saves,0);assert.equal(Object.keys(h.window.chars).length,0);
  assert.equal(h.draft.details.name,'Ty');assert.match(h.messages.at(-1),/Sign in and wait/);
});

test('Forge does not join campaigns or reset the new account draft after an in-flight account change',async()=>{
  let finish;
  const h=await preparedForge(()=>new Promise(resolve=>{finish=resolve;}));
  const saving=h.save();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(typeof finish,'function');
  h.window.AsteriaFirebase.getUser=()=>({uid:'bob'});
  finish(true);await saving;
  assert.deepEqual(h.order,[]);
  assert.match(h.messages.at(-1),/saved to the original account/);
});

test('a pending campaign join exception cannot hide a successful personal save',async()=>{
  const h=await preparedForge(async()=>true);
  h.window.AsteriaWorkspace.consumePendingCampaignJoin=async()=>{throw new Error('Campaign offline');};
  await h.save();
  assert.match(h.messages.at(-1),/Character saved: Ty.*campaign link.*retry/i);
  assert.equal(Object.keys(h.window.chars).length,1);
});


test('a campaign request still awaiting approval does not claim membership or repeat creation',async()=>{
  const h=await preparedForge(async()=>true);
  const pending={campaignId:'hello'};
  h.window.AsteriaWorkspace.consumePendingCampaignJoin=workspaceMethod('consumePendingCampaignJoin',{
    readPendingCampaignJoin:()=>pending,findCampaign:()=>({id:'hello'}),clearPendingCampaignJoin(){},
    linkCharacterToCampaign:async(_cid,_id,options)=>{options.onStatus('pending');return {id:'hello',name:'Hello'};}
  });
  const id=await h.save();
  assert.equal(h.window.chars[id].sharedCampaignId,undefined);
  assert.match(h.messages.at(-1),/awaiting GM approval/);
  assert.doesNotMatch(h.messages.at(-1),/linked to/i);
  assert.equal(await h.window.AsteriaWorkspace.consumePendingCampaignJoin('other'),null);
});

test('Forge saves only server-confirmed caps at Novice and rejects client-supplied D100 results',async()=>{
  let submitted;
  const h=await preparedForge(async(_id,character)=>{submitted=character;return true;});
  const original=structuredClone(h.draft.affinityRolls.skills);
  for(const name of h.draft.skills){
    const key=name.toLowerCase();
    h.draft.affinityRolls.skills[key]={value:100,locked:true,affinityVersion:2};
  }
  assert.equal(await h.save(),false);
  assert.equal(submitted,undefined);
  h.draft.affinityRolls.skills=original;
  await h.save();
  assert.ok(submitted);
  for(const name of ['Perception','Athletics','Stealth','Alchemy','Acrobatics','Tracking']){
    const key=name.toLowerCase();
    assert.equal(submitted.skills[name],1);
    assert.equal(submitted.skillProgress[key].rankName,'Novice');
    assert.equal(submitted.skillProgress[key].rank,1);
    assert.deepEqual(submitted.affinityRolls.skills[key],original[key]);
    assert.deepEqual(submitted.skillAffinities[key],original[key]);
  }
});

test('M6.7: Forge edit preserves acquired skills, named ranks, training, techniques and historical caps',async()=>{
  const h=await preparedForge(async()=>true);
  const id=await h.save();
  const existing=h.window.chars[id];
  const skillProgress={rank:6,rankName:'Expert',training:{successes:2,attempts:3},techniquesByRank:{Initiate:{id:'technique-1'}}};
  const historicalCap={value:85,locked:true,rank:'Master',affinityVersion:1};
  existing.skills=[{name:'Athletics',rank:6,rankName:'Expert'},{name:'Archery',rank:2,rankName:'Initiate'},...['Perception','Stealth','Alchemy'].map(name=>({name,rank:1,rankName:'Novice'}))];
  existing.skillProgress.athletics=skillProgress;
  existing.affinityRolls.skills.athletics=historicalCap;
  h.window.forgeTest.editForgedCharacter(id);
  let submitted;
  h.window.AsteriaFirebase.saveCharacter=async(_id,character)=>{submitted=character;return true;};
  await h.save();
  assert.equal(submitted.skills.find(r=>r.name==='Athletics').rankName,'Expert');
  assert.equal(submitted.skills.find(r=>r.name==='Archery').rankName,'Initiate');
  assert.equal(JSON.stringify(submitted.skillProgress.athletics),JSON.stringify(skillProgress));
  assert.equal(JSON.stringify(submitted.affinityRolls.skills.athletics),JSON.stringify(historicalCap));
});
