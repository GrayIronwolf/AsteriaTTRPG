// Public, minimal teacher-training projection for GM-approved campaign NPCs.
// The actual NPC library remains private and is read/validated server-side.
import { SKILL_RANKS, slug } from './liveWorkspaceModel.mjs';
import { skillRankFromSaved } from './liveWorkspaceModel.mjs';

const MAX_SKILLS=32;
const MAX_NPCS=150;
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{4,100}$/.test(value);
const rankNumber=name=>SKILL_RANKS.findIndex(rank=>rank.toLowerCase()===String(name||'').toLowerCase())+1;

export function parseNPCTrainerSkills(value='') {
  const entries=Array.isArray(value)?value:String(value||'').split(/\r?\n/).filter(Boolean);
  if(entries.length>MAX_SKILLS)throw new Error('An NPC may teach at most 32 skills.');
  const seen=new Set();
  return entries.map(entry=>{
    let skill,rank;
    if(typeof entry==='string'){
      const parts=entry.split('|');
      if(parts.length!==2)throw new Error('Use one Skill | Rank per line.');
      [skill,rank]=parts;
    }else if(entry&&typeof entry==='object'){
      skill=entry.skill;rank=entry.rank;
    }else throw new Error('Invalid NPC trainer skill.');
    skill=String(skill||'').trim();rank=String(rank||'').trim();
    if(!skill||skill.length>120||!rankNumber(rank))throw new Error('Choose a valid skill and one of the eight ranks.');
    const key=slug(skill);
    if(seen.has(key))throw new Error('NPC trainer skills must not repeat.');
    seen.add(key);
    return {skill,rank:SKILL_RANKS[rankNumber(rank)-1]};
  });
}

export function npcTeacherRank(npc={},skillName=''){
  if(npc?.trainerAvailable!==true)return 0;
  const entries=Array.isArray(npc.trainerSkills)?npc.trainerSkills:[];
  const found=entries.find(value=>slug(value?.skill)===slug(skillName));
  return found?rankNumber(found.rank):0;
}

export function availableNPCTrainers(world={},skillName='',targetRank=''){
  const minimum=rankNumber(targetRank);
  if(!minimum||!skillName)return [];
  return (Array.isArray(world.npcs)?world.npcs:[]).slice(0,MAX_NPCS)
    .filter(row=>validId(row?.id)&&typeof row?.name==='string'&&row.name.trim())
    .filter(row=>npcTeacherRank(row,skillName)>=minimum)
    .map(row=>({id:'npc:'+row.id,name:row.name.slice(0,120),type:'npc',
      rank:SKILL_RANKS[npcTeacherRank(row,skillName)-1]}));
}

export function qualifiedPlayerTeachers(characters=[],skillName='',targetRank='',excludeId=''){
  const minimum=rankNumber(targetRank);
  if(!minimum)return [];
  return (Array.isArray(characters)?characters:Object.values(characters||{}))
    .filter(row=>row?.id&&row.id!==excludeId)
    .filter(row=>{
      const source=row.skills??row.selectedSkills??[];
      const skills=Array.isArray(source)?source.map(value=>typeof value==='string'?{name:value}:value):
        Object.entries(source).map(([name,value])=>typeof value==='object'&&value!==null?{name,...value}:{name,rank:value});
      const selected=skills.find(value=>slug(value?.name||value?.title||value?.id)===slug(skillName));
      if(!selected)return false;
      const progress=row.skillProgress?.[slug(skillName)]||{};
      return skillRankFromSaved(progress.rank||selected.rank,progress.rankName||selected.rankName||'')>=minimum;
    })
    .map(row=>({id:row.id,name:String(row.name||row.id),type:'player'}));
}
