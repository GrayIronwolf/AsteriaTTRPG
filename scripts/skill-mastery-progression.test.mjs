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

import {MASTERY_RANKS,EMBLEM_EVOLUTION,emblemPresentation} from '../src/art/skillEmblemRanks.mjs';

test('M7.2.3: approved rank names, colours and modifiers remain exact',()=>{
  assert.deepEqual(MASTERY_RANKS.map(r=>r[0]),SKILL_RANKS);
  assert.deepEqual(MASTERY_RANKS.map(r=>r[1]),['#92999E','#B38C70','#69A8A2','#628FC8','#65BCA4','#A68CCE','#C9A65E','#E0D7B0']);
  assert.deepEqual(MASTERY_RANKS.map(r=>r[2]),[-2,-1,0,1,2,3,4,5]);
  assert.equal(new Set(EMBLEM_EVOLUTION.map(e=>JSON.stringify(e))).size,8);
  for(let i=1;i<8;i++)for(const key of ['rings','accents','runes','glow'])assert.ok(EMBLEM_EVOLUTION[i][key]>=EMBLEM_EVOLUTION[i-1][key],key);
});

test('M7.2.3: all 1232 skill and earned rank combinations preserve the individual artwork',()=>{
  let count=0;
  for(const id of Object.keys(skillEmblems))for(const [rankName] of MASTERY_RANKS){
    const skill={catalogId:id,rankName,maximumRank:8};
    const presentation=emblemPresentation(skill);
    assert.equal(presentation.rank[0],rankName);
    assert.equal(skillEmblemArtwork(skill),skillEmblems[id]);
    assert.deepEqual(emblemPresentation({...skill,maximumRank:1}),presentation);
    count++;
  }
  assert.equal(count,1232);
  assert.equal(emblemPresentation({maximumRank:8}).rank[0],'Novice');
});

test('M7.2.3: rendered emblem uses shared earned-rank evolution',()=>{
  const source=readFileSync(new URL('../src/dashboards/SkillMasteryUI.jsx',import.meta.url),'utf8');
  assert.match(source,/emblemPresentation\(skill\)/);
  for(const key of ['rings','accents','runes','glow'])assert.ok(source.includes('evolution.'+key),key);
});

import {enqueueNotifications,dismissNotification,skillRankNotifications,readNotifications,saveNotifications,recoverSkillTechniques} from '../src/state/notificationQueue.mjs';
test('M7.2.4: notification FIFO and deduplication preserve rank before technique',()=>{
  const first={id:'xp:1',type:'xp'};
  const pair=skillRankNotifications('archery','Archery','Expert','Master',true);
  const queue=enqueueNotifications([first],[...pair,...pair]);
  assert.deepEqual(queue.map(x=>x.type),['xp','skill-rank','skill-technique']);
  assert.equal(dismissNotification(queue,pair[1].id),queue);
  assert.deepEqual(dismissNotification(queue,first.id),pair);
});
test('M7.2.4: storage recovery is scoped and malformed storage fails safely',()=>{
  const data=new Map(),storage={getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)};
  const pair=skillRankNotifications('archery','Archery','Expert','Master',true);
  assert.equal(saveNotifications(storage,'campaign-a:character-a',pair),true);
  assert.deepEqual(readNotifications(storage,'campaign-a:character-a'),pair);
  assert.deepEqual(readNotifications(storage,'campaign-b:character-a'),[]);
  assert.deepEqual(readNotifications({getItem:()=>'{invalid'},'a'),[]);
  assert.equal(saveNotifications({setItem:()=>{throw Error('blocked');}},'a',pair),false);
});
test('M7.2.4: recover mandatory pending technique without replaying rank-up',()=>{
  const skill={id:'archery',name:'Archery',rankName:'Master',pendingTechnique:{rank:'Master',options:[{id:'a'}]}};
  const pair=skillRankNotifications(skill.id,skill.name,'Expert','Master',true);
  assert.deepEqual(recoverSkillTechniques([], [skill]),[pair[1]]);
  assert.deepEqual(recoverSkillTechniques(pair,[skill]),pair);
  assert.deepEqual(recoverSkillTechniques(pair,[{...skill,pendingTechnique:null}]),[pair[0]]);
});

test('M7.2.5: player overview and GM inspection reuse shared mastery gallery and live resolver',()=>{
  const overview=readFileSync(new URL('../src/dashboards/PlayerDashboardOverview.jsx',import.meta.url),'utf8');
  const dashboard=readFileSync(new URL('../src/dashboards/CharacterDashboard.jsx',import.meta.url),'utf8');
  const gm=readFileSync(new URL('../src/dashboards/GMDashboard.jsx',import.meta.url),'utf8');
  const layout=readFileSync(new URL('../src/state/dashboardLayoutModel.mjs',import.meta.url),'utf8');
  assert.match(overview,/<MasterySkillCard\b/);
  assert.match(overview,/<MasterySkillWindow\b/);
  assert.match(overview,/resolvedSkills \?\? selectedSkills\(character\)/);
  assert.match(dashboard,/<PlayerDashboardOverview[^\n]*resolvedSkills=\{skills\}/);
  assert.match(dashboard,/<SkillsTab[^\n]*resolvedSkills=\{skills\}/);
  assert.match(gm,/case 'skillInspector'/);
  assert.match(gm,/<SkillsSummary[^\n]*readOnly[^\n]*selectedSkills\(inspected\)/);
  assert.match(gm,/canGMView/);
  assert.match(layout,/skillInspector:'GM Skills'/);
});
test('M7.2.5: confirmed reveal has one hosted controller and both galleries consume it',()=>{
  const dashboard=readFileSync(new URL('../src/dashboards/CharacterDashboard.jsx',import.meta.url),'utf8');
  const tab=readFileSync(new URL('../src/dashboards/CharacterWorkspaceTabs.jsx',import.meta.url),'utf8');
  const overview=readFileSync(new URL('../src/dashboards/PlayerDashboardOverview.jsx',import.meta.url),'utf8');
  assert.match(dashboard,/revealTokens\.current\.has\(event\.token\)/);
  assert.match(dashboard,/notificationHost=\{\{startReveal,rankReveal:/);
  assert.match(dashboard,/prefers-reduced-motion: reduce/);
  assert.match(tab,/notificationHost\?notificationHost\.rankReveal:localReveal/);
  assert.match(tab,/if\(notificationHost\|\|!rankReveal/);
  assert.match(overview,/rankAnimating=\{Boolean\(active\)\}/);
  assert.match(overview,/active\.revealed\?active\.nextRank:active\.previousRank/);
});
