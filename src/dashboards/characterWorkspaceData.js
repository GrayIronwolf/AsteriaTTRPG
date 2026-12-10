import { ownedSpellRecords, describeOwnedSpell, ownedSpellCosts } from '../state/combatRules.mjs';
import { buildTalentCatalog, characterClasses, ownedTalents, talentRank as savedTalentRank } from '../state/talentModel.mjs';
import { SKILL_RANKS, normalizeInventoryItems, slug } from '../state/liveWorkspaceModel.mjs';
import { getMarketPrice, getMarketValue } from '../systems/items/marketPricing.mjs';
import { magicElementImage } from '../data/magicElementSymbols.mjs';
import { skillAffinityCap, earnedSkillRank, ownedRankTechniques } from '../state/skillProgressionModel.mjs';
import { knownMagicElements } from '../state/characterIntegrityModel.mjs';

export function list(value) {
  if(Array.isArray(value)) return value;
  if(!value || typeof value !== 'object') return [];
  return Object.entries(value).map(([name, record]) => typeof record === 'object' ? { name, ...record } : { name, rank:record });
}

export { characterClasses } from '../state/talentModel.mjs';
function universalEntries(type) {
  return (window.ASTERIA_UNIVERSAL_COMPENDIUM_INDEX?.entries || []).filter(entry => String(entry.type || entry.metadata?.type || '').toLowerCase() === type);
}
export function talentCatalog(character = {}) { return buildTalentCatalog(character, universalEntries('talent')); }
export function talentRank(character, talent) { return savedTalentRank(character, talent, talentCatalog(character)); }
export function unlockedClassTalents(character = {}) { return ownedTalents(character, talentCatalog(character)); }

export function selectedSkills(character = {}, catalog=universalEntries('skill')) {
  const byName=new Map(catalog.map(entry=>[slug(entry.title||entry.name),entry]));
  const raw=character.skills ?? character.selectedSkills ?? character.character?.skills ?? [];
  return list(raw).filter(skill=>skill!=null).map((saved,index)=>{
    const skill=typeof saved==='string'?{name:saved}:saved;
    const name=skill.name || skill.title || String(skill);
    const entry=byName.get(slug(name));
    const resolved=earnedSkillRank(character,name);
    const {progress,rank,rankName,requiresReview}=resolved;
    const affinitySources=[character.affinityRolls?.skills,character.character?.affinityRolls?.skills];
    const affinityRecord=affinitySources.map(source=>source?.[slug(name)] || source?.[name]).find(Boolean);
    let maximumRank=null, affinityNotice=requiresReview?'Earned skill rank requires GM review.':'';
    try { maximumRank=skillAffinityCap(character,name); }
    catch(error) { affinityNotice=[affinityNotice,error.message].filter(Boolean).join(' '); }
    return {
      id:entry?.id || skill.id || slug(name) || `skill-${index}`, name, rank, rankName, requiresReview,
      primaryStat:skill.primaryStat||skill.characteristic||skill.stat||entry?.metadata?.primaryStat||
        entry?.metadata?.characteristic||entry?.primaryStat||entry?.characteristic||'',
      successes:Number(progress.successes || 0), target:Number(progress.target ?? (rank>=SKILL_RANKS.length?0:rank*5)),
      maximumRank, affinityNotice, affinityValue:affinityRecord?.locked?affinityRecord.value:null,
      techniquesByRank:Object.fromEntries(ownedRankTechniques(character,name).map(technique=>[technique.rank,technique])),
      techniqueUsage:character.techniqueUsage||{},
      pendingTechnique:progress.pendingTechnique||null,
      techniqueSelectionUnavailable:progress.techniqueSelectionUnavailable||null,
      training:progress.training||null,
      category:entry?.metadata?.category || entry?.category || skill.category || 'Skill',
      summary:entry?.summary || entry?.metadata?.summary || skill.summary || 'Skill information coming soon.',
      catalogId:entry?.id,
      description:skill.description || '',
      costs:skill.costs||skill.resourceCosts||skill.resources||entry?.metadata?.costs,
      hpCost:skill.hpCost??entry?.metadata?.hpCost,
      spCost:skill.spCost??entry?.metadata?.spCost,
      mpCost:skill.mpCost??entry?.metadata?.mpCost,
      body:entry?.body || entry?.content || ''
    };
  }).filter(skill=>skill.name);
}

export function knownMagic(character = {}) {
  return knownMagicElements(character);
}

export function knownSpells(character = {}) {
  const catalog=universalEntries('spell');
  return ownedSpellRecords(character).map(spell=>{
    const record=describeOwnedSpell(spell,catalog),{source:entry,fields,name,rank,key}=record;
    const element=spell.element||spell.magicType||fields.magicalElement||fields.element||fields.magicType||'Unaligned';
    let costs={},costProblem='';
    try{costs=ownedSpellCosts(record);}catch(error){costProblem=error.message;}
    return {
      id:key,key,name,rank,element,costs,cost:costs,costProblem,
      image:spell.image||entry?.imagePath||entry?.metadata?.image||magicElementImage(element),
      summary:spell.summary||entry?.summary||'Spell information coming soon.',
      body:entry?.body||entry?.content||'',fields
    };
  });
}

export function inventoryItems(character = {}) {
  return normalizeInventoryItems(list(character.inventory),character).map((item,index)=>{
    return {
      id:item.id,
      name:item.name || `Item ${index+1}`, trueName:item.trueName, basicName:item.basicName, identified:item.identified, storageId:item.storageId, storageSlot:item.storageSlot,
      isSkillBook:item.isSkillBook, skillId:item.skillId, skillName:item.skillName, skillRank:item.skillRank,
      isSpellbook:item.isSpellbook, spell:item.spell, qty:Number(item.qty ?? item.quantity ?? 1), image:item.image || '',
      type:item.type || item.itemType || item.category || 'Item', rarity:item.rarity || item.itemClass || 'Common',
      marketValue:getMarketValue(item), marketPrice:getMarketPrice(item), pricingNeedsCompletion:Boolean(item.pricingNeedsCompletion),
      weight:Number(item.weight ?? item.unitWeight ?? item.metadata?.weight ?? 0),
      equipped:Boolean(item.equipped), equippedSlot:item.equippedSlot || item.slot || '', allowedSlots:item.allowedSlots || window.AsteriaInventory?.inferSlots?.(item) || [],
      effect:item.effect || item.effects || null, location:item.location, charges:item.charges, stackable:item.stackable, unique:item.unique, maxStack:item.maxStack, locked:Boolean(item.locked), bound:Boolean(item.bound), questItem:Boolean(item.questItem), raw:item
    };
  });
}

export function raceTraits(character = {}) {
  return list(character.racialTraits || character.raceTraits || character.raceData?.traits || character.character?.race?.traits).map((trait,index)=>({
    id:trait.id || slug(trait.name||trait.title) || `trait-${index}`, name:trait.name || trait.title || `Racial Trait ${index+1}`,
    description:trait.description || trait.summary || 'Racial trait information coming soon.', effects:trait.effects || trait.effect || []
  }));
}

export function quests(character = {}, partyWorkspace = {}) {
  const rows=[...list(partyWorkspace.questLog),...list(character.quests || character.questLog)];
  const map=new Map();
  rows.forEach((quest,index)=>{
    const record=quest && typeof quest==='object' ? quest : {};
    const name=record.name||record.title||String(quest);
    const id=String(record.id||record.slug||slug(name)||index);
    map.set(id,{
      ...record,
      id,
      name,
      title:record.title||name,
      description:record.description||record.objective||record.detail||'',
      status:record.status||'Active',
      objectives:list(record.objectives),
      reward:record.reward||{},
      rewardClaimedAt:record.rewardClaimedAt||null,
      rewardTransactionId:record.rewardTransactionId||'',
      rewardStatus:record.rewardStatus||''
    });
  });
  return [...map.values()];
}

export function classTalentGroups(character = {}) {
  const catalog=talentCatalog(character);
  return characterClasses(character).map(className=>({className,talents:catalog.filter(talent=>slug(talent.className)===slug(className))})).filter(group=>group.talents.length);
}
