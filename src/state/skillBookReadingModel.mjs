// Skill Book reading is a single operation over an authoritative character
// snapshot. The authenticated inventory command commits its result atomically.
import { SKILL_RANKS, skillRankFromSaved, slug } from './liveWorkspaceModel.mjs';
import { grantNoviceSkill, advanceOwnedSkill, ownedSkillRecord } from './skillProgressionModel.mjs';
import { isSkillBookLike, validatedSkillBookDefinition } from './skillBookModel.mjs';

export function skillBookReadingPreview(character={},item={},canonicalSkill={}){
  const skillName=String(canonicalSkill.title||canonicalSkill.name||'').trim();
  if(!skillName||canonicalSkill.domain!=='skill')return {eligible:false,reason:'Skill Book has no trusted Asteria skill.'};
  if(item.identified===false)return {eligible:false,reason:'Identify this Skill Book before reading it.'};
  if(!isSkillBookLike(item)||!SKILL_RANKS.includes(item.skillRank))
    return {eligible:false,reason:'Invalid Skill Book definition.'};
  if(!Number.isSafeInteger(Number(item.qty??1))||Number(item.qty??1)<1)
    return {eligible:false,reason:'This Skill Book has already been consumed.'};
  const name=String(item.skillName||'');
  if((item.skillId&&String(item.skillId)!==String(canonicalSkill.id||''))||
    (name&&slug(name)!==slug(skillName)))
    return {eligible:false,reason:'Skill Book definition does not match its catalogue skill.'};
  const known=ownedSkillRecord(character,skillName);
  if(!known)return {eligible:true,kind:'learn',skillName,fromRank:null,toRank:'Novice',bookRank:item.skillRank};
  const progress=character.skillProgress?.[slug(skillName)]||{};
  const rank=skillRankFromSaved(progress.rank||known.rank,progress.rankName||known.rankName||'');
  if(rank>=SKILL_RANKS.length)return {eligible:false,reason:'This skill is already Grandmaster.'};
  if(SKILL_RANKS.indexOf(item.skillRank)+1<=rank)
    return {eligible:false,reason:'The book must be a higher rank than the character\'s current skill.'};
  if(progress.pendingTechnique?.options?.length)
    return {eligible:false,reason:'Choose your pending Skill Technique before reading another Skill Book.'};
  return {eligible:true,kind:'advance',skillName,fromRank:SKILL_RANKS[rank-1],toRank:SKILL_RANKS[rank],bookRank:item.skillRank};
}

export function readSkillBookForCharacter(character,inventoryItem,canonicalSkill,{random=Math.random}={}){
  if(!character||typeof character!=='object')throw new Error('Character is unavailable.');
  if(!inventoryItem||typeof inventoryItem!=='object')throw new Error('Skill Book not found.');
  // The caller must resolve the book from a trusted catalogue/customItems record
  // before invoking this function; supplied browser metadata is never sufficient.
  const canonicalBook=validatedSkillBookDefinition(inventoryItem,[canonicalSkill],{authorized:true});
  const preview=skillBookReadingPreview(character,canonicalBook,canonicalSkill);
  if(!preview.eligible)throw new Error(preview.reason);
  const learned=preview.kind==='learn'
    ?grantNoviceSkill(character,canonicalSkill)
    :advanceOwnedSkill(character,canonicalSkill,{random});
  const inventory=Array.isArray(character.inventory)?character.inventory:[];
  const index=inventory.findIndex(row=>row===inventoryItem||(
    row?.instanceId&&row.instanceId===inventoryItem.instanceId));
  if(index<0)throw new Error('Skill Book is no longer in the inventory.');
  const count=Number(inventory[index].qty??1);
  if(!Number.isSafeInteger(count)||count<1)throw new Error('This Skill Book has already been consumed.');
  character.inventory=inventory.map((row,i)=>i===index?{...row,qty:count-1}:row)
    .filter(row=>Number(row.qty??1)>0);
  return {
    skillName:preview.skillName,kind:preview.kind,
    fromRank:preview.fromRank,toRank:learned.rankName,
    bookRank:preview.bookRank,consumed:1,
    techniquePending:Boolean(learned.progress?.pendingTechnique?.options?.length)
  };
}
