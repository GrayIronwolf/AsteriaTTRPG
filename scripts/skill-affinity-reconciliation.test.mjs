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

import {earnedSkillRank,grantNoviceSkill,skillAffinityCap} from '../src/state/skillProgressionModel.mjs';
test('M7.2.6: all affinity caps remain independent of newly granted earned ranks',()=>{
  for(const cap of ['Novice','Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster']){
    const character={skills:[],affinityRolls:{skills:{alchemy:{value:99,rank:cap,locked:true}}}};
    const original=structuredClone(character.affinityRolls);
    grantNoviceSkill(character,{domain:'skill',id:'skill:alchemy',title:'Alchemy'});
    assert.equal(earnedSkillRank(character,'Alchemy').rankName,'Novice');
    assert.equal(earnedSkillRank(character,'Alchemy').modifier,-2);
    assert.deepEqual(character.affinityRolls,original);
  }
});
test('M7.2.6: named earned rank is preserved regardless of affinity or historical numeric value',()=>{
  const character={skills:[{name:'Alchemy',rank:6,rankName:'Expert'}],skillProgress:{alchemy:{rank:6,rankName:'Expert',training:{successes:2},techniquesByRank:{Initiate:{id:'a'}}}},affinityRolls:{skills:{alchemy:{value:50,rank:'Journeyman',locked:true}}}};
  const before=structuredClone(character);
  assert.equal(earnedSkillRank(character,'Alchemy').rankName,'Expert');
  assert.equal(earnedSkillRank(character,'Alchemy').modifier,3);
  assert.equal(skillAffinityCap(character,'Alchemy'),4);
  assert.deepEqual(character,before);
});
test('M7.2.6: invalid numeric or named rank requires review without mutation',()=>{
  for(const rank of ['Unknown',-1,99,2.5]){
    const character={skills:[{name:'Alchemy',rank}]};
    const before=structuredClone(character);
    const result=earnedSkillRank(character,'Alchemy');
    assert.equal(result.requiresReview,true);
    assert.equal(result.modifier,null);
    assert.deepEqual(character,before);
  }
});

import {skillAffinityFromRoll,recordedSkillAffinity} from '../src/state/skillProgressionModel.mjs';
import {corroboratedSkillRepair} from '../src/state/skillAffinityReconciliation.mjs';
test('Digital D100 covers every approved Option B interval',()=>{
  for(const [min,max,name] of [[1,10,'Novice'],[11,25,'Initiate'],[26,45,'Apprentice'],[46,70,'Journeyman'],[71,85,'Adept'],[86,93,'Expert'],[94,98,'Master'],[99,100,'Grandmaster']]){
    for(let n=min;n<=max;n++)assert.deepEqual(skillAffinityFromRoll(n),{value:n,rank:name,locked:true,affinityVersion:2});
  }
});
test('Unrolled placeholders cannot hide history or allow a reroll of conflicting dice',()=>{
  const c=fixture();
  c.skillAffinities={Alchemy:c.affinityRolls.skills.alchemy};
  c.affinityRolls={skills:{alchemy:{value:'',locked:false}}};
  assert.equal(recordedSkillAffinity(c,'Alchemy').value,50);
  c.skillAffinityResults={alchemy:skillAffinityFromRoll(51)};
  assert.throws(()=>recordedSkillAffinity(c,'Alchemy'),/GM review/);
});
test('Automatic legacy repair requires independent intact earned progress',()=>{
  const damaged=fixture(),intact=fixture(),finding=auditLegacySkillPromotion(damaged)[0];
  assert.equal(corroboratedSkillRepair(damaged,intact,finding),null);
  intact.skillProgress.alchemy={rank:1,rankName:'Novice',training:{attempts:1},pendingTechnique:null,techniquesByRank:{}};
  assert.deepEqual(corroboratedSkillRepair(damaged,intact,finding).progress,intact.skillProgress.alchemy);
  assert.equal(earnedSkillRank(damaged,'Alchemy').requiresReview,true);
});

test('Verified self and teacher cycles advance one earned rank at a time with Grandmaster affinity',async()=>{
  const {advanceOwnedSkill}=await import('../src/state/skillProgressionModel.mjs');
  const {trainingRollStep}=await import('../src/state/skillTrainingModel.mjs');
  const skill={domain:'skill',title:'Alchemy'};
  for(const mode of ['self','teacher']){
    const c={skills:[]};grantNoviceSkill(c,skill);
    assert.throws(()=>advanceOwnedSkill(c,skill),/Affinity/);
    c.skillAffinityResults={alchemy:skillAffinityFromRoll(100)};
    for(let index=0;index<7;index++){
      const current=earnedSkillRank(c,'Alchemy');
      assert.equal(current.modifier,index-2);
      let cycle={};
      for(let t=0;t<3;t++){
        cycle=trainingRollStep(current.rankName,mode,cycle,20,20);
        assert.equal(cycle.completed,t===2);
      }
      assert.equal(advanceOwnedSkill(c,skill).rankName,cycle.nextRank);
    }
    assert.equal(earnedSkillRank(c,'Alchemy').modifier,5);
    assert.throws(()=>advanceOwnedSkill(c,skill),/Grandmaster/);
  }
});
