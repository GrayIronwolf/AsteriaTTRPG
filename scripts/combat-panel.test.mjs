import {test} from 'node:test';
import assert from 'node:assert/strict';
import {executeAction} from '../functions/handler.mjs';
import {mapReachableRoutes} from '../src/state/battleMapRoutes.mjs';
import {walkingAllowance} from '../src/state/battleMapMovement.mjs';
import {assertApprovedEncounterDelivery} from '../src/state/encounterCompletionModel.mjs';
import {prepareQuickEncounterTemplate} from '../src/state/preparedEncounterModel.mjs';
import {tierBonus,spellAP,rollD20,checkResult,attackResult,counterspellResult,feedback,deathSave,changeCombatHP,mixedDamage,combatOptions,skillCheck,combatActive,currentCombatant,activeReactionWindow,basicReactionProblem,combatActionScope,manualAPProblem,optionProblem} from '../src/state/combatRules.mjs';
import compendium from '../data/compendium.js';

const sheet=(id,ownerUid,patch={})=>({id,ownerUid,sourceCharacterId:id,sharedCampaignId:'c',name:id,klass:'Warrior',hp:[100,100],sp:[100,100],mp:[100,100],characteristics:{agility:20,strength:40,wisdom:20},skills:[{name:'Athletics',rank:3},{name:'Dodging',rank:3}],inventory:[],...patch});
function database(){
  const store=new Map([
    ['campaigns/c',{ownerUid:'gm',playerUids:['alice','bob'],playerCharacterLinks:{a:'alice',b:'bob'}}],
    ['campaigns/c/liveSession/current',{id:'session',status:'active',expiresAt:Date.now()+3600000}],
    ['campaigns/c/systems/encounter',{status:'ready',combatants:[],enemies:[],round:1,turnIndex:0}],
    ['campaigns/c/systems/gmWorkspace',{privateNotes:'Never share this'}]
  ]);
  for(const [id,uid]of [['a','alice'],['b','bob']]){store.set(`campaigns/c/characters/${id}`,sheet(id,uid));store.set(`users/${uid}/characters/${id}`,sheet(id,uid));}
  const ref=path=>({path,id:path.split('/').at(-1)});
  const db={doc:ref,collection:path=>({...ref(path),doc:()=>ref(`${path}/random`)}),runTransaction:async fn=>{
    const next=new Map([...store].map(([k,v])=>[k,structuredClone(v)]));let writing=false;
    const tx={get:async r=>{assert.equal(writing,false,'Firestore reads must precede writes');return {exists:next.has(r.path),data:()=>structuredClone(next.get(r.path)),id:r.id};},set:(r,value,options)=>{writing=true;next.set(r.path,options?.merge?{...next.get(r.path),...structuredClone(value)}:structuredClone(value));},update:(r,value)=>{writing=true;assert.ok(next.has(r.path));next.set(r.path,{...next.get(r.path),...structuredClone(value)});},delete:r=>{writing=true;next.delete(r.path);}};
    const result=await fn(tx);store.clear();for(const row of next)store.set(...row);return result;
  }};
  const encounter=()=>store.get('campaigns/c/systems/encounter');
  const command=(uid,actorId,operation,details={},requestId=crypto.randomUUID())=>executeAction(db,uid,{action:'combatCommand',args:['c',actorId,{operation,revision:encounter().combat?.revision||0,...details}],requestId},()=>Date.now());
  const setup=async()=>{assert.equal((await command('gm','encounter','save',{encounter:{combatants:[{id:'player-a',characterId:'a'},{id:'player-b',characterId:'b'}]}})).ok,true);assert.equal((await command('gm','encounter','start')).ok,true);};
  return {db,store,command,encounter,setup,character:id=>store.get(`campaigns/c/characters/${id}`)};
}
test('GM can add bandits and NPCs despite a deleted or unlinked old character; sheets are not adopted or changed',async()=>{
  for(const failure of ['deleted','unlinked','wrong-campaign']){
    const h=database();
    await h.command('gm','encounter','save',{encounter:{combatants:[{id:'player-a',characterId:'a'},{id:'player-b',characterId:'b'}]}});
    if(failure==='deleted')h.store.delete('campaigns/c/characters/b');
    if(failure==='unlinked')h.store.get('campaigns/c').playerCharacterLinks.b='someone-else';
    if(failure==='wrong-campaign')h.character('b').sharedCampaignId='another-campaign';
    const privateBefore=structuredClone(h.store.get('users/bob/characters/b'));
    const rows=[...h.encounter().combatants,{id:'bandit',name:'Bandit',hp:[90,90],sp:[75,75],mp:[30,30],xpReward:1200,ac:14},{id:'npc',name:'Caravan guard',type:'Custom NPC',hp:[50,50],xpReward:0}];
    const result=await h.command('gm','encounter','save',{encounter:{combatants:rows}});
    assert.equal(result.ok,true,result.error);assert.match(result.message,/unlinked/);
    assert.deepEqual(h.encounter().combatants.map(row=>row.id),['player-a','bandit','npc']);
    assert.deepEqual(h.encounter().enemies[0].hp,[90,90]);assert.equal(h.encounter().enemies[0].ac,14);assert.equal(h.encounter().enemies[1].type,'Custom NPC');
    assert.deepEqual(h.store.get('users/bob/characters/b'),privateBefore);
    assert.equal(h.store.get('campaigns/c/systems/gmWorkspace').privateNotes,'Never share this');
    assert.equal((await h.command('gm','encounter','start')).ok,true);
  }
});
test('GM removal and clear recover a stale roster; new invalid links and player roster writes are still denied',async()=>{
  const h=database();await h.command('gm','encounter','save',{encounter:{combatants:[{id:'player-a',characterId:'a'}]}});
  h.store.delete('campaigns/c/characters/a');
  assert.equal((await h.command('alice','encounter','save',{encounter:{combatants:[]}})).ok,false);
  const invalid=await h.command('gm','encounter','save',{encounter:{combatants:[{id:'intruder',characterId:'outsider'}]}});assert.equal(invalid.ok,false);
  assert.equal((await h.command('gm','encounter','save',{encounter:{combatants:[]}})).ok,true);
  h.encounter().combatants=[{id:'old',characterId:'a'}];
  assert.equal((await h.command('gm','encounter','clear')).ok,true);assert.deepEqual(h.encounter().combatants,[]);
});
test('repairing a disconnected current participant starts its successor once and removes old private combat state',async()=>{
  const h=database();await h.command('gm','encounter','save',{encounter:{combatants:[{id:'player-a',characterId:'a',initiative:20,initiativeSet:true},{id:'player-b',characterId:'b',initiative:10,initiativeSet:true}]}});
  await h.command('gm','encounter','start');h.store.delete('campaigns/c/characters/a');
  assert.equal((await h.command('bob','player-b','spend-ap',{ap:1})).ok,false);
  const result=await h.command('gm','encounter','save',{encounter:{combatants:h.encounter().combatants}});assert.equal(result.ok,true,result.error);
  assert.equal(currentCombatant(h.encounter()).id,'player-b');assert.equal(h.encounter().combat.participants['player-b'].ap,3);assert.equal(h.encounter().combat.participants['player-b'].turns,1);
  assert.equal(h.encounter().combat.participants['player-a'],undefined);
  assert.equal((await h.command('gm','encounter','save',{encounter:{combatants:h.encounter().combatants}})).ok,true);assert.equal(h.encounter().combat.participants['player-b'].turns,1);
});
test('GM can end combat with a disconnected player without modifying the disconnected character',async()=>{
  const h=database();await h.setup();h.store.get('campaigns/c').playerCharacterLinks.a='not-alice';const before=structuredClone(h.character('a'));
  assert.equal((await h.command('gm','encounter','end')).ok,true);assert.equal(h.encounter().status,'ended');
  assert.deepEqual(h.character('a'),before);assert.ok(!h.encounter().combatants.some(row=>row.characterId==='a'));
});
test('characteristic tiers, spell AP and explicit canonical owned costs',()=>{
  assert.deepEqual([0,1,19,20,39,40,59,60,79,80,99,100,120].map(tierBonus),[0,0,0,1,1,2,2,3,3,4,4,5,5]);
  assert.deepEqual(['Weak','Minor','Greater','Strengthened','Enhanced','Superior','Grand','World'].map(spellAP),[1,1,1,1,2,2,3,3]);
  const spells=combatOptions(sheet('a','alice',{spells:[{name:'Heal — Weak',rank:'Weak'}]}),compendium.entries).filter(row=>row.kind==='spell');
  assert.equal(spells.length,1);assert.equal(spells[0].costs.mp,45);assert.equal(spells[0].fields.healing,'1D10');
});
test('checks cancel advantage and use one tier, not raw stat; defence nat20 still must beat attack',()=>{
  assert.deepEqual(rollD20({advantage:true,disadvantage:true},()=>.5),{dice:[11],die:11});
  assert.equal(checkResult({die:20,total:20},100),true);assert.equal(checkResult({die:20,total:30},30,{opposed:true}),false);
  assert.equal(skillCheck(sheet('a','alice'),'Athletics',{catalog:compendium.entries}).modifier,2);
  assert.equal(attackResult({die:20,total:30},100,{die:20,total:30}).hit,true);
  assert.equal(attackResult({die:20,total:30},100,{die:19,total:31}).defended,true);
  assert.equal(attackResult({die:5,total:5},10,{die:1,total:1}).defenceRequired,false);
});
test('Counterspell rank cap, natural results and Feedback do not invent rerolls or extra damage',()=>{
  assert.throws(()=>counterspellResult({die:10,total:20},{die:20,total:30},'World','Superior'),/rank limit/);
  assert.equal(counterspellResult({die:10,total:20},{die:20,total:19},'World','Grand').counterWins,true);
  const both=counterspellResult({die:1,total:9},{die:1,total:10},'Weak','Weak');assert.equal(both.incomingFeedback,true);assert.equal(both.counterFeedback,true);assert.equal(both.reroll,false);
  const c=sheet('a','alice',{hp:[500,500]});let next=feedback(c,'Enhanced',1,1000);assert.equal(next.hp[0],400);next=feedback(next,'Weak',1,1000);assert.equal(next.hp[0],280);assert.equal(next.conditions[0].rank,6);assert.equal(next.conditions[1].rank,undefined);
});
test('Downed tracks damage events, first aid and real recovery; mixed damage rounds only once',()=>{
  let c=changeCombatHP(sheet('a','alice'),100,{damage:true});assert.deepEqual(c.downed,{successes:0,failures:0,dead:false});c=deathSave(c,1);assert.equal(c.downed.failures,2);c=changeCombatHP(c,40,{damage:true});assert.equal(c.downed.dead,true);
  c=changeCombatHP(sheet('a','alice'),100,{damage:true});c=deathSave(deathSave(deathSave(c,10,{firstAid:true}),10),10);assert.equal(c.hp[0],1);assert.equal(c.downed,undefined);
  assert.equal(mixedDamage([{type:'fire',amount:3},{type:'cold',amount:3}],{resistances:[{type:'fire',fraction:.5},{type:'cold',fraction:.5}]}),3);
});
test('turn boundary refreshes exactly once, gives no pre-first-turn AP, and holds unused AP',async()=>{
  const h=database();await h.setup();const first=h.encounter().combatants[0],second=h.encounter().combatants[1];assert.equal(h.encounter().combat.participants[first.id].ap,3);assert.equal(h.encounter().combat.participants[second.id].ap,0);
  const revision=h.encounter().combat.revision;assert.equal((await h.command('gm','encounter','next')).ok,true);assert.equal(h.encounter().combat.participants[first.id].ap,3);assert.equal(h.encounter().combat.participants[second.id].ap,3);
  assert.match((await h.command('gm','encounter','next',{revision})).error,/Combat changed/);
  assert.equal((await h.command('alice','encounter','next')).ok,false);
});
test('player ownership and active turn are checked in the callable; bypass handlers cannot cast freely',async()=>{
  const h=database();await h.setup();const active=h.encounter().combatants[0],waiting=h.encounter().combatants[1];
  assert.equal((await h.command('alice','player-b','declare',{optionId:'basic:command'})).ok,false);
  assert.match((await h.command(waiting.characterId==='a'?'alice':'bob',waiting.id,'declare',{optionId:'basic:command'})).error,/own turn/);
  assert.match((await executeAction(h.db,'eve',{action:'combatCommand',args:['c',active.id,{operation:'declare',optionId:'basic:command'}],requestId:crypto.randomUUID()},()=>1)).error,/membership/);
  assert.match((await executeAction(h.db,'alice',{action:'castCharacterSpell',args:['c','a',{name:'Fake'}],requestId:crypto.randomUUID()},()=>1)).error,/Combat Panel/);
});
test('shared bonus is spent once and request receipts deduplicate retries',async()=>{
  const h=database();await h.setup();const actor=h.encounter().combatants[0],uid=actor.characterId==='a'?'alice':'bob';const request={action:'combatCommand',args:['c',actor.id,{operation:'declare',optionId:'basic:command',revision:h.encounter().combat.revision}],requestId:'same-request'};
  const first=await executeAction(h.db,uid,request,()=>1),second=await executeAction(h.db,uid,request,()=>1);assert.deepEqual(first,second);assert.equal(h.encounter().combat.participants[actor.id].bonus,false);assert.equal(h.encounter().combat.participants[actor.id].ap,3);
  assert.equal((await h.command('gm',actor.id,'resolve',{reason:'Brief command, no check',success:true})).ok,true);
  assert.match((await h.command(uid,actor.id,'declare',{optionId:'basic:command'})).error,/bonus/);
});
test('prepared 2 AP action keeps the same pool, pays full price and expires on own next turn',async()=>{
  const h=database();await h.setup();const actor=h.encounter().combatants[0],uid=actor.characterId==='a'?'alice':'bob';
  assert.equal((await h.command(uid,actor.id,'prepare',{optionId:'basic:dash',trigger:'Gate opens',response:'Dash through gate'})).ok,true);assert.equal(h.encounter().combat.participants[actor.id].ap,3);
  assert.equal((await h.command('gm','encounter','next')).ok,true);
  assert.equal((await h.command('gm',actor.id,'trigger-prepared',{reason:'The gate opens'})).ok,true);
  assert.equal((await h.command('gm',actor.id,'approve',{approval:{checkType:'none',feasible:true}})).ok,true);assert.equal(h.encounter().combat.participants[actor.id].ap,1);
  assert.equal((await h.command('gm',actor.id,'resolve',{reason:'Paid movement completed',success:true})).ok,true);
  assert.equal((await h.command('gm','encounter','next')).ok,true);assert.equal(h.encounter().combat.participants[actor.id].ap,3);assert.equal(h.encounter().combat.participants[actor.id].prepared,null);
});
test('bag potion retrieval and drinking each cost one AP, and GM notes stay out of player state',async()=>{
  const h=database();h.store.set('campaigns/c/characters/a',sheet('a','alice',{inventory:[{id:'potion',name:'Potion',type:'Potion',location:'inventory',qty:1,effect:{resource:'hp',amount:5}}]}));await h.setup();
  if(h.encounter().combatants[0].id!=='player-a')await h.command('gm','encounter','next');
  assert.equal((await h.command('alice','player-a','declare',{optionId:'item:potion'})).ok,true);
  assert.match((await h.command('gm','player-a','approve',{approval:{checkType:'none'}})).error,/Retrieve/);assert.equal(h.encounter().combat.participants['player-a'].ap,3);
  await h.command('gm','player-a','reject');await h.command('alice','player-a','declare',{optionId:'basic:retrieve',itemId:'potion'});assert.equal((await h.command('gm','player-a','approve',{approval:{checkType:'none',feasible:true}})).ok,true);assert.equal((await h.command('gm','player-a','resolve',{reason:'Accessible item in hand',success:true})).ok,true);
  await h.command('alice','player-a','declare',{optionId:'item:potion'});assert.equal((await h.command('gm','player-a','approve',{approval:{checkType:'none'}})).ok,true);assert.equal(h.encounter().combat.participants['player-a'].ap,1);assert.equal(h.character('a').inventory.length,0);
  assert.equal(JSON.stringify(h.encounter()).includes('Never share this'),false);assert.equal(h.store.get('campaigns/c/systems/gmWorkspace').privateNotes,'Never share this');
});
test('pre-roll reactions require an actual trigger and charge held AP plus SP exactly once',async()=>{
  const h=database();for(const [id,uid]of [['a','alice'],['b','bob']])h.store.set(`campaigns/c/characters/${id}`,sheet(id,uid,{inventory:[{id:'sword',name:'Sword',type:'Weapon',equipped:true,qty:1}]}));await h.setup();
  const reactor=h.encounter().combatants[0],attacker=h.encounter().combatants[1],reactorUid=reactor.characterId==='a'?'alice':'bob',attackerUid=attacker.characterId==='a'?'alice':'bob';
  await h.command('gm','encounter','next');assert.match((await h.command(reactorUid,reactor.id,'react',{reaction:'dodge'})).error,/trigger/);
  await h.command(attackerUid,attacker.id,'declare',{optionId:'basic:attack',itemId:'sword',targetIds:[reactor.id]});assert.equal((await h.command('gm',attacker.id,'approve',{approval:{feasible:true,checkType:'attack',skill:'Athletics'}})).ok,true);
  assert.match((await h.command('gm',attacker.id,'roll')).error,/reactions/);
  assert.equal((await h.command('gm',attacker.id,'window',{reactors:[{actorId:reactor.id,choices:['dodge'],reason:'Perceived melee attack; room to evade'}]})).ok,true);
  assert.equal((await h.command(reactorUid,reactor.id,'react',{reaction:'dodge'})).ok,true);assert.equal(h.character(reactor.characterId).sp[0],90);assert.equal(h.encounter().combat.participants[reactor.id].ap,2);
  assert.equal((await h.command(reactorUid,reactor.id,'react',{reaction:'dodge'})).ok,false);assert.equal(h.character(reactor.characterId).sp[0],90);
  await h.command('gm',attacker.id,'resolve-reaction');await h.command('gm',attacker.id,'close-window');assert.equal((await h.command('gm',attacker.id,'roll')).ok,true);
});
test('failed casting settles half base MP, keeps AP, and missing prerequisites cost nothing',async()=>{
  const h=database();h.store.set('campaigns/c/characters/a',sheet('a','alice',{spells:[{name:'Heal — Weak',rank:'Weak'}]}));await h.setup();if(h.encounter().combatants[0].id!=='player-a')await h.command('gm','encounter','next');
  const option=combatOptions(h.character('a'),compendium.entries).find(row=>row.kind==='spell');await h.command('alice','player-a','declare',{optionId:option.id,targetIds:['player-a']});
  assert.equal((await h.command('gm','player-a','approve',{approval:{checkType:'none'}})).ok,false);assert.equal(h.character('a').mp[0],100);assert.equal(h.encounter().combat.participants['player-a'].ap,3);
  assert.equal((await h.command('gm','player-a','approve',{approval:{checkType:'none',castingMethod:'mancer',rankEligible:true,feasible:true}})).ok,true);assert.equal(h.character('a').mp[0],55);assert.equal(h.encounter().combat.participants['player-a'].ap,2);
  await h.command('gm','player-a','close-window');assert.equal((await h.command('gm','player-a','resolve',{reason:'Begun casting fails before manifestation',outcome:'failed-before-manifestation',success:false})).ok,true);assert.equal(h.character('a').mp[0],77);assert.equal(h.encounter().combat.participants['player-a'].ap,2);
});
test('late arrivals preserve the current turn and ending preserves damage and Downed',async()=>{
  const h=database();await h.setup();const current=h.encounter().combatants[0].id;
  const combatants=[...h.encounter().combatants,{id:'late',name:'Late creature',kind:'enemy',hp:[40,40],sp:[20,20],characteristics:{agility:100}}];
  assert.equal((await h.command('gm','encounter','save',{encounter:{combatants}})).ok,true);assert.equal(h.encounter().combatants[h.encounter().turnIndex].id,current);assert.equal(h.encounter().combat.participants.late.ap,0);
  assert.equal((await h.command('gm','player-a','correct',{resource:'hp',amount:100,damage:true,reason:'Confirmed combat damage'})).ok,true);
  assert.equal((await h.command('gm','encounter','end')).ok,true);assert.equal(h.character('a').hp[0],0);assert.equal(h.character('a').downed.failures,0);assert.deepEqual(h.encounter().combat.participants,{});
});

test('encounter setup stays inactive, manual initiative survives Start Combat, and repeated starts are rejected',async()=>{
  const h=database();
  assert.equal((await h.command('gm','encounter','save',{encounter:{status:'active',combatants:[{id:'player-a',characterId:'a'},{id:'player-b',characterId:'b'}]}})).ok,true);
  assert.equal(h.encounter().status,'ready');assert.equal(combatActive(h.encounter(),'a'),false);assert.equal(currentCombatant(h.encounter()),undefined);
  await h.command('gm','encounter','save',{encounter:{combatants:h.encounter().combatants.map(row=>({...row,initiative:row.id==='player-a'?31:12,initiativeSet:true}))}});
  assert.equal((await h.command('gm','encounter','start')).ok,true);
  assert.equal(currentCombatant(h.encounter()).id,'player-a');assert.equal(currentCombatant(h.encounter()).initiative,31);
  assert.equal(combatActive(h.encounter(),'a'),true);assert.equal(combatActive(h.encounter(),'b'),true);assert.equal(combatActive(h.encounter(),'missing'),false);assert.equal(combatActive(h.encounter(),undefined),false);
  const before=structuredClone(h.encounter());assert.match((await h.command('gm','encounter','start')).error,/already active/);assert.deepEqual(h.encounter(),before);
});
test('Player End Turn signals the GM, preserves held AP and preparation, and prevents further ordinary actions',async()=>{
  const h=database();await h.setup();const actor=currentCombatant(h.encounter()),uid=actor.characterId==='a'?'alice':'bob';
  await h.command(uid,actor.id,'prepare',{optionId:'basic:dash',trigger:'The gate opens',response:'Move through the gate'});
  const before=structuredClone(h.encounter().combat.participants[actor.id]);
  assert.equal((await h.command(uid,actor.id,'end-turn')).ok,true);
  const after=h.encounter().combat.participants[actor.id];assert.equal(after.turnComplete,true);assert.equal(after.ap,before.ap);assert.equal(after.bonus,before.bonus);assert.deepEqual(after.prepared,before.prepared);assert.equal(currentCombatant(h.encounter()).id,actor.id);
  assert.match((await h.command(uid,actor.id,'declare',{optionId:'basic:dash'})).error,/completed/);
  assert.match((await h.command(uid,actor.id,'end-turn')).error,/already complete/);
  assert.equal((await h.command('gm','encounter','next')).ok,true);assert.notEqual(currentCombatant(h.encounter()).id,actor.id);assert.equal(h.encounter().combat.participants[actor.id].ap,before.ap);assert.equal(h.encounter().combat.participants[currentCombatant(h.encounter()).id].turnComplete,false);
});
test('End Combat closes a begun casting reaction window and preparations, stops timers, and preserves committed MP',async()=>{
  const h=database();h.store.set('campaigns/c/characters/a',sheet('a','alice',{spells:[{name:'Heal — Weak',rank:'Weak'}]}));await h.setup();if(currentCombatant(h.encounter()).id!=='player-a')await h.command('gm','encounter','next');
  await h.command('alice','player-a','prepare',{optionId:'basic:dash',trigger:'The gate opens',response:'Move through the gate'});
  const spell=combatOptions(h.character('a'),compendium.entries).find(row=>row.kind==='spell');
  await h.command('alice','player-a','declare',{optionId:spell.id,targetIds:['player-a']});
  assert.match((await h.command('alice','player-a','end-turn')).error,/pending/);
  assert.equal((await h.command('gm','player-a','approve',{approval:{checkType:'none',castingMethod:'mancer',rankEligible:true,feasible:true}})).ok,true);
  h.encounter().turnTimer={enabled:true,endsAt:Date.now()+30000};h.encounter().timer={enabled:true,endsAt:Date.now()+30000};
  const mp=h.character('a').mp[0];assert.equal(h.encounter().combat.pending.reactionWindow,true);
  assert.equal((await h.command('gm','encounter','end')).ok,true);
  assert.equal(h.encounter().status,'ended');assert.equal(h.encounter().turnIndex,null);assert.equal(currentCombatant(h.encounter()),undefined);assert.equal(combatActive(h.encounter(),'a'),false);assert.equal(h.encounter().combat.pending,null);assert.deepEqual(h.encounter().combat.participants,{});
  assert.equal(h.encounter().turnTimer.enabled,false);assert.equal(h.encounter().timer.endsAt,null);assert.equal(h.character('a').mp[0],mp);
  const privateCombat=h.store.get('campaigns/c/systems/gmWorkspace').combatState;assert.equal(privateCombat.pending,null);assert.deepEqual(privateCombat.preparations,{});
  assert.match((await h.command('gm','encounter','end')).error,/not active/);assert.match((await h.command('alice','player-a','declare',{optionId:spell.id})).error,/not active/);
});

test('players spend AP directly without a GM pending action; receipts prevent duplicate charges',async()=>{
  const h=database();await h.setup();const actor=currentCombatant(h.encounter()),uid=actor.characterId==='a'?'alice':'bob';
  const revision=h.encounter().combat.revision,requestId='direct-ap-once';
  const args={optionId:'basic:dash',revision,ap:0,approval:{apOverride:0}};
  const first=await h.command(uid,actor.id,'spend-ap',args,requestId),retry=await h.command(uid,actor.id,'spend-ap',args,requestId);
  assert.equal(first.ok,true,first.error);assert.deepEqual(first,retry);
  const state=h.encounter().combat.participants[actor.id];assert.equal(state.ap,1);assert.equal(state.apSpends.length,1);assert.equal(h.encounter().combat.pending,null);
  assert.match((await h.command(uid,actor.id,'spend-ap',{optionId:'basic:dash'})).error,/AP/);assert.equal(state.ap,1);
  assert.equal((await h.command(uid,actor.id,'spend-ap',{ap:1})).ok,true);assert.equal(h.encounter().combat.participants[actor.id].ap,0);
  assert.equal((await h.command(uid,actor.id,'end-turn')).ok,true);
});
test('direct AP spending enforces ownership, turn, whole costs, shared bonus and active session',async()=>{
  const h=database();await h.setup();const actor=currentCombatant(h.encounter()),waiting=h.encounter().combatants.find(row=>row.id!==actor.id),uid=actor.characterId==='a'?'alice':'bob',other=uid==='alice'?'bob':'alice';
  assert.match((await h.command(other,actor.id,'spend-ap',{ap:1})).error,/control/);
  assert.match((await h.command(other,waiting.id,'spend-ap',{ap:1})).error,/own turn/);
  for(const ap of [-1,.5,4,null,'1',false,''])assert.equal((await h.command(uid,actor.id,'spend-ap',{ap})).ok,false);
  assert.equal((await h.command(uid,actor.id,'spend-ap',{ap:0})).ok,true);assert.equal(h.encounter().combat.participants[actor.id].bonus,false);
  assert.match((await h.command(uid,actor.id,'spend-ap',{optionId:'basic:command'})).error,/bonus/i);
  await h.command(uid,actor.id,'end-turn');assert.match((await h.command(uid,actor.id,'spend-ap',{ap:1})).error,/completed/);
  h.store.get('campaigns/c/liveSession/current').status='paused';assert.match((await h.command(uid,actor.id,'spend-ap',{ap:1})).error,/live session/);
});
test('AP-paid actions can use GM resolution without charging AP twice or reusing receipts',async()=>{
  const h=database();await h.setup();const actor=currentCombatant(h.encounter()),uid=actor.characterId==='a'?'alice':'bob';
  await h.command(uid,actor.id,'spend-ap',{optionId:'basic:dash'});
  const spend=h.encounter().combat.participants[actor.id].apSpends[0];assert.equal(spend.ap,2);
  assert.equal((await h.command(uid,actor.id,'declare',{optionId:'basic:dash',spendId:spend.id})).ok,true);
  assert.equal((await h.command('gm',actor.id,'approve',{approval:{checkType:'none',feasible:true}})).ok,true);
  assert.equal(h.encounter().combat.participants[actor.id].ap,1);
  await h.command('gm',actor.id,'resolve',{reason:'Movement completed',success:true});
  assert.match((await h.command(uid,actor.id,'declare',{optionId:'basic:dash',spendId:spend.id})).error,/unused AP receipt/);
  await h.command('gm','encounter','next');await h.command('gm','encounter','next');assert.deepEqual(h.encounter().combat.participants[actor.id].apSpends,[]);
  assert.match((await h.command(uid,actor.id,'declare',{optionId:'basic:dash',spendId:spend.id})).error,/unused AP receipt/);
});
test('direct spell AP spending does not bypass MP checks or consume resources before resolution',async()=>{
  const h=database();h.store.set('campaigns/c/characters/a',sheet('a','alice',{spells:[{name:'Heal — Weak',rank:'Weak'}]}));await h.setup();if(currentCombatant(h.encounter()).id!=='player-a')await h.command('gm','encounter','next');
  const option=combatOptions(h.character('a'),compendium.entries).find(row=>row.kind==='spell');
  assert.equal((await h.command('alice','player-a','spend-ap',{optionId:option.id})).ok,true);assert.equal(h.character('a').mp[0],100);assert.equal(h.encounter().combat.participants['player-a'].ap,2);
  const spend=h.encounter().combat.participants['player-a'].apSpends[0];
  await h.command('alice','player-a','declare',{optionId:option.id,spendId:spend.id,targetIds:['player-a']});
  assert.equal((await h.command('gm','player-a','approve',{approval:{checkType:'none',castingMethod:'mancer',rankEligible:true,feasible:true}})).ok,true);
  assert.equal(h.character('a').mp[0],55);assert.equal(h.encounter().combat.participants['player-a'].ap,2);
});
test('cancelling optional resolution keeps the direct AP spend and rejects forged receipts',async()=>{
  const h=database();await h.setup();const actor=currentCombatant(h.encounter()),uid=actor.characterId==='a'?'alice':'bob';
  assert.match((await h.command(uid,actor.id,'declare',{optionId:'basic:dash',spendId:'forged'})).error,/receipt/);
  await h.command(uid,actor.id,'spend-ap',{optionId:'basic:dash'});const spend=h.encounter().combat.participants[actor.id].apSpends[0];
  await h.command(uid,actor.id,'declare',{optionId:'basic:dash',spendId:spend.id});assert.equal((await h.command(uid,actor.id,'cancel')).ok,true);
  assert.equal(h.encounter().combat.participants[actor.id].ap,1);assert.equal(h.encounter().combat.pending,null);
});

test('creature AP receipts keep source identities in the private GM workspace',async()=>{
  const h=database();
  await h.command('gm','encounter','save',{encounter:{combatants:[{id:'creature',kind:'enemy',name:'Enemy',hp:[40,40],sp:[100,100],mp:[100,100],initiative:40,initiativeSet:true},{id:'player-a',characterId:'a',initiative:10,initiativeSet:true}]}});
  await h.command('gm','encounter','start');assert.equal(currentCombatant(h.encounter()).id,'creature');
  assert.equal((await h.command('gm','creature','spend-ap',{optionId:'basic:dash'})).ok,true);
  const publicReceipt=h.encounter().combat.participants.creature.apSpends[0];assert.equal(publicReceipt.name,'Creature action');assert.equal(publicReceipt.optionId,'');
  const privateReceipt=h.store.get('campaigns/c/systems/gmWorkspace').combatState.apSpends.creature[0];assert.equal(privateReceipt.optionId,'basic:dash');
  assert.equal((await h.command('gm','creature','declare',{optionId:'basic:dash',spendId:privateReceipt.id})).ok,true);
  assert.equal((await h.command('gm','creature','approve',{approval:{checkType:'none',feasible:true}})).ok,true);assert.equal(h.encounter().combat.participants.creature.ap,1);
});

test('dashboard AP controls follow turn state, shared bonus, restrictions and pending actions',()=>{
  const character=sheet('a','alice');
  const encounter={status:'active',combatId:'fight',turnIndex:0,combatants:[{id:'a'},{id:'b'}],combat:{participants:{a:{ap:1,bonus:false,turns:1},b:{ap:3,bonus:true,turns:1}}}};
  assert.equal(manualAPProblem(character,encounter,'a',1),'');
  assert.match(manualAPProblem(character,encounter,'a',2),/Not enough AP/);
  assert.match(manualAPProblem(character,encounter,'a',0),/bonus/);
  assert.match(manualAPProblem(character,encounter,'b',1),/own turn/);
  assert.match(manualAPProblem(character,encounter,'a',null),/whole AP/);
  assert.match(manualAPProblem({...character,hp:[0,100]},encounter,'a',1),/Downed/);
  const before=combatActionScope(encounter,'a');
  encounter.combat.participants.a.turnComplete=true;
  assert.notEqual(combatActionScope(encounter,'a'),before);
  assert.match(manualAPProblem(character,encounter,'a',1),/own turn/);
});
test('reaction controls require the assigned open window and sufficient held resources',()=>{
  const character=sheet('a','alice');
  const encounter={status:'active',turnIndex:0,combatants:[{id:'b'},{id:'a'}],combat:{participants:{a:{ap:1,bonus:true,turns:1}},pending:{id:'p',reactionWindow:true,reactorId:'a',reactionChoices:['dodge','block','prepared']}}};
  assert.equal(basicReactionProblem(character,encounter,'a','dodge'),'');
  assert.match(basicReactionProblem({...character,sp:[5,100]},encounter,'a','dodge'),/Not enough SP/);
  assert.match(basicReactionProblem(character,encounter,'a','block'),/shield/);
  assert.match(basicReactionProblem(character,encounter,'b','dodge'),/window/);
  assert.match(basicReactionProblem(character,encounter,'a','prepared'),/prepared/);
  const option={id:'talent:test',ap:2,costs:{},reaction:true};
  assert.equal(optionProblem(option,character,encounter,'a',{reaction:true}),'');
  encounter.combat.pending.reaction={actorId:'a'};
  assert.equal(activeReactionWindow(encounter,'a'),null);
  assert.match(optionProblem(option,character,encounter,'a',{reaction:true}),/window/);
});

test('learned spell rank selection rejects ambiguity and resolves only owned costs',async()=>{
  const {resolveOwnedSpell,ownedSpellCosts,describeOwnedSpell,spellPaymentProblem}=await import('../src/state/combatRules.mjs');
  const spells=[{name:'Flare',rank:'Weak',cost:'3 MP'},{name:'Flare',rank:'Minor',cost:'9 MP'},{name:'Unknown cost',rank:'Weak'}];
  const c={spells,mp:[5,10],hp:[10,10]};
  assert.throws(()=>resolveOwnedSpell(c,{name:'Flare'}),/exact learned spell rank/);
  const weak=resolveOwnedSpell(c,{key:describeOwnedSpell(spells[0]).key});
  const minor=resolveOwnedSpell(c,{name:'Flare',rank:'Minor'});
  assert.deepEqual(ownedSpellCosts(weak),{mp:3});
  assert.deepEqual(ownedSpellCosts(minor),{mp:9});
  assert.match(spellPaymentProblem(c,{costs:ownedSpellCosts(minor)}),/MP/);
  assert.throws(()=>ownedSpellCosts(resolveOwnedSpell(c,{name:'Unknown cost'})),/missing/);
  assert.throws(()=>resolveOwnedSpell(c,{name:'Other'}),/not on the character sheet/);
});


test('Milestone 3.1 initiative modes are GM-only, validated and applied when combat starts',async()=>{
  const h=database();
  const players=[
    {id:'player-a',characterId:'a'},
    {id:'player-b',characterId:'b'}
  ];
  const roster=()=>h.encounter().combatants.map(row=>({
    id:row.id,characterId:row.characterId,name:row.name,kind:row.kind,
    defeated:row.defeated,initiative:row.initiative,initiativeSet:row.initiativeSet
  }));
  assert.equal((await h.command('alice','encounter','save',{
    encounter:{combatants:players,initiativeMode:'manual'}
  })).ok,false);
  assert.equal((await h.command('gm','encounter','save',{
    encounter:{combatants:players,initiativeMode:'not-a-mode'}
  })).ok,false);
  assert.equal((await h.command('gm','encounter','save',{
    encounter:{combatants:players,initiativeMode:'manual'}
  })).ok,true);
  assert.equal(h.encounter().initiativeMode,'manual');
  const first=await h.command('gm','encounter','start');
  assert.equal(first.ok,false);
  assert.match(first.error,/Set manual initiative/);
  assert.equal(h.encounter().status,'ready');
  assert.equal((await h.command('gm','encounter','save',{
    encounter:{combatants:roster().map((row,i)=>({...row,initiative:20-i*10,initiativeSet:true}))}
  })).ok,true);
  assert.equal((await h.command('gm','encounter','start')).ok,true);
  assert.equal(h.encounter().initiativeMode,'manual');
  assert.deepEqual(h.encounter().combatants.map(row=>row.initiative),[20,10]);
  assert.equal((await h.command('gm','encounter','save',{
    encounter:{combatants:roster(),initiativeMode:'automatic'}
  })).ok,false);
  assert.equal((await h.command('gm','encounter','end')).ok,true);
  assert.equal((await h.command('gm','encounter','clear')).ok,true);
  assert.equal(h.encounter().initiativeMode,'automatic');
});
test('Milestone 3.1 mixed initiative requires players only and automatically rolls unset enemies',async()=>{
  const h=database();
  const rows=[
    {id:'player-a',characterId:'a'},
    {id:'player-b',characterId:'b'},
    {id:'enemy-one',name:'Raider',hp:[20,20],initiativeSet:false}
  ];
  assert.equal((await h.command('gm','encounter','save',{
    encounter:{combatants:rows,initiativeMode:'mixed'}
  })).ok,true);
  const missing=await h.command('gm','encounter','start');
  assert.equal(missing.ok,false);
  assert.match(missing.error,/Set manual initiative/);
  const current=h.encounter().combatants.map(row=>
    row.characterId?{...row,initiative:row.characterId==='a'?25:15,initiativeSet:true}:row
  );
  assert.equal((await h.command('gm','encounter','save',{
    encounter:{combatants:current}
  })).ok,true);
  const started=await h.command('gm','encounter','start');
  assert.equal(started.ok,true,started.error);
  assert.equal(h.encounter().initiativeMode,'mixed');
  assert.deepEqual(h.encounter().combatants.filter(row=>row.characterId)
    .map(row=>row.initiative).sort((a,b)=>b-a),[25,15]);
  const enemy=h.encounter().combatants.find(row=>row.id==='enemy-one');
  assert.equal(Number.isFinite(enemy.initiative),true);
  assert.ok(enemy.initiativeRoll);
});

test('pausing combat preserves the encounter and pending action across resume',async()=>{
  const h=database();
  await h.setup();
  const actor=currentCombatant(h.encounter());
  const uid=actor.characterId==='a'?'alice':'bob';
  assert.equal((await h.command('gm','encounter','timer',{mode:'configure',seconds:60})).ok,true);
  assert.equal((await h.command(uid,actor.id,'declare',{optionId:'basic:dash'})).ok,true);
  const before=structuredClone(h.encounter());
  assert.match((await h.command(uid,actor.id,'pause')).error,/Only the campaign GM/);
  assert.equal((await h.command('gm','encounter','pause')).ok,true);
  assert.equal(h.encounter().status,'active');
  assert.equal(h.encounter().paused,true);
  assert.equal(h.encounter().turnTimer.enabled,false);
  assert.match((await h.command('gm',actor.id,'approve',{approval:{checkType:'none'}})).error,/paused/);
  assert.match((await h.command('gm','encounter','next')).error,/paused/);
  assert.equal((await h.command('gm','encounter','resume')).ok,true);
  const after=h.encounter();
  assert.equal(after.paused,false);
  assert.equal(after.turnTimer.enabled,true);
  assert.equal(after.combatId,before.combatId);
  assert.equal(after.round,before.round);
  assert.equal(after.turnIndex,before.turnIndex);
  assert.deepEqual(after.combat.participants,before.combat.participants);
  assert.deepEqual(after.combat.pending,before.combat.pending);
  assert.equal(h.store.has('campaigns/c/encounterHistory/'+before.combatId),false);
});

test('active initiative correction preserves the current actor and AP and records the change',async()=>{
  const h=database();
  await h.setup();
  const before=structuredClone(h.encounter());
  const actor=currentCombatant(before);
  const other=before.combatants.find(row=>row.id!==actor.id);
  const change={initiative:1000,reason:'Corrected reported initiative'};
  assert.equal((await h.command('gm',other.id,'correct',change)).ok,true);
  const after=h.encounter();
  assert.equal(after.combatants[0].id,other.id);
  assert.equal(currentCombatant(after).id,actor.id);
  assert.equal(after.round,before.round);
  assert.deepEqual(after.combat.participants,before.combat.participants);
  const [audit]=after.combat.log;
  assert.equal(audit.actorUid,'gm');
  assert.equal(audit.targetId,other.id);
  assert.equal(audit.previousInitiative,other.initiative);
  assert.equal(audit.initiative,1000);
  assert.equal(audit.reason,change.reason);
});

test('the GM can stage multiple prepared templates without writing any live combat data',async()=>{
  const h=database();
  await h.setup();
  const workspacePath='campaigns/c/systems/gmWorkspace';
  const plan={id:'prepared-first',revision:1,name:'Future ambush',notes:'GM only',
    enemies:[{name:'Raider',hp:[20,20],preparedEnemyId:'raider'}]};
  h.store.get(workspacePath).preparedEncounters=[plan,{...plan,id:'prepared-second'}];
  const live=structuredClone(h.encounter());
  const stage=(uid,id,revision=1)=>h.command(uid,'encounter','stage-prepared',{
    preparedId:id,expectedPreparedRevision:revision
  });
  assert.match((await stage('alice','prepared-first')).error,/Only the campaign GM/);
  assert.match((await stage('gm','prepared-first',2)).error,/current revision/);
  const first=await stage('gm','prepared-first');
  assert.equal(first.ok,true,first.error);
  assert.equal((await stage('gm','prepared-second')).ok,true);
  assert.equal((await stage('gm','prepared-first')).ok,true);
  assert.deepEqual(h.store.get(workspacePath).combatState.stagedEncounters.map(row=>row.id),
    ['prepared-first','prepared-second']);
  assert.deepEqual(h.encounter(),live);
  assert.equal((await h.command('gm','encounter','unstage-prepared',{preparedId:'prepared-second'})).ok,true);
  assert.deepEqual(h.store.get(workspacePath).combatState.stagedEncounters.map(row=>row.id),['prepared-first']);
  assert.deepEqual(h.encounter(),live);
  assert.equal((await h.command('gm','encounter','end')).ok,true);
  const load=await h.command('gm','encounter','load-prepared',{
    preparedId:'prepared-first',expectedPreparedRevision:1,confirmation:'replace-staged-enemies',replace:true
  });
  assert.equal(load.ok,true,load.error);
  assert.equal(h.encounter().status,'ready');
  assert.deepEqual(h.store.get(workspacePath).combatState.stagedEncounters,[]);
});

test('saving a quick encounter resets copied creature resources and excludes live IDs and players',()=>{
  const plan=prepareQuickEncounterTemplate('Roadside ambush',{
    combatId:'live-battle',battleMapId:'forest-map',combatants:[
      {id:'player-a',kind:'player',characterId:'a',name:'Alice',hp:[80,100]},
      {id:'live-token',kind:'enemy',name:'Raider',hp:[1,20],sp:[0,10],defeated:true,
        initiative:35,initiativeSet:false,rewardReceipt:{delivered:true}}
    ]
  });
  assert.equal(plan.mapId,'forest-map');
  assert.equal(plan.enemies.length,1);
  assert.deepEqual(plan.enemies[0].hp,[20,20]);
  assert.deepEqual(plan.enemies[0].sp,[10,10]);
  assert.equal(plan.enemies[0].defeated,false);
  assert.equal(plan.enemies[0].initiative,undefined);
  assert.equal(plan.enemies[0].id,undefined);
  assert.equal(plan.enemies[0].rewardReceipt,undefined);
});

test('reopening preserves original identity, completion revisions and approved reward receipts',async()=>{
  const h=database();
  await h.setup();
  await h.command('gm','encounter','timer',{mode:'configure',seconds:60});
  const combat=structuredClone(h.encounter());
  const historyPath='campaigns/c/encounterHistory/'+combat.combatId;
  assert.equal((await h.command('gm','encounter','end')).ok,true);
  const manage=(uid,action)=>executeAction(h.db,uid,{action:'manageEncounterCompletion',
    args:['c','encounter',{encounterId:combat.combatId,...action}],requestId:crypto.randomUUID()},()=>Date.now());
  const first=h.store.get(historyPath);
  const rewards=first.rewards.map(row=>row.characterId==='a'?{...row,xp:5,
    currency:{key:'copper',amount:10},items:[{name:'Iron key',qty:1}]}:row);
  const review={type:'review',expectedRevision:1,outcome:'victory',notes:'Reviewed',rewards};
  assert.match((await manage('alice',review)).error,/Only a GM/);
  assert.equal((await manage('gm',review)).ok,true);
  assert.equal((await manage('gm',{type:'approve',expectedRevision:2,confirmation:'approve-rewards'})).ok,true);
  assert.equal(first.completionNumber,1);
  assert.equal(first.recoveryAvailable,true);
  const grant=(action,args,requestId=crypto.randomUUID())=>
    executeAction(h.db,'gm',{action,args:['c','a',...args],requestId},()=>Date.now());
  const grantXP=()=>grant('grantCharacterXP',[5,'Approved encounter reward',combat.combatId]);
  const grantBundle=()=>grant('grantGMRewardBundle',[{...rewards.find(row=>row.characterId==='a'),
    encounterHistoryId:combat.combatId}]);
  for(const deliver of [grantXP,grantBundle]){
    const result=await deliver();
    assert.equal(result.ok,true,result.error);
  }
  const approved=structuredClone(h.store.get(historyPath));
  assert.ok(approved.deliveries.a.xp);
  assert.ok(approved.deliveries.a.bundle);
  const options={encounterId:combat.combatId,expectedHistoryRevision:approved.revision,reason:'Continue the original encounter'};
  h.character('a').hp=[53,100];
  const current=structuredClone(h.character('a'));
  assert.match((await h.command('alice','encounter','reopen',options)).error,/Only the campaign GM/);
  assert.match((await h.command('gm','encounter','reopen',{...options,expectedHistoryRevision:3})).error,/completion changed/);
  const reopen=await h.command('gm','encounter','reopen',options);
  assert.equal(reopen.ok,true,reopen.error);
  assert.equal(h.encounter().paused,true);
  assert.equal(h.encounter().combatId,combat.combatId);
  assert.equal(h.encounter().round,combat.round);
  assert.equal(h.encounter().turnIndex,combat.turnIndex);
  assert.deepEqual(h.encounter().combat.participants,combat.combat.participants);
  assert.deepEqual(h.character('a'),current);
  assert.throws(()=>assertApprovedEncounterDelivery(h.store.get(historyPath),'a','xp',5),/reopened/);
  assert.match((await h.command('gm','encounter','clear')).error,/paused/);
  assert.equal((await h.command('gm','encounter','resume')).ok,true);
  assert.equal(h.encounter().turnTimer.enabled,true);
  assert.equal((await h.command('gm','encounter','end')).ok,true);
  const revised=h.store.get(historyPath);
  assert.equal(revised.completionNumber,2);
  assert.equal(revised.status,'approved');
  assert.equal(revised.reopened,false);
  assert.deepEqual(revised.deliveries,approved.deliveries);
  assert.match((await grantXP()).error,/already been delivered/);
  assert.match((await grantBundle()).error,/already been delivered/);
  assert.deepEqual(h.character('a').coins,current.coins);
  assert.deepEqual(h.character('a').pendingItemRewards,current.pendingItemRewards);
  assert.equal(h.character('a').xp,current.xp);
  assert.throws(()=>assertApprovedEncounterDelivery(revised,'a','xp',5),/already been delivered/);
  assert.throws(()=>assertApprovedEncounterDelivery(revised,'a','bundle',{}),/already been delivered/);
  assert.equal(h.store.get(historyPath+'/completionRevisions/1').rounds,combat.round);
  assert.equal(h.store.get(historyPath+'/completionRevisions/2').rounds,revised.rounds);
});

test('manual recovery restores mapped positions, fog and initiative without replaying combat',async()=>{
  const h=database();
  await h.setup();
  const id=h.encounter().combatId;
  const mapPath='campaigns/c/battleMaps/forest';
  const baseMap={id:'forest',combatId:'',gridColumns:2,gridRows:2,metresPerCell:3,fogEnabled:true,fogCells:'1000',tokens:[]};
  h.store.set(mapPath,baseMap);
  assert.equal((await h.command('gm','encounter','map-link',{mapId:'forest'})).ok,true);
  const map=structuredClone(h.store.get(mapPath));
  const actor=currentCombatant(h.encounter());
  const uid=actor.characterId==='a'?'alice':'bob';
  const oldRevision=h.encounter().combat.revision;
  assert.match((await h.command(uid,actor.id,'save-snapshot',{name:'Private'})).error,/Only the campaign GM/);
  assert.equal((await h.command('gm','encounter','save-snapshot',{name:'Before the raid'},'checkpoint-one')).ok,true);
  assert.equal(h.encounter().combat.revision,oldRevision);
  assert.equal((await h.command(uid,actor.id,'spend-ap',{ap:1})).ok,true);
  const state=structuredClone(h.encounter().combat.participants);
  h.store.get(mapPath).tokens[0].x=50;
  h.store.get(mapPath).fogCells='1111';
  assert.equal((await h.command('gm',actor.id,'correct',{initiative:99,reason:'Try revised order'})).ok,true);
  const input={snapshotId:'checkpoint-one',reason:'Restore recorded positions'};
  assert.match((await h.command('gm','encounter','restore-snapshot',{...input,revision:oldRevision})).error,/Combat changed/);
  const restore=await h.command('gm','encounter','restore-snapshot',input);
  assert.equal(restore.ok,true,restore.error);
  assert.deepEqual(h.store.get(mapPath).tokens,map.tokens);
  assert.equal(h.store.get(mapPath).fogCells,'1000');
  assert.deepEqual(h.encounter().combat.participants,state);
  assert.equal(currentCombatant(h.encounter()).id,actor.id);
  assert.equal(currentCombatant(h.encounter()).initiative,actor.initiative);
  const root='campaigns/c/encounterHistory/'+id+'/recovery/';
  assert.equal(h.store.get(root+'snapshotIndex').entries[0].name,'Before the raid');
  assert.equal((await h.command('gm','encounter','delete-snapshot',input)).ok,true);
  assert.equal(h.store.has(root+'checkpoint-one'),false);
  assert.deepEqual(h.store.get(root+'snapshotIndex').entries,[]);
});

test('an audited override and skip keep each participant to one turn per round',async()=>{
  const h=database();
  const combatants=[{id:'player-a',characterId:'a',initiative:30,initiativeSet:true},
    {id:'player-b',characterId:'b',initiative:20,initiativeSet:true},
    {id:'guard',name:'Guard',hp:[20,20],initiative:10,initiativeSet:true}];
  assert.equal((await h.command('gm','encounter','save',{encounter:{combatants}})).ok,true);
  assert.equal((await h.command('gm','encounter','start')).ok,true);
  const old=h.encounter().combat.revision;
  assert.match((await h.command('alice','encounter','override-turn',{targetId:'guard',reason:'Override'})).error,/Only the campaign GM/);
  assert.equal((await h.command('gm','encounter','override-turn',{targetId:'guard',reason:'Guard acts before Bob'})).ok,true);
  assert.equal(currentCombatant(h.encounter()).id,'guard');
  assert.match((await h.command('gm','encounter','next',{revision:old})).error,/Combat changed/);
  assert.match((await h.command('gm','encounter','override-turn',{targetId:'player-a',reason:'No double turn'})).error,/not taken a turn/);
  assert.equal((await h.command('gm','encounter','skip-turn',{reason:'Guard yields the turn'})).ok,true);
  assert.equal(currentCombatant(h.encounter()).id,'player-b');
  assert.equal(h.encounter().round,1);
  assert.equal((await h.command('gm','encounter','next')).ok,true);
  assert.equal(currentCombatant(h.encounter()).id,'player-a');
  assert.equal(h.encounter().round,2);
  assert.equal(h.encounter().combat.participants.guard.turns,1);
});

test('loading a prepared encounter applies the chosen roster and initiative policy privately',async()=>{
  const h=database();
  await h.setup();
  await h.command('gm','encounter','end');
  const workspace='campaigns/c/systems/gmWorkspace';
  h.store.get(workspace).preparedEncounters=[{id:'prepared-tower',revision:1,name:'Tower',
    notes:'GM secret',description:'A watchtower',environment:'Heavy rain',rewardNotes:'Review 5 XP',
    initiativeMode:'mixed',playerIds:['b'],enemies:[{name:'Scout',hp:[10,10]}]}];
  const load=await h.command('gm','encounter','load-prepared',{
    preparedId:'prepared-tower',expectedPreparedRevision:1,confirmation:'replace-staged-enemies',replace:true
  });
  assert.equal(load.ok,true,load.error);
  assert.equal(h.encounter().status,'ready');
  assert.equal(h.encounter().initiativeMode,'mixed');
  assert.deepEqual(h.encounter().combatants.filter(row=>row.characterId).map(row=>row.characterId),['b']);
  assert.equal(h.store.get(workspace).combatState.preparedDetails.environment,'Heavy rain');
  assert.equal(JSON.stringify(h.encounter()).includes('GM secret'),false);
});

test('battle map routes honour occupied cells and alternating diagonal costs',()=>{
  const map={gridColumns:4,gridRows:4,metresPerCell:3};
  const start={x:12.5,y:12.5};
  assert.equal(mapReachableRoutes(map,start,8).has('2:2'),false);
  assert.equal(mapReachableRoutes(map,start,9).get('2:2').cost,9);
  assert.equal(mapReachableRoutes(map,start,3,{diagonalParity:1}).has('1:1'),false);
  assert.equal(mapReachableRoutes(map,start,3,{occupied:[{x:37.5,y:12.5}]}).has('1:1'),false);
  assert.equal(mapReachableRoutes(map,{...start,cells:2},3,{occupied:[{x:62.5,y:37.5}]}).has('1:0'),false);
  assert.equal(mapReachableRoutes(map,{x:87.5,y:62.5},3,{occupied:[{x:62.5,y:37.5,cells:2}]}).has('3:1'),false);
  const occupied=[{x:37.5,y:12.5}];
  const flight=mapReachableRoutes(map,start,6,{occupied,movementKind:'fly'});
  assert.equal(flight.has('1:0'),false,'Flight cannot end in an occupied cell');
  assert.equal(flight.get('2:0').cost,6,'Flight can cross a ground occupant');
  assert.equal(flight.get('2:0').previous.column,0);
  assert.equal(mapReachableRoutes(map,start,6,{occupied}).has('2:0'),false);
  assert.equal(walkingAllowance({movement:'6m (Walking) - 18m (Flying)'},{}),6);
  assert.equal(walkingAllowance({movement:null},{}),null);
});

test('only the GM can update a linked token and its private presentation settings',async()=>{
  const h=database();await h.setup();
  const path='campaigns/c/battleMaps/arena';
  h.store.set(path,{id:'arena',visibility:'players',gridColumns:4,gridRows:4,tokens:[]});
  assert.equal((await h.command('gm','encounter','map-link',{mapId:'arena'})).ok,true);
  const tokenId=h.store.get(path).tokens[0].id;
  const command={mapId:'arena',tokenId,appearance:{
    portrait:'/images/scout.webp',faction:'ally',cells:2,visibility:'gm'
  }};
  assert.match((await h.command('alice','encounter','map-token-appearance',command)).error,/campaign GM/);
  assert.match((await h.command('gm','encounter','map-token-appearance',{
    ...command,appearance:{...command.appearance,portrait:'//example.com/scout.png'}
  })).error,/portrait URL/);
  assert.equal((await h.command('gm','encounter','map-token-appearance',command)).ok,true);
  const saved=h.store.get(path).tokens[0];
  assert.equal(saved.visibility,'gm');
  assert.equal(saved.cells,2);
  assert.equal(saved.portrait,'/images/scout.webp');
  assert.deepEqual(h.encounter().combat.log[0].to,command.appearance);
});

test('a successful reviewed jump uses paid movement and its source SP exactly once',async()=>{
  const h=database();await h.setup();
  const actor=currentCombatant(h.encounter()),uid=actor.characterId==='a'?'alice':'bob';
  const encounter=h.encounter(),participants=encounter.combat.participants;
  participants[actor.id].movement={actionId:'paid-move',kind:'walk',remaining:9,diagonalParity:1};
  encounter.battleMapId='arena';
  const path='campaigns/c/battleMaps/arena';
  h.store.set(path,{id:'arena',kind:'image',contentType:'image/png',
    storagePath:path+'/scene.png',name:'Arena',combatId:encounter.combatId,
    visibility:'players',gridColumns:4,gridRows:4,metresPerCell:3,tokens:[
      {id:'hero',label:actor.name,kind:'character',combatantId:actor.id,x:12.5,y:12.5},
      {id:'obstacle',label:'Obstacle',kind:'marker',x:37.5,y:12.5}
    ]});
  const startSP=h.character(actor.characterId).sp[0],startAP=participants[actor.id].ap;
  assert.equal((await h.command(uid,actor.id,'declare',{optionId:'basic:jump'})).ok,true);
  const approval={mapTravel:'jump',distance:9,feasible:true,checkType:'none',
    sourceReason:'Athletics jump over a single obstacle'};
  assert.match((await h.command('gm',actor.id,'approve',{approval:{...approval,distance:10}})).error,/already paid/);
  assert.equal((await h.command('gm',actor.id,'approve',{approval})).ok,true);
  assert.equal((await h.command('gm',actor.id,'roll')).ok,true);
  assert.equal((await h.command('gm',actor.id,'resolve',{success:true})).ok,true);
  const details={mapId:'arena',point:{x:62.5,y:12.5},moveKind:'approved',
    revision:h.encounter().combat.revision};
  const result=await h.command(uid,actor.id,'player-map-move',details,'jump-landing');
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(await h.command(uid,actor.id,'player-map-move',details,'jump-landing'),result);
  assert.deepEqual(h.encounter().combat.participants[actor.id].movement,
    {actionId:'paid-move',kind:'walk',remaining:3,diagonalParity:1});
  assert.equal(h.encounter().combat.participants[actor.id].ap,startAP);
  assert.equal(h.character(actor.characterId).sp[0],startSP-10);
  assert.equal(h.store.get(path).tokens[0].x,62.5);
});

test('a confirmed movement uses the existing reaction review when a visible opponent can react',async()=>{
  const h=database();await h.setup();
  const encounter=h.encounter(),actor=currentCombatant(encounter);
  const opponent=encounter.combatants.find(row=>row.id!==actor.id);
  const uid=actor.characterId==='a'?'alice':'bob',other=uid==='alice'?'bob':'alice';
  const initialAP=encounter.combat.participants[actor.id].ap;
  encounter.combat.participants[opponent.id].ap=2;
  encounter.battleMapId='arena';
  h.character(actor.characterId).movement=9;
  h.character(opponent.characterId).inventory=[{id:'sword',name:'Sword',type:'Weapon',equipped:true}];
  const path='campaigns/c/battleMaps/arena';
  h.store.set(path,{id:'arena',kind:'image',contentType:'image/png',
    storagePath:path+'/scene.png',name:'Arena',combatId:encounter.combatId,
    visibility:'players',gridColumns:4,gridRows:4,metresPerCell:3,tokens:[
      {id:'hero',label:actor.name,kind:'character',combatantId:actor.id,x:12.5,y:12.5},
      {id:'opponent',label:opponent.name,kind:'character',combatantId:opponent.id,faction:'hostile',x:12.5,y:37.5}
    ]});
  const review=await h.command(uid,actor.id,'player-map-move',{
    mapId:'arena',point:{x:37.5,y:12.5},moveKind:'walk'
  });
  assert.equal(review.queued,true,review.error);
  assert.equal(h.encounter().combat.participants[actor.id].ap,initialAP);
  assert.equal(h.store.get(path).tokens[0].x,12.5);
  assert.equal((await h.command('gm',actor.id,'approve',{
    approval:{checkType:'none',voluntaryLeavesReach:true}
  })).ok,true);
  assert.equal((await h.command('gm',actor.id,'window',{
    reactors:[{actorId:opponent.id,choices:['opportunity'],reason:'Confirmed the move leaves melee reach'}]
  })).ok,true);
  assert.equal((await h.command(other,opponent.id,'react',{reaction:'opportunity'})).ok,true);
  assert.equal((await h.command('gm',actor.id,'resolve-reaction',{reason:'The reaction attack missed.'})).ok,true);
  assert.equal((await h.command('gm',actor.id,'close-window')).ok,true);
  assert.equal((await h.command('gm',actor.id,'roll')).ok,true);
  assert.equal((await h.command('gm',actor.id,'resolve',{success:true})).ok,true);
  assert.equal(h.store.get(path).tokens[0].x,37.5);
  const participants=h.encounter().combat.participants;
  assert.equal(participants[actor.id].ap,initialAP-1);
  assert.equal(participants[opponent.id].ap,1);
  assert.equal(participants[opponent.id].outOfTurn,undefined);
});

test('Dash requires its defined AP before approval and moving spends the paid allowance',async()=>{
  const h=database();await h.setup();
  const encounter=h.encounter(),actor=currentCombatant(encounter);
  const uid=actor.characterId==='a'?'alice':'bob';
  encounter.battleMapId='arena';
  encounter.combat.participants[actor.id].ap=1;
  const path='campaigns/c/battleMaps/arena';
  h.store.set(path,{id:'arena',kind:'image',contentType:'image/png',
    storagePath:path+'/scene.png',name:'Arena',combatId:encounter.combatId,
    visibility:'players',gridColumns:4,gridRows:4,metresPerCell:3,tokens:[
      {id:'hero',label:actor.name,kind:'character',combatantId:actor.id,x:12.5,y:12.5}
    ]});
  assert.equal((await h.command(uid,actor.id,'declare',{optionId:'basic:dash'})).ok,true);
  const approval={checkType:'none',distance:9};
  assert.match((await h.command('gm',actor.id,'approve',{approval})).error,/Not enough AP/);
  assert.equal((await h.command('gm',actor.id,'correct',{ap:2,reason:'Restore the recorded held AP'})).ok,true);
  assert.equal((await h.command('gm',actor.id,'approve',{approval})).ok,true);
  assert.equal((await h.command('gm',actor.id,'roll')).ok,true);
  assert.equal((await h.command('gm',actor.id,'resolve',{success:true})).ok,true);
  assert.equal(h.encounter().combat.participants[actor.id].movement.kind,'dash');
  const move=await h.command(uid,actor.id,'player-map-move',{
    mapId:'arena',point:{x:62.5,y:12.5},moveKind:'approved'
  });
  assert.equal(move.ok,true,move.error);
  assert.equal(h.encounter().combat.participants[actor.id].ap,0);
  assert.equal(h.encounter().combat.participants[actor.id].movement.remaining,3);
});

test('a player moves only their own token and recorded AP is charged once',async()=>{
  const h=database();await h.setup();
  for(const id of ['a','b'])h.character(id).movement=9;
  h.store.set('campaigns/c/battleMaps/arena',{
    id:'arena',kind:'image',contentType:'image/png',
    storagePath:'campaigns/c/battleMaps/arena/scene.png',name:'Arena',
    combatId:'',gridColumns:4,gridRows:4,metresPerCell:3,
    visibility:'players',fogEnabled:false,tokens:[]
  });
  assert.equal((await h.command('gm','encounter','map-link',{mapId:'arena'})).ok,true);
  const actor=currentCombatant(h.encounter()),uid=actor.characterId==='a'?'alice':'bob';
  const other=uid==='alice'?'bob':'alice',details={
    mapId:'arena',moveKind:'walk',point:{x:37.5,y:12.5},revision:h.encounter().combat.revision
  };
  assert.match((await h.command(other,actor.id,'player-map-move',details)).error,/cannot control/);
  const move=await h.command(uid,actor.id,'player-map-move',details,'move-once');
  assert.equal(move.ok,true,move.error);
  assert.deepEqual(await h.command(uid,actor.id,'player-map-move',details,'move-once'),move);
  assert.equal(h.encounter().combat.participants[actor.id].ap,2);
  assert.equal((await h.command(uid,actor.id,'player-map-move',{
    mapId:'arena',moveKind:'approved',point:{x:62.5,y:12.5}
  })).ok,true);
  assert.equal(h.encounter().combat.participants[actor.id].ap,2);
  assert.equal((await h.command('gm','encounter','next')).ok,true);
  assert.equal((await h.command(uid,actor.id,'player-map-move',{
    mapId:'arena',moveKind:'walk',outOfTurn:true,point:{x:62.5,y:37.5}
  })).ok,true);
  assert.equal(h.encounter().combat.participants[actor.id].ap,1);
  assert.match((await h.command(uid,actor.id,'player-map-move',{
    mapId:'arena',moveKind:'walk',outOfTurn:true,point:{x:87.5,y:37.5}
  })).error,/already used/);
  assert.match((await h.command(uid,actor.id,'declare',{
    optionId:'basic:attack',outOfTurn:true,targetIds:[currentCombatant(h.encounter()).id]
  })).error,/already used/);
  const correction={restoreOpportunity:true,reason:'Allow another opportunity after correcting the earlier move'};
  assert.equal((await h.command(uid,actor.id,'correct',correction)).ok,false);
  assert.equal((await h.command('gm',actor.id,'correct',correction)).ok,true);
  const restored=h.encounter().combat.participants[actor.id];
  assert.equal(restored.outOfTurn,null);
  assert.equal(restored.ap,1);
  assert.equal(h.encounter().combat.log[0].previousOpportunity.kind,'move');
});

test('GM approval of an out-of-turn attack spends AP without changing the active turn',async()=>{
  const h=database();await h.setup();
  const actor=currentCombatant(h.encounter()),uid=actor.characterId==='a'?'alice':'bob';
  h.character(actor.characterId).inventory=[{id:'sword',name:'Sword',type:'Weapon',equipped:true,qty:1}];
  assert.equal((await h.command('gm','encounter','next')).ok,true);
  const target=currentCombatant(h.encounter());
  const attack={outOfTurn:true,optionId:'basic:attack',targetIds:[target.id],itemId:'sword'};
  const declared=await h.command(uid,actor.id,'declare',attack);
  assert.equal(declared.ok,true,declared.error);
  assert.equal(h.encounter().combat.participants[actor.id].ap,3);
  assert.equal(h.encounter().combat.participants[actor.id].outOfTurn,undefined);
  const approval=await h.command('gm',actor.id,'approve',{approval:{
    checkType:'attack',skill:'Athletics',feasible:true
  }});
  assert.equal(approval.ok,true,approval.error);
  assert.equal(h.encounter().combat.participants[actor.id].ap,2);
  assert.deepEqual(h.encounter().combat.participants[actor.id].outOfTurn,{round:1,kind:'attack'});
  assert.equal(currentCombatant(h.encounter()).id,target.id);
});

test('GM forced movement requires a resolved source and records no AP spend',async()=>{
  const h=database();await h.setup();
  const actor=h.encounter().combatants[0];
  const path='campaigns/c/battleMaps/arena';
  h.store.set(path,{id:'arena',kind:'image',contentType:'image/png',
    storagePath:path+'/scene.png',name:'Arena',combatId:h.encounter().combatId,
    visibility:'players',gridColumns:4,gridRows:4,metresPerCell:3,tokens:[
      {id:'hero',label:actor.name,kind:'character',combatantId:actor.id,x:12.5,y:12.5},
      {id:'blocker',label:'Blocker',kind:'creature',x:62.5,y:12.5}
    ]});
  h.encounter().battleMapId='arena';
  const before=h.encounter().combat.participants[actor.id].ap;
  const command={mapId:'arena',combatantId:actor.id,mode:'forced',
    reason:'Resolved enemy knockback from the struck location',
    point:{x:37.5,y:12.5},source:{
      id:'enemy-knockback',kind:'creature',routeKind:'ground',distance:3,resolved:true
    }};
  assert.match((await h.command('alice',actor.id,'map-move',command)).error,/Only the campaign GM/);
  assert.match((await h.command('gm',actor.id,'map-move',{
    ...command,source:{...command.source,resolved:false}
  })).error,/resolved source/);
  assert.match((await h.command('gm',actor.id,'map-move',{
    ...command,point:{x:87.5,y:12.5}
  })).error,/range|blocked/);
  const moved=await h.command('gm',actor.id,'map-move',command);
  assert.equal(moved.ok,true,moved.error);
  assert.equal(h.store.get(path).tokens[0].x,37.5);
  assert.equal(h.encounter().combat.participants[actor.id].ap,before);
  assert.equal(h.encounter().combat.log[0].source.id,'enemy-knockback');
  assert.equal(h.encounter().combat.log[0].movementKind,'forced');
});

test('GM can delegate and revoke one mapped token without granting combat actions',async()=>{
  const h=database();await h.setup();
  const actor=h.encounter().combatants[0];
  const owner=actor.characterId==='a'?'alice':'bob',delegate=owner==='alice'?'bob':'alice';
  const path='campaigns/c/battleMaps/arena';
  h.store.set(path,{id:'arena',kind:'image',contentType:'image/png',
    storagePath:path+'/scene.png',name:'Arena',combatId:h.encounter().combatId,
    visibility:'players',gridColumns:4,gridRows:4,metresPerCell:3,
    tokens:[{id:'hero',label:actor.name,kind:'character',combatantId:actor.id,x:12.5,y:12.5}]});
  h.encounter().battleMapId='arena';
  h.encounter().combat.participants[actor.id].movement={
    actionId:'approved-movement',kind:'dash',remaining:9
  };
  const delegated={mapId:'arena',combatantId:actor.id,delegateUid:delegate};
  assert.match((await h.command(delegate,actor.id,'map-delegate',delegated)).error,/Only the campaign GM/);
  assert.equal((await h.command('gm',actor.id,'map-delegate',delegated)).ok,true);
  assert.equal(h.encounter().combat.participants[actor.id].movementDelegateUid,delegate);
  assert.match((await h.command(delegate,actor.id,'declare',{
    optionId:'basic:command'
  })).error,/cannot control/);
  const moved=await h.command(delegate,actor.id,'player-map-move',{
    mapId:'arena',moveKind:'approved',point:{x:37.5,y:12.5}
  });
  assert.equal(moved.ok,true,moved.error);
  assert.equal(h.store.get(path).tokens[0].x,37.5);
  assert.equal((await h.command('gm',actor.id,'map-delegate',{
    ...delegated,delegateUid:''
  })).ok,true);
  assert.match((await h.command(delegate,actor.id,'player-map-move',{
    mapId:'arena',moveKind:'approved',point:{x:62.5,y:12.5}
  })).error,/cannot control/);
});

test('player combat projection reveals delegated tokens, but never the delegate UID',async()=>{
  const {publicCombatSnapshot}=await import('../src/state/livePresentationProjectionModel.mjs');
  const raw={status:'active',combatId:'combat',battleMapId:'arena',
    combatants:[{id:'npc',name:'Scout',kind:'enemy',revealed:true}],
    combat:{version:1,revision:1,participants:{npc:{
      ap:3,movementDelegateUid:'alice',movement:{
        kind:'dash',remaining:6,routeKind:'ground'
      }}}}};
  const map={id:'arena',combatId:'combat',visibleCombatants:['npc'],
    markers:{npc:'scout-token'}};
  const publicView=publicCombatSnapshot(raw,map);
  assert.equal(publicView.combat.participants.npc.movementDelegated,true);
  assert.equal(publicView.combat.participants.npc.mapTokenId,'scout-token');
  assert.equal(publicView.combat.participants.npc.mapMovement.remaining,6);
  assert.equal(JSON.stringify(publicView).includes('alice'),false);
  assert.equal(publicView.combat.participants.npc.ap,undefined);
  assert.equal(publicCombatSnapshot(raw,null).combatants.length,0);
});

test('Milestone 3.4 validates sparse terrain and preserves legacy square defaults',async()=>{
  const {battleMapEditableSettings}=await import('../src/state/battleMapModel.mjs');
  const {validateTerrainCells,resizeTerrainCells,paintTerrainCell,publicTerrainCells}
    =await import('../src/state/battleMapTerrainModel.mjs');
  const basic=battleMapEditableSettings({name:'Plains',gridColumns:4,gridRows:4});
  assert.equal(basic.gridType,'square');
  assert.deepEqual(basic.terrainCells,[]);
  assert.deepEqual(validateTerrainCells([{column:1,row:1,kind:'wall',elevation:0}],4,4),
    [{column:1,row:1,kind:'wall',elevation:0}]);
  assert.throws(()=>validateTerrainCells([{column:0,row:0,kind:'wall'},
    {column:0,row:0,kind:'water'}],4,4),/Duplicate/);
  assert.throws(()=>validateTerrainCells([{column:4,row:0,kind:'wall'}],4,4),/column/);
  assert.throws(()=>validateTerrainCells([{column:0,row:0,kind:'unknown'}],4,4),/Unknown/);
  assert.throws(()=>validateTerrainCells([{column:0,row:0,kind:'wall',elevation:Infinity}],4,4),/elevation/);
  const cells=paintTerrainCell([],4,4,{column:1,row:1},'difficult',1.25);
  assert.equal(cells[0].elevation,1.25);
  assert.deepEqual(paintTerrainCell(cells,4,4,{column:1,row:1},'plain',0),[]);
  assert.equal(resizeTerrainCells(cells,4,4,2,2).length,1);
  const map={gridColumns:4,gridRows:4,fogEnabled:true,terrainCells:[
    {column:0,row:0,kind:'wall',elevation:0},{column:3,row:3,kind:'water',elevation:0}
  ]};
  assert.deepEqual(publicTerrainCells(map,'1'+'0'.repeat(15)),
    [{column:0,row:0,kind:'wall',elevation:0}]);
});
test('Milestone 3.4 terrain routes enforce difficult costs, walls, water and elevation',()=>{
  const start={x:12.5,y:12.5},map={gridColumns:4,gridRows:4,metresPerCell:3,
    terrainCells:[{column:1,row:0,kind:'difficult',elevation:0},
      {column:0,row:1,kind:'wall',elevation:0},{column:2,row:0,kind:'water',elevation:0},
      {column:1,row:1,kind:'plain',elevation:5}]};
  assert.equal(mapReachableRoutes(map,start,3).has('1:0'),false);
  assert.equal(mapReachableRoutes(map,start,6).get('1:0').cost,6);
  assert.equal(mapReachableRoutes(map,start,12).has('0:1'),false);
  assert.equal(mapReachableRoutes(map,start,20).has('1:1'),false);
  assert.equal(mapReachableRoutes(map,start,30).has('2:0'),false);
  assert.equal(mapReachableRoutes(map,start,6,{movementKind:'fly'}).has('2:0'),true);
  assert.equal(mapReachableRoutes(map,start,6,{movementKind:'teleport'}).has('0:1'),false);
  const stairMap={...map,terrainCells:[{column:1,row:0,kind:'stairs',elevation:4}]};
  assert.ok(mapReachableRoutes(stairMap,start,7).has('1:0'));
});
test('Milestone 3.4 odd-row hex routes and distance use six neighbours',async()=>{
  const {hexCellDistance}=await import('../src/state/battleMapRoutes.mjs');
  const map={gridColumns:5,gridRows:5,metresPerCell:3,gridType:'hex'};
  const start={x:30,y:30}; // column 1, row 1 (odd-row geometry)
  const routes=mapReachableRoutes(map,start,3);
  assert.equal(routes.size,6);
  assert.equal(routes.get('2:0').cost,3);
  assert.equal(routes.get('2:2').cost,3);
  assert.equal(routes.has('0:0'),false);
  assert.equal(hexCellDistance({column:1,row:1},{column:2,row:2}),1);
  assert.equal(hexCellDistance({column:1,row:1},{column:4,row:4}),4);
});

test('Milestone 3.4 ruler counts hex steps and keeps legacy square Euclidean distance',async()=>{
  const {measureGridDistance}=await import('../src/state/battleMapFogModel.mjs');
  const a={x:30,y:30},b={x:50,y:50};
  assert.equal(measureGridDistance(a,b,5,5,3,'hex').metres,3);
  assert.equal(measureGridDistance(a,b,5,5,3,'square').metres,4.24);
});

test('Milestone 3.4 pointer picking and snapping round-trip real staggered hex centres',async()=>{
  const {mapCell,mapCellCenter,hexCellPoints}=await import('../src/state/battleMapRoutes.mjs');
  const {battleMapPoint}=await import('../src/state/battleMapModel.mjs');
  for(let row=0;row<5;row++)for(let column=0;column<5;column++){
    const center=mapCellCenter({column,row},5,5,'hex');
    assert.deepEqual(mapCell(center,5,5,'hex'),{column,row});
    assert.deepEqual(mapCell(battleMapPoint(center.x,center.y,{
      columns:5,rows:5,snap:true,gridType:'hex'
    }),5,5,'hex'),{column,row});
    assert.equal(hexCellPoints({column,row},5,5).length,6);
  }
  assert.deepEqual(mapCell(mapCellCenter({column:2,row:3},5,5),5,5),
    {column:2,row:3});
});

import {characteristicTier} from '../src/state/liveWorkspaceModel.mjs';
import {universalCharacteristicTier} from '../src/state/universalCheckModel.mjs';
test('M7.2.6.7: approved Option B characteristic tiers agree at every boundary',()=>{
  for(let score=0;score<=150;score++){
    const expected=Math.min(5,Math.floor(score/20));
    assert.equal(characteristicTier(score).modifier,expected);
    assert.equal(tierBonus(score),expected);
    assert.equal(universalCharacteristicTier(score),expected);
  }
});

import {skillActivationProblem,skillResourceCosts,skillActionPoints} from '../src/state/combatRules.mjs';
test('M7.2.7.8 explicit skill activation validates owned earned ranks and canonical costs',()=>{
  const character=sheet('a','alice',{skills:[{name:'Athletics',rankName:'Novice',primaryStat:'strength'}]});
  const catalog=[{type:'skill',title:'Athletics',metadata:{primaryStat:'strength',resourceCosts:{sp:4},apCost:2}}];
  const action=combatOptions(character,catalog).find(row=>row.id==='skill:athletics');
  assert.ok(action);
  assert.equal(action.ap,2);
  assert.deepEqual(action.costs,{sp:4});
  assert.equal(action.blocked,'');
  assert.equal(skillCheck(character,'Athletics',{catalog}).rankModifier,-2);
  assert.equal(skillCheck(character,'Athletics',{catalog}).tier,2);
  assert.match(skillActivationProblem(character,'Stealth'),/not owned/);
  character.skills[0].rankName='Unknown';
  assert.match(skillActivationProblem(character,'Athletics'),/GM review/);
  assert.match(combatOptions(character,catalog).find(row=>row.id==='skill:athletics').blocked,/GM review/);
  assert.throws(()=>skillResourceCosts({metadata:{resourceCosts:{sp:-1}}}),/Invalid/);
  assert.throws(()=>skillActionPoints({metadata:{apCost:4}}),/GM review/);
});
test('M7.2.7.8 server rejects unowned skill declarations and mismatched approval skill',async()=>{
  const h=database();
  await h.command('gm','encounter','save',{encounter:{combatants:[{id:'player-a',characterId:'a',initiative:20,initiativeSet:true},{id:'player-b',characterId:'b',initiative:10,initiativeSet:true}]}});
  await h.command('gm','encounter','start');
  const before=structuredClone(h.character('a'));
  const forged=await h.command('alice','player-a','declare',{optionId:'skill:not-owned'});
  assert.equal(forged.ok,false);
  assert.equal((await h.command('alice','player-a','declare',{optionId:'skill:athletics'})).ok,true);
  const mismatch=await h.command('gm','player-a','approve',{approval:{skill:'Dodging',checkType:'fixed',dc:15}});
  assert.equal(mismatch.ok,false);
  assert.equal(h.encounter().combat.participants['player-a'].ap,3);
  assert.deepEqual(h.character('a').skills,before.skills);
  assert.deepEqual(h.character('a').sp,before.sp);
});

import {techniqueUsageRules,techniqueUsageState,recordTechniqueUsage,resetTechniqueRest,techniqueUsageDisplay} from '../src/state/skillTechniqueModel.mjs';
test('M7.2.8.5: usage limits, cooldowns and rest resets retain independent scopes',()=>{
  const clock={now:1000,sessionId:'session',encounter:{status:'active',combatId:'one',round:1}};
  const rules=techniqueUsageRules({uses:1,reset:'short-rest',cooldownRounds:2,cooldownMs:1000});
  const first=recordTechniqueUsage(undefined,rules,clock);
  assert.equal(first.count,1);
  assert.throws(()=>recordTechniqueUsage(first,rules,clock),/No technique uses/);
  const long=recordTechniqueUsage(undefined,techniqueUsageRules({uses:1,reset:'long-rest'}),clock);
  const session=recordTechniqueUsage(undefined,techniqueUsageRules({uses:1,reset:'session'}),clock);
  const character={techniqueUsage:{first,long,session}};
  assert.deepEqual(resetTechniqueRest(character,'light'),character);
  const short=resetTechniqueRest(character,'short');
  assert.equal(short.techniqueUsage.first.count,0);
  assert.equal(short.techniqueUsage.first.readyAt,0);
  assert.equal(short.techniqueUsage.long.count,1);
  assert.equal(resetTechniqueRest(character,'long').techniqueUsage.long.count,0);
  assert.deepEqual(resetTechniqueRest(character,'long').techniqueUsage.session,session);
  assert.equal(character.techniqueUsage.first.count,1);
  assert.equal(techniqueUsageDisplay(first,rules,clock).remaining,0);
  const cooldown=techniqueUsageRules({cooldownRounds:2,cooldownMs:1000});
  const use=recordTechniqueUsage(undefined,cooldown,clock);
  assert.throws(()=>techniqueUsageState(use,cooldown,{...clock,now:2000}),/round 3/);
  assert.throws(()=>techniqueUsageState(use,cooldown,{...clock,encounter:{...clock.encounter,round:3}}),/cooling down/);
  assert.doesNotThrow(()=>techniqueUsageState(use,cooldown,{...clock,now:2000,encounter:{...clock.encounter,round:3}}));
  assert.throws(()=>techniqueUsageRules({uses:1,reset:'unknown'}));
});

import {techniqueTargetRequirements,validateTechniqueTargets} from '../src/state/skillTechniqueModel.mjs';
test('M7.2.8.6: canonical target restrictions are rechecked against current conditions',()=>{
  const rules=techniqueTargetRequirements({targetMode:'single-other',maxTargets:1,requiredActorConditions:['Focused'],requiredTargetConditions:['Prone'],forbiddenTargetConditions:['Protected']});
  const selection={actorId:'a',targetIds:['b'],actorConditions:[{name:'Focused'}],targets:[{id:'b',conditions:[{name:'Prone'}]}]};
  assert.doesNotThrow(()=>validateTechniqueTargets(rules,selection));
  assert.throws(()=>validateTechniqueTargets(rules,{...selection,targets:[]}),/unavailable/);
  assert.throws(()=>validateTechniqueTargets(rules,{...selection,targetIds:['b','b']}),/Invalid technique targets/);
  assert.throws(()=>validateTechniqueTargets(rules,{...selection,targetIds:['a'],targets:[{id:'a',conditions:[]}]}),/other than/);
  assert.throws(()=>validateTechniqueTargets(rules,{...selection,actorConditions:[]}),/Required technique condition/);
  assert.throws(()=>validateTechniqueTargets(rules,{...selection,targets:[{id:'b',conditions:[]}]}),/Required technique condition/);
  assert.throws(()=>validateTechniqueTargets(rules,{...selection,targets:[{id:'b',conditions:[{name:'Prone'},{name:'Protected'}]}]}),/prevents/);
  assert.throws(()=>techniqueTargetRequirements({targetMode:'unknown'}),/GM adjudication/);
  assert.throws(()=>techniqueTargetRequirements({maxTargets:0}),/Invalid/);
  assert.doesNotThrow(()=>validateTechniqueTargets(techniqueTargetRequirements({targetMode:'none'}),{actorId:'a'}));
});

import {resolveOwnedTechnique} from '../src/state/skillProgressionModel.mjs';
test('M7.2.8.7 canonical narrative technique activation pays once and applies a GM-confirmed timed condition',async()=>{
  const h=database();
  for(const key of ['campaigns/c/characters/a','users/alice/characters/a']){
    const character=h.store.get(key);
    character.skills.push({name:'Stealth',rankName:'Initiate',primaryStat:'dexterity'});
    character.characteristics.dexterity=40;
    character.skillProgress={stealth:{rankName:'Initiate',techniquesByRank:{Initiate:{id:'shadow-movement',name:'Shadow Movement',description:'Forged text',apCost:0,resourceCosts:{sp:0}}}}};
  }
  const id='technique:stealth:shadow-movement';
  const canonical=resolveOwnedTechnique(h.character('a'),'Stealth','shadow-movement','Initiate',compendium.entries);
  assert.match(canonical.technique.description,/dim light/i);
  assert.equal(canonical.technique.apCost,undefined);
  await h.command('gm','encounter','save',{encounter:{combatants:[{id:'player-a',characterId:'a',initiative:20,initiativeSet:true},{id:'player-b',characterId:'b',initiative:10,initiativeSet:true}]}});
  await h.command('gm','encounter','start');
  const check=async(uid,op,details)=>h.command(uid,'player-a',op,details);
  const before=structuredClone(h.character('a').skillProgress);
  const declaration=await check('alice','declare',{optionId:id,targetIds:['player-a']});
  assert.equal(declaration.ok,true,declaration.error);
  const approval={checkType:'none',sourceReason:'GM confirmed a scene-specific use of the canonical technique.',feasible:true,apOverride:1,resourceCosts:{hp:0,sp:3,mp:0}};
  assert.equal((await check('alice','approve',{approval})).ok,false);
  assert.equal((await check('gm','approve',{approval:{...approval,apOverride:4}})).ok,false);
  assert.equal(h.character('a').sp[0],100);
  const accepted=await check('gm','approve',{approval});
  assert.equal(accepted.ok,true,accepted.error);
  assert.equal(h.character('a').sp[0],97);
  assert.equal(h.store.get('users/alice/characters/a').sp[0],97);
  assert.equal(h.encounter().combat.participants['player-a'].ap,2);
  assert.equal(h.character('a').techniqueUsage[id].count,1);
  assert.equal((await check('gm','approve',{approval})).ok,false);
  const resolution={reason:'GM confirmed narrative success and a two-round scene condition.',success:true,techniqueConditions:[{targetId:'player-a',condition:{name:'Technique test condition',duration:{unit:'rounds',value:2}}}]};
  const resolved=await check('gm','resolve',resolution);
  assert.equal(resolved.ok,true,resolved.error);
  assert.equal(h.character('a').conditions.find(row=>row.name==='Technique test condition').untilRound,3);
  assert.equal((await check('gm','resolve',resolution)).ok,false);
  assert.equal(h.character('a').sp[0],97);
  assert.equal(h.character('a').techniqueUsage[id].count,1);
  assert.deepEqual(h.character('a').skillProgress,before);
});

test('M7.2.8.7 GM narrative technique damage, healing, failure and expiration',async()=>{
  for(const scenario of ['damage','healing','failure']){
    const h=database();
    for(const key of ['campaigns/c/characters/a','users/alice/characters/a']){
      const character=h.store.get(key);
      character.skills.push({name:'Stealth',rankName:'Initiate',primaryStat:'dexterity'});
      character.characteristics.dexterity=40;
      character.skillProgress={stealth:{rankName:'Initiate',techniquesByRank:{Initiate:{id:'shadow-movement',name:'Shadow Movement'}}}};
    }
    for(const key of ['campaigns/c/characters/b','users/bob/characters/b'])h.store.get(key).hp=[50,100];
    const call=(uid,op,details)=>h.command(uid,'player-a',op,details);
    await h.command('gm','encounter','save',{encounter:{combatants:[{id:'player-a',characterId:'a',initiative:20,initiativeSet:true},{id:'player-b',characterId:'b',initiative:10,initiativeSet:true}]}});
    await h.command('gm','encounter','start');
    const declared=await call('alice','declare',{optionId:'technique:stealth:shadow-movement',targetIds:['player-b']});
    assert.equal(declared.ok,true,declared.error);
    const approved=await call('gm','approve',{approval:{checkType:'none',sourceReason:'Synthetic GM adjudication fixture; not a canonical damage rule.',feasible:true,apOverride:1,resourceCosts:{sp:2}}});
    assert.equal(approved.ok,true,approved.error);
    const result=await call('gm','resolve',{reason:'Synthetic resolution test',success:scenario!=='failure',results:[{targetId:'player-b',...(scenario==='healing'?{healing:10}:{damage:[{type:'physical',amount:10}]})}],techniqueConditions:[{targetId:'player-b',condition:{name:'Test timed effect',duration:{unit:'rounds',value:1}}}]});
    assert.equal(result.ok,true,result.error);
    const expected=scenario==='healing'?60:scenario==='damage'?40:50;
    assert.equal(h.character('b').hp[0],expected);
    assert.equal(h.store.get('users/bob/characters/b').hp[0],expected);
    assert.equal(h.character('a').sp[0],98);
    const condition=h.character('b').conditions?.find(row=>row.name==='Test timed effect');
    if(scenario==='failure')assert.equal(condition,undefined);
    else {
      assert.equal(condition.untilRound,2);
      assert.equal(activeTechniqueTestConditions(h.character('b'),{encounter:{...h.encounter(),round:2}}).some(row=>row.id===condition.id),false);
    }
    assert.equal((await call('gm','resolve',{reason:'Duplicate resolution',success:true})).ok,false);
    assert.equal(h.character('b').hp[0],expected);
  }
});
import {activeConditions as activeTechniqueTestConditions} from '../src/state/conditionModel.mjs';
