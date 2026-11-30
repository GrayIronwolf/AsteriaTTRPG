import test from 'node:test';
import assert from 'node:assert/strict';
import {classSpecialisationChoices,chosenSpecialisation,assertSpecialisationChoice,specialisationTalentAllowed,specialisationRewardMilestones} from '../src/state/classSpecialisations.mjs';
import {buildTalentCatalog} from '../src/state/talentModel.mjs';

const entries=[
  {type:'class',title:'Paladin',metadata:{specialisations:[{id:'sun-guardian',name:'Sun Guardian'},{id:'oath-keeper',name:'Oath Keeper'}]}},
  {type:'class',title:'Ranger',metadata:{specialisations:[{id:'beast-warden',name:'Beast Warden'}]}},
  {type:'talent',className:'Paladin',title:'Radiant Ward',metadata:{tier:6,specialisationId:'sun-guardian'},content:'## Rank I\n### Effects\nProtective ward.'},
  {type:'talent',className:'Paladin',title:'Oath Guard',metadata:{tier:10,specialisationId:'oath-keeper'},content:'## Rank I\n### Effects\nGuard an ally.'}
];
const sheet={classes:['Paladin','Ranger'],level:60};
test('only authored specialisations are available',()=>{
  assert.deepEqual(classSpecialisationChoices('Paladin',entries).map(x=>x.id),['sun-guardian','oath-keeper']);
  assert.deepEqual(classSpecialisationChoices('Unknown',entries),[]);
  assert.throws(()=>assertSpecialisationChoice({...sheet,level:49},'Paladin','sun-guardian',entries),/Level 50/);
  assert.throws(()=>assertSpecialisationChoice(sheet,'Paladin','invented',entries),/not offered/);
  assert.throws(()=>assertSpecialisationChoice(sheet,'Wizard','sun-guardian',entries),/does not have/);
  assert.equal(assertSpecialisationChoice(sheet,'Paladin','sun-guardian',entries).id,'sun-guardian');
});
test('selection is per class and cannot be replaced',()=>{
  const chosen={...sheet,classSpecialisations:{paladin:{id:'sun-guardian',name:'Sun Guardian'}}};
  assert.equal(chosenSpecialisation(chosen,'Paladin').id,'sun-guardian');
  assert.equal(chosenSpecialisation(chosen,'Ranger'),null);
  assert.throws(()=>assertSpecialisationChoice(chosen,'Paladin','oath-keeper',entries),/already/);
  assert.equal(assertSpecialisationChoice(chosen,'Ranger','beast-warden',entries).id,'beast-warden');
});
test('the existing catalog preserves tiers VI and X and gates them by class choice',()=>{
  const catalog=buildTalentCatalog(sheet,entries);
  assert.deepEqual(catalog.map(x=>x.tier),[6,10]);
  const sun=catalog.find(x=>x.specialisationId==='sun-guardian');
  const oath=catalog.find(x=>x.specialisationId==='oath-keeper');
  assert.equal(specialisationTalentAllowed(sheet,sun),false);
  assert.equal(specialisationTalentAllowed({...sheet,classSpecialisations:{paladin:{id:'sun-guardian',name:'Sun Guardian'}}},sun),true);
  assert.equal(specialisationTalentAllowed({...sheet,classSpecialisations:{paladin:{id:'sun-guardian',name:'Sun Guardian'}}},oath),false);
  assert.equal(specialisationTalentAllowed({...sheet,classSpecialisations:{ranger:{id:'beast-warden',name:'Beast Warden'}}},sun),false);
});
test('reward milestones include level 100 without fabricating bonuses',()=>{
  assert.deepEqual(specialisationRewardMilestones(49),[]);
  assert.deepEqual(specialisationRewardMilestones(60),[50,60]);
  assert.deepEqual(specialisationRewardMilestones(100),[50,60,70,80,90,100]);
});
