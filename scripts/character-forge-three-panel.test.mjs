import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const js=readFileSync(new URL('../js/asteria-gameplay-systems.js',import.meta.url),'utf8');
const css=readFileSync(new URL('../css/asteria-forge-pages.css',import.meta.url),'utf8');
test('creation shell is separate from gallery and includes shared regions',()=>{
  assert.match(js,/forgeMode !== 'hub' \? renderCharacterCreator\(\)/);
  for(const marker of ['forge-creation-nav','forge-creation-main','forge-creation-preview','forge-creation-footer','data-forge-live-preview','data-forge-save-draft']) assert.ok(js.includes(marker),marker);
  assert.match(css,/grid-template-columns:minmax\(175px/);
  assert.match(css,/@media\(max-width:700px\)/);
});
test('race families group across size categories',()=>{
  const start=js.indexOf('  function forgeRaceFamily(entry)');
  const end=js.indexOf('  function forgeRaceArt(',start);
  const context={entryPath:e=>e.categoryPath||[],entryCategory:()=> 'Other Races'};
  vm.runInNewContext(js.slice(start,end)+';this.families=forgeRaceFamilies;',context);
  const entries=[{categoryPath:['Medium Races','Elf Races'],title:'Ice Elf'},{categoryPath:['Small Races','Elf Races'],title:'Example'},{categoryPath:['Large Races','Ursa Races'],title:'Ursa'}];
  const groups=context.families(entries);
  assert.equal(groups.length,2);
  assert.equal(groups[0][0],'Elf Races');
  assert.equal(groups[0][1].length,2);
});
test('race continuation is guarded and resource formula reused',()=>{
  assert.match(js,/activeTab === 'Race' && delta > 0 && !forgeRaceFamilyReady\(d\)/);
  assert.match(js,/function renderForgeLivePreview/);
  assert.match(js,/window\.asteriaResourceMaxFromCharacteristic/);
});

import canonical from '../data/compendium.js';

// Use the actual Forge in a new browser-like realm. Only DOM replacement is
// stubbed. Selection, validation, calculation and save code run unmodified.
function runtime(){
  const messages=[], writes=[], storage=new Map();
  const window={
    chars:{}, session:{uid:'owner'}, ASTERIA_UNIVERSAL_COMPENDIUM_INDEX:canonical,
    AsteriaFirebase:{getUser:()=>({uid:window.session.uid}),isReady:()=>true,
      saveCharacter:async(id,character)=>{writes.push([id,character]);return true;}},
    toast:message=>messages.push(message),
    addEventListener(){}, dispatchEvent(){},
    asteriaResourceMaxFromCharacteristic:(value,mod=0)=>10+10*value+mod
  };
  const localStorage={
    getItem:key=>storage.get(key) || null,
    setItem:(key,value)=>storage.set(key,value),
    removeItem:key=>storage.delete(key)
  };
  const context=vm.createContext({window,localStorage,console,document:{readyState:'loading',
    addEventListener(){},getElementById(){return null;},querySelectorAll(){return [];},body:{dataset:{}}},
    CSS:{escape:String},setTimeout,clearTimeout,URL,URLSearchParams});
  for(const name of ['character-access','compendium-registry']){
    vm.runInContext(readFileSync(new URL(`../js/${name}.js`,import.meta.url),'utf8'),context);
  }
  vm.runInContext(js.replace(/\}\)\(\);\s*$/,`render=()=>{};
    window.test={startNewCharacterForge,editForgedCharacter,saveCharacterFromDraft,
      draft,renderCharacterCreator,renderForgeLivePreview,finalForgeCharacteristics,forgeRaceFamilies,
      forgeDatabaseEntries,forgeRaceFamilyReady,forgeTabsForDraft,forgeRequirement,forgeTabComplete,
      goForgeTab,persistForgeDraft,handleClick,navigateForge,openCharacterForgeHub,
      stage:()=>activeTab,steps:CREATOR_STEPS};
  })();`),context);
  const api=window.test;
  const click = dataset => api.handleClick({target:{closest:selector=>selector==='button,article,label'?{dataset,closest:()=>null}:null}});
  api.startNewCharacterForge();
  return {api,window,localStorage,writes,messages,storage,click};
}

test('every playable Compendium race occurs once, including nested and size-only paths',()=>{
  const {api}=runtime();
  const catalogue=api.forgeDatabaseEntries('race');
  const groups=api.forgeRaceFamilies(catalogue.concat(catalogue[0]));
  assert.equal(catalogue.length,canonical.entries.filter(entry=>entry.domain==='race'&&entry.metadata.playable&&!entry.gmOnly).length);
  assert.equal(new Set(groups.map(([name])=>name)).size,groups.length);
  assert.equal(groups.flatMap(([,races])=>races).length,catalogue.length);
  assert.equal(new Set(groups.flatMap(([,races])=>races.map(r=>r.slug))).size,catalogue.length);
  assert.ok(groups.every(([name])=>!/^((extra )?large|medium|small) races$/i.test(name)));
  assert.ok(groups.find(([name])=>name==='Dog Races')[1].some(e=>e.slug==='anibin'));
  assert.ok(groups.find(([name])=>name==='Family unavailable')[1].some(e=>e.slug==='halfling'));
});

test('real input handlers reject stale family, race, step and final-save requests',async()=>{
  const {api,click,writes}=runtime();
  const d=api.draft();
  click({phase3Step:'9'});
  assert.equal(api.stage(),'Race');
  click({forgeRaceFamily:'Undien Races'});
  click({phase3Race:'air-pixie'});
  assert.equal(d.raceSlug,'');
  api.goForgeTab(1);
  assert.equal(api.stage(),'Race');
  click({phase3Race:'flowborn-undien'});
  assert.ok(api.forgeRaceFamilyReady(d));
  api.goForgeTab(1);
  assert.equal(api.stage(),'Class');
  api.goForgeTab(-1);
  api.goForgeTab(-1);
  click({forgeRaceFamily:'Elf Races'});
  assert.equal(d.raceSlug,'');
  assert.ok(!api.renderCharacterCreator().includes('data-phase3-race="flowborn-undien"'));
  d.raceSlug='flowborn-undien';
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,0);
  assert.equal(api.stage(),'Race');
});

test('preview reads the same nine final stats and resource function without side effects',()=>{
  const {api,window,writes,storage}=runtime();
  const d=api.draft();
  Object.assign(d,{raceSlug:'abyssborn-undien',forgeRaceFamily:'Undien Races',classSlug:'fighter',skills:['Survival']});
  d.characteristics.constitution=17;
  d.details.name='Test <name>';
  const before=JSON.stringify(d);
  const calls=[];
  window.asteriaResourceMaxFromCharacteristic=value=>{calls.push(value);return value*7;};
  const preview=api.renderForgeLivePreview(d);
  const stats=api.finalForgeCharacteristics(d);
  assert.equal(Object.keys(stats).length,9);
  assert.equal(stats.strength,11);
  assert.deepEqual(calls,[stats.constitution,stats.endurance,stats.wisdom]);
  assert.ok(preview.includes(`${stats.constitution*7} / ${stats.constitution*7}`));
  assert.ok(preview.includes('Test &lt;name&gt;')&&preview.includes('Common - Aquatic')&&preview.includes('Survival'));
  assert.equal(JSON.stringify(d),before);
  assert.equal(storage.size,0);
  assert.equal(writes.length,0);
  assert.deepEqual(window.chars,{});
});

test('local drafts resume the selected stage and protect accounts and storage errors',()=>{
  const {api,click,window,writes,localStorage,messages}=runtime();
  click({forgeRaceFamily:'Undien Races'});
  click({phase3Race:'abyssborn-undien'});
  api.navigateForge('Appearance');
  api.draft().details.name='Aster';
  assert.ok(api.persistForgeDraft());
  api.openCharacterForgeHub();
  window.session.uid='other';
  api.startNewCharacterForge();
  assert.equal(api.draft().details.name,'');
  window.session.uid='owner';
  api.startNewCharacterForge();
  assert.equal(api.stage(),'Appearance');
  assert.equal(api.draft().details.name,'Aster');
  localStorage.setItem=()=>{throw Error('quota');};
  assert.equal(api.persistForgeDraft(),false);
  assert.match(messages.at(-1),/could not be saved/);
  assert.equal(writes.length,0);
});

test('the ten numbered stages keep conditional class pages and do not grant Part 2 items',()=>{
  const {api,click}=runtime();
  click({forgeRaceFamily:'Elf Races'});
  click({phase3Race:'ice-elf'});
  api.goForgeTab(1);
  assert.equal(api.steps.length,10);
  click({phase3Class:'cleric'});
  assert.ok(api.forgeTabsForDraft(api.draft()).includes('Patron'));
  assert.ok(api.forgeTabsForDraft(api.draft()).includes('Magic'));
  api.goForgeTab(1);
  assert.equal(api.stage(),'Patron');
  assert.ok(api.forgeRequirement('Patron',api.draft()));
  api.navigateForge('Class');
  click({phase3Class:'fighter'});
  assert.ok(!api.forgeTabsForDraft(api.draft()).includes('Patron'));
  api.navigateForge('Languages');
  const html=api.renderCharacterCreator();
  assert.match(html,/Languages &amp; Beliefs/);
  assert.match(html,/Unavailable/);
  assert.equal(api.draft().skills.length,0);
  assert.equal(api.draft().equipment.length,0);
  assert.ok(api.forgeRequirement('Review',api.draft()));
});

test('editing and saving preserves earned stats, resources, historical records, gear and campaign links',async()=>{
  const {api,window,writes}=runtime();
  const character={
    id:'hero',ownerUid:'owner',name:'Hero',level:18,xp:423,coreRevision:5,
    classSlug:'fighter',race:'Abyssborn Undien',magicTypes:['Fire Magic'],
    hp:[78,188],sp:[51,98],mp:[11,71],
    characteristics:{strength:27,constitution:17,endurance:9,wisdom:6},
    skills:{Stealth:5,Survival:4,Athletics:2,Archery:1,Perception:1},
    skillProgress:{stealth:{rank:5,training:{attempts:1},techniquesByRank:{Initiate:['hide']}}},
    affinityRolls:{skills:{stealth:{value:94,locked:true,rank:'Master'}},magic:{'fire-magic':{value:86,locked:true,rank:'Master'}}},
    techniques:{hide:{learned:true}},talents:{guard:{rank:3}},
    coins:{silver:21},currency:{copper:300},inventory:[{id:'bow',qty:2,custom:'personal'}],
    equipment:{hand:{id:'bow',enchanted:true}},linkedCampaignIds:['campaign'],campaignCharacterIds:{campaign:'hero-projection'},
    character:{custom:{story:'legacy'},race:{slug:'abyssborn-undien'},equipment:{items:[{id:'dagger'}]},skills:['Stealth','Survival','Athletics','Archery']}
  };
  window.chars.hero=structuredClone(character);
  assert.equal(api.editForgedCharacter('hero'),true);
  const d=api.draft();
  const preview=api.renderForgeLivePreview(d);
  assert.match(preview,/Level<\/dt><dd>18/);
  assert.ok(preview.includes('78 / 188'));
  assert.equal(api.finalForgeCharacteristics(d).strength,27);
  d.details.name='Renamed';
  assert.ok(api.persistForgeDraft());
  assert.deepEqual(window.chars.hero,character);
  assert.equal(writes.length,0);
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,1);
  const [id,saved]=writes[0];
  assert.equal(id,'hero');
  assert.equal(saved.name,'Renamed');
  assert.equal(saved.characteristics.strength,27);
  for(const key of ['hp','sp','mp','coins','currency','inventory','equipment','talents','techniques','skillProgress','affinityRolls','linkedCampaignIds','campaignCharacterIds']){
    assert.deepEqual(JSON.parse(JSON.stringify(saved[key])),character[key],key);
  }
  assert.equal(saved.skills.Perception,1);
  assert.deepEqual(saved.character.custom,character.character.custom);
  assert.deepEqual(saved.character.equipment,character.character.equipment);
});

test('a cold gallery edit waits for racial rules and ignores stale draft totals',async()=>{
  const {api,window,writes,messages}=runtime();
  let ready=false;
  window.AsteriaContent={domainsReady:()=>ready};
  const skills=[{name:'Stealth',rank:5},'Survival','Athletics','Archery','Perception'];
  const recorded={stealth:{locked:true,value:87}};
  const character={
    id:'legacy',ownerUid:'owner',coreRevision:2,level:21,name:'Legacy',classSlug:'fighter',
    raceSlug:'flowborn-undien',magicTypes:['Fire Magic'],
    character:{characteristics:{strength:27,agility:20},skills,skillAffinities:recorded},
    affinityRolls:{magic:{'fire-magic':{value:52,locked:true}}}
  };
  window.chars.legacy=structuredClone(character);
  assert.ok(api.editForgedCharacter('legacy'));
  const d=api.draft();
  assert.ok(d.awaitingRaceRules);
  ready=true;
  api.draft();
  assert.equal(d.awaitingRaceRules,undefined);
  assert.equal(d.characteristics.strength,29);
  assert.equal(d.characteristics.agility,18);
  d.savedStats={race:d.raceSlug,base:{...d.characteristics},final:{strength:99}};
  assert.equal(api.finalForgeCharacteristics(d).strength,27);
  assert.equal(api.finalForgeCharacteristics(d).agility,20);
  assert.deepEqual(window.chars.legacy,character);
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,1,messages.join(' '));
  assert.deepEqual(writes[0][1].character.skills,skills);
  assert.deepEqual(writes[0][1].skillAffinities.stealth,recorded.stealth);
});

test('a changed character revision takes priority over an old edit draft',async()=>{
  const {api,window,writes}=runtime();
  window.chars.hero={id:'hero',ownerUid:'owner',coreRevision:4,level:9,name:'Old',
    classSlug:'fighter',race:'Flowborn Undien',skills:['Stealth','Survival','Athletics','Archery'],
    magicTypes:['Fire Magic'],affinityRolls:{magic:{'fire-magic':{locked:true,value:51}}}};
  assert.ok(api.editForgedCharacter('hero'));
  api.draft().details.name='Draft name';
  assert.ok(api.persistForgeDraft());
  Object.assign(window.chars.hero,{name:'New',level:10,coreRevision:5});
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,0);
  assert.ok(api.editForgedCharacter('hero'));
  assert.equal(api.draft().details.name,'New');
  assert.match(api.renderForgeLivePreview(api.draft()),/Level<\/dt><dd>10/);
  assert.equal(window.chars.hero.name,'New');
});
