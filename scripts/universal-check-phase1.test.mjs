import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {universalCheckAction} from '../functions/universalCheckCommands.mjs';
import {UNIVERSAL_CHECK_RANKS,universalAutomaticModifiers,universalCheckOutcome,
  universalDiceChoice,universalGroupAdjudication,universalSkillRankModifier} from '../src/state/universalCheckModel.mjs';

function fixture(){
  const campaign={id:'campaign',ownerUid:'gm',membershipSchemaVersion:2,
    playerCharacterLinks:{a:'alice',b:'bob',c:'cara'}};
  const sheet=(id,uid)=>({id,ownerUid:uid,sharedCampaignId:'campaign',
    name:id,characteristics:{dexterity:60,strength:40},
    skills:[{name:'Stealth',rankName:'Expert',primaryStat:'dexterity'}],
    sp:[10,20]});
  const store=new Map([['campaigns/campaign',campaign]]);
  for(const [uid,role] of [['alice','player'],['bob','player'],['cara','player'],['co','co-gm']]){
    store.set('campaigns/campaign/members/'+uid,{uid,role,campaignId:'campaign',status:'active'});
  }
  for(const [id,uid] of [['a','alice'],['b','bob'],['c','cara']])
    store.set('campaigns/campaign/characters/'+id,sheet(id,uid));
  const db={store,doc:path=>({path}),async runTransaction(fn){
    const pending=new Map();
    const tx={
      async get(ref){const value=store.get(ref.path);return {exists:value!==undefined,
        data:()=>structuredClone(value)};},
      create(ref,value){if(store.has(ref.path)||pending.has(ref.path))throw Error('Duplicate document');
        pending.set(ref.path,structuredClone(value));},
      update(ref,patch){const value=pending.get(ref.path)||store.get(ref.path);
        if(!value)throw Error('Missing document');
        pending.set(ref.path,{...structuredClone(value),...structuredClone(patch)});}
    };
    const result=await fn(tx);
    for(const [key,value] of pending)store.set(key,value);
    return result;
  }};
  return db;
}
const command=(db,uid,action,values={},operationId=randomUUID())=>universalCheckAction(db,uid,{
  campaignId:'campaign',action,operationId,...values
},()=>new Date('2026-11-14T00:00:00.000Z'));
const create=(db,extra={})=>command(db,'gm','create',{type:'skill',characterId:'a',skill:'Stealth',
  characteristic:'dexterity',dc:15,...extra});
const row=(db,id)=>db.store.get('campaigns/campaign/checkRequests/'+id);
const group=(db,id)=>db.store.get('campaigns/campaign/checkGroups/'+id);

test('approved rank table and modifier breakdown use characteristic tiers, not raw scores',()=>{
  assert.deepEqual(Object.values(UNIVERSAL_CHECK_RANKS),[-2,-1,0,1,2,3,4,5]);
  assert.equal(universalSkillRankModifier('Expert'),3);
  assert.throws(()=>universalSkillRankModifier(4),/legacy numeric/);
  const character=fixture().store.get('campaigns/campaign/characters/a');
  const result=universalAutomaticModifiers(character,{skill:'Stealth',characteristic:'dexterity'});
  assert.equal(result.total,6);
  assert.equal(result.entries[0].value,3);
  assert.equal(result.entries[1].value,3);
});
test('active equipment, talent, condition and check advantages are frozen by source',()=>{
  const character=fixture().store.get('campaigns/campaign/characters/a');
  character.equipment={head:{id:'hat',name:'Hat',effects:[{name:'Headwear',target:'skills.stealth',operation:'ADD',value:2}]}};
  character.conditions=[{id:'fatigue',name:'Fatigue',effects:[{target:'skills',operation:'SUBTRACT',value:1},
    {target:'skills.stealth',operation:'DISADVANTAGE'}]}];
  character.talentEffects=[{id:'alert',name:'Alertness',target:'checks',operation:'ADVANTAGE'}];
  const result=universalAutomaticModifiers(character,{skill:'Stealth',characteristic:'dexterity',advantage:true});
  assert.equal(result.total,7);
  assert.equal(result.advantage,false);
  assert.equal(result.disadvantage,false);
  assert.ok(result.entries.some(entry=>entry.label.includes('Headwear')));
  assert.ok(result.entries.some(entry=>entry.label.includes('Fatigue')));
});
test('digital/physical d20 selection and natural critical rules',()=>{
  assert.equal(universalDiceChoice(4,19,true).die,19);
  assert.equal(universalDiceChoice(4,19,false,true).die,4);
  assert.equal(universalDiceChoice(4,19,true,true).second,null);
  assert.throws(()=>universalDiceChoice(20,undefined,true),/Both d20/);
  assert.equal(universalCheckOutcome(1,500,5).outcome,'critical-failure');
  assert.equal(universalCheckOutcome(20,-100,30).outcome,'critical-success');
});
test('GM creates, owner submits physical dice, GM acknowledges, overrides and rerolls without losing history',async()=>{
  const db=fixture(),created=await create(db);
  assert.equal(created.ok,true);
  assert.equal(row(db,created.id).modifierTotal,6);
  await assert.rejects(command(db,'bob','submit',{requestId:created.id,mode:'digital'}),/Only the target/);
  await assert.rejects(command(db,'alice','submit',{requestId:created.id,mode:'physical',die:21}),/valid first/);
  const result=await command(db,'alice','submit',{requestId:created.id,mode:'physical',die:12});
  assert.equal(result.result.total,18);
  assert.equal(row(db,created.id).selfReported,true);
  await assert.rejects(command(db,'alice','acknowledge',{requestId:created.id}),/GM permission/);
  await command(db,'gm','acknowledge',{requestId:created.id});
  await command(db,'gm','override',{requestId:created.id,outcome:'failure',reason:'Distraction'});
  assert.equal(row(db,created.id).gmOutcome,'failure');
  await command(db,'gm','reroll',{requestId:created.id});
  assert.equal(row(db,created.id).history.length,1);
  assert.equal(row(db,created.id).status,'pending');
  assert.equal(row(db,created.id).history[0].result.total,18);
});
test('transactions safely return duplicate create and digital roll receipts',async()=>{
  const db=fixture(),op=randomUUID();
  const params={type:'skill',characterId:'a',skill:'Stealth',characteristic:'dexterity',dc:15};
  const a=await command(db,'gm','create',params,op);
  const b=await command(db,'gm','create',params,op);
  assert.deepEqual(b,a);
  assert.equal([...db.store.keys()].filter(k=>k.includes('/checkRequests/')).length,1);
  await assert.rejects(command(db,'gm','create',{...params,dc:16},op),/reused/);
  const rollId=randomUUID();
  const x=await command(db,'alice','submit',{requestId:a.id,mode:'digital'},rollId);
  const y=await command(db,'alice','submit',{requestId:a.id,mode:'digital'},rollId);
  assert.deepEqual(y,x);
  await assert.rejects(command(db,'alice','submit',{requestId:a.id,mode:'digital'}),/no longer pending/);
});
test('group requests collect separate participant results, adjudicate and synchronize rerolls',async()=>{
  const db=fixture();
  const created=await create(db,{type:'group',characterIds:['a','b','c'],requiredSuccesses:2});
  assert.equal(created.ids.length,3);
  await command(db,'alice','submit',{requestId:created.ids[0],mode:'manual',reported:'success'});
  await command(db,'bob','submit',{requestId:created.ids[1],mode:'manual',reported:'failure'});
  assert.equal(group(db,created.groupId).status,'pending');
  await command(db,'cara','submit',{requestId:created.ids[2],mode:'manual',reported:'success'});
  assert.equal(group(db,created.groupId).adjudication.outcome,'success');
  assert.equal(row(db,created.ids[0]).groupOutcome.successes,2);
  await command(db,'gm','reroll',{requestId:created.ids[0]});
  assert.equal(group(db,created.groupId).status,'pending');
  for(const id of created.ids){
    assert.equal(row(db,id).status,'pending');
    assert.equal(row(db,id).history.length,1);
  }
});
test('opposed checks resolve winner and ties without leaking counterpart dice in other rows',async()=>{
  const db=fixture();
  const created=await create(db,{type:'opposed',characterIds:['a','b'],dc:0});
  await assert.rejects(command(db,'alice','submit',{requestId:created.ids[0],mode:'manual',reported:'success'}),/numeric dice/);
  await command(db,'alice','submit',{requestId:created.ids[0],mode:'physical',die:12});
  await command(db,'bob','submit',{requestId:created.ids[1],mode:'physical',die:12});
  assert.equal(group(db,created.groupId).adjudication.outcome,'tie');
  assert.equal(row(db,created.ids[0]).dice.die,12);
  assert.equal(row(db,created.ids[0]).result.total,18);
  assert.equal(row(db,created.ids[0]).groupOutcome.tie,true);
  assert.equal(universalGroupAdjudication('opposed',[
    {id:'x',result:{die:20,total:21}},{id:'y',result:{die:10,total:40}}
  ]).winnerId,'x');
});
test('membership, linkage and GM authorisation cannot be bypassed',async()=>{
  const db=fixture();
  await assert.rejects(command(db,'alice','create',{type:'skill',characterId:'a',skill:'Stealth',characteristic:'dexterity',dc:10}),/GM permission/);
  db.store.get('campaigns/campaign/members/alice').status='suspended';
  await assert.rejects(create(db),/not an active campaign member/);
  db.store.get('campaigns/campaign/members/alice').status='active';
  db.store.get('campaigns/campaign/characters/a').ownerUid='eve';
  await assert.rejects(create(db),/not linked/);
});
test('recognized historical skill ranks use shared conversion and cannot be overridden',async()=>{
  const db=fixture();
  const character=db.store.get('campaigns/campaign/characters/a');
  character.skills=[{name:'Stealth',rank:4,primaryStat:'dexterity'}];
  const before=structuredClone(character.skills);
  const converted=await create(db);
  assert.equal(row(db,converted.id).modifierTotal,4);
  const attempted=await create(db,{rankOverride:'Expert'});
  assert.equal(row(db,attempted.id).modifierTotal,4);
  assert.deepEqual(character.skills,before);
});
test('unresolved historical skill ranks require a GM-approved named conversion',async()=>{
  const db=fixture();
  db.store.get('campaigns/campaign/characters/a').skills=[{name:'Stealth',rank:'Unknown',primaryStat:'dexterity'}];
  await assert.rejects(create(db),/GM review/);
  const approved=await create(db,{rankOverride:'Expert'});
  assert.equal(row(db,approved.id).modifierTotal,6);
});

const skillCatalog=[{type:'skill',title:'Stealth',metadata:{primaryStat:'dexterity',resourceCosts:{sp:3}}}];
const skillCommand=(db,uid,action,values={},operationId=randomUUID())=>universalCheckAction(db,uid,{campaignId:'campaign',action,operationId,...values},()=>new Date('2026-11-14T00:00:00Z'),skillCatalog);
const sharedSkillSheet='campaigns/campaign/characters/a';
const privateSkillSheet='users/alice/characters/a';
function activationFixture(){
  const db=fixture();
  db.store.set(privateSkillSheet,structuredClone(db.store.get(sharedSkillSheet)));
  return db;
}
const requestSkill=db=>skillCommand(db,'alice','request-skill',{characterId:'a',skill:'Stealth',description:'Move quietly'});
const approveSkill=(db,id,operationId)=>skillCommand(db,'gm','approve-skill',{requestId:id,characteristic:'dexterity',dc:15},operationId);
test('player skill request requires owner and earned rank; no roll or payment before approval',async()=>{
  const db=activationFixture();
  await assert.rejects(skillCommand(db,'bob','request-skill',{characterId:'a',skill:'Stealth'}),/linked character owner/);
  await assert.rejects(skillCommand(db,'alice','request-skill',{characterId:'a',skill:'Unknown skill'}),/ownership or earned rank/);
  const request=await requestSkill(db);
  assert.equal(row(db,request.id).status,'awaiting-approval');
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[10,20]);
  await assert.rejects(skillCommand(db,'alice','submit',{requestId:request.id,mode:'digital'}),/no longer pending/);
  await assert.rejects(skillCommand(db,'alice','approve-skill',{requestId:request.id,characteristic:'dexterity',dc:15}),/GM permission/);
  await skillCommand(db,'gm','cancel',{requestId:request.id});
  assert.equal(row(db,request.id).status,'cancelled');
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[10,20]);
  assert.deepEqual(db.store.get(privateSkillSheet).sp,[10,20]);
});
test('skill approval pays canonical costs exactly once on both sheets and preserves earned skill data',async()=>{
  const db=activationFixture(),before=structuredClone(db.store.get(sharedSkillSheet).skills);
  const request=await requestSkill(db),op=randomUUID();
  const first=await approveSkill(db,request.id,op);
  assert.deepEqual(await approveSkill(db,request.id,op),first);
  await assert.rejects(approveSkill(db,request.id),/No skill request awaits approval/);
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[7,20]);
  assert.deepEqual(db.store.get(privateSkillSheet).sp,[7,20]);
  assert.deepEqual(db.store.get(sharedSkillSheet).skills,before);
  assert.deepEqual(db.store.get(privateSkillSheet).skills,before);
  assert.equal(row(db,request.id).status,'pending');
  assert.deepEqual(row(db,request.id).resourceCosts,{sp:3});
  const result=await skillCommand(db,'alice','submit',{requestId:request.id,mode:'physical',die:12});
  assert.equal(result.result.total,18);
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[7,20]);
});
test('insufficient or unsynchronized resources prevent skill approval without partial writes',async()=>{
  const db=activationFixture(),request=await requestSkill(db);
  db.store.get(sharedSkillSheet).sp=[2,20];
  db.store.get(privateSkillSheet).sp=[2,20];
  await assert.rejects(approveSkill(db,request.id),/Not enough/);
  assert.equal(row(db,request.id).status,'awaiting-approval');
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[2,20]);
  db.store.get(sharedSkillSheet).sp=[10,20];
  await assert.rejects(approveSkill(db,request.id),/not synchronized/);
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[10,20]);
  assert.deepEqual(db.store.get(privateSkillSheet).sp,[2,20]);
});
test('skill request and approval reject active combat and lost ownership',async()=>{
  const db=activationFixture();
  db.store.set('campaigns/campaign/systems/encounter',{status:'active'});
  await assert.rejects(requestSkill(db),/combat action interface/);
  db.store.delete('campaigns/campaign/systems/encounter');
  const request=await requestSkill(db);
  db.store.get(sharedSkillSheet).skills=[];
  await assert.rejects(approveSkill(db,request.id),/ownership or earned rank/);
  assert.equal(row(db,request.id).status,'awaiting-approval');
});

test('skill activity history retains earned rank, paid costs and GM adjudication across rerolls',async()=>{
  const db=activationFixture(),request=await requestSkill(db);
  await approveSkill(db,request.id);
  const approved=row(db,request.id);
  assert.equal(approved.earnedRank,'Expert');
  assert.ok(approved.approvedAt);
  assert.equal(approved.characteristic,'dexterity');
  assert.deepEqual(approved.resourceCosts,{sp:3});
  await skillCommand(db,'alice','submit',{requestId:request.id,mode:'physical',die:12});
  await skillCommand(db,'gm','override',{requestId:request.id,outcome:'failure',reason:'Obstruction'});
  await skillCommand(db,'gm','reroll',{requestId:request.id});
  const saved=row(db,request.id),attempt=saved.history[0];
  assert.equal(attempt.earnedRank,'Expert');
  assert.equal(attempt.characteristic,'dexterity');
  assert.deepEqual(attempt.modifiers,approved.modifiers);
  assert.equal(attempt.modifierTotal,6);
  assert.equal(attempt.result.total,18);
  assert.equal(attempt.gmOutcome,'failure');
  assert.equal(attempt.gmOverrideReason,'Obstruction');
  assert.deepEqual(attempt.resourceCosts,{sp:3});
  assert.equal(attempt.resourcePaid,true);
  await skillCommand(db,'alice','submit',{requestId:request.id,mode:'physical',die:20});
  assert.equal(row(db,request.id).result.outcome,'critical-success');
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[7,20]);
  assert.deepEqual(db.store.get(privateSkillSheet).sp,[7,20]);
});

const canonicalTechniqueCatalog=[...skillCatalog,{
  id:'skill-stealth',domain:'skill',type:'skill',title:'Stealth',
  body:'### Initiate Techniques\n#### Shadow Step\nMove unseen, subject to GM adjudication.\n',
  metadata:{techniqueRules:{Initiate:{'shadow-step':{
    uses:1,reset:'session',cooldownMs:30000,targetMode:'self',resourceCosts:{sp:2}
  }}}}
}];
function techniqueFixture(catalogRules=true){
  const db=activationFixture(),sheet=db.store.get(sharedSkillSheet);
  sheet.skillProgress={stealth:{rankName:'Expert',techniquesByRank:{
    Initiate:{id:'shadow-step',name:'Shadow Step',description:'Untrusted saved effect'}
  }}};
  db.store.set(privateSkillSheet,structuredClone(sheet));
  db.store.set('campaigns/campaign/liveSession/current',{status:'active',id:'session-1'});
  return db;
}
const techniqueCommand=(db,uid,action,values={},operationId=randomUUID(),catalog=canonicalTechniqueCatalog)=>
  universalCheckAction(db,uid,{campaignId:'campaign',action,operationId,...values},
    ()=>new Date('2026-11-14T00:00:00Z'),catalog);
const requestTechnique=(db,catalog)=>techniqueCommand(db,'alice','request-technique',{
  characterId:'a',skill:'Stealth',technique:'shadow-step',rank:'Initiate',description:'Cross the hall'
},randomUUID(),catalog);
const approveTechnique=(db,id,options={},op=randomUUID(),catalog=canonicalTechniqueCatalog)=>
  techniqueCommand(db,'gm','approve-technique',{requestId:id,checkType:'fixed',
    characteristic:'dexterity',dc:15,resourceCosts:{sp:2},targetIds:['a'],
    reason:'Canonical technique reviewed and feasible.',...options},op,catalog);

test('non-combat technique requests require a learned canonical rank and linked owner',async()=>{
  const db=techniqueFixture();
  await assert.rejects(techniqueCommand(db,'bob','request-technique',{
    characterId:'a',skill:'Stealth',technique:'shadow-step',rank:'Initiate'
  }),/linked character owner/);
  await assert.rejects(techniqueCommand(db,'alice','request-technique',{
    characterId:'a',skill:'Stealth',technique:'unearned',rank:'Initiate'
  }),/learned technique/);
  const request=await requestTechnique(db);
  assert.equal(row(db,request.id).type,'technique');
  assert.equal(row(db,request.id).status,'awaiting-approval');
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[10,20]);
  assert.equal(db.store.get(sharedSkillSheet).techniqueUsage,undefined);
  await assert.rejects(techniqueCommand(db,'alice','approve-technique',{
    requestId:request.id
  }),/GM permission/);
  await techniqueCommand(db,'gm','cancel',{requestId:request.id});
  assert.equal(row(db,request.id).status,'cancelled');
  assert.deepEqual(db.store.get(privateSkillSheet).sp,[10,20]);
});
test('GM approval enforces canonical targets and costs and synchronizes usage exactly once',async()=>{
  const db=techniqueFixture(),request=await requestTechnique(db);
  await assert.rejects(approveTechnique(db,request.id,{targetIds:[]}),/only the user/);
  await assert.rejects(approveTechnique(db,request.id,{resourceCosts:{sp:1}}),/canonical technique costs/);
  assert.equal(row(db,request.id).status,'awaiting-approval');
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[10,20]);
  const op=randomUUID(),approved=await approveTechnique(db,request.id,{},op);
  assert.deepEqual(await approveTechnique(db,request.id,{},op),approved);
  const used=db.store.get(sharedSkillSheet).techniqueUsage['technique:stealth:shadow-step'];
  assert.equal(used.count,1);
  assert.equal(db.store.get(privateSkillSheet).techniqueUsage['technique:stealth:shadow-step'].count,1);
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[8,20]);
  assert.deepEqual(db.store.get(privateSkillSheet).sp,[8,20]);
  assert.equal(row(db,request.id).status,'pending');
  assert.equal(row(db,request.id).usageRecorded,true);
  await assert.rejects(approveTechnique(db,request.id),/No technique request awaits approval/);
  await assert.rejects(requestTechnique(db),/No technique uses remaining|cooling down/);
  const result=await techniqueCommand(db,'alice','submit',{requestId:request.id,mode:'physical',die:12});
  assert.equal(result.result.total,18);
  await assert.rejects(techniqueCommand(db,'gm','acknowledge',{requestId:request.id}),
    /GM technique resolution/);
  await techniqueCommand(db,'gm','resolve-technique',{requestId:request.id,
    outcome:'success',effectNotes:'The guard does not notice the crossing.'});
  assert.equal(row(db,request.id).status,'acknowledged');
  assert.equal(row(db,request.id).effectNotes,'The guard does not notice the crossing.');
  await techniqueCommand(db,'gm','reroll',{requestId:request.id});
  assert.equal(row(db,request.id).history[0].effectNotes,'The guard does not notice the crossing.');
  assert.equal(db.store.get(sharedSkillSheet).techniqueUsage['technique:stealth:shadow-step'].count,1);
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[8,20]);
});
test('technique approval is atomic on insufficient and unsynchronized resources',async()=>{
  const db=techniqueFixture(),request=await requestTechnique(db);
  db.store.get(sharedSkillSheet).sp=[1,20];
  db.store.get(privateSkillSheet).sp=[1,20];
  await assert.rejects(approveTechnique(db,request.id),/Not enough/);
  assert.equal(row(db,request.id).status,'awaiting-approval');
  assert.equal(db.store.get(sharedSkillSheet).techniqueUsage,undefined);
  db.store.get(sharedSkillSheet).sp=[10,20];
  await assert.rejects(approveTechnique(db,request.id),/not synchronized/);
  assert.equal(db.store.get(privateSkillSheet).techniqueUsage,undefined);
  assert.deepEqual(db.store.get(privateSkillSheet).sp,[1,20]);
});
test('narrative technique resolutions require GM effect notes and do not invent effects',async()=>{
  const db=techniqueFixture(),catalog=canonicalTechniqueCatalog.map(entry=>entry.domain==='skill'
    ?{...entry,metadata:{}}:entry);
  const request=await requestTechnique(db,catalog);
  await approveTechnique(db,request.id,{checkType:'none',resourceCosts:{},
    targetIds:[],reason:'Narrative skill use with no published numeric cost.'},randomUUID(),catalog);
  assert.equal(row(db,request.id).status,'awaiting-adjudication');
  await assert.rejects(techniqueCommand(db,'alice','submit',{requestId:request.id,mode:'digital'},randomUUID(),catalog),/no longer pending/);
  await assert.rejects(techniqueCommand(db,'gm','resolve-technique',{requestId:request.id,
    outcome:'narrative',effectNotes:''},randomUUID(),catalog),/Record the GM-adjudicated/);
  await techniqueCommand(db,'gm','resolve-technique',{requestId:request.id,
    outcome:'narrative',effectNotes:'GM handles this narrative without automatic HP changes.'},randomUUID(),catalog);
  assert.equal(row(db,request.id).status,'acknowledged');
  assert.equal(row(db,request.id).result,undefined);
  await assert.rejects(techniqueCommand(db,'gm','reroll',{requestId:request.id},randomUUID(),catalog),
    /no die to reroll/);
  assert.deepEqual(db.store.get(sharedSkillSheet).sp,[10,20]);
  assert.equal(db.store.get(sharedSkillSheet).techniqueUsage['technique:stealth:shadow-step'].count,1);
});
test('non-combat requests cannot bypass an active encounter',async()=>{
  const db=techniqueFixture();
  db.store.set('campaigns/campaign/systems/encounter',{status:'active'});
  await assert.rejects(requestTechnique(db),/combat action interface/);
});
