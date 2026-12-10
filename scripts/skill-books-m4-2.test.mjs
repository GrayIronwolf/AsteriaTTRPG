import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inventoryItems} from '../src/dashboards/characterWorkspaceData.js';
import {buildSkillBookItem,skillBookCatalogue} from '../src/state/skillBookModel.mjs';
import {readSkillBookForCharacter,skillBookReadingPreview} from '../src/state/skillBookReadingModel.mjs';

const skill={domain:'skill',id:'skill-athletics',title:'Athletics',body:
  '### Initiate Techniques\n#### Quickstep\nMove quickly\n#### Strong Grip\nHold tight\n#### Sure Footing\nBalance well\n'};
const book=(rank='Expert',extra={})=>({...buildSkillBookItem(skill,rank),qty:1,id:'test-book',
  instanceId:'test-book',...extra});
const character=(item=book())=>({skills:[],skillProgress:{},inventory:[item],
  affinityRolls:{skills:{athletics:{value:99,locked:true,rank:'Grandmaster'}}}});

test('Skill Books 4.2: unknown skill is learned at Novice and exactly one book is consumed',()=>{
  const item=book('Grandmaster',{qty:2});
  const c=character(item);
  const result=readSkillBookForCharacter(c,item,skill,item);
  assert.equal(result.kind,'learn');
  assert.equal(result.toRank,'Novice');
  assert.equal(result.consumed,1);
  assert.equal(c.skills.length,1);
  assert.equal(c.skills[0].rankName,'Novice');
  assert.equal(c.inventory[0].qty,1);
  assert.equal(c.skillProgress.athletics.pendingTechnique,null);
});

test('Skill Books 4.2: reading an eligible high-rank book advances only one rank',()=>{
  const item=book('Grandmaster');
  const c=character(item);
  c.skills=[{id:skill.id,name:'Athletics',rank:1,rankName:'Novice'}];
  c.skillProgress={athletics:{rank:1,rankName:'Novice',techniquesByRank:{}}};
  const result=readSkillBookForCharacter(c,item,skill,item,{random:()=>0.1});
  assert.equal(result.kind,'advance');
  assert.equal(result.fromRank,'Novice');
  assert.equal(result.toRank,'Initiate');
  assert.equal(c.skills[0].rank,2);
  assert.equal(c.inventory.length,0);
  assert.equal(result.techniquePending,true);
  assert.equal(c.skillProgress.athletics.pendingTechnique.rank,'Initiate');
});

test('Skill Books 4.2: equal or lower book ranks cannot advance or consume',()=>{
  const item=book('Initiate');
  const c=character(item);
  c.skills=[{id:skill.id,name:'Athletics',rank:2,rankName:'Initiate'}];
  c.skillProgress={athletics:{rank:2,rankName:'Initiate'}};
  const before=structuredClone(c);
  assert.equal(skillBookReadingPreview(c,item,skill).eligible,false);
  assert.throws(()=>readSkillBookForCharacter(c,item,skill,item),/higher rank/);
  assert.deepEqual(c,before);
});

test('Skill Books 4.2: affinity cap, Grandmaster and pending techniques prevent consumption',()=>{
  for(const [rank,cap,pattern] of [[2,'Initiate',/Skill Affinity/],[8,'Grandmaster',/already Grandmaster/]]){
    const item=book('Grandmaster');
    const c=character(item);
    c.skills=[{id:skill.id,name:'Athletics',rank,rankName:cap}];
    c.skillProgress={athletics:{rank,rankName:cap}};
    if(rank===2)c.affinityRolls.skills.athletics.rank='Initiate';
    assert.throws(()=>readSkillBookForCharacter(c,item,skill,item),pattern);
    assert.equal(c.inventory[0].qty,1);
  }
  const item=book('Expert');
  const c=character(item);
  c.skills=[{id:skill.id,name:'Athletics',rank:2,rankName:'Initiate'}];
  c.skillProgress={athletics:{rank:2,rankName:'Initiate',pendingTechnique:{options:[{name:'Quickstep'}]}}};
  assert.throws(()=>readSkillBookForCharacter(c,item,skill,item),/pending Skill Technique/);
  assert.equal(c.inventory.length,1);
});

test('Skill Books 4.2: unidentified, missing and consumed books cannot grant skills',()=>{
  const hidden=book('Expert',{identified:false});
  const c=character(hidden);
  assert.throws(()=>readSkillBookForCharacter(c,hidden,skill,hidden),/Identify/);
  assert.equal(c.skills.length,0);
  const empty=book('Expert',{qty:0});
  const d=character(empty);
  assert.throws(()=>readSkillBookForCharacter(d,empty,skill,empty),/consumed/);
  assert.equal(d.inventory[0].qty,0);
  const missing=book('Expert',{id:'absent-book',instanceId:'absent-book'});
  const e=character();
  assert.throws(()=>readSkillBookForCharacter(e,missing,skill,missing),/no longer in the inventory/);
  assert.equal(e.skills.length,0);
});

test('Skill Books 4.2: forged skill IDs, book ranks and untrusted item effects are rejected',()=>{
  const legitimate=book('Expert');
  const fake=book('Expert',{skillId:'skill-other'});
  const c=character(fake);
  assert.throws(()=>readSkillBookForCharacter(c,fake,skill,legitimate),/does not match/);
  assert.equal(c.skills.length,0);
  assert.equal(c.inventory.length,1);
  const original=book('Expert');
  const changed=book('Master');
  const d=character(changed);
  assert.throws(()=>readSkillBookForCharacter(d,changed,skill,original),/does not match/);
  const e=character(book('Expert',{isSkillBook:false}));
  assert.throws(()=>readSkillBookForCharacter(e,e.inventory[0],skill,legitimate),/not a trusted Skill Book/);
});

test('Skill Books 4.2: different Skill Books use trusted predefined catalogue identities',()=>{
  const generated=skillBookCatalogue([skill]);
  assert.equal(generated.length,8);
  const expert=generated.find(row=>row.skillRank==='Expert');
  assert.equal(expert.id,'skill-book:athletics:expert');
  const c=character({...expert,id:expert.id,instanceId:expert.id,qty:1});
  const result=readSkillBookForCharacter(c,c.inventory[0],skill,expert);
  assert.equal(result.toRank,'Novice');
  assert.equal(c.inventory.length,0);
});


test('Skill Books 4.2: a consumed unique book cannot be read again',()=>{
  const item=book('Expert');
  const c=character(item);
  const first=readSkillBookForCharacter(c,item,skill,item);
  assert.equal(first.toRank,'Novice');
  assert.equal(c.inventory.length,0);
  assert.throws(()=>readSkillBookForCharacter(c,item,skill,item),/no longer in the inventory/);
  assert.equal(c.skills[0].rankName,'Novice');
  assert.equal(c.skillProgress.athletics.rank,1);
});

test('Skill Books 4.2: reading is wired to trusted inventory transaction and combat protection',()=>{
  const commands=readFileSync(new URL('../functions/commands.mjs',import.meta.url),'utf8');
  const handler=readFileSync(new URL('../functions/handler.mjs',import.meta.url),'utf8');
  const ui=readFileSync(new URL('../src/dashboards/InventoryWorkspace.jsx',import.meta.url),'utf8');
  assert.match(commands,/read-skillbook/);
  assert.match(commands,/transaction\.get\(doc\(db,'customItems',bookId\)\)/);
  assert.match(commands,/readSkillBookForCharacter\(character,item,skill,trustedBook\)/);
  assert.match(handler,/read-skillbook/);
  assert.match(ui,/Confirm Reading &amp; Consume Book/);
  assert.match(ui,/expectedCoreRevision/);
});

test('inventory details retain the Skill Book fields used for the reading preview',()=>{
  const c=character(book('Expert',{allowedSlots:[]}));
  const [item]=inventoryItems(c);
  assert.equal(item.isSkillBook,true);
  assert.equal(item.skillId,skill.id);
  assert.equal(item.skillName,'Athletics');
  assert.equal(item.skillRank,'Expert');
  assert.equal(skillBookReadingPreview(c,item,{domain:'skill',id:item.skillId,title:item.skillName}).kind,'learn');
});

import {ownedRankTechniques,advanceOwnedSkill} from '../src/state/skillProgressionModel.mjs';
test('M7.2.6: unresolved rank blocks both advancement methods without consuming inventory',()=>{
  const item=book('Grandmaster'),c=character(item);
  c.skills=[{name:'Athletics',rank:'Unknown'}];
  const before=structuredClone(c);
  assert.throws(()=>advanceOwnedSkill(c,skill),/GM review/);
  assert.throws(()=>readSkillBookForCharacter(c,item,skill,item),/GM review/);
  assert.deepEqual(c,before);
});
test('M7.2.6: only earned selected techniques are projected, not pending or future choices',()=>{
  const c=character();
  c.skills=[{name:'Athletics',rankName:'Apprentice'}];
  c.skillProgress.athletics={rankName:'Apprentice',techniquesByRank:{
    Initiate:{id:'quickstep',name:'Quickstep'},
    Journeyman:{id:'future',name:'Future choice'}
  },pendingTechnique:{rank:'Apprentice',options:[{id:'pending',name:'Pending choice'}]}};
  const before=structuredClone(c);
  assert.deepEqual(ownedRankTechniques(c,'Athletics').map(row=>row.id),['quickstep']);
  assert.deepEqual(c,before);
});
