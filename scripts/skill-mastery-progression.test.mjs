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

import {readFileSync} from 'node:fs';
import {skillEmblems,skillEmblemArtwork,temporarySkillEmblem} from '../src/art/skillEmblems.mjs';
import {combatEmblems} from '../src/art/skillEmblemsCombat.mjs';
import {craftEmblems} from '../src/art/skillEmblemsCraft.mjs';
import {worldEmblems} from '../src/art/skillEmblemsWorld.mjs';

test('M7.2.1: every canonical skill has exactly one distinct emblem',()=>{
  const compendium=readFileSync(new URL('../data/compendium.js',import.meta.url),'utf8');
  const ids=[...new Set([...compendium.matchAll(/"id":"(skill:[^"]+)","title":/g)].map(match=>match[1]))].sort();
  const keys=[...Object.keys(combatEmblems),...Object.keys(craftEmblems),...Object.keys(worldEmblems)];
  assert.equal(ids.length,154);
  assert.equal(keys.length,154);
  assert.equal(new Set(keys).size,154);
  assert.deepEqual(Object.keys(skillEmblems).sort(),ids);
  assert.equal(new Set(Object.values(skillEmblems).map(svg=>svg.replace(/\s+/g,''))).size,154);
  for(const id of ids){
    const svg=skillEmblemArtwork({catalogId:id});
    assert.notEqual(svg,temporarySkillEmblem,id);
    assert.equal(svg,skillEmblemArtwork(id));
    assert.match(svg,/<(?:path|circle|ellipse|line|polyline|polygon|rect)\b/);
    assert.doesNotMatch(svg,/<(?:script|foreignObject|image|use)\b|\bon\w+\s*=|\b(?:href|src)\s*=/i);
  }
  assert.equal(skillEmblemArtwork({catalogId:'unknown',name:'Archery'}),temporarySkillEmblem);
});

test('M7.2.1: shared mastery card renders canonical artwork instead of keyword icons',()=>{
  const source=readFileSync(new URL('../src/dashboards/SkillMasteryUI.jsx',import.meta.url),'utf8');
  assert.match(source,/<SkillEmblem skill=\{skill\}\/>/);
  assert.match(source,/skillEmblemArtwork\(skill\)/);
  assert.doesNotMatch(source,/symbolForSkill/);
});

test('M7.2.2: shared skill card retains the approved frame and modifier structure',()=>{
  const source=readFileSync(new URL('../src/dashboards/SkillMasteryUI.jsx',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/styles/skill-mastery.css',import.meta.url),'utf8');
  for(const name of ['asteria-mastery-frame','mastery-frame-edge','mastery-frame-inset','mastery-frame-line','mastery-corner-bezels','asteria-mastery-name','asteria-mastery-rank-name','asteria-mastery-divider','asteria-mastery-modifier']){
    assert.ok(source.includes(name),name);
    assert.ok(css.includes('.'+name),name);
  }
  assert.match(css,/aspect-ratio:\s*7\s*\/\s*10/);
  assert.match(source,/rankIndex\(skill\.rankName\)/);
  assert.match(source,/<SkillEmblem skill=\{skill\}\/>/);
});
