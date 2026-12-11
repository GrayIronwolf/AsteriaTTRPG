import {characterCheck} from '../src/state/effectsEngine.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {grantSpecialisationMilestone,unclaimedSpecialisationMilestones,specialisationRewardTier} from '../src/state/specialisationRewards.mjs';
const ranks={1:'## Rank I\n### Effects\nA specialisation talent.'};
const talents=[
 {id:'paladin:sun-shield',sourceId:'talent-id-1',name:'Sun Shield',className:'Paladin',tier:6,maxRank:5,specialisationId:'sun-guardian',ranks,prerequisite:'None'},
 {id:'paladin:moon-shield',sourceId:'talent-id-2',name:'Moon Shield',className:'Paladin',tier:6,maxRank:5,specialisationId:'moon-guardian',ranks,prerequisite:'None'},
 {id:'paladin:sun-flare',sourceId:'talent-id-3',name:'Sun Flare',className:'Paladin',tier:7,maxRank:5,specialisationId:'sun-guardian',ranks,prerequisite:'None'}
];
const base={classes:['Paladin','Ranger'],level:60,characteristics:{strength:20},skills:[{name:'Athletics',rank:2}],specialisationRewards:{},classSpecialisations:{paladin:{id:'sun-guardian',name:'Sun Guardian'},ranger:{id:'beast-warden',name:'Beast Warden'}}};
test('level 100 reward stays in Tier X',()=>{assert.equal(specialisationRewardTier(90),10);assert.equal(specialisationRewardTier(100),10);});
test('specialisation milestone rewards are offered at level 50 through 100',()=>{
 assert.deepEqual(unclaimedSpecialisationMilestones({...base,level:49},'Paladin'),[]);
 assert.deepEqual(unclaimedSpecialisationMilestones(base,'Paladin'),[50,60]);
 assert.deepEqual(unclaimedSpecialisationMilestones(base,'Ranger'),[50,60]);
});
test('claim one authored talent and one characteristic bonus exactly once',()=>{
 const output=grantSpecialisationMilestone(base,{className:'Paladin',milestone:50,talentId:'paladin:sun-shield',bonusType:'characteristic',bonusKey:'strength'},talents);
 assert.equal(output.character.characteristics.strength,21);
 assert.ok(output.character.specialisationRewards.paladin[50]);
 assert.deepEqual(unclaimedSpecialisationMilestones(output.character,'Paladin'),[60]);
 assert.deepEqual(unclaimedSpecialisationMilestones(output.character,'Ranger'),[50,60]);
 assert.throws(()=>grantSpecialisationMilestone(output.character,{className:'Paladin',milestone:50,talentId:'paladin:sun-shield',bonusType:'characteristic',bonusKey:'strength'},talents),/already been claimed/);
});
test('skill bonus modifies only the selected skill check and preserves earned progression',()=>{
 const output=grantSpecialisationMilestone(base,{className:'Paladin',milestone:50,talentId:'paladin:sun-shield',bonusType:'skill',bonusKey:'Athletics'},talents);
 assert.deepEqual(output.character.skills,base.skills);
 assert.deepEqual(output.character.skillProgress,base.skillProgress);
 assert.equal(characterCheck(output.character,'skills.athletics').value,1);
 assert.equal(characterCheck(output.character,'skills.archery').value,0);
});
test('reject early, off-class, wrong specialisation and incorrect-tier claims',()=>{
 const claim={className:'Paladin',milestone:50,talentId:'paladin:sun-shield',bonusType:'skill',bonusKey:'Athletics'};
 assert.throws(()=>grantSpecialisationMilestone({...base,level:49},claim,talents),/not been reached/);
 assert.throws(()=>grantSpecialisationMilestone(base,{...claim,talentId:'paladin:moon-shield'},talents),/authored talent/);
 assert.throws(()=>grantSpecialisationMilestone(base,{...claim,talentId:'paladin:sun-flare'},talents),/authored talent/);
 assert.throws(()=>grantSpecialisationMilestone(base,{...claim,bonusKey:'Unknown'},talents),/already belong/);
});
