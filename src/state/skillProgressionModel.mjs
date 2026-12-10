// Shared, server-callable skill progression helpers.
// The caller remains responsible for authentication, authoritative catalogue
// loading and writing the character in one Firestore transaction.
import { SKILL_RANKS, skillRankFromSaved, slug } from './liveWorkspaceModel.mjs';
import { rankTechniqueOptions, randomTechniqueOffer } from './skillTechniqueModel.mjs';

function skillRows(character) {
  const source=character.skills ?? character.selectedSkills ?? character.character?.skills ?? [];
  if(Array.isArray(source))return source.map(row=>typeof row==='string'?{name:row}:row);
  return Object.entries(source||{}).map(([name,row])=>typeof row==='object'&&row!==null?{name,...row}:{name,rank:row});
}

export function resolveCanonicalSkill(catalog=[],identity='') {
  const key=slug(identity);
  if(!key)return null;
  return (Array.isArray(catalog)?catalog:[]).find(entry=>entry?.domain==='skill'&&
    [entry.id,entry.asteriaIdIndexCode,entry.title,entry.name,entry.slug].some(value=>value&&slug(value)===key))||null;
}

export function ownedSkillRecord(character={},identity='') {
  const key=slug(identity);
  return skillRows(character).find(row=>[row?.name,row?.title,row?.id].some(value=>value&&slug(value)===key))||null;
}

// Named earned ranks take precedence. Historical numeric-only records retain
// the established conversion; ambiguous or invalid records are never rewritten.
export function earnedSkillRank(character={},identity=''){
  const owned=ownedSkillRecord(character,identity);
  const key=slug(owned?.name||owned?.title||identity);
  const progress=Object.entries(character.skillProgress||{}).find(([name])=>slug(name)===key)?.[1]||{};
  const values=[progress.rankName,owned?.rankName,progress.rank,owned?.rank];
  const named=values.map(value=>SKILL_RANKS.find(rank=>rank.toLowerCase()===String(value??'').trim().toLowerCase())).find(Boolean);
  const numeric=values.find(value=>value!==undefined&&value!==null&&value!=='');
  const legacy=!named&&numeric!==undefined;
  const rank=named?SKILL_RANKS.indexOf(named)+1:legacy&&Number.isInteger(Number(numeric))&&Number(numeric)>=1&&Number(numeric)<=8?skillRankFromSaved(numeric):legacy?null:1;
  return {owned,progress,rank,rankName:rank===null?null:SKILL_RANKS[rank-1],modifier:rank===null?null:rank-3,legacy,requiresReview:rank===null};
}
function affinityFor(character,key) {
  const sources=[character.affinityRolls?.skills,character.character?.affinityRolls?.skills,character.skillAffinities];
  for(const source of sources){
    if(!source||typeof source!=='object')continue;
    const matched=Object.entries(source).find(([name])=>slug(name)===key);
    if(matched)return matched[1];
  }
  return null;
}

export function skillAffinityCap(character={},skillName='') {
  const affinity=affinityFor(character,slug(skillName));
  if(!affinity?.locked||affinity.value===''||affinity.value==null)return null;
  const rank=SKILL_RANKS.findIndex(value=>value.toLowerCase()===String(affinity.rank||'').toLowerCase());
  // Unknown ranks must not silently turn into a Novice cap or grant advancement.
  if(rank<0)throw new Error('Skill Affinity rank requires GM review.');
  return rank+1;
}

export function grantNoviceSkill(character,canonicalSkill) {
  if(!character||typeof character!=='object')throw new Error('Character is unavailable.');
  if(!canonicalSkill||canonicalSkill.domain!=='skill')throw new Error('Choose a skill from the trusted Asteria catalogue.');
  const name=String(canonicalSkill.title||canonicalSkill.name||'').trim(),key=slug(name);
  if(!key)throw new Error('Canonical skill name is missing.');
  if(ownedSkillRecord(character,name))throw new Error('Character already knows this skill.');
  const current=character.skillProgress?.[key];
  if(current?.rank||current?.rankName)throw new Error('Existing skill progress requires GM review.');
  const entry={id:canonicalSkill.id||key,name,rank:1,rankName:'Novice'};
  character.skills=[...skillRows(character),entry];
  character.skillProgress={...(character.skillProgress||{}),[key]:{
    ...(current||{}),rank:1,rankName:'Novice',successes:0,target:3,
    training:null,techniquesByRank:{},pendingTechnique:null
  }};
  return {skill:name,rank:1,rankName:'Novice',progress:character.skillProgress[key]};
}

export function advanceOwnedSkill(character,canonicalSkill,{random=Math.random}={}) {
  if(!character||typeof character!=='object')throw new Error('Character is unavailable.');
  if(!canonicalSkill||canonicalSkill.domain!=='skill')throw new Error('Choose a skill from the trusted Asteria catalogue.');
  const name=String(canonicalSkill.title||canonicalSkill.name||'').trim(),key=slug(name);
  const owned=ownedSkillRecord(character,name);
  if(!owned)throw new Error('Skill is not owned by this character.');
  const progress={...(character.skillProgress?.[key]||{})};
  if(progress.pendingTechnique?.options?.length)throw new Error('Select the previously offered technique first.');
  const resolved=earnedSkillRank(character,name);
  if(resolved.requiresReview)throw new Error('Earned skill rank requires GM review.');
  const rank=resolved.rank;
  if(rank>=SKILL_RANKS.length)throw new Error('Skill is already Grandmaster.');
  const cap=skillAffinityCap(character,name);
  if(cap!==null&&rank>=cap)throw new Error('Skill Affinity prevents further advancement.');
  const next=rank+1,rankName=SKILL_RANKS[next-1];
  const options=rankTechniqueOptions(canonicalSkill.body||canonicalSkill.content||'',rankName);
  progress.rank=next;progress.rankName=rankName;progress.successes=0;
  progress.target=next>=SKILL_RANKS.length?0:3;progress.training=null;
  delete progress.techniqueSelectionUnavailable;
  if(options.length>=3)progress.pendingTechnique={rank:rankName,options:randomTechniqueOffer(options,random)};
  else {
    delete progress.pendingTechnique;
    progress.techniqueSelectionUnavailable=rankName;
  }
  character.skillProgress={...(character.skillProgress||{}),[key]:progress};
  const source=character.skills??character.selectedSkills??[];
  const update=row=>{
    const item=typeof row==='string'?{name:row}:row;
    return slug(item?.name||item?.title||item?.id)===key?
      {...item,rank:next,rankName}:row;
  };
  if(Array.isArray(source))character.skills=source.map(update);
  else character.skills=Object.fromEntries(Object.entries(source).map(([k,row])=>[
    k,slug(k)===key?{...(typeof row==='object'&&row!==null?row:{}),name,rank:next,rankName}:row
  ]));
  return {skill:name,rank:next,rankName,progress,techniquePending:Boolean(progress.pendingTechnique)};
}

// Read-only projection of earned, rank-associated technique ownership.
export function ownedRankTechniques(character,identity){
  const resolved=earnedSkillRank(character,identity);
  if(!resolved.owned||resolved.requiresReview)return [];
  const source=resolved.progress.techniquesByRank??resolved.owned.techniquesByRank??resolved.owned.selectedTechniques??{};
  const result=[];
  for(let index=1;index<resolved.rank;index++){
    const rank=SKILL_RANKS[index];
    const selected=Array.isArray(source)?source[index-1]:source[rank]??source[rank.toLowerCase()]??source[index+1];
    if(typeof selected==='string'&&selected.trim())result.push({name:selected,rank});
    else if(selected&&typeof selected==='object'&&selected.learned!==false&&(selected.name||selected.title))result.push({...selected,name:selected.name||selected.title,rank});
  }
  return result;
}

/** Resolve a learned rank selection against its canonical skill and rank.
 * Saved technique descriptions and effect fields never authorize execution.
 * Missing historical definitions remain on the sheet for GM review.
 */
export function resolveOwnedTechnique(character,skillIdentity,techniqueIdentity,rank,catalog=[]){
  const resolved=earnedSkillRank(character,skillIdentity);
  if(!resolved.owned||resolved.requiresReview)throw new Error('Skill ownership or earned rank requires GM review.');
  const key=slug(techniqueIdentity);
  const matches=ownedRankTechniques(character,skillIdentity).filter(row=>row.rank===rank&&key&&[row.id,row.name].some(value=>value&&slug(value)===key));
  if(matches.length!==1)throw new Error('Choose a learned technique at an earned rank.');
  const source=resolveCanonicalSkill(catalog,resolved.owned.id)||resolveCanonicalSkill(catalog,resolved.owned.name||resolved.owned.title||skillIdentity);
  if(!source)throw new Error('Canonical skill definition requires GM review.');
  const selected=matches[0],selectionKey=slug(selected.id||selected.name);
  const definitions=rankTechniqueOptions(source.body||source.content||'',rank).filter(row=>slug(row.id)===selectionKey||(!selected.id&&slug(row.name)===slug(selected.name)));
  if(definitions.length!==1)throw new Error('Canonical technique definition requires GM review.');
  // Optional structured rules are authoritative only when published with the
  // trusted canonical skill. Never copy executable rules from saved selections.
  const allRules=source.techniqueRules??source.metadata?.techniqueRules??{};
  const byRank=allRules?.[rank]??allRules?.[rank.toLowerCase()]??{};
  const configured=byRank?.[selectionKey]??byRank?.[slug(definitions[0].name)]??{};
  if(!configured||typeof configured!=='object'||Array.isArray(configured))
    throw new Error('Canonical technique rules require GM review.');
  const technique={...configured,...definitions[0],metadata:configured.metadata||{}};
  return {skill:source.title||source.name,skillId:source.id||slug(source.title||source.name),earnedRank:resolved.rankName,rank,technique};
}
