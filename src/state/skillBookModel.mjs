// Asteria Skill Book definitions. This module does not grant skills or consume
// inventory; reading is a separate authenticated transaction (Milestone 4.2).
import { SKILL_RANKS, slug } from './liveWorkspaceModel.mjs';
import { resolveCanonicalSkill } from './skillProgressionModel.mjs';

export const SKILL_BOOK_TYPE='Skill Book';
export const SKILL_BOOK_RANKS=Object.freeze([...SKILL_RANKS]);

export function skillBookCatalogue(catalog=[]){
  const rows=(Array.isArray(catalog)?catalog:[]).filter(row=>row?.domain==='skill'||
    String(row?.type||row?.metadata?.type||'').toLowerCase()==='skill');
  const seen=new Set();
  return rows.flatMap(row=>{
    const name=String(row.title||row.name||'').trim();
    const key=slug(name);
    if(!key||seen.has(key))return [];
    seen.add(key);
    return SKILL_BOOK_RANKS.map(rank=>({
      id:'skill-book:'+key+':'+slug(rank),
      name:name+' — '+rank+' Skill Book',
      title:name+' — '+rank+' Skill Book',
      type:SKILL_BOOK_TYPE,category:SKILL_BOOK_TYPE,itemType:SKILL_BOOK_TYPE,
      isSkillBook:true,isSpellbook:false,
      skillId:String(row.id||row.asteriaIdIndexCode||key),
      skillName:name,skillRank:rank,skillBookOrigin:'catalogue',
      basicName:'Book',identified:true,
      description:'A single-use book for studying '+name+'.'
    }));
  });
}

export function buildSkillBookItem(skill,rank,overrides={}){
  const name=String(skill?.title||skill?.name||'').trim();
  if(!name||skill?.domain!=='skill'||!SKILL_BOOK_RANKS.includes(rank))
    throw new Error('Select a canonical skill and one of the eight Skill Book ranks.');
  const title=String(overrides.name||name+' — '+rank+' Skill Book').trim().slice(0,160);
  if(!title)throw new Error('Skill Book name is required.');
  return {
    ...overrides,name:title,title,trueName:title,
    type:SKILL_BOOK_TYPE,category:SKILL_BOOK_TYPE,itemType:SKILL_BOOK_TYPE,
    isSkillBook:true,isSpellbook:false,spell:null,spellData:null,
    skillId:String(skill.id||skill.asteriaIdIndexCode||slug(name)),
    skillName:name,skillRank:rank,
    skillBookOrigin:'gm-custom',basicName:'Book',
    description:String(overrides.description||'A single-use book for studying '+name+'.').slice(0,10000)
  };
}

export function isSkillBookLike(item={}){
  return item?.isSkillBook===true||
    [item.type,item.category,item.itemType].some(value=>/skill[\s-]*book/i.test(String(value||'')))||
    Boolean(item.skillId||item.skillName||item.skillRank||item.skillBookOrigin);
}

export function validatedSkillBookDefinition(source={},catalog=[],{authorized=false}={}){
  if(!authorized)throw new Error('Only GM-created or trusted catalogue Skill Books can grant skills.');
  if(!isSkillBookLike(source))throw new Error('This item is not a Skill Book.');
  if(source.isSpellbook===true||source.spell||source.spellData)
    throw new Error('A Skill Book cannot contain Spellbook effects.');
  const skill=resolveCanonicalSkill(catalog,source.skillId||source.skillName);
  if(!skill)throw new Error('Skill Book references an unknown canonical skill.');
  const name=String(skill.title||skill.name||'').trim();
  if(source.skillName&&slug(source.skillName)!==slug(name))
    throw new Error('Skill Book skill name and ID do not match.');
  if(!SKILL_BOOK_RANKS.includes(source.skillRank))
    throw new Error('Skill Book must use one of the eight approved skill ranks.');
  return buildSkillBookItem(skill,source.skillRank,source);
}
