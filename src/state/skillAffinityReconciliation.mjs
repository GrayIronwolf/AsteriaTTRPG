// Read-only audit of the exact legacy dashboard auto-promotion signature.
// Matching the signature is NOT proof of corruption: a legitimate rank can
// have the same shape after the old renderer overwrote its metadata.
import { SKILL_RANKS, skillRankFromSaved, slug } from './liveWorkspaceModel.mjs';
import { ownedSkillRecord, skillAffinityCap } from './skillProgressionModel.mjs';

const legacyFields=new Set(['name','rank','rankName','successes','target','updatedAt']);
export function auditLegacySkillPromotion(character={}){
  const initial=character.character?.skills;
  if(!Array.isArray(initial))return [];
  const findings=[];
  for(const item of initial){
    const name=typeof item==='string'?item:item?.name||item?.title;
    if(!name)continue;
    const key=slug(name),owned=ownedSkillRecord(character,name),progress=character.skillProgress?.[key];
    if(!owned||!progress)continue;
    const earned=skillRankFromSaved(owned.rank??1,owned.rankName||'');
    const current=skillRankFromSaved(progress.rank,progress.rankName||'');
    if(earned!==1||current<=1)continue;
    let cap;
    try{cap=skillAffinityCap(character,name);}catch{continue;}
    if(cap!==current)continue;
    const legacyShape=Object.keys(progress).every(field=>legacyFields.has(field))&&
      progress.name===name&&progress.successes===0&&progress.updatedAt===''&&
      progress.target===(progress.rank>=7?0:progress.rank*5);
    findings.push({key,name,currentRank:SKILL_RANKS[current-1],recordedOwnedRank:SKILL_RANKS[earned-1],
      maximumRank:SKILL_RANKS[cap-1],legacyShape,status:'gm-review-required',
      reason:legacyShape?'Matches legacy renderer signature; independent rank history required.':'Conflicting earned-rank records; preserve until reviewed.'});
  }
  return findings;
}
