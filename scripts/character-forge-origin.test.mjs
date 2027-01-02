import assert from 'node:assert/strict';
import test from 'node:test';
import canonical from '../data/compendium.js';
import {forgeOrigin as origin} from '../js/asteria-forge-origin.mjs';
import {choices,setBirthplace} from '../src/state/forgeBirthplace.mjs';
import {characterCurrencyCopper} from '../src/state/shopTransactionModel.mjs';
import {fillSkills,fillCharacteristics,startClasses} from './character-forge-runtime.mjs';

const entries=canonical.entries.filter(e=>e.domain==='origin');
function ready(){
  const h=startClasses();
  h.click({phase3Class:'fighter'});
  h.api.goForgeTab(1);
  const d=h.api.draft();
  d.details.name='Tara';
  Object.assign(d,{skills:['Stealth','Survival','Athletics','Archery','Shield Use','Alchemy'],magicTypes:['Fire Magic'],
    affinityRolls:{magic:{'water-magic':{value:40,locked:true},'fire-magic':{value:42,locked:true}}}});
  h.api.goForgeTab(1);
  fillCharacteristics(d);
  assert.equal(h.api.stage(),'Origin');
  return {...h,d};
}
const write=(api,dataset,value)=>api.handleInput({target:{dataset,value}});
test('exact denominations use the existing wallet conversion, locked funds never reach merchant purchasing power',()=>{
  assert.deepEqual(origin.SOCIAL_CLASSES.map(origin.wealthLabel),[
    '20 Copper Pennies','1 Silver Mark','10 Silver Marks','30 Silver Marks','1 Gold Crown','20 Gold Crowns']);
  assert.deepEqual(origin.SOCIAL_CLASSES.map(g=>characterCurrencyCopper({coins:origin.initialWallet(g.id)})),[20,100,1000,3000,0,0]);
  for(const [i,key] of ['copper','silver','gold','platinum_crown','royal_crown','royal_platinum'].entries())
    assert.equal(characterCurrencyCopper({coins:{[key]:1}}),100**i);
  assert.throws(()=>origin.initialWallet('not-a-class'));
  for(const e of entries)assert.equal(origin.SOCIAL_CLASSES.filter(g=>origin.backgrounds(g.id,entries).some(x=>x.id===e.id)).length,1);
});
test('a social class and compatible background are required even for direct saves, no preview effects',async()=>{
  const {api,click,d,writes,window}=ready();
  await fillSkills(api,d);
  const stats=api.finalForgeCharacteristics(d);
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,0);
  click({forgeSocial:'skilled'});
  click({phase3Origin:'scholar'});
  assert.equal(api.forgeRequirement('Origin',d),'');
  assert.match(api.renderForgeLivePreview(d),/30 Silver Marks/);
  write(api,{phase3OriginField:'history'},'Held a watch');
  click({forgeSocial:'upper'});
  click({phase3Origin:'scholar'});
  assert.equal(d.originSlug,'');
  assert.equal(d.origin.history,'Held a watch');
  assert.equal(d.details.name,'Tara');
  api.navigateForge('Review');
  assert.equal(api.stage(),'Origin');
  assert.match(api.renderForgeLivePreview(d),/Pending Campaign Assignment/);
  assert.deepEqual(api.finalForgeCharacteristics(d),stats);
  assert.deepEqual(window.chars,{});
  assert.equal(writes.length,0);
});
test('custom narrative, multi-member family and birthplace survive resume, review, independent forge and biography edit',async()=>{
  const {api,click,d,writes,window}=ready();
  click({forgeSocial:'wealthy'});click({phase3Origin:'custom'});
  write(api,{phase3OriginField:'customName'},'    ');
  assert.match(api.forgeRequirement('Origin',d),/name/);
  write(api,{phase3OriginField:'customName'},'North <Harbour>');
  write(api,{phase3OriginField:'customDescription'},'A quiet life');
  write(api,{phase3OriginField:'customNotes'},'No powers');
  write(api,{phase3OriginField:'upbringing'},'Born here\nRaised abroad');
  write(api,{birth:'mode'},'custom');write(api,{birth:'custom'},'A cabin at sea');
  for(const [index,value] of ['Rin','Cato'].entries()){
    click({kinAdd:'siblings'});
    write(api,{kin:'siblings',index,prop:'name'},value);
  }
  api.persistForgeDraft();
  api.openCharacterForgeHub();
  api.startNewCharacterForge();
  const restored=api.draft();
  assert.equal(restored.origin.birthplace,'A cabin at sea');
  assert.equal(origin.familySummary(restored.family_tree.siblings),'Rin\nCato');
  assert.match(api.renderCharacterReview(true),/North &lt;Harbour&gt;/);
  assert.match(api.renderCharacterReview(true),/Raised abroad/);
  await fillSkills(api,restored);
  await api.saveCharacterFromDraft();
  const [id,sheet]=writes[0];
  assert.deepEqual(sheet.coins,{});
  assert.equal(sheet.startingWealth.granted,false);
  assert.equal(sheet.originTitle,'North <Harbour>');
  assert.equal(sheet.backstory.customNotes,'No powers');
  assert.equal(sheet.character.family_tree.siblings.length,2);
  assert.equal(sheet.level,0);
  window.chars[id].coins={gold:8};
  window.chars[id].actionLog=[{id:'old'}];
  api.editForgedCharacter(id);
  api.navigateForge('Origin');
  click({forgeSocial:'common'});
  assert.equal(api.draft().socialClass,'wealthy');
  write(api,{phase3OriginField:'goals'},'Travel');
  await api.saveCharacterFromDraft();
  assert.deepEqual(writes[1][1].coins,{gold:8});
  assert.equal(writes[1][1].backstory.goals,'Travel');
  assert.deepEqual(writes[1][1].actionLog,[{id:'old'}]);
});
test('world catalogue filters ancestors, respects IDs, direct settlements and manual legacy origins',()=>{
  const loc=(id,locationType,parentId,extra={})=>({id,title:id,metadata:{locationType,parentId},...extra});
  const nodes=origin.worldCatalogue([...canonical.entries.filter(e=>e.domain==='location'),
    loc('r','Realm'),loc('c','Continent','r'),loc('k','Kingdom','c'),loc('s','Town','k'),loc('h','Village','r',{gmOnly:true})],
    [{name:'Greystone',region:'Raemar / Palladium',id:'greystone'}]);
  assert.ok(nodes.some(n=>n.title==='Ironvale'));
  assert.equal(nodes.find(n=>n.id==='greystone').level,3);
  assert.ok(!nodes.some(n=>n.id==='h'));
  const data={birthplace:'Manual entry',notes:'Untouched'};
  setBirthplace(data,nodes,'mode','custom');
  assert.equal(data.birthplace,'Manual entry');
  setBirthplace(data,nodes,'mode','catalogue');
  for(const [field,id] of Object.entries({realm:'r',continent:'c',territory:'k',settlement:'s'}))
    assert.ok(setBirthplace(data,nodes,field,id));
  assert.equal(data.birthplace,'s, k, c, r');
  setBirthplace(data,nodes,'realm',nodes.find(n=>n.title==='Avalon').id);
  assert.equal(data.birthplace,'Avalon');
  assert.equal(data.birthplacePath.settlement,'');
  assert.deepEqual(choices(nodes,data.birthplacePath,2),[]);
  assert.equal(setBirthplace(data,nodes,'settlement','s'),false);
  setBirthplace(data,nodes,'mode','unknown');
  assert.equal(data.birthplace,'Unknown');
  setBirthplace(data,nodes,'mode','');
  assert.equal(data.birthplace,'');
  assert.equal(data.notes,'Untouched');
  assert.equal(origin.storyFrom({backstory:'Legacy words'}).backstory,'Legacy words');
});
