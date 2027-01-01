import test from 'node:test';
import assert from 'node:assert/strict';
import canonical from '../data/compendium.js';
import {catalogue, filter, racialSkills, selection, initialSkills} from '../src/state/forgeSkills.mjs';
import {earnedSkillRank} from '../src/state/skillProgressionModel.mjs';
import {skillEmblemArtwork,temporarySkillEmblem} from '../src/art/skillEmblems.mjs';
import {runtime, fillSkills, fillCharacteristics} from './character-forge-runtime.mjs';

const index=catalogue(canonical.entries);
const names=['Archery','Stealth','Survival','Alchemy','Tracking','Shield Use'];
const ids=names.map(n=>index.resolve(n).id);
const plain=x=>JSON.parse(JSON.stringify(x));
function ready(grants) {
  const registry={...canonical,entries:canonical.entries.map(entry=>
    grants && entry.slug==='abyssborn-undien' ? {...entry,metadata:{...entry.metadata,automaticRacialSkills:grants}} : entry)};
  const h=runtime(undefined,registry);
  const {api,click}=h;
  click({forgeRaceFamily:'Undien Races'});
  click({phase3Race:'abyssborn-undien'});
  api.navigateForge('Class');
  click({phase3Class:'fighter'});
  const d=api.draft();
  d.details.name='Tara';
  Object.assign(d,{socialClass:'common',originSlug:'guard',magicTypes:['Fire Magic'],
    affinityRolls:{magic:{'water-magic':{value:40,locked:true},'fire-magic':{value:48,locked:true}},skills:{}}});
  fillCharacteristics(d);
  api.navigateForge('Skills');
  assert.equal(api.stage(),'Skills');
  return {...h,d,choose:id=>api.toggleSkill(d,id)};
}

test('public canonical skills, every emblem, category level and description are searchable',()=>{
  const rows=index.rows;
  assert.equal(rows.length,154);
  assert.equal(new Set(rows.map(row=>skillEmblemArtwork(row))).size,154);
  for(const row of rows){
    assert.notEqual(skillEmblemArtwork(row),temporarySkillEmblem);
    assert.equal(index.resolve(row.key),row);
    assert.equal(index.resolve(row.id),row);
    assert.ok(filter(rows,row.path[0],row.name).includes(row));
    assert.ok(filter(rows,row.path.join(' / '),'').includes(row));
  }
  assert.ok(filter(rows,'','repositioning and controlling').some(r=>r.name==='Archery'));
  assert.equal(filter(rows,'','Stealth')[0].name,'Stealth');
  assert.deepEqual(filter(rows,'','no such skill 221'),[]);
  const input=index.rows[0].entry;
  assert.equal(catalogue([input,input,{...input,id:'hidden',visibility:'private'},
    {...input,id:'disabled',metadata:{available:false}},{...input,id:'job',domain:'profession'}]).rows.length,1);
});

test('published, missing, invalid and conflicting racial grants stay distinct from suggestions',()=>{
  const race=canonical.entries.find(e=>e.domain==='race');
  assert.equal(racialSkills({metadata:{skills:names,recommendedSkills:names}},index).published,false);
  assert.equal(racialSkills({metadata:{automaticSkills:[]}},index).published,true);
  const grant=racialSkills({metadata:{raceInfo:{automaticSkills:[ids[0],names[0],{slug:'stealth'}]}}},index);
  assert.deepEqual(grant.rows.map(r=>r.id),ids.slice(0,2));
  const invalid=selection({skills:ids},{...race,metadata:{automaticSkills:['Unpublished skill']}},index);
  assert.match(invalid.issue,/Unresolved/);
  assert.throws(()=>initialSkills(invalid));
  assert.ok(selection({skills:ids},{metadata:{bonusSkills:[ids[1]]}},index).issue);
});

test('actual six-slot Forge rejects invalid choices and restores filtered drafts with no rolls',async()=>{
  const {api,d,choose,writes}=ready();
  choose('unknown');
  assert.equal(d.skills.length,0);
  ids.slice(0,5).forEach(choose);
  api.goForgeTab(1);
  api.navigateForge('Review');
  assert.equal(api.stage(),'Skills');
  assert.match(api.forgeRequirement('Skills',d),/1 more/);
  choose(ids[5]);
  choose(index.resolve('Swimming').id);
  assert.deepEqual(plain(d.skills),ids);
  assert.ok(api.forgeTabComplete('Skills',d));
  assert.deepEqual(plain(d.affinityRolls.skills),{});
  d.forgeSearch.skill='bow'; d.skillCategory='Combat Skills'; d.skillPage=1;
  assert.ok(api.persistForgeDraft());
  api.openCharacterForgeHub();api.startNewCharacterForge();
  const restored=api.draft();
  assert.deepEqual(plain(restored.skills),ids);
  assert.equal(restored.forgeSearch.skill,'bow');
  assert.equal(restored.skillCategory,'Combat Skills');
  assert.match(api.renderForgeLivePreview(restored),/6\/6/);
  for(const bad of [ids.slice(0,5),[...ids,'Swimming'],[...ids.slice(1),names[1]],[...ids.slice(1),'unknown']]){
    restored.skills=bad;
    assert.ok(api.forgeRequirement('Skills',restored));
    await api.saveCharacterFromDraft();
    assert.equal(writes.length,0);
  }
});

test('automatic grants use canonical IDs, never cost slots, reach affinity and save at Novice',async()=>{
  const auto=['Acrobatics','Swimming'];
  const {api,d,choose,writes,messages}=ready([auto[0],index.resolve(auto[1]).id,'Acrobatics']);
  choose(index.resolve(auto[0]).id);
  assert.equal(d.skills.length,0);
  ids.forEach(choose);
  const before=JSON.stringify(d);
  assert.match(api.renderForgeLivePreview(d),/Acrobatics, Swimming/);
  assert.equal(JSON.stringify(d),before);
  api.goForgeTab(1);
  assert.equal(api.stage(),'Affinity Rolls');
  const items=api.selectedAffinityItems(d).filter(r=>r.kind==='skills');
  assert.deepEqual(plain(items.map(row=>row.catalogId)),[...ids,...auto.map(n=>index.resolve(n).id)]);
  assert.equal(items.filter(r=>r.source==='racial').length,2);
  assert.match(api.renderAffinityRolls(),/Swimming · Racial skill/);
  assert.deepEqual(plain(d.affinityRolls.skills),{});
  assert.match(api.renderCharacterReview(),/Acrobatics, Swimming/);
  assert.equal(await api.saveCharacterFromDraft(),false);
  assert.equal(writes.length,0);
  await fillSkills(api,d,100);
  assert.equal(api.affinityRollsComplete(d),true);
  assert.equal(d.affinityRolls.skills.swimming.source,'racial');
  assert.equal(d.affinityRolls.skills.swimming.rank,'Grandmaster');
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,1,messages.join(' '));
  const sheet=writes[0][1];
  assert.equal(Object.keys(sheet.skills).length,8);
  assert.equal(sheet.startingSkills.selected.length,6);
  assert.equal(sheet.startingSkills.racial.length,2);
  assert.deepEqual(plain(sheet.character.skills),[...names,...auto]);
  for(const name of sheet.character.skills){
    const rank=earnedSkillRank(sheet,name);
    assert.equal(rank.rankName,'Novice');
    assert.equal(rank.modifier,-2);
    assert.equal(rank.progress.successes,0);
    assert.equal(rank.progress.training,null);
  }
  assert.deepEqual(plain(sheet.professions),[]);
});

test('switching race removes old grants and frees duplicates, locked D100 survives deselection',()=>{
  const {api,d,click,choose}=ready(['Swimming']);
  ids.forEach(choose);
  d.affinityRolls.skills.archery={locked:true,value:100,rank:'Grandmaster',affinityVersion:2};
  api.draft();
  choose(ids[0]);
  assert.ok(!api.selectedAffinityItems(d).some(row=>row.key==='archery'));
  api.draft(); choose(ids[0]); api.draft();
  api.lockAffinityRoll('skills','archery');
  assert.equal(d.affinityRolls.skills.archery.locked,true);
  assert.equal(d.affinityRolls.skills.archery.value,100);
  api.navigateForge('Race');
  click({phase3Race:'flowborn-undien'});
  assert.equal(api.forgeSkills(d).racial.rows.length,0);
  choose(ids[0]);choose(index.resolve('Swimming').id);
  click({phase3Race:'abyssborn-undien'});
  assert.equal(d.skills.length,5);
  assert.equal(api.forgeSkills(d).racial.rows[0].name,'Swimming');
  assert.deepEqual(plain(d.skills),ids.slice(1));
  assert.equal(api.forgeTabComplete('Skills',d),false);
});

test('editing a veteran cannot truncate, grant, reroll or retrain any learned skill',async()=>{
  const {api,window,writes,messages}=runtime();
  const roster=[...names,'Perception','Swimming','Acrobatics'];
  const hero={ownerUid:'owner',name:'Veteran',id:'vet',classSlug:'fighter',raceSlug:'abyssborn-undien',
    skills:Object.fromEntries(roster.map(n=>[n,1])),level:36,magicTypes:['Fire Magic'],
    skillProgress:{stealth:{rank:6,rankName:'Expert',successes:2,training:{attempts:4},techniquesByRank:{Initiate:'A'},pendingTechnique:{rank:'Expert'}}},
    techniqueUsage:{dash:{count:2}},affinityRolls:{skills:{stealth:{locked:true,value:96,rank:'Grandmaster'}},magic:{'fire-magic':{value:35,locked:true}}}};
  window.chars.vet=structuredClone(hero);
  api.editForgedCharacter('vet');
  const d=api.draft();
  assert.equal(d.skills.length,9);
  const view=api.toggleSkill(d,index.resolve('Animal Handling').id);
  assert.equal(view.locked,true);
  assert.equal(view.learned.length,9);
  d.details.nickname='Watcher';
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,1,messages.join(' '));
  for(const key of ['skills','skillProgress','affinityRolls','techniqueUsage','level'])
    assert.deepEqual(plain(writes[0][1][key]),hero[key]);
});
