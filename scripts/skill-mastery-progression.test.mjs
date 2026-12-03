import test from 'node:test';
import assert from 'node:assert/strict';
import {SKILL_RANKS,skillRankFromSaved,nextSkillProgress} from '../src/state/liveWorkspaceModel.mjs';
import {rankTechniqueOptions,randomTechniqueOffer} from '../src/state/skillTechniqueModel.mjs';
import {trainingRequirements,trainingRollStep} from '../src/state/skillTrainingModel.mjs';

test('eight skill ranks preserve historical numeric Master and Grandmaster',()=>{
  assert.deepEqual(SKILL_RANKS,['Novice','Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster']);
  assert.equal(skillRankFromSaved(6),7);
  assert.equal(skillRankFromSaved(7),8);
  assert.equal(skillRankFromSaved(6,'Expert'),6);
  assert.equal(nextSkillProgress({rankName:'Master',rank:7,successes:34}).rankName,'Grandmaster');
});
test('techniques use canonical rank headings and never invent missing Expert entries',()=>{
  const body='# Skills\n### Initiate Techniques\n#### Shadow Step\nKeep quiet.\n\n#### Stillness\nStay still.\n#### Quiet Hands\nMove gently.\n#### Sound Mask\nHide noise.\n### Apprentice Techniques\n#### Other\nNot available at Initiate.';
  const options=rankTechniqueOptions(body,'Initiate');
  assert.equal(options.length,4);
  assert.match(options[0].description,/Keep quiet/);
  assert.deepEqual(rankTechniqueOptions(body,'Expert'),[]);
  const offer=randomTechniqueOffer(options,()=>.25);
  assert.ok(offer.length===3||offer.length===4);
  assert.equal(new Set(offer.map(x=>x.id)).size,offer.length);
});
test('self-training requires three consecutive raw d20 successes',()=>{
  assert.deepEqual(trainingRequirements('Novice','self'),{mode:'self',next:'Initiate',attempts:6,required:3,dc:9});
  assert.equal(trainingRequirements('Grandmaster','self'),null);
  let progress={};
  for(const roll of [10,11,9,10,12,14]){
    progress=trainingRollStep('Initiate','self',progress,roll);
  }
  assert.equal(progress.completed,true);
  assert.equal(progress.successes,3);
  assert.equal(progress.studentTotal,14);
});
test('teacher training uses opposed margin and a three-success cycle',()=>{
  const rule=trainingRequirements('Novice','teacher');
  assert.deepEqual({attempts:rule.attempts,gap:rule.gap,required:rule.required},{attempts:3,gap:5,required:3});
  let progress={};
  for(const roll of [11,12,14])progress=trainingRollStep('Novice','teacher',progress,roll,roll+1,15,15);
  assert.equal(progress.completed,true);
  assert.equal(progress.successes,3);
});
