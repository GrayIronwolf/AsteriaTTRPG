// The catalogue compiler, Forge, review and save path all resolve these rules.
import { CHARACTERISTICS, characteristicTier } from './liveWorkspaceModel.mjs';
import { dicePool, diceResult } from './diceRollModel.mjs';

export { CHARACTERISTICS, characteristicTier };
export const keys = CHARACTERISTICS.map(stat => stat.key);
export const milestones = [10,30,50,70,90];
export const resources = [
  ['hp','constitution','Health Points','♥'],
  ['sp','endurance','Stamina Points','ϟ'],
  ['mp','wisdom','Mana Points','♦']
];

// Shared with the original size-based creator in app.js.
export const sizeDice={
  tiny:{label:'Tiny',dice:{strength:'2d4',endurance:'2d4',constitution:'2d4',dexterity:'4d6',agility:'4d6',intelligence:'4d6',wisdom:'4d6',charisma:'4d6',luck:'3d6'}},
  small:{label:'Small',dice:{strength:'3d6',endurance:'3d6',constitution:'3d6',dexterity:'4d6',agility:'4d6',intelligence:'4d6',wisdom:'4d6',charisma:'4d6',luck:'3d6'}},
  medium:{label:'Medium',dice:{strength:'4d6',endurance:'4d6',constitution:'4d6',dexterity:'4d6',agility:'4d6',intelligence:'4d6',wisdom:'4d6',charisma:'4d6',luck:'3d6'}},
  large:{label:'Large',dice:{strength:'4d8',endurance:'4d8',constitution:'4d8',dexterity:'3d6',agility:'3d6',intelligence:'4d6',wisdom:'4d6',charisma:'4d6',luck:'3d6'}}
};

const aliases = new Map(CHARACTERISTICS.flatMap(({key,short})=>[[key,key],[short.toLowerCase(),key]]));
export const characteristicKey = value => aliases.get(String(value).toLowerCase().replace(/[^a-z]/g,'')) || '';
const mapped = values => Object.fromEntries(Object.entries(values || {}).map(([k,v])=>[characteristicKey(k),v]).filter(([k])=>k));
export const CHARACTERISTIC_TIER_RULES = [19,39,59,79,99,100].map(maxScore=>({
  maxScore,label:characteristicTier(maxScore).label
}));

function capFor(value){
  const explicit = typeof value==='object' ? value?.maxScore ?? value?.max ?? value?.score : value;
  const text = String(value?.label ?? value ?? '').trim();
  const tier = text.match(/^(?:tier\s*|t)?(0|[1-5]|iv|v|iii|ii|i)\b/i);
  const maximum = Number(explicit);
  if(Number.isSafeInteger(maximum) && explicit!=='' && explicit!=null && maximum>=0){
    return {label:characteristicTier(maximum).label,maxScore:maximum,known:true};
  }
  if(tier){
    const digit=tier[1].toUpperCase();
    const index=Number.isNaN(Number(digit)) ? ['0','I','II','III','IV','V'].indexOf(digit) : Number(digit);
    return {...CHARACTERISTIC_TIER_RULES[index],known:true};
  }
  return {...CHARACTERISTIC_TIER_RULES[5],known:false};
}

export function poolFor(value){
  const m=String(value).trim().match(/^(\d*)d(\d+)$/i);
  if(!m)return null;
  try{return dicePool([{count:Number(m[1]||1),sides:Number(m[2])}])[0];}
  catch{return null;}
}

export function raceRules(entry){
  const m=entry?.metadata || {};
  const pick=(...names)=>[m,entry].flatMap(o=>names.map(k=>o?.[k])).find(v=>v!=null);
  const rows=m.characteristicRows || [];
  const field=(name,...sources)=>({...Object.fromEntries(rows.map(row=>[characteristicKey(row.key),row[name]])),...mapped(pick(...sources))});
  const mods=field('modifier','rollModifiers','roll_modifiers','characteristicModifiers','characteristic_modifiers');
  const caps=field('tierCap','tierCaps','tier_caps','characteristicTierCaps','characteristic_tier_caps');
  const rolls=field('statRoll','statRolls','stat_rolls','characteristicStatRolls','characteristic_stat_rolls');
  const common=pick('characteristicRolls','characteristic_rolls');
  // A family name does not imply a size. Extra Large has no Large fallback.
  const size=[pick('size','raceSize'),m.raceCategory,...(entry?.categoryPath||[])]
    .map(v=>String(v).trim().toLowerCase().replace(/ races?$/,'')).find(k=>Object.hasOwn(sizeDice,k));
  const modifiers={},tierCaps={},statRolls={},limits={};
  for(const key of keys){
    const specific=rolls[key] || (poolFor(common) ? common : '');
    const formula=specific || sizeDice[size]?.dice[key];
    const pool=poolFor(formula);
    const cap=capFor(caps[key]);
    const modifier=Number(mods[key]);
    modifiers[key]=Number.isSafeInteger(modifier) ? modifier : 0;
    tierCaps[key]=cap;
    statRolls[key]=pool ? pool.count+'d'+pool.sides : 'Manual';
    limits[key]={min:pool?.count ?? 0,max:pool ? pool.count*pool.sides : cap.maxScore,
      modifierKnown:mods[key]!=null && Number.isSafeInteger(modifier),
      basis:pool ? (specific ? 'Race' : sizeDice[size].label+' size') : 'Unavailable'};
  }
  return {race:entry?.title || entry?.name || 'Unselected Race',rollFormula:common || 'Individual characteristic rolls',
    modifiers,tierCaps,statRolls,limits};
}

export function baseValue(input,limit){
  if(typeof input!=='number' && (typeof input!=='string' || !/^\d+$/.test(input.trim())))return null;
  const value=Number(input);
  return Number.isSafeInteger(value) && value>=limit.min && value<=limit.max ? value : null;
}

export function finalValue(base,rules,key){
  const raw=baseValue(base,rules.limits[key]);
  if(raw===null)return null;
  return Math.max(0,Math.min(rules.tierCaps[key].maxScore,raw+rules.modifiers[key]));
}

// A retry is the same private dice request. No local random number or 3D
// outcome can stand in for a confirmed response from the dice callable.
export function confirmedRoll(record,formula,id){
  const pool=poolFor(formula);
  if(!pool || !id || record?.id!==id || record.source!=='server-digital' ||
    record.modifier!==0 || record.results?.length!==1 || record.expression!==formula ||
    record.pool?.length!==1 || record.pool[0]?.sides!==pool.sides || record.pool[0]?.count!==pool.count)return false;
  const group=record.results[0];
  if(group?.sides!==pool.sides || group.count!==pool.count || !Array.isArray(group.faces) || group.faces.length!==pool.count)return false;
  try{
    let i=0;
    const check=diceResult({pool:[pool],modifier:0,label:record.label},()=>group.faces[i++],record.at,id);
    return check.total===group.sum && record.subtotal===check.total && record.total===check.total;
  }catch{return false;}
}

export function completed(d,rules,key){
  const r=d.characteristicRolls?.[key];
  if(!r || d.statRequests?.[key] || r.formula!==rules.statRolls[key] || r.value!==d.characteristics[key] ||
    baseValue(r.value,rules.limits[key])===null || typeof r.value!=='number')return false;
  if(r.source==='manual')return true;
  const stat=CHARACTERISTICS.find(row=>row.key===key);
  return r.source==='server-digital' && r.roll?.label==='Character Forge · '+stat.label &&
    confirmedRoll(r.roll,r.formula,r.requestId) && r.roll.total===r.value;
}

export function issue(d,rules){
  const missing=keys.filter(key=>!completed(d,rules,key));
  return missing.length ? 'Complete all nine rolls. '+(9-missing.length)+' of 9 recorded.' : '';
}

export function enter(d,rules,key,raw){
  if(!keys.includes(key) || (d.editCharacterId && !d.pendingCreation) ||
    d.characteristicRolls?.[key]?.source==='server-digital' || d.statRequests?.[key])return;
  const value=baseValue(raw,rules.limits[key]);
  d.characteristicRolls ||= {};
  d.characteristics[key]=value ?? String(raw);
  if(value===null)delete d.characteristicRolls[key];
  else d.characteristicRolls[key]={source:'manual',value,formula:rules.statRolls[key]};
}

// Keep rolls for matching dice, recompute only the modifier and cap. Remember
// incompatible rolls by formula so switching back cannot generate extra rolls.
export function reconcile(d,rules){
  if(d.editCharacterId && !d.pendingCreation)return;
  d.characteristicRolls ||= {};
  d.statRequests ||= {};
  d.statHistory ||= {};
  for(const key of keys){
    const prior=d.characteristicRolls[key],pending=d.statRequests[key];
    const formula=rules.statRolls[key];
    if(prior?.formula===formula || pending?.formula===formula)continue;
    if(!prior && !pending && !d.statHistory[key]?.[formula])continue;
    const history=d.statHistory[key] ||= {};
    if(prior)history[prior.formula]={record:prior};
    if(pending)history[pending.formula]={pending};
    delete d.characteristicRolls[key];
    delete d.statRequests[key];
    delete d.characteristics[key];
    const previous=history[formula];
    if(previous?.record){
      d.characteristicRolls[key]=previous.record;
      d.characteristics[key]=previous.record.value;
    }
    if(previous?.pending)d.statRequests[key]=previous.pending;
  }
}
