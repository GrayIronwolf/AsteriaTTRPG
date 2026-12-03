import {test} from 'node:test';
import assert from 'node:assert/strict';
import {auditLegacySkillPromotion,correctReviewedLegacySkill} from '../src/state/skillAffinityReconciliation.mjs';
function fixture(){
  return {character:{skills:['Alchemy']},skills:{Alchemy:1},
    affinityRolls:{skills:{alchemy:{value:50,rank:'Journeyman',locked:true}}},
    skillProgress:{alchemy:{name:'Alchemy',rank:4,rankName:'Journeyman',successes:0,target:20,updatedAt:''}}};
}
const review={skillName:'Alchemy',expectedRank:'Journeyman',reason:'GM confirmed no skill advancement occurred.'};
test('audit is non-mutating and reports legacy promotion for review',()=>{
  const c=fixture(),before=structuredClone(c);
  assert.equal(auditLegacySkillPromotion(c)[0].legacyShape,true);
  assert.deepEqual(c,before);
});
test('approved correction resets only erroneous progress and retains affinity',()=>{
  const c=fixture(),before=structuredClone(c);
  const result=correctReviewedLegacySkill(c,review);
  assert.equal(result.rankName,'Novice');
  assert.equal(c.skillProgress.alchemy.rank,1);
  assert.deepEqual(c.affinityRolls,before.affinityRolls);
  assert.deepEqual(c.skills,before.skills);
  assert.throws(()=>correctReviewedLegacySkill(c,review));
});
test('stale review, training, techniques, activity or acquired rank block correction',()=>{
  for(const change of [
    c=>{c.skillProgress.alchemy.training={attempts:1};},
    c=>{c.skillProgress.alchemy.techniquesByRank={Initiate:'example'};},
    c=>{c.actionLog=[{type:'skill-training',message:'Alchemy training success'}];},
    c=>{c.skills.Alchemy={rank:4,rankName:'Journeyman'};}
  ]){
    const c=fixture();change(c);const before=structuredClone(c);
    assert.throws(()=>correctReviewedLegacySkill(c,review));
    assert.deepEqual(c,before);
  }
  const c=fixture();
  assert.throws(()=>correctReviewedLegacySkill(c,{...review,expectedRank:'Initiate'}));
  assert.throws(()=>correctReviewedLegacySkill(c,{...review,reason:''}));
});
test('ambiguous rank names, numeric encodings and recorded activity need investigation',()=>{
  for(const change of [
    c=>{c.skillProgress.alchemy.rank=2;c.skillProgress.alchemy.target=10;},
    c=>{c.skills.Alchemy={rank:'unknown'};},
    c=>{c.skills.Alchemy={level:4};},
    c=>{c.character.skills=[{name:'Alchemy',rank:4}];},
    c=>{c.skills.Alchemy={rank:1,techniquesByRank:{Initiate:{name:'Distil'}}};},
    c=>{c.actionLog=[{type:'skill-book-read',message:'Read Alchemy.'}];}
  ]){
    const c=fixture();change(c);
    assert.equal(auditLegacySkillPromotion(c)[0].status,'investigate');
    assert.throws(()=>correctReviewedLegacySkill(c,review));
  }
});
