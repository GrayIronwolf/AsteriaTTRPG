import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {auditLegacySkillPromotion, corroboratedSkillRepair} from '../src/state/skillAffinityReconciliation.mjs';
import {earnedSkillRank, ownedSkillRecord, recordedSkillAffinity} from '../src/state/skillProgressionModel.mjs';
import {SKILL_RANKS,slug} from '../src/state/liveWorkspaceModel.mjs';

function evidence(sheet,name) {
  const record=earnedSkillRank(sheet,name);
  return {owned:record.owned,progress:record.progress,rank:record.rankName || record.progress.rankName || null,affinity:recordedSkillAffinity(sheet,name),
    revision:Number(sheet.coreRevision||0),history:sheet.actionLog||[],corrections:sheet.skillAffinityCorrections||[]};
}

export function reviewableSkills(shared,personal) {
  const a=auditLegacySkillPromotion(shared), b=auditLegacySkillPromotion(personal);
  const rows=new Map([...b,...a].map(row=>[row.key,row]));
  return [...rows.values()].map(row=>{
    const first=evidence(shared,row.name), second=evidence(personal,row.name);
    if(!first.owned || !second.owned)return {...row,legacyShape:false,status:'investigate',reason:'Missing ownership on one character sheet.'};
    const reviewToken=createHash('sha256').update(JSON.stringify([first,second])).digest('hex');
    const same=a.some(r=>r.key===row.key&&r.legacyShape)&&b.some(r=>r.key===row.key&&r.legacyShape)&&
      isDeepStrictEqual(first.progress,second.progress)&&isDeepStrictEqual(first.affinity,second.affinity);
    return {...row,legacyShape:same,status:same?'gm-review-required':'investigate',reviewToken,
      personalRank:second.rank,campaignRank:first.rank,expectedCoreRevision:first.revision};
  });
}

function setOwnedRank(sheet,name,rankName){
  const rank=SKILL_RANKS.indexOf(rankName)+1;
  const source=sheet.skills ?? sheet.selectedSkills ?? sheet.character?.skills;
  const update=item=>({...item,rank,rankName});
  if(Array.isArray(source))sheet.skills=source.map(row=>{
    const item=typeof row==='string'?{name:row}:row;
    return slug(item.name||item.title)===slug(name)?update(item):row;
  });
  else {
    const field=Object.keys(source).find(key=>slug(key)===slug(name));
    sheet.skills={...source,[field]:update(typeof source[field]==='object'?source[field]:{name})};
  }
}

function saveCorrection(tx,snaps,name,rankName,reason,actor,stamp,backup=null){
  const revision=Math.max(...snaps.map(s=>Number(s.data().coreRevision||0)))+1;
  const receipt={skill:name,rankName,reason,reviewedBy:actor,reviewedAt:new Date().toISOString()};
  const key=slug(name);
  for(const snap of snaps){
    const sheet=snap.data(), prior=earnedSkillRank(sheet,name);
    const progress=backup?.progress || prior.progress;
    const rank=SKILL_RANKS.indexOf(rankName)+1;
    setOwnedRank(sheet,name,rankName);
    const originalKey=Object.keys(sheet.skillProgress||{}).find(k=>slug(k)===key) || key;
    const next={...progress,rank,rankName,target:rank===8?0:3};
    const correction={...receipt,previousRank:prior.rankName,previousProgress:prior.progress};
    tx.update(snap.ref,{skills:sheet.skills,skillProgress:{...sheet.skillProgress,[originalKey]:next},
      skillAffinityCorrections:[...(sheet.skillAffinityCorrections||[]),correction],coreRevision:revision,updatedAt:stamp()});
  }
  return receipt;
}

export function reconcileConfirmedRanks(tx,shared,personal,stamp){
  const sheets=[shared,personal];
  // Apply one per call, so every decision uses fresh revisions and evidence.
  for(const [damaged,intact] of [sheets,[personal,shared]]){
    for(const row of auditLegacySkillPromotion(damaged.data())){
      const backup=corroboratedSkillRepair(damaged.data(),intact.data(),row);
      if(backup)return saveCorrection(tx,sheets,row.name,backup.progress.rankName,
        'Legacy renderer overwrite corroborated by independent earned-rank snapshot.','system',stamp,backup);
    }
  }
  return null;
}

export function applyRankReview(tx,shared,personal,review,uid,stamp){
  const row=reviewableSkills(shared.data(),personal.data()).find(row=>row.key===slug(review.skillName));
  const rankName=review.rankName, rank=SKILL_RANKS.indexOf(rankName)+1;
  if(!row?.reviewToken || row.reviewToken!==review.reviewToken || !rank ||
     typeof review.reason!=='string'||review.reason.trim().length<10||review.reason.length>500)
    throw Error('Refresh the audit and record the evidence for the earned rank.');
  if(rank>Math.max(...[row.personalRank,row.campaignRank,row.currentRank].map(r=>SKILL_RANKS.indexOf(r)+1)))
    throw Error('This correction cannot grant advancement.');
  for(const snap of [shared,personal]){
    const saved=earnedSkillRank(snap.data(),row.name);
    const known=ownedSkillRecord(snap.data(),row.name);
    const minimum=[saved.progress.training?.currentRank,saved.progress.pendingTechnique?.rank,
      ...Object.keys(saved.progress.techniquesByRank||{}),...Object.keys(known?.techniquesByRank||{})];
    if(minimum.some(r=>SKILL_RANKS.indexOf(r)+1>rank))throw Error('The selected rank conflicts with recorded training or techniques.');
  }
  // Copy one-sided training and selections across the mirrors. Conflicting
  // evidence stays intact on the two original records until the GM resolves it.
  const left=evidence(shared.data(),row.name).progress, right=evidence(personal.data(),row.name).progress;
  const merged={...left,...right};
  for(const field of ['training','pendingTechnique']){
    if(left[field] && right[field] && !isDeepStrictEqual(left[field],right[field]))
      throw Error('The two sheets contain different '+field+' records. Resolve these before changing earned rank.');
    if(left[field] || right[field])merged[field]=left[field] || right[field];
  }
  const techniques={...left.techniquesByRank,...right.techniquesByRank};
  for(const key of Object.keys(left.techniquesByRank||{})){
    if(right.techniquesByRank?.[key] && !isDeepStrictEqual(left.techniquesByRank[key],right.techniquesByRank[key]))
      throw Error('The sheets record different techniques at '+key+'. Resolve the selection before correcting rank.');
  }
  merged.techniquesByRank=techniques;
  merged.successes=Math.max(Number(left.successes||0),Number(right.successes||0));
  return saveCorrection(tx,[shared,personal],row.name,rankName,review.reason.trim(),uid,stamp,{progress:merged});
}
