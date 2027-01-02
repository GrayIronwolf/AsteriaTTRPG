import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import canonical from '../data/compendium.js';
import library from '../js/asteria-magic-data.js';
import {runtime,fillCharacteristics,dualPatronSheet} from './character-forge-runtime.mjs';
const copy=x=>JSON.parse(JSON.stringify(x));
const classes=canonical.entries.filter(e=>e.domain==='class');
const race=slug=>canonical.entries.find(e=>e.domain==='race'&&e.slug===slug);
const input=(api,dataset,value)=>api.handleInput({target:{dataset,value,closest:()=>null}});
const die=(api,key,value,i=0)=>input(api,{phase3AffinityKind:'magic',phase3AffinityKey:key,phase3AffinityValue:String(i)},String(value));
function ready(first='fighter',second='',raceId='ice-elf',catalogue=canonical){
  const h=runtime(undefined,catalogue);
  const {api,click}=h;
  click({forgeRaceFamily:api.forgeRaceFamily(race(raceId))});
  click({phase3Race:raceId});
  api.goForgeTab(1);
  click({phase3Class:first});
  if(second){
    click({phase3ClassMode:'multi'});
    click({phase3Class:second});
  }
  const d=api.draft();
  d.details.name='Lira';
  Object.assign(d,{socialClass:'skilled',originSlug:'scholar'});
  fillCharacteristics(d);
  api.navigateForge('Magic');
  return {...h,d};
}
test('the eleven stable stages restore old indexes, named tabs and conditional patron drafts',()=>{
  const {api,d}=ready();
  assert.deepEqual(copy(api.steps),['Race','Class','Appearance','Origin','Characteristics','Magic','Skills','Affinity Rolls','Languages','Equipment','Review']);
  assert.equal(api.stage(),'Magic');
  assert.equal(api.restoreForgeSequence({step:2}).activeTab,'Magic');
  assert.equal(api.restoreForgeSequence({step:3,classPatrons:{cleric:'abyrath'}}).activeTab,'Magic');
  assert.equal(api.restoreForgeSequence({step:5}).activeTab,'Characteristics');
  assert.equal(api.restoreForgeSequence({step:6,activeTab:'Skills'}).activeTab,'Skills');
  api.goForgeTab(1);api.navigateForge('Skills');api.navigateForge('Review');
  assert.equal(api.stage(),'Magic');
  api.toggleMagicType('Water Magic');
  api.goForgeTab(1);assert.equal(api.stage(),'Skills');
  api.goForgeTab(-1);assert.equal(api.stage(),'Magic');
  api.persistForgeDraft();api.openCharacterForgeHub();api.startNewCharacterForge();
  assert.deepEqual(copy(api.draft().magicTypes),['Water Magic']);
  assert.equal(api.draft().details.name,d.details.name);
});
test('all 19 library entries are accessible and inspection never chooses an element',()=>{
  const {api,d,click}=ready();
  assert.deepEqual(library.groups.map(g=>g.elements.length),[8,11]);
  assert.equal(new Set(library.all.map(e=>e.image)).size,19);
  const html=api.renderMagicSelection();
  assert.equal(html.match(/class="phase3-magic-card"/g).length,19);
  for(const e of library.all){
    assert.ok(existsSync(e.image));
    click({forgeMagicInfo:e.slug});
    assert.ok(api.renderMagicSelection().includes(e.description));
    assert.equal(d.magicTypes.length,0);
    api.toggleMagicType(e.name);
    assert.deepEqual(copy(d.magicTypes),[e.name]);
    assert.equal(api.magicSelectionIssues(d).length,0);
    assert.equal(api.selectedAffinityItems(d)[0].elementId,e.slug);
    assert.equal(api.selectedAffinityItems(d)[0].source,'class');
    assert.ok(Object.values(d.affinityRolls.magic).every(r=>r.value==='' && !r.locked));
    api.toggleMagicType(e.name);
  }
  api.toggleMagicType('Uncatalogued');
  assert.equal(d.magicTypes.length,0);
});
test('all class permutations use the approved allowances and only the four mandatory grants',()=>{
  const {api,d}=ready();
  const base={'Martial Classes':1,'Rogue Classes':1,'Ranger Classes':1,'Religious Classes':2,'Dark Classes':2,'Magical Classes':4};
  const mandatory={druid:'Earth Magic',bloodhunter:'Blood Magic',primal:'Chaos Magic',reaper:'Death Magic'};
  for(const first of classes)for(const next of [null,...classes]){
    if(next===first)continue;
    Object.assign(d,{classSlug:first.slug,classMode:next?'multi':'single',extraClassSlugs:next?[next.slug]:[]});
    const rules=api.classMagicRulesForDraft(d);
    assert.equal(rules.slots,base[first.category]+(!next?0:next.category==='Magical Classes'?2:1));
    assert.deepEqual(copy(rules.required),[mandatory[first.slug],mandatory[next?.slug]].filter(Boolean));
  }
  const pair=ready('druid','reaper');
  assert.deepEqual(copy(pair.d.magicTypes),['Earth Magic','Death Magic']);
  pair.api.toggleMagicType('Death Magic');
  assert.deepEqual(copy(pair.d.magicTypes),['Earth Magic','Death Magic']);
  pair.api.navigateForge('Class');pair.click({phase3ClassMode:'single'});
  assert.deepEqual(copy(pair.d.magicTypes),['Earth Magic']);
});
test('race grants remain outside class capacity, with one record for overlapping mandatory access',()=>{
  const {api,d}=ready('fighter','','flowborn-undien');
  api.toggleMagicType('Water Magic');
  assert.equal(d.magicTypes.length,0);
  api.toggleMagicType('Fire Magic');api.toggleMagicType('Abyssal Magic');
  assert.deepEqual(copy(d.magicTypes),['Fire Magic']);
  assert.deepEqual(copy(api.selectedAffinityItems(d).map(e=>e.source)),['class','racial']);
  const before=JSON.stringify(d);
  assert.match(api.renderForgeLivePreview(d),/Racial 1/);
  assert.equal(JSON.stringify(d),before);
  assert.deepEqual(library.raceProfile(race('ice-elf')).innate,[]);
  assert.deepEqual(library.raceProfile(race('polaris-ursa')).innate,[]);
  d.raceSlug='ice-elf';d.forgeRaceFamily=api.forgeRaceFamily(race('ice-elf'));
  assert.equal(api.selectedAffinityItems(api.draft()).length,1);
  const overlap=ready('druid','','earth-pixie');
  const items=overlap.api.selectedAffinityItems(overlap.d);
  assert.equal(items.length,1);
  assert.equal(items[0].fixed,100);
  assert.equal(items[0].racial,true);
  assert.equal(overlap.api.classMagicRulesForDraft(overlap.d).slots,4);
});
test('fixed 100 and 0 affinities cannot be rolled, locked results survive changes and use the magic chart',()=>{
  const {api,d}=ready('fighter','','air-pixie');
  api.toggleMagicType('Earth Magic');
  for(const [key,value] of [['air-magic',100],['earth-magic',0]]){
    die(api,key,52);api.lockAffinityRoll('magic',key);
    assert.equal(api.draft().affinityRolls.magic[key].value,value);
    assert.equal(api.draft().affinityRolls.magic[key].locked,true);
  }
  assert.equal(api.affinityRollsComplete(d),true);
  assert.equal(library.raceProfile(race('tempestborn-undien')).fixed['Water Magic'],100);
  api.toggleMagicType('Earth Magic');api.toggleMagicType('Life Magic');
  die(api,'life-magic',95);api.lockAffinityRoll('magic','life-magic');
  api.toggleMagicType('Life Magic');api.toggleMagicType('Light Magic');
  assert.ok(!api.finalAffinityRolls(d).magic['life-magic']);
  api.toggleMagicType('Light Magic');api.toggleMagicType('Life Magic');
  die(api,'life-magic',100);api.lockAffinityRoll('magic','life-magic');
  const r=api.draft().affinityRolls.magic['life-magic'];
  assert.deepEqual([r.value,r.rank,r.rankModifier,r.locked],[95,'Master',3,true]);
});
test('Mancer requires one chosen class element and applies advantage and disadvantage only at affinity',()=>{
  const {api,d}=ready('mancer');
  for(const name of ['Air','Fire','Life','Abyssal'])api.toggleMagicType(name+' Magic');
  assert.match(api.forgeRequirement('Magic',d),/Mancer/);
  input(api,{phase3MancerAdvantage:''},'Fire Magic');
  assert.equal(api.forgeRequirement('Magic',d),'');
  for(const key of ['fire-magic','air-magic']){
    die(api,key,21);api.lockAffinityRoll('magic',key);assert.equal(d.affinityRolls.magic[key].locked,false);
    die(api,key,101,1);assert.equal(d.affinityRolls.magic[key].value,'');
    die(api,key,78,1);api.lockAffinityRoll('magic',key);
    assert.equal(d.affinityRolls.magic[key].value,key==='fire-magic'?78:21);
    assert.equal(d.affinityRolls.magic[key].locked,true);
  }
  api.toggleMagicType('Fire Magic');
  assert.equal(d.mancerAdvantageMagicType,'');
});
test('dual patrons can link the same or different class elements, with no inferred exclusions',async()=>{
  const saved=await dualPatronSheet();
  assert.deepEqual(saved.patronMagicTypes,{cleric:'Fire Magic',paladin:'Life Magic'});
  assert.deepEqual(saved.character.magic.patronLinkedTypes,saved.patronMagicTypes);
  assert.deepEqual(saved.spells,[]);
  const {api,d}=ready('cleric','paladin');
  Object.assign(d,{classPatrons:{cleric:'ignaros',paladin:'ignaros'},magicTypes:['Fire Magic','Earth Magic','Air Magic']});
  api.navigateForge('Magic');
  assert.equal(api.stage(),'Magic');
  assert.equal(d.step,5);
  input(api,{phase3PatronMagic:'cleric'},'Fire Magic');
  assert.match(api.forgeRequirement('Magic',d),/Paladin/);
  input(api,{phase3PatronMagic:'paladin'},'Fire Magic');
  assert.equal(api.forgeRequirement('Magic',d),'');
  assert.equal(api.selectedAffinityItems(d)[0].patrons.length,2);
  d.classPatrons.paladin='azrakar';
  assert.deepEqual(copy(api.draft().patronMagicTypes),{cleric:'Fire Magic'});
  input(api,{phase3PatronMagic:'paladin'},'Life Magic');
  assert.ok(api.forgeRequirement('Magic',d));
  const profile=library.patronProfile({metadata:{allowedElements:['Air Magic']}});
  assert.deepEqual(profile.allowed,['Air Magic']);
  assert.equal(profile.restricted,true);
});
test('tampered selections fail independent completion and final save, while incomplete drafts save',async()=>{
  const {api,d,writes}=ready('druid');
  assert.equal(api.persistForgeDraft(),true);
  for(const names of [['Earth','Fire','Fire','Life'],['Air','Fire','Space','Life'],['Earth','Fire','Space','Uncatalogued'],['Earth','Fire','Space','Air','Life']]){
    d.magicTypes=names.map(n=>n+' Magic');
    assert.ok(api.forgeRequirement('Magic',d));
    await api.saveCharacterFromDraft();
    assert.equal(writes.length,0);
    assert.equal(api.stage(),'Magic');
  }
});
test('editing cannot refresh magic access, grants, historical affinities or spell ownership',async()=>{
  const sheet=await dualPatronSheet();
  Object.assign(sheet,{level:25,gmGrantedMagicTypes:['Time Magic'],spells:['Gift'],gmBonusMagicSlots:2});
  sheet.magicAffinities['fire-magic'].rank='Historical';
  const {api,window,writes}=runtime();
  sheet.ownerUid='owner';window.chars.old=sheet;
  api.editForgedCharacter('old');
  const d=api.draft();
  api.navigateForge('Magic');
  api.toggleMagicType('Air Magic');
  assert.deepEqual(copy(d.magicTypes),sheet.magicTypes);
  assert.match(api.renderForgeLivePreview(d),/GM grant/);
  d.details.nickname='New title';
  await api.saveCharacterFromDraft();
  const updated=writes.at(-1)[1];
  for(const key of ['level','magicTypes','gmGrantedMagicTypes','gmBonusMagicSlots','magicAffinities','classPatrons','spells','startingMagic'])
    assert.deepEqual(copy(updated[key]),sheet[key],key);
});
