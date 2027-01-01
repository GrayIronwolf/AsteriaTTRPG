import {test} from 'node:test';
import assert from 'node:assert/strict';
import canonical from '../data/compendium.js';
import {forgeStats as model} from '../js/asteria-forge-characteristics.mjs';
import {diceResult} from '../src/state/diceRollModel.mjs';
import {characteristicCap,applyCharacteristicPoints} from '../src/state/liveWorkspaceModel.mjs';
import {startClasses,fillSkills,fillCharacteristics,dualPatronSheet,runtime} from './character-forge-runtime.mjs';

const races=canonical.entries.filter(e=>e.domain==='race' && !e.gmOnly && e.metadata.playable!==false);
const rulesFor=slug=>model.raceRules(races.find(e=>e.slug===slug));
const plain=obj=>JSON.parse(JSON.stringify(obj));
const input=(h,key,value)=>h.api.handleInput({target:{dataset:{phase3Characteristic:key},value:String(value)}});
function stage(){
  const h=startClasses();
  const {api,click}=h;
  click({phase3Class:'fighter'});
  api.goForgeTab(1);
  const d=api.draft();
  d.details.name='Mira';
  Object.assign(d,{socialClass:'common',originSlug:'guard',skills:['Stealth','Survival','Athletics','Archery','Shield Use','Alchemy'],
    magicTypes:['Fire Magic'],affinityRolls:{magic:{'water-magic':{value:40,locked:true},'fire-magic':{value:42,locked:true}}}});
  api.goForgeTab(1);
  api.goForgeTab(1);
  assert.equal(api.stage(),'Characteristics');
  return {...h,d};
}

test('all public races resolve nine bounded bases, published dice win over size, missing rules remain explicit',()=>{
  assert.ok(races.length>=201);
  const basis=new Set();
  for(const race of races){
    const rules=model.raceRules(race);
    for(const k of model.keys){
      const {min,max,basis:source}=rules.limits[k];
      basis.add(source);
      const row=race.metadata.characteristicRows?.find(r=>r.key===k);
      if(row?.statRoll)assert.equal(rules.statRolls[k],row.statRoll);
      if(row?.modifier!=null)assert.equal(rules.modifiers[k],row.modifier);
      assert.equal(model.finalValue(max+1,rules,k),null);
      assert.equal(model.finalValue(min-1,rules,k),null);
      assert.equal(model.finalValue(min,rules,k),Math.max(0,Math.min(rules.tierCaps[k].maxScore,min+rules.modifiers[k])));
      if(source==='Unavailable')assert.equal(rules.statRolls[k],'Manual');
    }
  }
  assert.ok(basis.has('Race') && [...basis].some(x=>x.endsWith('size')));
  const unknown=model.raceRules({metadata:{raceCategory:'Unknown'}});
  assert.equal(unknown.limits.strength.modifierKnown,false);
  assert.equal(unknown.tierCaps.strength.known,false);
  assert.equal(model.poolFor(unknown.statRolls.strength),null);
  assert.equal(model.raceRules({metadata:{size:'Large'}}).statRolls.strength,'4d8');
  assert.equal(model.raceRules({metadata:{size:'Tiny'}}).statRolls.endurance,'2d4');
});

test('tier limits use dashboard thresholds and respect the saved progression cap',()=>{
  const rules=rulesFor('abyssborn-undien');
  assert.equal(rules.tierCaps.strength.maxScore,79);
  assert.equal(characteristicCap({characteristicRules:rules},'strength'),79);
  const sheet={characteristicRules:rules,characteristics:{strength:78},cp:3};
  const updated=applyCharacteristicPoints(sheet,'strength',3);
  assert.equal(updated.character.characteristics.strength,79);
  assert.equal(model.finalValue(2,rulesFor('air-pixie'),'strength'),0);
  const restricted=model.raceRules({metadata:{statRolls:{STR:'4d6'},rollModifiers:{STR:5},tierCaps:{STR:'Tier 0'}}});
  assert.equal(model.finalValue(24,restricted,'strength'),19);
  assert.deepEqual([0,19,20,39,40,59,60,79,80,99,100].map(n=>model.characteristicTier(n).modifier),[0,0,1,1,2,2,3,3,4,4,5]);
});

test('cards, validation, draft round trip, milestones, resources and the actual final save agree',async()=>{
  const h=stage();
  const {api,d,writes,window}=h;
  const html=api.renderCharacterCreator();
  assert.equal((html.match(/data-stat-card=/g)||[]).length,9);
  assert.equal(new Set([...html.matchAll(/data-emblem="(\w+)"/g)].map(match=>match[1])).size,9);
  assert.ok(html.includes('Roll 4d6') && html.includes('Racial Modifiers') && html.includes('Derived Resources'));
  for(const n of [10,30,50,70,90])assert.ok(html.includes('<b>'+n+'</b>'));
  for(const invalid of ['',' ','-3','3','25','1.2','1e1','not a roll']){
    input(h,'strength',invalid);
    assert.equal(api.finalForgeCharacteristics(d).strength,null);
    assert.ok(api.forgeRequirement('Characteristics',d));
  }
  api.goForgeTab(1);
  api.navigateForge('Review');
  assert.equal(api.stage(),'Characteristics');
  fillCharacteristics(d);
  input(h,'constitution',17);
  input(h,'endurance',15);
  input(h,'wisdom',12);
  assert.equal(api.finalForgeCharacteristics(d).strength,11);
  await fillSkills(api,d);
  d.characteristics.strength=24;
  assert.equal(await api.saveCharacterFromDraft(),false);
  assert.equal(writes.length,0);
  input(h,'strength',20);
  assert.ok(api.forgeTabComplete('Characteristics',d));
  const snapshot=plain(d);
  const scores=api.finalForgeCharacteristics(d);
  const live=api.renderForgeLivePreview(d);
  assert.ok(api.renderCharacterCreator().includes('10 reached by STR'));
  assert.match(api.renderCharacterReview(true),/STR 21/);
  for(const [,key] of model.resources){
    const max=10+scores[key]*10;
    assert.ok(live.includes(max+' / '+max));
  }
  assert.deepEqual(plain(d),snapshot);
  assert.deepEqual(window.chars,{});
  assert.ok(api.persistForgeDraft());
  api.openCharacterForgeHub();
  api.startNewCharacterForge();
  assert.deepEqual(plain(api.draft().characteristicRolls),snapshot.characteristicRolls);
  api.goForgeTab(1);
  assert.equal(api.stage(),'Magic');
  api.goForgeTab(1);
  assert.equal(api.stage(),'Skills');
  api.goForgeTab(-1);
  assert.equal(api.stage(),'Magic');
  api.goForgeTab(-1);
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,1);
  const saved=plain(writes[0][1]);
  assert.deepEqual(saved.characteristics,plain(scores));
  assert.deepEqual(saved.character.characteristics,plain(scores));
  assert.deepEqual(saved.characteristicRolls,snapshot.characteristicRolls);
  for(const [id,key] of model.resources)assert.deepEqual(saved[id],Array(2).fill(10+scores[key]*10));
  assert.deepEqual(saved.characteristicFeats || [],[]);
});

test('digital dice reuse the same request on retry, reject bad faces, preserve the record and do not reroll',async()=>{
  const h=stage();
  const {api,click,window}=h;
  const calls=[];
  window.AsteriaFirebase.advancedDiceAction=async req=>{
    calls.push(req);
    const roll=diceResult({pool:req.pool,modifier:req.modifier,label:req.label},()=>3,100,req.requestId);
    if(calls.length===1)roll.results[0].faces[0]=9;
    return {ok:true,roll};
  };
  await Promise.all([click({statRoll:'strength'}),click({statRoll:'strength'})]);
  assert.equal(calls.length,1);
  assert.equal(api.draft().characteristics.strength,undefined);
  api.openCharacterForgeHub();
  api.startNewCharacterForge();
  await click({statRoll:'strength'});
  assert.equal(calls[1].requestId,calls[0].requestId);
  assert.deepEqual(plain(calls[0].pool),[{count:4,sides:6}]);
  const d=api.draft();
  input(h,'strength',21);
  await click({statRoll:'strength'});
  assert.equal(calls.length,2);
  assert.deepEqual(plain(d.characteristics),{strength:12});
  assert.equal(api.finalForgeCharacteristics(d).strength,13);
  const before=plain(d.characteristicRolls.strength);
  const replay=plain(d);
  replay.characteristicRolls.constitution=before;
  replay.characteristics.constitution=before.value;
  assert.equal(model.completed(replay,rulesFor(d.raceSlug),'constitution'),false);
  model.reconcile(d,rulesFor('air-pixie'));
  assert.equal(d.characteristics.strength,undefined);
  model.reconcile(d,rulesFor('abyssborn-undien'));
  assert.deepEqual(plain(d.characteristicRolls.strength),before);
  fillCharacteristics(d);
  await fillSkills(api,d);
  await api.saveCharacterFromDraft();
  assert.deepEqual(plain(h.writes[0][1].characteristicRolls.strength),before);
});

test('existing earned scores, feats, partial resources and rolls cannot be changed in Forge',async()=>{
  const saved=await dualPatronSheet();
  Object.assign(saved,{hp:[0,201],mp:[13,198],sp:[44,91],characteristicFeats:['earned'],
    resourceMods:{hp:11,mp:8,sp:1},level:19});
  saved.characteristics.strength=92;
  saved.characteristicRules.tierCaps.strength={maxScore:99,label:'Tier IV'};
  const h=runtime(),{api,window,click}=h;
  window.chars[saved.id]=saved;
  const before=plain(saved);
  api.editForgedCharacter(saved.id);
  api.navigateForge('Characteristics');
  assert.equal(api.stage(),'Characteristics');
  input(h,'strength',4);
  await click({statRoll:'strength'});
  assert.match(api.renderForgeLivePreview(api.draft()),/0 \/ 201/);
  assert.equal(api.finalForgeCharacteristics().strength,92);
  assert.match(api.renderCharacterCreator(),/data-stat-card="strength"[^]*?Max<\/dt><dd>Tier IV · 99/);
  assert.equal((api.renderCharacterCreator().match(/ readonly/g)||[]).length,9);
  api.draft().details.name='Edited';
  await api.saveCharacterFromDraft();
  const result=plain(h.writes[0][1]);
  for(const k of ['level','hp','sp','mp','resourceMods','characteristics','characteristicFeats','characteristicRolls','classSlugs','classPatrons','coins'])assert.deepEqual(result[k],before[k],k);
});
