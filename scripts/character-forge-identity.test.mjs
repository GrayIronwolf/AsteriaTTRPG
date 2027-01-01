import {test} from 'node:test';
import assert from 'node:assert/strict';
import canonical from '../data/compendium.js';
import {fillSkills,fillCharacteristics,runtime,startClasses} from './character-forge-runtime.mjs';

const races=canonical.entries.filter(e=>e.domain==='race' && e.metadata.playable && !e.gmOnly);
const race=slug=>races.find(e=>e.slug===slug);
const copy=obj=>JSON.parse(JSON.stringify(obj));
const model=runtime().window.AsteriaForgeIdentity;

test('every playable race supplies a working appearance form without granting gameplay features',()=>{
  const {api,window,writes}=runtime();
  const d=api.draft();
  d.classSlug='fighter';
  assert.ok(races.length>=201);
  for(const entry of races){
    d.raceSlug=entry.slug;
    d.forgeRaceFamily=api.forgeRaceFamily(entry);
    api.navigateForge('Appearance');
    const before=JSON.stringify(d);
    const html=api.renderCharacterCreator();
    for(const label of ['Character Identity','Physical Appearance','Race-Specific Features','Character Portrait','Character Card Preview']){
      assert.ok(html.includes(label),entry.slug+' '+label);
    }
    assert.equal(JSON.stringify(d),before);
    assert.equal(api.stage(),'Appearance');
    const {palettes,fields}=model.options(entry);
    const draft={details:{name:'River',age:21},appearance:{}};
    model.randomise(draft,entry);
    for(const [key,values] of Object.entries(palettes)) assert.ok(values.includes(draft.appearance[key]));
    for(const [key,{values}] of Object.entries(fields)) if(values.length) assert.ok(values.includes(draft.appearance[key]));
  }
  assert.equal(writes.length,0);
  assert.deepEqual(window.chars,{});
});

test('public racial measurements, lifespan, palettes and attributes override general choices',()=>{
  const ice=model.options(race('ice-elf'));
  assert.equal(ice.lifespan,'');
  assert.equal(ice.height,null);
  assert.equal(model.artwork(race('ice-elf')).length,0);
  assert.equal(model.options(race('cavern-sprite')).lifespan,'180–260 years');
  const flow=model.options(race('flowborn-undien'),'Female');
  assert.deepEqual(copy(flow.height),{min:155,max:180,unit:'cm'});
  assert.deepEqual(copy(flow.weight),{min:55,max:95,unit:'kg'});
  assert.equal(model.artwork(race('flowborn-undien')).length,2);
  assert.ok(flow.palettes.eye_colour.includes('Emerald'));
  assert.ok(flow.fields.feature_ears.values.includes('Smooth fin-like ridges'));
  const polar=model.options(race('polaris-ursa'));
  assert.ok(polar.palettes.fur_colour.includes('White'));
  assert.ok(!polar.fields.facial_hair && !polar.fields.hair_style && !polar.palettes.hair_colour);
  assert.ok(model.options(race('air-pixie')).fields.feature_wings);
  const future=model.options({metadata:{familyAppearance:{bodyTypes:['Family'],skinColours:['Sand']},
    appearance:{skinColours:['Gold'],hasHair:false,specialFeatures:{tail:['Striped']},heightRange:[20,28]}}});
  assert.deepEqual(copy(future.fields.body_type.values),['Family']);
  assert.deepEqual(copy(future.palettes.skin_colour),['Gold']);
  assert.equal(future.fields.feature_tail.values[0],'Striped');
  assert.equal(future.height.max,28);
  assert.ok(!future.fields.hair_style);
});

test('name guards navigation and direct saves, while identity, custom values and framing survive resume',async()=>{
  const {api,window,click,writes}=startClasses();
  click({phase3Class:'fighter'});api.goForgeTab(1);
  const d=api.draft();
  Object.assign(d,{skills:['Stealth','Survival','Athletics','Archery','Shield Use','Alchemy'],magicTypes:['Fire Magic'],
    affinityRolls:{magic:{'water-magic':{value:40,locked:true},'fire-magic':{value:42,locked:true}}}});
  d.details.name='   ';
  assert.ok(api.forgeRequirement('Appearance',d));
  api.navigateForge('Review');
  assert.equal(api.stage(),'Appearance');
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,0);
  fillCharacteristics(d);
  Object.assign(d,{socialClass:'common',originSlug:'guard'});
  Object.assign(d.details,{name:' Vale ',age:'137',nickname:'The Frostborn',gender:'Personal',pronouns:'Xe / Xem'});
  Object.assign(d.appearance,{distinguishing_features:'Old scar',hair_colour:'#eeaa44'});
  model.setPortrait(d.appearance,'https://firebasestorage.googleapis.com/v0/b/asteria-ttrpg.firebasestorage.app/o/users%2Fowner%2Fcharacters%2Fdraft-1%2Fgallery%2Fportrait-1.webp','upload');
  model.frame(d.appearance,{x:72,y:34,zoom:210});
  await fillSkills(api,d);
  const before=copy(d);
  assert.ok(api.persistForgeDraft());
  api.openCharacterForgeHub();api.startNewCharacterForge();
  const restored=api.draft();
  assert.deepEqual(copy(restored.appearance),before.appearance);
  assert.deepEqual(copy(restored.details),before.details);
  assert.equal(api.stage(),'Appearance');
  assert.match(api.renderForgeLivePreview(restored),/The Frostborn/);
  assert.match(api.renderCharacterReview(true),/Old scar/);
  assert.deepEqual(window.chars,{});
  await api.saveCharacterFromDraft();
  const result=writes[0][1];
  assert.equal(result.name,'Vale');
  assert.equal(result.age,'137');
  assert.equal(result.gender,'Personal');
  assert.equal(result.character.nickname,'The Frostborn');
  assert.equal(result.portrait,'https://firebasestorage.googleapis.com/v0/b/asteria-ttrpg.firebasestorage.app/o/users%2Fowner%2Fcharacters%2Fdraft-1%2Fgallery%2Fportrait-1.webp');
  assert.equal(result.portraitPosition,'72% 34%');
  assert.equal(result.appearance.portraitCrop.zoom,210);
  assert.equal(result.level,0);
});

test('randomisation changes only applicable cosmetics, and race changes drop incompatible options',()=>{
  const {api,click,writes}=startClasses();
  click({phase3Class:'fighter'});api.goForgeTab(1);
  const d=api.draft();
  Object.assign(d.details,{age:'19',name:'Rune',gender:'Female',pronouns:'Custom'});
  d.appearance.distinguishing_features='Star tattoo';
  model.setPortrait(d.appearance,'https://example.org/a.png','upload');
  model.frame(d.appearance,{zoom:175,x:62,y:12});
  const omitAppearance=({appearance,...rest})=>JSON.stringify(rest);
  api.persistForgeDraft();
  const initial=omitAppearance(d),stats=copy(api.finalForgeCharacteristics(d));
  for(let i=0;i<16;i++){
    click({phase3RandomAppearance:''});
    assert.equal(omitAppearance(d),initial);
    assert.ok(d.appearance.height>=170 && d.appearance.height<=185);
    assert.ok(d.appearance.weight>=55 && d.appearance.weight<=90);
    assert.deepEqual(copy(api.finalForgeCharacteristics(d)),stats);
  }
  assert.equal(d.appearance.portraitCrop.zoom,175);
  const original=copy(d.details);
  api.navigateForge('Race');api.goForgeTab(-1);
  click({forgeRaceFamily:api.forgeRaceFamily(race('air-pixie'))});
  click({phase3Race:'air-pixie'});
  assert.equal(d.raceSlug,'air-pixie');
  assert.equal(d.appearance.height,undefined);
  assert.equal(d.appearance.distinguishing_features,'Star tattoo');
  assert.equal(d.appearance.portrait,'https://example.org/a.png');
  assert.deepEqual(copy(d.details),original);
  click({phase3RandomAppearance:''});
  assert.ok(d.appearance.feature_wings);
  model.setPortrait(d.appearance,model.artwork(race('air-pixie'))[0],'race');
  model.reconcile(d,race('polaris-ursa'));
  for(const key of ['portrait','portraitCrop','hair_colour','hair_style','feature_wings']) assert.equal(d.appearance[key],undefined);
  assert.equal(writes.length,0);
});

test('portrait bounds, file size and actual file signature are checked before upload',async()=>{
  assert.deepEqual(copy(model.crop({x:500,y:-81,zoom:900})),{x:100,y:0,zoom:300});
  assert.equal(model.cropStyle({x:'expression()',zoom:0,y:60}),'object-position:50% 60%;transform-origin:50% 60%;transform:scale(1)');
  assert.equal(model.imperial('height',178),'5′ 10″');
  assert.equal(model.imperial('weight',68),'150 lb');
  await assert.rejects(model.prepare({size:9*1024*1024}),/8 MB/);
  await assert.rejects(model.prepare(new Blob(['wrong'],{type:'image/jpeg'})),/PNG/);
  await assert.rejects(model.prepare(new Blob(['GIF89a'],{type:'image/gif'})),/PNG/);
});

test('editing an older sheet with a partial skill list keeps every gameplay field intact',async()=>{
  const {api,window,writes}=runtime();
  const old={id:'hero',name:'Mira',ownerUid:'owner',race:'Flowborn Undien',classSlug:'fighter',level:26,coreRevision:7,
    skills:{Archery:5},talents:{learned:9},spells:[{id:'learned'}],techniques:{jump:true},hp:[22,160],sp:[4,120],mp:[55,55],
    characteristics:{strength:38,constitution:15},currency:{silver:42},inventory:[{id:'axe'}],equipment:{hand:'axe'},
    linkedCampaignIds:['our-game'],affinityRolls:{skills:{archery:{value:79}}},character:{age:40,gender:'Custom',
    appearance:{tattoos:'kept',portrait:'https://example.org/old.png'},custom:{historical:2}}};
  window.chars.hero=structuredClone(old);
  api.editForgedCharacter('hero');
  const d=api.draft();
  assert.equal(d.appearance.tattoos,'kept');
  assert.equal(d.details.age,40);
  assert.equal(d.details.gender,'Custom');
  d.details.nickname='The Quiet';
  d.appearance.scars='Minor';
  api.navigateForge('Review');
  assert.equal(api.forgeRequirement('Review',d),'');
  await api.saveCharacterFromDraft();
  const saved=copy(writes[0][1]);
  for(const key of Object.keys(old).filter(key=>key!=='character')) assert.deepEqual(saved[key],old[key],key);
  assert.equal(saved.nickname,'The Quiet');
  assert.equal(saved.appearance.scars,'Minor');
  assert.deepEqual(saved.character.custom,old.character.custom);
});

test('shared custom style survives a compatible change while an implicit racial crop resets',()=>{
  const d={raceSlug:'flowborn-undien',details:{},appearance:{hair_style:'Pinned bun',portraitCrop:{x:25,y:0,zoom:180}}};
  model.reconcile(d,race('ice-elf'),race(d.raceSlug));
  assert.equal(d.appearance.hair_style,'Pinned bun');
  assert.equal(d.appearance.portraitCrop,undefined);
  model.reconcile(d,race('polaris-ursa'),race('ice-elf'));
  assert.equal(d.appearance.hair_style,undefined);
  const bird=races.find(e=>e.categoryPath.includes('Bird Races'));
  assert.ok(model.options(bird).fields.feature_beak);
  assert.ok(!model.options(bird).fields.hair_style);
  assert.ok(!model.options({...bird,metadata:{appearance:{hasWings:false}}}).fields.feature_wings);
});
