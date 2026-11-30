import { CHARACTERISTICS, characteristicValue, characteristicCap, SKILL_RANKS, skillRankNumber, structuredCloneSafe } from './liveWorkspaceModel.mjs';
import { characterClasses } from './characterClasses.mjs';
import { chosenSpecialisation, specialisationTalentAllowed, specialisationRewardMilestones } from './classSpecialisations.mjs';
import { prerequisiteProblem, rankDefined, saveTalentRank, talentRank } from './talentModel.mjs';

const slug=value=>String(value||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
export const REWARD_LEVELS=[50,60,70,80,90,100];
export const specialisationRewardTier=level=>Math.min(10,Math.floor(Number(level)/10)+1);
export function unclaimedSpecialisationMilestones(character,className) {
  if(!chosenSpecialisation(character,className))return [];
  const claimed=character.specialisationRewards?.[slug(className)] || {};
  return specialisationRewardMilestones(character.level).filter(level=>!Object.hasOwn(claimed,String(level)));
}
export function grantSpecialisationMilestone(character,input,catalog=[]) {
  const {className,talentId,bonusType,bonusKey}=input || {};
  const level=Number(input?.milestone);
  if(!REWARD_LEVELS.includes(level) || !Number.isInteger(level))throw new Error('Invalid specialisation milestone.');
  if(!characterClasses(character).some(name=>slug(name)===slug(className)))throw new Error('Class is not on this character.');
  const selected=chosenSpecialisation(character,className);
  if(!selected)throw new Error('Choose a specialisation for this class first.');
  if(Number(character.level||0)<level)throw new Error('This milestone has not been reached.');
  const classKey=slug(className);
  if(character.specialisationRewards?.[classKey]?.[level])throw new Error('Milestone reward has already been claimed.');
  const talent=catalog.find(t=>t.id===talentId && slug(t.className)===classKey);
  if(!talent || !specialisationTalentAllowed(character,talent) || talent.tier!==specialisationRewardTier(level))
    throw new Error('Select an authored talent for this specialisation milestone tier.');
  if(talentRank(character,talent,catalog)>0)throw new Error('This talent has already been learned.');
  if(!rankDefined(talent,1))throw new Error('This talent rank has not been authored yet.');
  const prerequisite=prerequisiteProblem(character,talent,catalog);
  if(prerequisite)throw new Error(prerequisite);
  let result=structuredCloneSafe(character);
  if(bonusType==='characteristic') {
    if(!CHARACTERISTICS.some(row=>row.key===bonusKey))throw new Error('Unknown characteristic.');
    const previous=characteristicValue(result,bonusKey);
    if(previous>=characteristicCap(result,bonusKey))throw new Error('Characteristic is at its cap.');
    result.characteristics={...result.characteristics,[bonusKey]:previous+1};
    // The existing resource reconciliation recalculates the maximums.
  } else if(bonusType==='skill') {
    const skills=result.skills || result.selectedSkills || [];
    const rows=Array.isArray(skills)?skills:Object.entries(skills).map(([name,value])=>typeof value==='object'?{name,...value}:{name,rank:value});
    const known=rows.find(row=>slug(typeof row==='string'?row:row.name||row.title)===slug(bonusKey));
    if(!known)throw new Error('Skill must already belong to this character.');
    const progress={...(result.skillProgress || {})};
    const skillKey=slug(bonusKey);
    const old=progress[skillKey] || {rank:known.rank||known.rankName||1,successes:0};
    const rank=skillRankNumber(old.rank || old.rankName);
    if(rank>=SKILL_RANKS.length)throw new Error('Skill has reached maximum rank.');
    const upgraded={...old,name:typeof known==='string'?known:known.name||known.title,rank:rank+1,rankName:SKILL_RANKS[rank],successes:0};
    progress[skillKey]=upgraded;
    result.skillProgress=progress;
    if(Array.isArray(result.skills))result.skills=result.skills.map(row=>slug(typeof row==='string'?row:row.name||row.title)===skillKey?{...(typeof row==='object'?row:{name:row}),rank:upgraded.rank,rankName:upgraded.rankName}:row);
    if(Array.isArray(result.selectedSkills))result.selectedSkills=result.selectedSkills.map(row=>slug(typeof row==='string'?row:row.name||row.title)===skillKey?{...(typeof row==='object'?row:{name:row}),rank:upgraded.rank,rankName:upgraded.rankName}:row);
    else if(result.skills && typeof result.skills==='object')result.skills={...result.skills,[bonusKey]:{...(typeof result.skills[bonusKey]==='object'?result.skills[bonusKey]:{}),rank:upgraded.rank,rankName:upgraded.rankName}};
  } else throw new Error('Choose a skill or characteristic bonus.');
  result=saveTalentRank(result,talent,1,catalog);
  result.specialisationRewards={...result.specialisationRewards,[classKey]:{...(result.specialisationRewards?.[classKey]||{}),[level]:{talentId:talent.id,bonusType,bonusKey,specialisationId:selected.id}}};
  return {character:result,talent,level,bonusType,bonusKey};
}
