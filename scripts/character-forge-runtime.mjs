import {emptyPlan,equipmentCatalogue} from '../src/state/forgeEquipment.mjs';
import {fixtureAffinity} from './forge-affinity-fixture.mjs';
import * as forgeSkills from '../src/state/forgeSkills.mjs';
import {forgeStats} from '../js/asteria-forge-characteristics.mjs';
import {forgeOrigin} from '../js/asteria-forge-origin.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import canonical from '../data/compendium.js';
const js=readFileSync(new URL('../js/asteria-gameplay-systems.js',import.meta.url),'utf8');
// Use the actual Forge in a new browser-like realm. Only DOM replacement is
// stubbed. Selection, validation, calculation and save code run unmodified.
export function runtime(talents,registry=canonical){
  const messages=[], writes=[], storage=new Map();
  const window={AsteriaForgeSkills:forgeSkills,AsteriaForgeStats:forgeStats,crypto:globalThis.crypto,AsteriaForgeOrigin:forgeOrigin,
    chars:{}, session:{uid:'owner'}, AsteriaTalents:talents, ASTERIA_UNIVERSAL_COMPENDIUM_INDEX:registry,
    AsteriaFirebase:{forgeAffinity:fixtureAffinity(registry.entries),getUser:()=>({uid:window.session.uid}),isReady:()=>true,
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
  for(const name of ['character-access','compendium-registry','asteria-magic-data','asteria-forge-identity']){
    vm.runInContext(readFileSync(new URL(`../js/${name}.js`,import.meta.url),'utf8'),context);
  }
  vm.runInContext(js.replace(/\}\)\(\);\s*$/,`render=()=>{};
    window.test={startNewCharacterForge,editForgedCharacter,saveCharacterFromDraft,
      affinityAction,affinityView,affinityBuild,toggleSkill,forgeSkills,toggleMagicType,magicSelectionIssues,renderMagicSelection,classMagicRulesForDraft,finalAffinityRolls,affinityRollsComplete,restoreForgeSequence,selectedAffinityItems,renderAffinityRolls,lockAffinityRoll,skillCatalogue,
      draft,renderCharacterCreator,renderForgeLivePreview,finalForgeCharacteristics,forgeRaceFamily,forgeRaceFamilies,
      forgeDatabaseEntries,forgeRaceFamilyReady,forgeTabsForDraft,forgeRequirement,forgeTabComplete,
      classSelectionIssue,renderClassSelection,renderCharacterReview,patronGroups,patronRestriction,validPatron,religiousClassSelections,religiousPatronIssues,activePatronClass,handleInput,goForgeTab,persistForgeDraft,handleClick,navigateForge,openCharacterForgeHub,
      stage:()=>activeTab,steps:CREATOR_STEPS};
  })();`),context);
  const api=window.test;
  const click = dataset => api.handleClick({target:{closest:selector=>selector==='button,article,label'?{dataset,closest:()=>null}:null}});
  api.startNewCharacterForge();
  return {api,window,localStorage,writes,messages,storage,click};
}

export function startClasses(talentSystem,catalogue){
  const h=runtime(talentSystem,catalogue);
  h.click({forgeRaceFamily:'Undien Races'});
  h.click({phase3Race:'abyssborn-undien'});
  h.api.goForgeTab(1);
  return h;
}

// Older full-flow scenarios require a complete meal selection alongside
// their characteristic fixture. Stage 10 tests exercise the empty state too.
export function chooseMeals(raceSlug){
  const catalog=equipmentCatalogue(canonical.entries,raceSlug,[]);
  const meal=catalog.rations.find(i=>i.slug==='medium-food-ration');
  return {...emptyPlan(),ration:catalog.size?'':meal.id};
}
export function fillCharacteristics(d,value=10){
  if(d.raceSlug && !d.equipmentPlan)d.equipmentPlan=chooseMeals(d.raceSlug);
  const race=canonical.entries.find(e=>e.domain==='race' && e.slug===d.raceSlug);
  const rules=forgeStats.raceRules(race);
  for(const key of forgeStats.keys)forgeStats.enter(d,rules,key,Math.min(rules.limits[key].max,value));
}

export async function dualPatronSheet(talentSystem){
  const {api,click,writes,messages}=startClasses(talentSystem);
  click({phase3Class:'cleric'});
  click({phase3ClassMode:'multi'});
  click({phase3Class:'paladin'});
  api.goForgeTab(1);
  const d=api.draft();
  const group=api.patronGroups().find(row=>row.deities.length>2);
  for(const [i,key] of ['cleric','paladin'].entries()){
    click({forgePantheon:group.name});
    click({phase3ClassPatronCard:group.deities[i].slug});
    click({forgeConfirm:key});
  }
  Object.assign(d,{skills:['Stealth','Survival','Athletics','Archery','Shield Use','Alchemy'],
    magicTypes:['Fire Magic','Life Magic','Earth Magic'],patronMagicTypes:{cleric:'Fire Magic',paladin:'Life Magic'},
    affinityRolls:{magic:Object.fromEntries(['fire-magic','water-magic','earth-magic','life-magic'].map(key=>[key,{value:42,locked:true}]))}});
  d.details.name='Vela';
  fillCharacteristics(d);
  Object.assign(d,{socialClass:'skilled',originSlug:'scholar'});
  await fillSkills(api,d);
  await api.saveCharacterFromDraft();
  if(!writes.length) throw Error(messages.join(' '));
  return JSON.parse(JSON.stringify(writes[0][1]));
}

export async function fillSkills(api,d,value=73){
  for(const item of api.selectedAffinityItems(d).filter(i=>i.kind==='skills')){
    await api.affinityAction(d,{op:'confirm',kind:'skills',key:item.key,method:'manual',faces:[value]});
  }
}
