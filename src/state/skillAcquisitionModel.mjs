// Player-requested skill acquisition state; used only after authenticated
// server-side permission checks and canonical catalogue resolution.
import {slug} from './liveWorkspaceModel.mjs';
import {ownedSkillRecord} from './skillProgressionModel.mjs';

const MAX_HISTORY=80;
const requests=character=>Array.isArray(character.skillAcquisitionRequests)?character.skillAcquisitionRequests:[];
const validText=value=>typeof value==='string'&&value.trim().length>0&&value.length<=160;

export function requestNewSkill(character={},canonicalSkill={},requestId='',ownerUid=''){
  const skillName=String(canonicalSkill.title||canonicalSkill.name||'').trim();
  if(canonicalSkill.domain!=='skill'||!validText(skillName)||!validText(requestId)||!validText(ownerUid))
    throw new Error('Invalid new-skill request.');
  if(ownedSkillRecord(character,skillName))throw new Error('This character already knows that skill.');
  const pending=requests(character).find(row=>row.status==='pending'&&slug(row.skillName)===slug(skillName));
  if(pending)throw new Error('A request for this skill is already pending.');
  const history=requests(character);
  const entry={id:requestId,skillId:String(canonicalSkill.id||''),skillName,
    requestedBy:ownerUid,status:'pending',createdAt:new Date().toISOString()};
  character.skillAcquisitionRequests=[...history.slice(-(MAX_HISTORY-1)),entry];
  return entry;
}

export function reviewNewSkill(character={},requestId='',decision='',reviewerUid=''){
  if(!['approved','declined'].includes(decision)||!validText(requestId)||!validText(reviewerUid))
    throw new Error('Invalid skill request decision.');
  const history=requests(character);
  const selected=history.find(row=>row.id===requestId);
  if(!selected)throw new Error('Skill request not found.');
  if(selected.status!=='pending')throw new Error('This skill request has already been reviewed.');
  const next={...selected,status:decision,reviewedBy:reviewerUid,reviewedAt:new Date().toISOString()};
  character.skillAcquisitionRequests=history.map(row=>row.id===requestId?next:row);
  return next;
}

export function closePendingSkillRequests(character={},skillName='',reviewerUid=''){
  const history=requests(character);
  character.skillAcquisitionRequests=history.map(row=>row.status==='pending'&&slug(row.skillName)===slug(skillName)?
    {...row,status:'approved',reviewedBy:reviewerUid,reviewedAt:new Date().toISOString(),source:'gm-direct-grant'}:row);
}
