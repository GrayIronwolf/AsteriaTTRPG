import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  grantNoviceSkill, advanceOwnedSkill, resolveCanonicalSkill,
  ownedSkillRecord, skillAffinityCap
} from '../src/state/skillProgressionModel.mjs';

const techniqueBody=(rank)=>'### '+rank+' Techniques\n'+
  ['Alpha','Bravo','Charlie','Delta'].map(name=>'#### '+name+'\nDescription of '+name+'\n').join('\n');
const skill={id:'07-05-002-001',domain:'skill',title:'Athletics',
  body:techniqueBody('Initiate')+'\n'+techniqueBody('Apprentice')};
const character=()=>({skills:[],skillProgress:{},affinityRolls:{skills:{
  athletics:{value:99,locked:true,rank:'Grandmaster',affinityVersion:2}
}}});

test('shared progression finds canonical skills by ID or name, never non-skill entries',()=>{
  const catalog=[{id:'other',domain:'item',title:'Athletics'},skill];
  assert.equal(resolveCanonicalSkill(catalog,skill.id),skill);
  assert.equal(resolveCanonicalSkill(catalog,'athletics'),skill);
  assert.equal(resolveCanonicalSkill(catalog,'other'),null);
  assert.equal(resolveCanonicalSkill(catalog,'unlisted'),null);
});

test('GM or approved acquisition prepares an unowned skill at Novice without technique',()=>{
  const c=character();
  const result=grantNoviceSkill(c,skill);
  assert.equal(result.rankName,'Novice');
  assert.equal(result.rank,1);
  assert.equal(c.skills.length,1);
  assert.equal(c.skills[0].id,skill.id);
  assert.equal(c.skillProgress.athletics.rankName,'Novice');
  assert.equal(c.skillProgress.athletics.pendingTechnique,null);
  assert.throws(()=>grantNoviceSkill(c,skill),/already knows/);
});

test('rank advancement is exactly one tier and creates canonical technique offers',()=>{
  const c=character();
  grantNoviceSkill(c,skill);
  const result=advanceOwnedSkill(c,skill,{random:()=>0.1});
  assert.equal(result.rankName,'Initiate');
  assert.equal(result.rank,2);
  assert.equal(c.skills[0].rankName,'Initiate');
  assert.equal(c.skillProgress.athletics.pendingTechnique.rank,'Initiate');
  assert.ok([3,4].includes(c.skillProgress.athletics.pendingTechnique.options.length));
  assert.throws(()=>advanceOwnedSkill(c,skill),/previously offered technique/);
});

test('affinity prevents advancement without mutating rank or previously selected technique',()=>{
  const c=character();
  grantNoviceSkill(c,skill);
  c.affinityRolls.skills.athletics.rank='Novice';
  c.skillProgress.athletics.techniquesByRank={Novice:{id:'legacy',name:'Legacy Choice'}};
  assert.equal(skillAffinityCap(c,'Athletics'),1);
  assert.throws(()=>advanceOwnedSkill(c,skill),/Skill Affinity/);
  assert.equal(c.skillProgress.athletics.rankName,'Novice');
  assert.deepEqual(c.skillProgress.athletics.techniquesByRank,{Novice:{id:'legacy',name:'Legacy Choice'}});
});

test('legacy affinity labels are honoured and invalid caps require review',()=>{
  const c=character();
  c.affinityRolls.skills.athletics={value:85,locked:true,rank:'Master',affinityVersion:1};
  assert.equal(skillAffinityCap(c,'Athletics'),7);
  c.affinityRolls.skills.athletics.rank='Unknown';
  assert.throws(()=>skillAffinityCap(c,'Athletics'),/GM review/);
});

test('advancement retains old rank techniques and notes missing canonical choices',()=>{
  const c=character();
  grantNoviceSkill(c,skill);
  c.skillProgress.athletics.techniquesByRank={Novice:{name:'Old'}};
  const noOptions={...skill,body:''};
  const result=advanceOwnedSkill(c,noOptions);
  assert.equal(result.rankName,'Initiate');
  assert.equal(result.techniquePending,false);
  assert.equal(c.skillProgress.athletics.techniqueSelectionUnavailable,'Initiate');
  assert.equal(c.skillProgress.athletics.techniquesByRank.Novice.name,'Old');
});

test('legacy numeric Master and Grandmaster are not mistaken for Expert',()=>{
  const c=character();
  c.skills=[{name:'Athletics',rank:6}];
  c.skillProgress={};
  c.affinityRolls.skills.athletics.rank='Grandmaster';
  assert.equal(ownedSkillRecord(c,'athletics').rank,6);
  const result=advanceOwnedSkill(c,skill);
  assert.equal(result.rankName,'Grandmaster');
  assert.equal(result.rank,8);
  assert.throws(()=>advanceOwnedSkill(c,skill),/already Grandmaster/);
});
