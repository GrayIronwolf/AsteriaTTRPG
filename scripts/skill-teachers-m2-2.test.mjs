import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {
  parseNPCTrainerSkills,npcTeacherRank,availableNPCTrainers,qualifiedPlayerTeachers
} from '../src/state/skillTeacherModel.mjs';
import { libraryDraft,buildGMLibraryRecord } from '../src/state/gmNpcCreatureLibraryModel.mjs';

test('Milestone 2.2: GM can define each of the eight ranks for a campaign NPC',()=>{
  const ranks=['Novice','Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster'];
  const rows=parseNPCTrainerSkills(ranks.map((rank,index)=>'Skill '+index+' | '+rank).join('\n'));
  assert.deepEqual(rows.map(row=>row.rank),ranks);
  assert.equal(rows.length,8);
});

test('Milestone 2.2: trainer configuration rejects invalid ranks and duplicates',()=>{
  assert.throws(()=>parseNPCTrainerSkills('Athletics | Legendary'),/valid skill/);
  assert.throws(()=>parseNPCTrainerSkills('Athletics | Expert\nathletics | Master'),/must not repeat/);
  assert.throws(()=>parseNPCTrainerSkills('Athletics'),/Skill \| Rank/);
  assert.throws(()=>parseNPCTrainerSkills(Array.from({length:33},(_,i)=>'Skill'+i+' | Expert')),/at most 32/);
});

test('Milestone 2.2: only GM-enabled campaign NPCs with the target rank are offered',()=>{
  const world={npcs:[
    {id:'npc-teacher',name:'Master Tutor',trainerAvailable:true,trainerSkills:[{skill:'Athletics',rank:'Master'}],notes:'Private GM secret',ownerUid:'private'},
    {id:'npc-disabled',name:'Hidden Master',trainerAvailable:false,trainerSkills:[{skill:'Athletics',rank:'Grandmaster'}]},
    {id:'npc-low',name:'Apprentice Tutor',trainerAvailable:true,trainerSkills:[{skill:'Athletics',rank:'Apprentice'}]},
    {id:'npc-other',name:'Archery Tutor',trainerAvailable:true,trainerSkills:[{skill:'Archery',rank:'Master'}]},
    {id:'invalid!',name:'Bad identifier',trainerAvailable:true,trainerSkills:[{skill:'Athletics',rank:'Master'}]}
  ]};
  const offered=availableNPCTrainers(world,'Athletics','Expert');
  assert.deepEqual(offered,[{id:'npc:npc-teacher',name:'Master Tutor',type:'npc',rank:'Master'}]);
  assert.equal(npcTeacherRank(world.npcs[0],'Athletics'),7);
  assert.equal(npcTeacherRank(world.npcs[1],'Athletics'),0);
  assert.equal(JSON.stringify(offered).includes('Private GM secret'),false);
  assert.equal(JSON.stringify(offered).includes('ownerUid'),false);
});

test('Milestone 2.2: player character trainers require next target rank and exclude self',()=>{
  const chars=[
    {id:'student',name:'Student',skills:[{name:'Athletics',rank:2,rankName:'Initiate'}]},
    {id:'teacher-low',name:'Novice Teacher',skills:[{name:'Athletics',rank:2,rankName:'Initiate'}]},
    {id:'teacher-good',name:'Apprentice Teacher',skills:[{name:'Athletics',rank:3,rankName:'Apprentice'}]},
    {id:'teacher-high',name:'Expert Teacher',skills:[{name:'Athletics',rank:6,rankName:'Expert'}]}
  ];
  assert.deepEqual(qualifiedPlayerTeachers(chars,'Athletics','Apprentice','student').map(t=>t.id),['teacher-good','teacher-high']);
});

test('Milestone 2.2: NPC trainer availability and skills persist through existing GM NPC model',()=>{
  const draft=libraryDraft('npc');
  draft.name='Athletics Tutor';
  draft.trainerAvailable=true;
  draft.trainerSkillsText='Athletics | Expert\nStealth | Journeyman';
  const result=buildGMLibraryRecord('npc',draft,'npc-athletics');
  assert.equal(result.ok,true,result.error);
  assert.equal(result.record.trainerAvailable,true);
  assert.deepEqual(result.record.trainerSkills,[{skill:'Athletics',rank:'Expert'},{skill:'Stealth',rank:'Journeyman'}]);
  const editing=libraryDraft('npc',result.record);
  assert.equal(editing.trainerSkillsText,draft.trainerSkillsText);
  assert.equal(editing.trainerAvailable,true);
});

test('Milestone 2.2: non-teacher NPCs and creatures do not acquire trainer privileges',()=>{
  const ordinary=buildGMLibraryRecord('npc',{name:'Villager',trainerAvailable:false,trainerSkillsText:'Athletics | Master'},'npc-villager');
  assert.equal(ordinary.ok,true);
  assert.equal(npcTeacherRank(ordinary.record,'Athletics'),0);
  const creature=buildGMLibraryRecord('creature',{name:'Wolf',trainerAvailable:true,trainerSkillsText:'Athletics | Master'},'creature-wolf');
  assert.equal(creature.ok,true);
  assert.equal(creature.record.trainerAvailable,undefined);
});


test('Milestone 2.2: authenticated trainer lookup reads the private GM NPC record',()=>{
  const commands=readFileSync(new URL('../functions/commands.mjs',import.meta.url),'utf8');
  const start=commands.indexOf('  listSkillTrainers: async function(');
  const end=commands.indexOf('  rollSkillTraining: async function(',start);
  assert.ok(start>=0&&end>start);
  const lookup=commands.slice(start,end);
  assert.match(lookup,/verifyOwnedLiveCharacter/);
  assert.match(lookup,/systems','gmWorkspace'/);
  assert.match(lookup,/availableNPCTrainers/);
  assert.doesNotMatch(lookup,/return \{ok:true,world\}/);
  const training=commands.slice(end,commands.indexOf('  chooseSkillTechnique:',end));
  assert.match(training,/teacherCharacterId\.startsWith\('npc:'\)/);
  assert.match(training,/npcTeacherRank\(npc,skillName\)<rank\+1/);
  assert.match(training,/systems','gmWorkspace'/);
});
