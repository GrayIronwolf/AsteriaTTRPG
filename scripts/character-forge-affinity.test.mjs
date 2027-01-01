import {test} from 'node:test';
import assert from 'node:assert/strict';
import {charts,d100,project,reserve,confirm,validRecord} from '../src/state/forgeAffinity.mjs';
import {skillAffinityFromRoll,earnedSkillRank,skillAffinityCap} from '../src/state/skillProgressionModel.mjs';
import {startClasses,fillCharacteristics,fillSkills,dualPatronSheet} from './character-forge-runtime.mjs';
import {fixtureAffinity} from './forge-affinity-fixture.mjs';
import {randomUUID} from 'node:crypto';

const picks=['Stealth','Archery','Alchemy','Survival','Shield Use','Athletics'];
function ready(){
  const h=startClasses();
  h.click({phase3Class:'fighter'});
  const d=h.api.draft();
  Object.assign(d,{skills:picks.slice(),socialClass:'common',originSlug:'guard',magicTypes:['Fire Magic']});
  d.details.name='Tara';fillCharacteristics(d);
  h.api.navigateForge('Affinity Rolls');
  assert.equal(h.api.stage(),'Affinity Rolls');
  return {...h,d};
}
test('Stage 8 uses the Option B and magic boundaries for all 100 faces and rejects incomplete input',()=>{
  assert.deepEqual(charts.skills.map(r=>r.max),[10,25,45,70,85,93,98,100]);
  assert.deepEqual(charts.magic.map(r=>r.max),[9,24,44,69,84,97,100]);
  for(let n=1;n<=100;n++){
    assert.equal(d100(String(n)),n);
    assert.equal(project({kind:'skills'},{dice:[n]}).rank,skillAffinityFromRoll(n).rank);
    assert.equal(charts.magic.filter(r=>r.min<=n&&n<=r.max).length,1);
  }
  for(const bad of ['','0','100.0','3e1',-1,0,101,'-4',' 8','+3',null,'0x14',1.2,NaN,Infinity,true])assert.equal(d100(bad),'');
});
test('both categories gate continue and final save, pending draws survive a draft round trip',async()=>{
  const {d,api,writes}=ready();
  const action={kind:'skills',key:'archery',method:'digital',op:'draw'};
  const a=api.affinityAction(d,action);
  await assert.rejects(api.affinityAction(d,action),/previous/);
  await a;
  const roll=d.affinityRolls.skills.archery;
  assert.equal(roll.locked,false);
  await assert.rejects(api.affinityAction(d,{...action,op:'confirm',method:'manual',faces:[99]}),/digital/);
  await api.affinityAction(d,action);
  assert.equal(d.affinityRolls.skills.archery.rollId,roll.rollId);
  api.goForgeTab(1);
  api.navigateForge('Review');
  assert.equal(api.stage(),'Affinity Rolls');
  api.persistForgeDraft();api.openCharacterForgeHub();api.startNewCharacterForge();
  const current=api.draft();
  assert.equal(current.affinityRolls.skills.archery.rollId,roll.rollId);
  await api.affinityAction(current,{...action,op:'confirm',rollId:roll.rollId});
  await fillSkills(api,current,100);
  assert.equal(current.affinityRolls.skills.archery.value,roll.value);
  assert.equal(api.affinityRollsComplete(current),false);
  assert.equal(await api.saveCharacterFromDraft(),false);
  assert.equal(writes.length,0);
  for(const key of ['fire-magic','water-magic'])await api.affinityAction(current,{kind:'magic',key,op:'confirm',method:'manual',faces:[85]});
  assert.equal(api.affinityRollsComplete(current),true);
  current.skills[0]='Tracking';
  assert.equal(api.affinityRollsComplete(current),false);
  current.skills[0]='Stealth';
  assert.equal(api.affinityRollsComplete(current),true);
  const before=JSON.stringify(current);
  api.affinityView(current);api.renderForgeLivePreview(current);
  assert.equal(JSON.stringify(current),before);
  api.goForgeTab(1);assert.equal(api.stage(),'Languages');
  await api.saveCharacterFromDraft();
  const sheet=writes[0][1];
  assert.equal(earnedSkillRank(sheet,'Stealth').modifier,-2);
  assert.equal(skillAffinityCap(sheet,'Stealth'),8);
  assert.equal(sheet.magicAffinities['fire-magic'].rank,'Master');
  assert.deepEqual(Array.from(sheet.spells),[]);
});
test('Mancer retains the same dice across mode changes and fixed racial access has precedence',async()=>{
  const faces=[23,92];
  const die=()=>faces.shift();
  const act=fixtureAffinity(undefined,'owner',die);
  const build={race:'flowborn-undien',skills:picks,classes:['mancer','cleric'],
    selected:['Fire Magic','Air Magic','Light Magic','Earth Magic','Death Magic'],links:{cleric:'Fire Magic'},advantage:'Fire Magic'};
  const specs={kind:'magic',key:'fire-magic',method:'digital',build};
  const draw=await act('personal','tara',{...specs,op:'draw'});
  const r=draw.bank.magic['fire-magic'];
  assert.deepEqual(r.dice,[23,92]);
  const locked=await act('personal','tara',{...specs,op:'confirm',rollId:r.rollId});
  build.advantage='Air Magic';
  const second=await act('personal','tara',{...specs,op:'draw'});
  assert.deepEqual(second.bank,locked.bank);
  const item={...specs,mode:'advantage',elementId:'fire',patrons:['cleric']};
  assert.equal(project(item,second.bank.magic['fire-magic']).value,92);
  assert.equal(project({...item,mode:'disadvantage'},second.bank.magic['fire-magic']).value,23);
  const fixed={...item,fixed:0};
  assert.ok(validRecord(fixed,project(fixed)));
  assert.throws(()=>reserve(fixed,null,{method:'digital'},randomUUID(),die));
  const first=confirm(reserve({...item,mode:''},null,{method:'manual',faces:[12]},randomUUID(),die));
  assert.equal(project(item,first).locked,false);
  const pair=confirm(reserve(item,first,{method:'manual',faces:[72]},randomUUID(),die));
  assert.deepEqual(pair.dice,[12,72]);
});
test('both religious class identities are retained in the correct magic records',async()=>{
  const sheet=await dualPatronSheet();
  assert.deepEqual(sheet.magicAffinities['fire-magic'].patronClasses,['cleric']);
  assert.deepEqual(sheet.magicAffinities['life-magic'].patronClasses,['paladin']);
  assert.equal(sheet.magicAffinities['water-magic'].source,'racial');
  assert.equal(sheet.classPatrons.length,2);
});
