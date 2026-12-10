import {resetTechniqueRest} from './skillTechniqueModel.mjs';
import { characterClasses } from './characterClasses.mjs';
export { characterClasses } from './characterClasses.mjs';
import { resourcePair } from './resourceValues.mjs';
import { reconcileResources } from './resourceEngine.mjs';
import { effectIsActive } from './effectsEngine.mjs';
export const talentKey = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const identity = value => talentKey(value).replaceAll('-','');
export { identity as talentIdentity };
export const talentMeta = (entry,key) => Object.entries(entry.metadata || entry).find(([name])=>identity(name)===identity(key))?.[1];
export const plainTalentText = value => String(value || '').replace(/\*|`/g,'').trim();
const clone = value => JSON.parse(JSON.stringify(value));
const roman = {I:1,II:2,III:3,IV:4,V:5};

export function rankSections(body='') {
  return Object.fromEntries([...String(body).matchAll(/^##\s+Rank\s+(\d+|IV|III|II|I|V)\b[^\n]*\n([\s\S]*?)(?=^##\s|$(?![\s\S]))/gm)].map(m=>[Number(m[1])||roman[m[1]],m[2].trim()]));
}
export const rankEffects = body => (String(body || '').match(/^### Effects\s*\n([\s\S]*?)(?=^### (?!#)|$(?![\s\S]))/m)?.[1] || body || '').trim();
export const rankDefined = (talent,rank) => Boolean(talent.ranks?.[rank]) && !/^Information coming soon\.?$/i.test(plainTalentText(rankEffects(talent.ranks[rank])));

export function buildTalentCatalog(character={},entries=[]) {
  const classes=characterClasses(character).map(identity), found=new Map();
  for(const entry of entries) {
    if(String(entry.type || talentMeta(entry,'type')).toLowerCase()!=='talent') continue;
    const className=entry.className || talentMeta(entry,'className') || talentMeta(entry,'classSlug');
    const name=entry.title || entry.name;
    if(!name || !className || !classes.includes(identity(className))) continue;
    const id=`${talentKey(className)}:${talentKey(name)}`, body=entry.content || entry.body || '', ranks=rankSections(body);
    // Keep the authored class page when a second, older placeholder has the same name.
    if(found.has(id) && Object.keys(found.get(id).ranks).length>=Object.keys(ranks).length) continue;
    found.set(id,{id,sourceId:entry.id || entry.slug || '',name,className,body,ranks,
      tier:Number(String(talentMeta(entry,'talentTier') || talentMeta(entry,'tier') || entry.talentTier || entry.filters?.talentTier || 1).match(/(?:10|[1-9])/)?.[0] || 1),
      maxRank:Math.min(5,Math.max(1,Number(talentMeta(entry,'ranks') || 5))),
      specialisationId:talentMeta(entry,'specialisationId') || talentMeta(entry,'specialisation') || talentMeta(entry,'specializationId') || talentMeta(entry,'specialization') || '',
      type:talentMeta(entry,'abilityType') || (/passive/i.test(talentMeta(entry,'cooldown'))?'Passive':'Active'),
      prerequisite:talentMeta(entry,'prerequisite') || 'None',summary:entry.summary || '',image:entry.imagePath || talentMeta(entry,'image') || '',metadata:entry.metadata || {},sourceOrder:Number(talentMeta(entry,'sourceOrder') || 99999)});
  }
  return [...found.values()].sort((a,b)=>classes.indexOf(identity(a.className))-classes.indexOf(identity(b.className)) || a.tier-b.tier || a.sourceOrder-b.sourceOrder || a.name.localeCompare(b.name));
}
function savedRows(value) {
  if(Array.isArray(value)) return value.map(row=>typeof row==='string'?{name:row}:row).filter(Boolean);
  if(!value || typeof value!=='object') return [];
  return Object.entries(value).map(([name,row])=>row && typeof row==='object'?{name,...row}:{name,rank:row===true?1:Number(row)||0});
}
export function ownedTalents(character={},catalog=[]) {
  const found=new Map();
  for(const source of [character,character.character || {}]) for(const field of ['talents','unlockedTalents','classTalents','selectedTalents']) for(const row of savedRows(source[field])) {
    if(row.unlocked===false || row.purchased===false || row.locked===true || ['locked','available','unpurchased'].includes(row.state)) continue;
    const suffix=String(row.name || row.title || '').match(/\s+(?:[-–—]\s*)?Rank\s+(IV|III|II|I|V|[1-5])$/i);
    const ownedName=suffix?String(row.name || row.title).slice(0,suffix.index).trim():row.name || row.title;
    const rankValue=row.rank ?? row.currentRank ?? row.highestRank ?? suffix?.[1] ?? 1;
    const rank=Math.min(5,Math.max(0,Math.floor(Number(rankValue) || roman[String(rankValue).toUpperCase()] || 0)));
    if(!rank) continue;
    // A legacy unqualified name belongs to the first matching class, not every
    // class in a multiclass character. This prevents free duplicate Mana Wells.
    const storedId=row.id || ownedName;
    const qualifiedClass=String(storedId || '').match(/^(?!talent:)([^:]+):[^:]+$/)?.[1];
    const classHint=row.className || qualifiedClass;
    const talent=catalog.find(t=>(storedId===t.id || storedId===t.sourceId) &&
      (!row.className || identity(row.className)===identity(t.className)))
      || catalog.find(t=>identity(ownedName)===identity(t.name) &&
        (!classHint || identity(classHint)===identity(t.className)));
    const className=talent?.className || classHint || characterClasses(character)[0] || '';
    const id=talent?.id || row.id || (qualifiedClass && storedId) || `${talentKey(className || 'legacy')}:${talentKey(ownedName)}`;
    if(!found.has(id) || found.get(id).rank<rank)
      found.set(id,{...row,...talent,className,id,rank,unlocked:true,name:talent?.name || ownedName});
  }
  return [...found.values()];
}
export const talentRank = (character,talent,catalog=[talent]) => ownedTalents(character,catalog).find(row=>row.id===talent.id)?.rank || 0;
export function saveTalentRank(character,talent,rank,catalog) {
  const rows=[...ownedTalents(character,catalog).filter(row=>row.id!==talent.id),{...talent,rank,unlocked:true}], records={};
  const compact=rows.map(({body,ranks,metadata,summary,...row})=>{records[records[row.name]?row.id:row.name]=row;return row;});
  return {...character,talents:records,unlockedTalents:compact};
}
export function prerequisiteProblem(character,talent,catalog) {
  const text=plainTalentText(talent.prerequisite);
  if(!text || /^(none\.?|n\/a)$/i.test(text)) return '';
  const match=text.match(/^(.+?)\s+Rank\s+(\d+|IV|III|II|I|V)$/i);
  if(!match) return `Prerequisite requires GM review: ${text}.`;
  const required=catalog.find(t=>identity(t.name)===identity(match[1]) && identity(t.className)===identity(talent.className));
  return required && talentRank(character,required,catalog)>=(Number(match[2]) || roman[match[2].toUpperCase()])?'':`Requires ${text}.`;
}
export function talentEffectActive(effect,clock={}) {
  return effectIsActive(effect,clock);
}

export function reconcileTalentEffects(character,catalog=[],options={}) {
  let next=clone(character);
  const owned=ownedTalents(character,catalog);
  const multiplier=Math.max(1,...owned.filter(row=>['cleric:mana-well','spellblade:mana-well'].includes(row.id)).map(row=>row.rank*3));
  const bloodRank=owned.find(row=>row.id==='bloodhunter:blood-control')?.rank || 0;
  const zealRank=owned.find(row=>['paladin:paladin-s-zeal','paladin:zeal'].includes(row.id))?.rank || 0;
  if(zealRank && next.zp===undefined) next.zp=[0,zealRank>=4?15:10];
  next.talentResourceEffects=[{id:'talent:mana-well',name:'Mana Well',target:'mp.maximum',operation:'MULTIPLY',value:multiplier},{id:'talent:blood-control',name:'Blood Control',target:'bp.maximum',operation:'ADD',value:bloodRank*5},...(zealRank?[{id:'talent:zeal',name:'Zeal',target:'zp.maximum',operation:'SET',value:zealRank>=4?15:10}]:[])];
  next=reconcileResources(next,options);
  if(options.grantIncrease && next.mp) {
    const base=next.resourceState.mp?.baseMaximum || 0;
    const increase=Math.max(0,base*(multiplier-(character.talentResourceState?.mp?.multiplier || 1)));
    next.mp=[Math.min(resourcePair(next.mp)[1],resourcePair(next.mp)[0]+increase),resourcePair(next.mp)[1]];
  }
  next.talentResourceState={...next.talentResourceState};
  for(const [key,mult,addition] of [['mp',multiplier,0],['bp',1,bloodRank*5]]) if(next.resourceState[key]) next.talentResourceState[key]={...next.resourceState[key],multiplier:mult,addition};
  next.talentEffects=(character.talentEffects || []).map(effect=>({...effect,expired:!talentEffectActive(effect,options)}));
  next.acModifiers=[...(Array.isArray(character.acModifiers)?character.acModifiers:[]).filter(row=>row.sourceType!=='class-talent'),...next.talentEffects.filter(effect=>!effect.expired && effect.ac).map(effect=>({id:`talent:${effect.id}`,name:effect.name,source:effect.name,sourceType:'class-talent',type:'AC_MODIFIER',value:effect.ac,active:true}))];
  next.talentRestBonus=(owned.find(row=>row.id==='spellblade:mystic-recovery')?.rank || 0)*.1;
  const mind=owned.find(row=>row.id==='cleric:fortified-mind');
  next.talentSavingThrows=mind?[{source:'Fortified Mind',value:mind.rank+1,against:['Fear','Psychic effects','Magical mental influence']}]:[];
  next.talentStateVersion=1;
  return next;
}
export function resetTalentRest(character,type) {
  const next=resetTechniqueRest(clone(character),type);
  next.talentUsage=Object.fromEntries(Object.entries(next.talentUsage || {}).map(([id,use])=>[id,use.reset==='short-rest' || type==='long' && use.reset==='long-rest'?{...use,count:0,readyAt:0,readyRound:0}:use]));
  next.talentEffects=(next.talentEffects || []).map(effect=>(effect.encounterId || effect.duration==='short-rest' || type==='long'&&effect.duration==='long-rest'?{...effect,ended:true}:effect));
  return next;
}
export function prepareForgeTalents(existing,next,entries) {
  const result={...next,talentEffects:existing?.talentEffects || [],talentUsage:existing?.talentUsage || {},talentResourceState:{},resourceState:{...existing?.resourceState},resourceDefinitions:{...existing?.resourceDefinitions},resources:{...existing?.resources},conditions:existing?.conditions || [],activeEffects:existing?.activeEffects || []};
  for(const key of ['effects','acModifiers','specialDamage','soulDamage','restState','techniqueUsage','coreRevision','coreStateVersion','zp','patronEffects','campaignEffects']) if(existing?.[key]!==undefined) result[key]=clone(existing[key]);
  const catalog=buildTalentCatalog(result,entries);
  for(const row of ownedTalents(existing || {},catalog)) Object.assign(result,saveTalentRank(result,row,row.rank,catalog));
  for(const key of ['hp','sp','mp','bp']) if((existing?.resourceState?.[key] || existing?.talentResourceState?.[key]) && result[key]) {
    const maximum=resourcePair(result[key])[1];
    if(existing?.talentResourceState?.[key]) result.talentResourceState[key]={...existing.talentResourceState[key],baseMaximum:maximum,maximum};
    result.resourceState[key]={...result.resourceState[key],baseMaximum:maximum,maximum};
    result[key]=[resourcePair(existing[key])[0],maximum];
  }
  return reconcileTalentEffects(result,catalog,{grantIncrease:true});
}
