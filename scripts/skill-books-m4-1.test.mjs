import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  SKILL_BOOK_RANKS,skillBookCatalogue,buildSkillBookItem,
  isSkillBookLike,validatedSkillBookDefinition
} from '../src/state/skillBookModel.mjs';
import {normalizeLiveItem,itemStackFingerprint,stackableStorageItem} from '../src/state/liveWorkspaceModel.mjs';

const skill={domain:'skill',id:'skill-athletics',title:'Athletics',body:''};
const stealth={domain:'skill',id:'skill-stealth',title:'Stealth',body:''};
const catalog=[skill,stealth,{domain:'spell',id:'spell-fire',title:'Fireball'}];

test('Skill Books 4.1: approved eight-rank catalogue covers every rank for each skill',()=>{
  const books=skillBookCatalogue(catalog);
  assert.equal(books.length,16);
  assert.deepEqual(SKILL_BOOK_RANKS,['Novice','Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster']);
  assert.deepEqual(books.filter(book=>book.skillId===skill.id).map(book=>book.skillRank),SKILL_BOOK_RANKS);
  assert.equal(new Set(books.map(book=>book.id)).size,16);
  assert.ok(books.every(book=>book.isSkillBook&&!book.isSpellbook&&book.skillBookOrigin==='catalogue'));
});

test('Skill Books 4.1: GM custom books validate canonical skill, name and exact rank',()=>{
  for(const rank of SKILL_BOOK_RANKS){
    const book=buildSkillBookItem(skill,rank,{name:'Training Manual',marketValue:5});
    const trusted=validatedSkillBookDefinition(book,catalog,{authorized:true});
    assert.equal(trusted.skillId,skill.id);
    assert.equal(trusted.skillName,'Athletics');
    assert.equal(trusted.skillRank,rank);
    assert.equal(trusted.isSkillBook,true);
    assert.equal(trusted.marketValue,5);
    assert.equal(trusted.type,'Skill Book');
  }
});

test('Skill Books 4.1: untrusted sources and forged definitions cannot acquire skill-grant properties',()=>{
  const valid=buildSkillBookItem(skill,'Expert');
  assert.throws(()=>validatedSkillBookDefinition(valid,catalog),/Only GM-created/);
  assert.throws(()=>validatedSkillBookDefinition({...valid,skillId:'unknown'},catalog,{authorized:true}),/unknown canonical/);
  assert.throws(()=>validatedSkillBookDefinition({...valid,skillName:'Stealth'},catalog,{authorized:true}),/do not match/);
  assert.throws(()=>validatedSkillBookDefinition({...valid,skillRank:'Legendary'},catalog,{authorized:true}),/eight approved/);
  assert.throws(()=>validatedSkillBookDefinition({...valid,isSpellbook:true},catalog,{authorized:true}),/Spellbook effects/);
  assert.throws(()=>validatedSkillBookDefinition({...valid,spell:{name:'Fireball'}},catalog,{authorized:true}),/Spellbook effects/);
});

test('Skill Books 4.1: ordinary non-book items and Spellbooks are kept distinct',()=>{
  const book=normalizeLiveItem(buildSkillBookItem(skill,'Adept'),0,{});
  assert.equal(book.isSkillBook,true);
  assert.equal(book.isSpellbook,false);
  const spell=normalizeLiveItem({name:'Magic Grimoire',type:'Spellbook',isSpellbook:true,spell:{name:'Fireball'}},1,{});
  assert.equal(spell.isSkillBook,false);
  assert.equal(spell.isSpellbook,true);
  const tome=normalizeLiveItem({name:'Athletics Tome',type:'Skill Book',category:'Skill Book'},2,{});
  assert.equal(tome.isSpellbook,false);
  assert.equal(isSkillBookLike({type:'Skill Book',skillId:'skill-athletics'}),true);
  assert.equal(isSkillBookLike({type:'Equipment',name:'Leather Gloves'}),false);
});

test('Skill Books 4.1: distinct ranks and skills never share an item stack',()=>{
  const base=normalizeLiveItem({...buildSkillBookItem(skill,'Expert'),id:'book-1',catalogId:'book-1',definitionId:'book:shared',storageId:'bag',qty:1},0,{});
  const differentRank=normalizeLiveItem({...buildSkillBookItem(skill,'Master'),id:'book-1',catalogId:'book-1',definitionId:'book:shared',storageId:'bag',qty:1},1,{});
  const differentSkill=normalizeLiveItem({...buildSkillBookItem(stealth,'Expert'),id:'book-1',catalogId:'book-1',definitionId:'book:shared',storageId:'bag',qty:1},2,{});
  assert.notEqual(itemStackFingerprint(base),itemStackFingerprint(differentRank));
  assert.notEqual(itemStackFingerprint(base),itemStackFingerprint(differentSkill));
  assert.equal(stackableStorageItem([base],differentRank,'bag'),null);
  assert.equal(stackableStorageItem([base],differentSkill,'bag'),null);
});

test('Skill Books 4.1: server rejects player custom books but permits GM-trusted creation path',()=>{
  const commands=readFileSync(new URL('../functions/commands.mjs',import.meta.url),'utf8');
  const start=commands.indexOf('function trustedCustomItem(');
  const end=commands.indexOf('function characterInventory(',start);
  assert.ok(start>=0&&end>start);
  const validation=commands.slice(start,end);
  assert.match(validation,/isSkillBookLike\(source\) && !allowSkillBooks/);
  assert.match(validation,/validatedSkillBookDefinition\(source,catalog,\{authorized:true\}\)/);
  assert.match(commands,/trustedCustomItem\(source,\{allowSkillBooks:true,catalog:context\.catalog\|\|\[\]\}\)/);
  assert.match(commands,/trustedCustomItem\(operation\.item \|\| \{\}\)/);
});

test('Skill Books 4.1: GM Item Creator offers canonical skills and eight rank selector',()=>{
  const gm=readFileSync(new URL('../src/dashboards/GMDashboard.jsx',import.meta.url),'utf8');
  assert.match(gm,/Create Skill Book & Send/);
  assert.match(gm,/SKILL_BOOK_RANKS\.map/);
  assert.match(gm,/buildSkillBookItem\(selectedSkill,custom\.skillRank,pricedCustom\)/);
  assert.match(gm,/Search Skill Compendium/);
});

test('Skill Books 4.1: predefined catalogue books appear in GM reward search',()=>{
  const gm=readFileSync(new URL('../src/dashboards/GMDashboard.jsx',import.meta.url),'utf8');
  assert.match(gm,/\[\.\.\.catalog,\.\.\.skillCatalogue\]\.filter/);
  assert.match(gm,/skillBookCatalogue\(canonicalSkillEntries\)/);
  assert.match(gm,/createLootReward\(campaignId, target, snapshot/);
});
