// Skill techniques are sourced from the trusted canonical skill markdown.
// Nothing from the client may define, grant or replace technique effects.
export const SKILL_TECHNIQUE_RANKS=Object.freeze(['Novice','Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster']);
export function rankTechniqueOptions(body='',rank=''){
  if(!SKILL_TECHNIQUE_RANKS.includes(rank)||rank==='Novice')return [];
  const lines=String(body||'').split(/\r?\n/);
  const heading='### '+rank+' Techniques';
  const start=lines.findIndex(line=>line.trim().toLowerCase()===heading.toLowerCase());
  if(start<0)return [];
  const end=lines.findIndex((line,index)=>index>start&&/^#{1,3}\s/.test(line));
  const block=lines.slice(start+1,end<0?undefined:end);
  const choices=[];
  for(const line of block){
    const m=line.match(/^####\s+(.+)$/);
    if(m){
      const name=m[1].trim();
      if(!name||choices.some(x=>x.name===name))continue;
      choices.push({id:name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''),name,description:''});
    }else if(choices.length){
      const choice=choices[choices.length-1];
      choice.description+=(choice.description?'\n':'')+line;
    }
  }
  return choices.map(row=>({...row,description:row.description.trim()}));
}
export function randomTechniqueOffer(options=[],random=Math.random){
  if(!Array.isArray(options)||!options.length)return [];
  const pool=options.map(x=>({...x}));
  for(let i=pool.length-1;i>0;i--){
    const j=Math.floor(Math.max(0,Math.min(0.999999999,random()))*(i+1));
    [pool[i],pool[j]]=[pool[j],pool[i]];
  }
  const count=Math.min(pool.length,pool.length>=4?(random()<.5?3:4):pool.length);
  return pool.slice(0,count);
}

// Explicit canonical usage rules only. No cooldown is inferred from prose.
export function techniqueUsageRules(definition={}){
  const fields={...definition,...definition.metadata};
  const integer=(value,label)=>{if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid technique '+label+'.');return value;};
  const cooldownRounds=integer(fields.cooldownRounds??0,'round cooldown');
  const cooldownMs=integer(fields.cooldownMs??0,'time cooldown');
  const uses=integer(fields.uses??0,'usage limit');
  const reset=fields.reset??null;
  if(uses&&!['combat','session','short-rest','long-rest'].includes(reset))throw Error('Technique usage reset requires GM adjudication.');
  if(fields.cooldown!==undefined||fields.usageLimit!==undefined)throw Error('Unresolved technique usage definition requires GM adjudication.');
  return {cooldownRounds,cooldownMs,uses,reset};
}
export function techniqueUsageState(previous={},rules,clock={}){
  const now=clock.now??Date.now(),encounter=clock.encounter;
  const combatId=encounter?.status==='active'?encounter.combatId:null;
  const sessionId=clock.sessionId||null;
  if((rules.cooldownRounds||rules.reset==='combat')&&!combatId)throw Error('Technique requires an active encounter.');
  if(rules.reset==='session'&&!sessionId)throw Error('Technique requires an active session.');
  const scope=rules.reset==='combat'?combatId:rules.reset==='session'?sessionId:rules.reset;
  const count=previous.scope===scope?(previous.count||0):0;
  if(rules.uses&&count>=rules.uses)throw Error('No technique uses remaining in this '+rules.reset+'.');
  if(combatId&&previous.encounterId===combatId&&Number(encounter.round||1)<Number(previous.readyRound||0))throw Error('Technique is cooling down until round '+previous.readyRound+'.');
  if(now<Number(previous.readyAt||0))throw Error('Technique is cooling down.');
  return {scope,count,now,combatId};
}
export function recordTechniqueUsage(previous,rules,clock){
  const state=techniqueUsageState(previous,rules,clock);
  return {reset:rules.reset,scope:state.scope,count:state.count+1,encounterId:state.combatId,readyRound:state.combatId?Number(clock.encounter.round||1)+rules.cooldownRounds:0,readyAt:state.now+rules.cooldownMs,usedAt:state.now};
}

// Validate explicit canonical requirements; never infer mechanical targeting from prose.
export function techniqueTargetRequirements(definition={}){
  const fields={...definition,...definition.metadata};
  const mode=fields.targetMode??null;
  if(mode!==null&&!['self','single-other','single','multiple','none'].includes(mode))throw Error('Technique targeting requires GM adjudication.');
  const max=fields.maxTargets??null;
  if(max!==null&&(!Number.isSafeInteger(max)||max<1))throw Error('Invalid technique target limit.');
  const conditions=key=>{
    const value=fields[key]??[];
    if(!Array.isArray(value)||value.some(item=>typeof item!=='string'||!item.trim()))throw Error('Invalid technique condition requirement.');
    return value.map(item=>item.trim().toLowerCase());
  };
  return {mode,max,requiredActorConditions:conditions('requiredActorConditions'),requiredTargetConditions:conditions('requiredTargetConditions'),forbiddenActorConditions:conditions('forbiddenActorConditions'),forbiddenTargetConditions:conditions('forbiddenTargetConditions')};
}
export function validateTechniqueTargets(rules,{actorId,targetIds=[],actorConditions=[],targets=[]}={}){
  if(!actorId||!Array.isArray(targetIds)||new Set(targetIds).size!==targetIds.length)throw Error('Invalid technique targets.');
  if(targetIds.some(id=>!targets.some(target=>target.id===id)))throw Error('A selected technique target is unavailable.');
  if(rules.mode==='none'&&targetIds.length)throw Error('This technique does not accept targets.');
  if(rules.mode==='self'&&(targetIds.length!==1||targetIds[0]!==actorId))throw Error('This technique targets only the user.');
  if(['single','single-other'].includes(rules.mode)&&targetIds.length!==1)throw Error('Choose exactly one technique target.');
  if(rules.mode==='single-other'&&targetIds.includes(actorId))throw Error('Choose a target other than the user.');
  if(rules.mode==='multiple'&&!targetIds.length)throw Error('Choose technique targets.');
  if(rules.max!==null&&targetIds.length>rules.max)throw Error('Too many technique targets.');
  const check=(conditions,required,forbidden)=>{
    const names=new Set(conditions.map(item=>String(item.name||item).trim().toLowerCase()));
    if(required.some(name=>!names.has(name)))throw Error('Required technique condition is missing.');
    if(forbidden.some(name=>names.has(name)))throw Error('A condition prevents this technique.');
  };
  check(actorConditions,rules.requiredActorConditions,rules.forbiddenActorConditions);
  if(rules.requiredTargetConditions.length&&!targetIds.length)throw Error('Choose a target with the required condition.');
  for(const id of targetIds)check(targets.find(target=>target.id===id).conditions||[],rules.requiredTargetConditions,rules.forbiddenTargetConditions);
}

export function resetTechniqueRest(character,type){
  if(!['short','long'].includes(type)||!character.techniqueUsage)return character;
  return {...character,techniqueUsage:Object.fromEntries(Object.entries(character.techniqueUsage).map(([id,use])=>[id,(use.reset==='short-rest'&&(type==='short'||type==='long'))||(use.reset==='long-rest'&&type==='long')?{...use,count:0,readyAt:0,readyRound:0}:use]))};
}
export function techniqueUsageDisplay(previous={},rules,clock={}){
  const now=clock.now??Date.now();
  const encounter=clock.encounter;
  const scope=rules.reset==='combat'?encounter?.combatId:rules.reset==='session'?clock.sessionId:rules.reset;
  return {remaining:rules.uses&&scope!=null?Math.max(0,rules.uses-(previous.scope===scope?previous.count||0:0)):null,readyAt:Number(previous.readyAt||0)>now?previous.readyAt:null,readyRound:encounter?.status==='active'&&previous.encounterId===encounter.combatId&&Number(previous.readyRound||0)>Number(encounter.round||1)?previous.readyRound:null};
}
