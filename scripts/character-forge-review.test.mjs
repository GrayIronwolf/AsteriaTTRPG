import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
import {runtime,fillCharacteristics,fillSkills,dualPatronSheet} from './character-forge-runtime.mjs';
import {wordCount} from '../js/asteria-forge-review.mjs';

const copy=value=>JSON.parse(JSON.stringify(value));
const tick=()=>new Promise(resolve=>setImmediate(resolve));

async function prepared(socialClass='common',originSlug='farmer'){
  const h=runtime(),{api,click}=h;
  click({forgeRaceFamily:'Undien Races'});
  click({phase3Race:'flowborn-undien'});
  api.navigateForge('Class');
  click({phase3Class:'fighter'});
  api.goForgeTab(1);
  const d=api.draft();
  d.details.name='Mira';
  Object.assign(d,{socialClass,originSlug,magicTypes:['Air Magic'],
    skills:['Archery','Shield Use','Stealth','Alchemy','Survival','Athletics']});
  fillCharacteristics(d);
  await fillSkills(api,d,100);
  for(const i of api.selectedAffinityItems(d).filter(i=>i.kind==='magic' && i.fixed==null)){
    await api.affinityAction(d,{op:'confirm',kind:'magic',key:i.key,method:'manual',faces:[54]});
  }
  api.navigateForge('Review');
  assert.equal(api.stage(),'Review',h.messages.join(' '));
  return {...h,d};
}

test('each summary edits its stage, retains the historical dice and returns directly to Review',async()=>{
  const {api,click,d,window}=await prepared();
  d.family_tree.mother=[{name:'Ria <North>'}];
  d.origin.ideals='Help everyone';
  const before=copy(d.affinityRolls);
  const input=value=>api.handleInput({target:{dataset:{forgeBiography:''},value}});
  input(' A   traveller\nfrom <Harbour>.');
  assert.equal(wordCount(d.origin.backstory),4);
  const html=api.renderCharacterCreator();
  assert.equal((html.match(/data-forge-review-edit=/g)||[]).length,10);
  assert.equal((html.match(/data-phase3-save-character/g)||[]).length,1);
  assert.match(html,/Ria &lt;North&gt;/);
  assert.match(html,/Help everyone/);
  assert.match(html,/from &lt;Harbour&gt;/);
  assert.match(html,/Level 0/);
  assert.match(html,/Grandmaster/);
  assert.match(html,/Novice/);
  for(const [i,stage] of api.steps.slice(0,10).entries()){
    click({forgeReviewEdit:String(i)});
    assert.equal(api.stage(),stage);
    click({forgeTab:'Review'});
    assert.equal(api.stage(),'Review');
    assert.deepEqual(copy(api.draft().affinityRolls),before);
  }
  api.openCharacterForgeHub();
  api.startNewCharacterForge();
  assert.equal(api.stage(),'Review');
  assert.equal(api.draft().origin.backstory,d.origin.backstory);
  assert.deepEqual(window.chars,{});
  const id=await api.saveCharacterFromDraft();
  assert.ok(id);
  const saved=window.chars[id];
  assert.equal(saved.backstory.backstory,d.origin.backstory);
  assert.equal(saved.character.origin.data.backstory,d.origin.backstory);
  assert.equal(saved.skillProgress.archery.rankName,'Novice');
  assert.equal(saved.affinityRolls.skills.archery.rank,'Grandmaster');
  assert.equal(saved.level,0);
  assert.deepEqual(copy(saved.spells),[]);
  assert.deepEqual(copy(saved.professions),[]);
  assert.equal(saved.dashboard.characterId,id);
  assert.equal(saved.startingLanguages.additional,'');
  assert.equal(saved.backstory.worship,undefined);
});

test('dependent changes give blocking correction links without destroying old affinity records',async()=>{
  const {api,click,d,writes}=await prepared();
  const original=copy(d.affinityRolls);
  click({forgeReviewEdit:'6'});
  const removed=d.skills.pop();
  click({forgeTab:'Review'});
  assert.equal(api.stage(),'Review');
  const incomplete=api.renderCharacterReview();
  assert.match(incomplete,/Requires Correction/);
  assert.match(incomplete,/Fix Skills/);
  assert.match(incomplete,/data-phase3-save-character disabled/);
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,0);
  d.skills.push(removed);
  api.navigateForge('Review');
  assert.equal(api.forgeRequirement('Review',d),'');
  assert.deepEqual(copy(d.affinityRolls),original);
  d.originSlug='noble';
  d.appearance.portrait='data:image/png;base64,xx';
  const problems=api.renderCharacterReview();
  assert.match(problems,/Fix Origin/);
  assert.match(problems,/Fix Identity/);
});

test('one in-flight commit, failed write recovery on reload and no premature dashboard or gallery',async()=>{
  const {api,d,window,storage}=await prepared('upper','noble');
  const id=d.originCreationId;
  assert.match(api.renderCharacterReview(),/Pending GM Approval/);
  const calls=[];
  let release;
  window.AsteriaFirebase.saveCharacter=async (key,sheet)=>{
    calls.push([key,sheet]);
    return new Promise(r=>{release=r;});
  };
  const a=api.saveCharacterFromDraft(),b=api.saveCharacterFromDraft();
  await tick();
  assert.equal(calls.length,1);
  assert.equal(window.chars[id],undefined);
  assert.equal(window.session.character,undefined);
  assert.ok([...storage.keys()].some(k=>k.includes('.draft.')));
  release(false);
  assert.deepEqual(await Promise.all([a,b]),[false,false]);
  api.openCharacterForgeHub();
  api.startNewCharacterForge();
  assert.equal(api.draft().originCreationId,id);
  const saved=api.saveCharacterFromDraft();
  await tick();
  assert.equal(calls[1][0],id);
  release(true);
  assert.equal(await saved,id);
  assert.deepEqual(Object.keys(window.chars),[id]);
  assert.deepEqual(copy(window.chars[id].coins),{});
  assert.ok(window.chars[id].inventory.length);
  assert.equal(window.chars[id].startingWealth.status,'pending-campaign');
  assert.equal([...storage.keys()].some(k=>k.includes('.draft.')),false);
});

test('account draft restores across independent Forge instances and keeps confirmed rolls and biography',async()=>{
  const h=await prepared('impoverished','beggar');
  const to=runtime();
  let cloud;
  h.d.origin.backstory='Child of the coast';
  h.window.AsteriaFirebase.saveForgeDraft=async(slot,d,expected)=>{
    assert.equal(slot,'new');assert.equal(expected,0);
    cloud={revision:1,ownerUid:d.ownerUid,characterId:d.originCreationId,payload:JSON.stringify(d)};
    return 1;
  };
  h.click({forgeSaveDraft:''});
  await tick();
  assert.ok(cloud);
  to.window.AsteriaFirebase.loadForgeDraft=async()=>cloud;
  to.api.startNewCharacterForge();
  await tick();
  const restored=to.api.draft();
  assert.equal(to.api.stage(),'Review');
  assert.equal(restored.origin.backstory,h.d.origin.backstory);
  assert.equal(restored.cloudRevision,1);
  for(const key of ['originCreationId','affinityRolls','equipmentPlan','skills'])assert.deepEqual(copy(restored[key]),copy(h.d[key]));
  assert.equal(to.api.forgeRequirement('Review',restored),'');
  const other=runtime();
  other.window.session.uid='another';
  other.window.AsteriaFirebase.loadForgeDraft=async()=>cloud;
  other.api.startNewCharacterForge();
  await tick();
  assert.equal(other.api.stage(),'Race');
  assert.notEqual(other.api.draft().originCreationId,h.d.originCreationId);
});

test('two distinct patrons and all earned state survive Review and Save Character',async()=>{
  const {api,click,window,writes}=runtime();
  const sheet=await dualPatronSheet();
  sheet.level=21;sheet.hp=[3,120];sheet.coins={gold:8};sheet.languages.push('ursan');
  sheet.skillProgress.archery.rankName='Expert';
  window.chars[sheet.id]=sheet;
  const before=copy(sheet);
  api.editForgedCharacter(sheet.id);
  click({phase3Race:'flowborn-undien'});
  assert.equal(api.draft().raceSlug,before.character.race.slug);
  api.navigateForge('Review');
  const html=api.renderCharacterReview();
  assert.match(html,/Save Character/);
  assert.doesNotMatch(html,/Forge Character/);
  for(const p of sheet.classPatrons)assert.ok(html.includes(p.patronName));
  api.handleInput({target:{dataset:{forgeBiography:''},value:'An old sailor.'}});
  await api.saveCharacterFromDraft();
  const saved=writes[0][1];
  assert.equal(saved.backstory.backstory,'An old sailor.');
  for(const key of ['classPatrons','level','hp','coins','languages','inventory','skillProgress','affinityRolls','startingWealth'])
    assert.deepEqual(copy(saved[key]),before[key],key);
});

test('a real Air Pixie starts with both fixed extremes, no optional purchases and all remaining funds',async()=>{
  const {default:catalog}=await import('../data/compendium.js');
  const {api,click,window,messages}=runtime();
  const race=catalog.entries.find(e=>e.domain==='race' && e.slug==='air-pixie');
  click({forgeRaceFamily:api.forgeRaceFamily(race)});click({phase3Race:race.slug});
  api.navigateForge('Class');click({phase3Class:'fighter'});
  const d=api.draft();
  d.details.name='Sky';
  Object.assign(d,{socialClass:'impoverished',originSlug:'beggar',
    skills:['Archery','Shield Use','Stealth','Alchemy','Survival','Athletics']});
  fillCharacteristics(d);
  api.navigateForge('Magic');
  api.toggleMagicType('Earth Magic');
  await fillSkills(api,d);
  api.navigateForge('Review');
  assert.equal(api.stage(),'Review',api.forgeRequirement('Review',d));
  assert.match(api.renderCharacterReview(),/Fixed racial/);
  const id=await api.saveCharacterFromDraft();
  assert.ok(id,messages.join(' '));
  const hero=window.chars[id];
  assert.deepEqual(copy(hero.coins),{copper:20});
  for(const [key,value] of [['air-magic',100],['earth-magic',0]]){
    assert.equal(hero.magicAffinities[key].value,value);
    assert.equal(hero.magicAffinities[key].fixed,true);
    assert.deepEqual(copy(hero.magicAffinities[key].dice),[]);
  }
});

test('review and finalisation agree on a fixture-only class pack, racial skill, purchases, and campaign handoff',async()=>{
  const {default:catalog}=await import('../data/compendium.js');
  const id=slug=>catalog.entries.find(e=>e.domain==='item' && e.slug===slug).id;
  const items=[{id:id('waterskin'),qty:1},{id:id('medium-food-ration'),qty:2}];
  const entries=catalog.entries.map(e=>{
    const patch=e.domain==='class' && e.slug==='fighter'?{equipmentPack:{title:'Fixture pack',items}}:
      e.domain==='race' && e.slug==='flowborn-undien'?{automaticRacialSkills:['Perception']}:null;
    return patch?{...e,metadata:{...e.metadata,...patch}}:e;
  });
  const {api,click,window,messages}=runtime(undefined,{...catalog,entries});
  click({forgeRaceFamily:'Undien Races'});click({phase3Race:'flowborn-undien'});
  api.navigateForge('Class');click({phase3Class:'fighter'});
  const d=api.draft();
  d.details.name='Fin';
  Object.assign(d,{socialClass:'common',originSlug:'farmer',magicTypes:['Air Magic'],
    skills:['Archery','Shield Use','Stealth','Alchemy','Survival','Athletics']});
  fillCharacteristics(d);
  Object.assign(d.equipmentPlan,{pack:'fighter',free:['standard-bedroll','flint-and-steel','hemp-rope-15m'].map(id),cart:[items[0]]});
  await fillSkills(api,d);
  for(const i of api.selectedAffinityItems(d).filter(i=>i.kind==='magic' && i.fixed==null))
    await api.affinityAction(d,{op:'confirm',kind:i.kind,key:i.key,method:'manual',faces:[54]});
  api.navigateForge('Review');
  assert.equal(api.stage(),'Review',api.forgeRequirement('Review',d));
  const html=api.renderCharacterReview();
  assert.match(html,/25% off/);
  assert.match(html,/9 SM 47 CP/);
  assert.match(html,/Perception/);
  const joins=[];
  window.AsteriaWorkspace={consumePendingCampaignJoin:async key=>{joins.push(key);return {name:'Coast'};}};
  const key=await api.saveCharacterFromDraft();
  assert.ok(key,messages.join(' '));
  assert.deepEqual(joins,[key]);
  const hero=window.chars[key];
  assert.equal(hero.startingSkills.racial.length,1);
  assert.equal(Object.keys(hero.skillAffinities).length,7);
  assert.equal(hero.startingEquipment.pack.slug,'fighter');
  assert.equal(hero.startingEquipment.spent,53);
  assert.deepEqual(copy(hero.coins),{silver:9,copper:47});
  assert.equal(hero.inventory.find(i=>i.definitionId===items[0].id).qty,3);
  api.editForgedCharacter(key);
  await api.saveCharacterFromDraft();
  assert.deepEqual(joins,[key]);
  assert.deepEqual(copy(window.chars[key].inventory),copy(hero.inventory));
});

test('the legacy talent panel cannot add Ranger or drop a class missing from its own trees',async()=>{
  const {default:catalog}=await import('../data/compendium.js');
  const source=readFileSync('js/app.js','utf8');
  const host={},chars={};
  const trees={ranger:{},cleric:{}};
  const context={chars,asteriaClassTalentTrees:trees,document:{querySelector:()=>host},
    ensureTalentData(){},ensureProgressionData(){},stagedTalentCost:()=>0,v1724RenderClassTalentPanel:(_,key)=>'tree-'+key};
  runInNewContext(source.slice(source.indexOf('function talentClassFromText('),source.indexOf('function setTalentFocus('))+
    source.slice(source.lastIndexOf('renderTalentTreeUI=function('),source.indexOf('const asteria1724OldCleanup=')),context);
  for(const {slug} of catalog.entries.filter(e=>e.domain==='class')){
    for(const classes of [[slug],...slug==='cleric'?[]:[[slug,'cleric']]]){
      const sheet={forgeClassVersion:2,classSlugs:classes,talentClass:slug,talentClasses:[...classes]};
      const before=copy(sheet);
      chars.test=sheet;
      context.renderTalentTreeUI('test');
      assert.deepEqual(sheet,before);
      assert.equal(host.innerHTML.includes('tree-ranger'),classes.includes('ranger'));
      assert.equal(host.innerHTML.includes('tree-cleric'),classes.includes('cleric'));
    }
  }
});
