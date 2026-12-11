import {randomInt} from 'node:crypto';
import {diceResult} from '../src/state/diceRollModel.mjs';
import {ownedSkillRecord, recordedSkillAffinity, resolveCanonicalSkill, skillAffinityFromRoll} from '../src/state/skillProgressionModel.mjs';
import {slug} from '../src/state/liveWorkspaceModel.mjs';
import {isCampaignMember, isLinkedCharacter, readCampaignMember} from './characterPermissions.mjs';

function id(value) {
  if(typeof value !== 'string' || !/^[\w-]{1,160}$/.test(value)) throw Error('Invalid character link.');
  return value;
}

export async function rollCharacterAffinity(db, uid, args, requestId, catalog, stamp, die=sides=>randomInt(1,sides+1)) {
  const [campaignId, characterId, name, personalOnly] = args;
  const skill = resolveCanonicalSkill(catalog,name);
  if(!uid || args.length!==4 || typeof personalOnly!=='boolean' || (personalOnly && campaignId!=='personal') || !skill)
    throw Error('Choose a learned skill to roll its affinity.');
  const key = slug(skill.title);
  return db.runTransaction(async tx=>{
    const campaignRef = (cid, cidChar)=>db.doc('campaigns/'+id(cid)+'/characters/'+id(cidChar));
    const selected = personalOnly ? null : await tx.get(campaignRef(campaignId,characterId));
    if(selected && (!selected.exists || selected.data().ownerUid!==uid))throw Error('Only the character owner can roll affinity.');
    const sourceId = id(selected?.data()?.sourceCharacterId || characterId);
    const owner = await tx.get(db.doc('users/'+uid+'/characters/'+sourceId));
    if(!owner.exists || owner.data().ownerUid!==uid || !ownedSkillRecord(owner.data(),skill.title))
      throw Error('The owner sheet must contain the learned skill.');
    const sheet=owner.data();
    const links={...sheet.campaignCharacterIds};
    for(const cid of [...(sheet.linkedCampaignIds||[]),sheet.sharedCampaignId].filter(Boolean))links[cid] ||= sourceId;
    if(selected){
      if(links[campaignId] && sheet.campaignCharacterIds?.[campaignId] && links[campaignId]!==characterId)
        throw Error('Character links disagree. Ask the GM to review the character.');
      links[campaignId]=characterId;
    }
    const mirrors=[owner];
    for(const [cid, sharedId] of Object.entries(links)){
      const shared = selected && cid===campaignId ? selected : await tx.get(campaignRef(cid,sharedId));
      if(!shared.exists || (shared.data().status && shared.data().status!=='linked')){
        if(selected && cid===campaignId)throw Error('Character is no longer linked.');
        continue;
      }
      const campaign=await tx.get(db.doc('campaigns/'+id(cid)));
      const member=await readCampaignMember(tx,db,cid,campaign.data(),uid);
      if(!campaign.exists || !isCampaignMember(campaign.data(),uid,member,cid) ||
          shared.data().ownerUid!==uid || (shared.data().sourceCharacterId||sharedId)!==sourceId ||
          !isLinkedCharacter(campaign.data(),sharedId,shared.data(),cid))throw Error('Character linkage requires GM review.');
      if(!ownedSkillRecord(shared.data(),skill.title)){
        if(selected && cid===campaignId)throw Error('Skill is not learned on this campaign character.');
        continue;
      }
      mirrors.push(shared);
    }
    const receipt=db.doc('skillAffinityReceipts/'+id(uid)+'/characters/'+sourceId+'/skills/'+key);
    const previous=await tx.get(receipt);
    let affinity=previous.data()?.affinity || null;
    for(const snap of mirrors){
      const record=recordedSkillAffinity(snap.data(),skill.title);
      if(record && affinity && (Number(record.value)!==Number(affinity.value)||record.rank!==affinity.rank))
        throw Error('Historical Skill Affinity records disagree. Ask the GM to review them.');
      affinity ||= record;
    }
    if(!affinity){
      const roll=diceResult({pool:[{sides:100,count:1}],modifier:0,label:'Skill Affinity'},die,Date.now(),requestId);
      affinity={...skillAffinityFromRoll(roll.total),rollId:roll.id,rolledAt:roll.at};
    }
    if(!previous.exists)tx.set(receipt,{skill:skill.title,affinity});
    for(const snap of mirrors){
      if(!snap.data().skillAffinityResults?.[key]){
        tx.update(snap.ref,{['skillAffinityResults.'+key]:affinity,updatedAt:stamp()});
      }
    }
    return {ok:true,affinity};
  });
}
