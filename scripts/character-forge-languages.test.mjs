import {test} from 'node:test';
import assert from 'node:assert/strict';
import canonical from '../data/compendium.js';
import {startClasses,fillSkills,fillCharacteristics} from './character-forge-runtime.mjs';
import {catalogue,starting,pantheons,worshipIssue,recorded,legacyBeliefs} from '../src/state/forgeLanguages.mjs';
import * as talents from '../src/state/talentModel.mjs';
const races=canonical.entries.filter(e=>e.domain==='race');
const index=catalogue(races);
const copy=value=>JSON.parse(JSON.stringify(value));
const type=(api,dataset,value)=>api.handleInput({target:{dataset,value}});

async function ready(){
  const h=startClasses(talents);
  const {click,api}=h;
  click({phase3Class:'cleric'});
  click({phase3ClassMode:'multi'});
  click({phase3Class:'paladin'});
  api.goForgeTab(1);
  const group=api.patronGroups().find(g=>g.deities.length>2);
  for(const [i,key] of ['cleric','paladin'].entries()){
    click({forgePantheon:group.name});
    click({phase3ClassPatronCard:group.deities[i].slug});
    click({forgeConfirm:key});
  }
  const d=api.draft();
  d.details.name='Vela';
  Object.assign(d,{socialClass:'skilled',originSlug:'scholar',skills:['Stealth','Survival','Athletics','Archery','Shield Use','Alchemy'],
    magicTypes:['Fire Magic','Life Magic','Earth Magic'],patronMagicTypes:{cleric:'Fire Magic',paladin:'Life Magic'}});
  fillCharacteristics(d);
  await fillSkills(api,d);
  for(const i of api.selectedAffinityItems(d).filter(i=>i.kind==='magic' && i.fixed==null)){
    await api.affinityAction(d,{op:'confirm',kind:i.kind,key:i.key,method:'manual',faces:[54]});
  }
  api.navigateForge('Languages');
  assert.equal(api.stage(),'Languages');
  return {...h,d,group};
}

test('published language grants use stable identifiers, preserve multiple grants and never default to Common',()=>{
  const race=id=>races.find(r=>r.slug===id);
  assert.deepEqual(starting(race('polaris-ursa'),'',index).languages,['ursan','common']);
  assert.deepEqual(starting(race('air-pixie'),'dragmirian',index).languages,['fae-tongue','common','dragmirian']);
  assert.deepEqual(starting({metadata:{}},'',index).languages,[]);
  assert.deepEqual(starting({metadata:{languages:['Common','Common']}},'',index).languages,['common']);
  for(const extra of ['common','not-registered',['aquatic','sprite'],42,null])
    assert.throws(()=>starting(race('polaris-ursa'),extra,index));
  assert.equal(catalogue(races,[{id:'ursan',title:'Ursan',enabled:false}]).has('ursan'),false);
  assert.deepEqual(legacyBeliefs({beliefs:'Story',character:{ideals:'Justice',inventory:['torch']}}),{beliefs:'Story',ideals:'Justice'});
  assert.equal(catalogue(races,[{id:'secret',title:'Secret',restricted:true}]).has('secret'),false);
  assert.deepEqual([...recorded({languages:['Common',{name:'Aquatic'}],character:{knownLanguages:{Ursan:true},gmGrantedLanguages:['Sprite']}}).keys()],
    ['common','aquatic','ursan','sprite']);
});

test('no optional fields are required, including for a dual religious build',async()=>{
  const {api,writes,d}=await ready();
  assert.equal(api.forgeRequirement('Languages',d),'');
  api.goForgeTab(1);
  assert.equal(api.stage(),'Equipment');
  await api.saveCharacterFromDraft();
  const sheet=writes[0][1];
  assert.deepEqual(copy(sheet.languages),['common','aquatic']);
  assert.equal(sheet.classPatrons.length,2);
  assert.deepEqual(copy(sheet.spells),[]);
});

test('selection replaces or clears one slot and reconciles a change to a race granting that language',async()=>{
  const {api,d,click}=await ready();
  click({forgeLanguage:'common'});
  assert.ok(!d.additionalLanguage);
  click({forgeLanguage:'dragmirian'});
  click({forgeLanguage:'ursan'});
  assert.equal(d.additionalLanguage,'ursan');
  type(api,{forgeLanguageSearch:''},'Drag');
  assert.match(api.renderForgeLivePreview(d),/Ursan \(additional\)/);
  click({forgeLanguage:''});
  assert.equal(d.additionalLanguage,'');
  click({forgeLanguage:'ursan'});
  api.navigateForge('Race');
  click({forgeRaceFamily:api.forgeRaceFamily(races.find(r=>r.slug==='polaris-ursa'))});
  click({phase3Race:'polaris-ursa'});
  assert.equal(d.raceSlug,'polaris-ursa');
  assert.equal(d.additionalLanguage,'');
  assert.match(api.renderForgeLivePreview(d),/Ursan - Common \(racial\)/);
});

test('invalid selections block progression and independent final save without discarding the draft',async()=>{
  const {api,d,writes}=await ready();
  for(const invalid of ['common','missing',['sprite','ursan']]){
    d.additionalLanguage=invalid;
    assert.ok(api.forgeRequirement('Languages',d));
    api.navigateForge('Equipment');
    assert.equal(api.stage(),'Languages');
    assert.equal(api.persistForgeDraft(),true);
    assert.equal(await api.saveCharacterFromDraft(),false);
  }
  d.additionalLanguage='';
  d.origin.worship={relationship:'divinePatron'};
  assert.equal(await api.saveCharacterFromDraft(),false);
  assert.equal(writes.length,0);
});

test('public Theology groups match Stage 2 and restrictions apply to ordinary worship',async()=>{
  const {api}=startClasses();
  const groups=pantheons(canonical.entries);
  const ids=groups=>groups.flatMap(g=>g.deities.map(e=>g.name+'/'+e.id)).sort();
  assert.deepEqual(copy(ids(api.patronGroups())),ids(groups));
  const g=groups[0],e=g.deities[0];
  const faith={relationship:'devotee',pantheon:g.name,deityId:e.id};
  assert.equal(worshipIssue(faith,groups,[]),'');
  for(const metadata of [{banished:true},{status:'restricted'},{requiresGMApproval:true},{allowedClasses:['cleric']},{available:false}]){
    assert.ok(worshipIssue(faith,[{name:g.name,deities:[{...e,metadata}]}],[]));
  }
  assert.ok(worshipIssue({...faith,pantheon:'missing'},groups,[]));
  assert.ok(worshipIssue({...faith,deityName:'wrong name'},groups,[]));
  assert.ok(worshipIssue({...faith,spells:['free spell']},groups,[]));
});

test('ordinary worship, its removal and pantheon changes never write either class assignment or magic',async()=>{
  const {api,click,d,group}=await ready();
  const build=()=>copy([d.classPatrons,d.patronMagicTypes,d.affinityRolls,d.skills,d.magicTypes]);
  const before=build();
  click({forgeWorshipGroup:group.name});
  type(api,{forgeWorshipDeity:''},group.deities[1].id);
  assert.equal(d.origin.worship.relationship,'worshipper');
  click({forgeRelationship:'divinePatron'});
  assert.equal(d.origin.worship.relationship,'worshipper');
  click({forgeRelationship:'devotee'});
  assert.match(api.renderForgeLivePreview(d),/Devotee/);
  click({forgeWorshipGroup:api.patronGroups().find(g=>g.name!==group.name).name});
  assert.equal(d.origin.worship.deityId,'');
  click({forgeRelationship:'none'});
  assert.deepEqual(build(),before);
  assert.equal(api.forgeRequirement('Languages',d),'');
});

test('six fields share the biography, survive Review, save and edit without truncating acquired languages or history',async()=>{
  const {api,click,d,window,writes,group,storage}=await ready();
  click({forgeLanguage:'sprite'});
  click({forgeWorshipGroup:group.name});
  type(api,{forgeWorshipDeity:''},group.deities[0].id);
  click({forgeRelationship:'devotee'});
  const fields=['beliefs','ideals','moralCode','traditions','oaths','superstitions'];
  for(const key of fields)type(api,{forgeBelief:key},key+'\n<&>');
  const stored=JSON.parse([...storage].find(([key])=>key.includes('.draft.'))[1]);
  assert.equal(stored.origin.oaths,d.origin.oaths);
  assert.equal(stored.additionalLanguage,'sprite');
  const review=api.renderCharacterReview();
  assert.match(review,/Devotee/);
  assert.ok(!review.includes('oaths\n<&>'));
  await api.saveCharacterFromDraft();
  const [id,sheet]=writes[0];
  assert.deepEqual(copy(sheet.languages),['common','aquatic','sprite']);
  assert.equal(sheet.classPatrons.length,2);
  assert.deepEqual(copy(sheet.spells),[]);
  for(const key of fields)assert.equal(sheet.backstory[key],key+'\n<&>');
  Object.assign(window.chars[id],{languages:[...sheet.languages,'ursan','dragmirian'],gmGrantedLanguages:['ursan'],
    languageTraining:{'fae-tongue':{progress:3}},coins:{gold:7}});
  const original=copy(window.chars[id]);
  api.editForgedCharacter(id);
  api.navigateForge('Languages');
  assert.equal(api.stage(),'Languages');
  assert.match(api.renderCharacterCreator(),/Devotee/);
  assert.doesNotMatch(api.renderCharacterCreator(),/data-forge-language="/);
  click({forgeLanguage:'fae-tongue'});
  type(api,{forgeBelief:'ideals'},'Changed');
  await api.saveCharacterFromDraft();
  const updated=writes[1][1];
  assert.equal(updated.backstory.ideals,'Changed');
  assert.deepEqual(copy(updated.backstory.worship),original.backstory.worship);
  for(const key of ['languages','startingLanguages','languageTraining','gmGrantedLanguages','classPatrons','coins','affinityRolls','spells','skills','inventory'])
    assert.deepEqual(copy(updated[key]),original[key],key);
});
