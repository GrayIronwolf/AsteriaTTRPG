// Skill Book reading is a single operation over an authoritative character
// snapshot. The authenticated inventory command commits its result atomically.
import { SKILL_RANKS, slug } from './liveWorkspaceModel.mjs';
import { grantNoviceSkill, advanceOwnedSkill, ownedSkillRecord, skillAffinityCap, earnedSkillRank } from './skillProgressionModel.mjs';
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
  const {progress,rank,requiresReview}=earnedSkillRank(character,skillName);
  if(requiresReview)return {eligible:false,reason:'Earned skill rank requires GM review.'};
  if(rank>=SKILL_RANKS.length)return {eligible:false,reason:'This skill is already Grandmaster.'};
  if(SKILL_RANKS.indexOf(item.skillRank)+1<=rank)
    return {eligible:false,reason:'The book must be a higher rank than the character\'s current skill.'};
  let affinityCap;
  try{affinityCap=skillAffinityCap(character,skillName);}catch(error){return {eligible:false,reason:error.message};}
  if(affinityCap!==null&&rank>=affinityCap)
    return {eligible:false,reason:'Skill Affinity prevents further advancement.'};
  if(progress.pendingTechnique?.options?.length)
    return {eligible:false,reason:'Choose your pending Skill Technique before reading another Skill Book.'};
  return {eligible:true,kind:'advance',skillName,fromRank:SKILL_RANKS[rank-1],toRank:SKILL_RANKS[rank],bookRank:item.skillRank};
}

export function readSkillBookForCharacter(character,inventoryItem,canonicalSkill,trustedBook,{random=Math.random}={}){
  if(!character||typeof character!=='object')throw new Error('Character is unavailable.');
  if(!inventoryItem||typeof inventoryItem!=='object')throw new Error('Skill Book not found.');
  // The trusted book comes from a server-verified catalogue entry or customItems
  // document. An inventory item's own metadata never authorizes learning.
  const canonicalBook=validatedSkillBookDefinition(trustedBook,[canonicalSkill],{authorized:true});
  for(const key of ['skillId','skillName','skillRank']){
    if(String(inventoryItem[key]||'')!==String(canonicalBook[key]||''))
      throw new Error('Inventory Skill Book does not match its trusted definition.');
  }
  if(!inventoryItem.isSkillBook||inventoryItem.isSpellbook)
    throw new Error('This inventory item is not a trusted Skill Book.');
  const preview=skillBookReadingPreview(character,{...canonicalBook,identified:inventoryItem.identified,qty:inventoryItem.qty},canonicalSkill);
  if(!preview.eligible)throw new Error(preview.reason);
  const inventory=Array.isArray(character.inventory)?character.inventory:[];
  const index=inventory.findIndex(row=>row===inventoryItem||(
    row?.instanceId&&row.instanceId===inventoryItem.instanceId));
  if(index<0)throw new Error('Skill Book is no longer in the inventory.');
  const count=Number(inventory[index].qty??1);
  if(!Number.isSafeInteger(count)||count<1)throw new Error('This Skill Book has already been consumed.');
  const learned=preview.kind==='learn'
    ?grantNoviceSkill(character,canonicalSkill)
    :advanceOwnedSkill(character,canonicalSkill,{random});
  character.inventory=inventory.map((row,i)=>i===index?{...row,qty:count-1}:row)
    .filter(row=>Number(row.qty??1)>0);
  return {
    skillName:preview.skillName,kind:preview.kind,
    fromRank:preview.fromRank,toRank:learned.rankName,
    bookRank:preview.bookRank,consumed:1,
    techniquePending:Boolean(learned.progress?.pendingTechnique?.options?.length)
  };
}
