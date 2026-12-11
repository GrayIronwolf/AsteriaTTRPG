// Read-only audit of the exact legacy dashboard auto-promotion signature.
// Matching the signature is NOT proof of corruption: a legitimate rank can
// have the same shape after the old renderer overwrote its metadata.
import { SKILL_RANKS, skillRankFromSaved, slug } from './liveWorkspaceModel.mjs';
import { ownedSkillRecord, recordedSkillAffinity, skillProgressKey, skillAffinityCap } from './skillProgressionModel.mjs';

const legacyFields=new Set(['name','rank','rankName','successes','target','updatedAt']);
const legacyRanks = SKILL_RANKS.filter(rank => rank !== 'Expert');

function isUnadvancedRecord(record) {
  if(typeof record==='string')return true;
  // Only the plain Forge ownership record has no independent progression evidence.
  const fields=['name','title','id','rank','rankName','level'];
  return Object.keys(record).every(field=>fields.includes(field)) &&
    [record.rank,record.rankName,record.level].every(value=>[undefined,1,'1','Novice'].includes(value));
}

function hasRecordedActivity(character, key) {
  return (character.actionLog || []).some(row => /skill|book/i.test(row?.type || '') &&
    slug(String(row?.message || '')).includes(key));
}

export function auditLegacySkillPromotion(character={}){
  const source=character.skills ?? character.selectedSkills ?? character.character?.skills ?? [];
  const rows=Array.isArray(source)?source:Object.keys(source);
  const forge=Array.isArray(character.character?.skills)?character.character.skills:[];
  const initial=new Map([...rows,...forge].map(item=>[slug(typeof item==='string'?item:item?.name||item?.title),item]));
  const findings=[];
  for(const item of initial.values()){
    const name=typeof item==='string'?item:item?.name||item?.title;
    if(!name)continue;
    const key=slug(name),owned=ownedSkillRecord(character,name),progress=character.skillProgress?.[skillProgressKey(character,name)];
    if(!owned || character.skillAffinityCorrections?.some(row=>slug(row.skill)===key))continue;
    const earned=skillRankFromSaved(owned.rank??1,owned.rankName||'');
    const current=progress?skillRankFromSaved(progress.rank,progress.rankName||''):earned;
    if(current<=1)continue;
    if(current===earned && (hasRecordedActivity(character,key) || progress?.training || Object.keys(progress?.techniquesByRank||{}).length))continue;
    let cap;
    try{cap=skillAffinityCap(character,name);}catch{continue;}
    if(cap!==current)continue;
    const ownedNovice = isUnadvancedRecord(owned) && isUnadvancedRecord(item) &&
      !character.skillAffinityCorrections?.some(row=>slug(row.skill)===key);
    const legacyShape=ownedNovice && forge.some(row=>slug(typeof row==='string'?row:row?.name)===key) && Number.isInteger(progress?.rank) &&
      legacyRanks[progress.rank-1]===progress.rankName &&
      !hasRecordedActivity(character,key) && Object.keys(progress).every(field=>legacyFields.has(field))&&
      progress.name===name&&progress.successes===0&&progress.updatedAt===''&&
      progress.target===(progress.rank>=7?0:progress.rank*5);
    findings.push({key,name,currentRank:SKILL_RANKS[current-1],recordedOwnedRank:SKILL_RANKS[earned-1],
      maximumRank:SKILL_RANKS[cap-1],legacyShape,status:legacyShape?'gm-review-required':'investigate',
      reason:legacyShape?'Matches legacy renderer signature; independent rank history required.':'Conflicting earned-rank records; preserve until reviewed.'});
  }
  return findings;
}

/** Explicit GM review only. Caller must verify authorization and both mirrors.
 * Never infer a reset from matching affinity alone. */
export function correctReviewedLegacySkill(character,{skillName,expectedRank,reason}={}){
  const key=slug(skillName), finding=auditLegacySkillPromotion(character).find(row=>row.key===key);
  if(typeof reason!=='string'||reason.trim().length<10||reason.length>500)
    throw new Error('Record the GM evidence for the correction (10–500 characters).');
  if(!finding || !finding.legacyShape || finding.currentRank!==expectedRank)
    throw new Error('Skill is not an unchanged legacy promotion candidate. Review its history.');
  const field=skillProgressKey(character,skillName),progress=character.skillProgress[field];
  const corrected={...progress,rank:1,rankName:'Novice',successes:0,target:3,
    training:null,techniquesByRank:{},pendingTechnique:null};
  character.skillProgress={...character.skillProgress,[field]:corrected};
  return {skill:finding.name,previousRank:finding.currentRank,rankName:'Novice',reason:reason.trim()};
}

// An untouched earned-rank snapshot on the other mirror can independently
// corroborate the rank. A cap match on both mirrors alone cannot.
export function corroboratedSkillRepair(damaged, intact, finding) {
  if(!finding.legacyShape || Number(damaged.coreRevision||0)!==Number(intact.coreRevision||0))return null;
  const name=finding.name, key=finding.key, saved=intact.skillProgress?.[skillProgressKey(intact,name)];
  const owned=ownedSkillRecord(intact,name);
  if(!saved || !owned || !SKILL_RANKS.includes(saved.rankName) ||
     saved.rank!==SKILL_RANKS.indexOf(saved.rankName)+1 ||
     !Object.hasOwn(saved,'training') || !Object.hasOwn(saved,'techniquesByRank') ||
     !Object.hasOwn(saved,'pendingTechnique') || hasRecordedActivity(damaged,key))return null;
  if(saved.rank!==skillRankFromSaved(owned.rank??1,owned.rankName) ||
     saved.rank>=SKILL_RANKS.indexOf(finding.currentRank)+1)return null;
  const original=recordedSkillAffinity(intact,name), legacy=recordedSkillAffinity(damaged,name);
  if(!original || !legacy || Number(original.value)!==Number(legacy.value) || original.rank!==legacy.rank)return null;
  return {progress:saved,owned};
}
