import {techniqueUsageRules,techniqueUsageState} from './skillTechniqueModel.mjs';
import { CHARACTERISTIC_ALIASES, characterCheck, effectiveCharacteristicValue, collectCharacterEffects, evaluateEffects } from './effectsEngine.mjs';
import { activeConditions } from './conditionModel.mjs';
import { applyResourceChanges, parseResourceCosts, resourceSnapshot, writeResource } from './resourceEngine.mjs';
import { resourcePair } from './resourceValues.mjs';
import { buildTalentCatalog, ownedTalents, talentMeta } from './talentModel.mjs';
import { talentRules, talentUsageState } from './talentMechanics.mjs';
import { characterClasses } from './characterClasses.mjs';
import { slug, characteristicTier } from './liveWorkspaceModel.mjs';

import { earnedSkillRank, ownedRankTechniques, resolveOwnedTechnique } from './skillProgressionModel.mjs';

export const SPELL_RANKS=['Weak','Minor','Greater','Strengthened','Enhanced','Superior','Grand','World'];
export const SPELL_SKILL_ACCESS=['Novice','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster','Grandmaster'];
const copy=value=>JSON.parse(JSON.stringify(value));
export const rows=value=>Array.isArray(value)?value.map(row=>typeof row==='string'?{name:row}:row):Object.entries(value||{}).map(([name,row])=>typeof row==='object'?{name,...row}:{name,rank:row});
export const tierBonus=value=>characteristicTier(Math.max(0,Number(value)||0)).modifier;
export const currentCombatant=encounter=>encounter?.status==='active'&&encounter.turnIndex!==null?(encounter.combatants||[])[Number(encounter.turnIndex||0)]:undefined;
export const participantFor=(encounter,characterId)=>characterId?(encounter?.combatants||[]).find(row=>row.characterId===characterId&&row.active!==false):undefined;
export const combatActive=(encounter,characterId)=>encounter?.status==='active'&&encounter.combat?.version===1&&Boolean(participantFor(encounter,characterId));
export const apState=(encounter,id)=>({ap:0,bonus:false,turns:0,...encounter?.combat?.participants?.[id]});
// Shared guards for the dashboard and combat transaction. Keep display and
// permission checks in sync without storing a second AP pool in the browser.
export function activeReactionWindow(encounter,actorId) {
  if(encounter?.paused===true)return null;
  const pending=encounter?.combat?.pending;
  return pending?.reactionWindow && pending.reactorId===actorId && !pending.reaction ? pending : null;
}
export function combatActionScope(encounter,actorId) {
  const state=apState(encounter,actorId),pending=encounter?.combat?.pending;
  return JSON.stringify([encounter?.combatId||'',encounter?.status,Boolean(encounter?.paused),actorId,currentCombatant(encounter)?.id,state.turns,Boolean(state.turnComplete),pending?.id,pending?.status,pending?.reactorId,Boolean(pending?.reaction)]);
}
export function manualAPProblem(character,encounter,actorId,ap) {
  if(!Number.isInteger(ap)||ap<0||ap>3)return 'Choose a whole AP cost from 0 to 3.';
  if(encounter?.status!=='active')return 'Combat is not active.';
  if(encounter.paused===true)return 'Combat is paused.';
  const state=apState(encounter,actorId);
  if(!actorId||currentCombatant(encounter)?.id!==actorId||state.turnComplete)return 'Spend AP only on your own turn before it is completed.';
  if(encounter.combat?.pending)return 'Resolve the pending action before continuing.';
  const restriction=combatRestriction(character,{encounter});
  if(restriction||state.pendingDeathSave)return restriction||'Resolve the turn-start death save first.';
  if(state.ap<ap)return 'Not enough AP.';
  if(ap===0&&!state.bonus)return 'The shared bonus action has already been used.';
  if((state.apSpends||[]).length>=24)return 'This turn already has the maximum number of recorded actions.';
  return '';
}
export function basicReactionProblem(character,encounter,actorId,key) {
  const pending=activeReactionWindow(encounter,actorId),state=apState(encounter,actorId);
  if(!pending?.reactionChoices?.includes(key))return 'No eligible reaction window.';
  const restriction=combatRestriction(character,{encounter});
  if(restriction)return restriction;
  if(key==='prepared'){
    if(!state.prepared||state.turns>=state.prepared.expiresOnTurn)return 'No unexpired prepared action.';
    return state.ap<state.prepared.ap?'Not enough held AP.':'';
  }
  if(state.ap<1)return 'No held AP.';
  try{
    validateReactionEquipment(character,key);
    if(key!=='opportunity')applyResourceChanges(character,{costs:{sp:10}});
  }catch(error){return error.message;}
  return '';
}
export const spellAP=rank=>{const index=SPELL_RANKS.findIndex(row=>slug(row)===slug(rank));if(index<0)throw new Error('Spell rank is not recorded.');return index<4?1:index<6?2:3;};
export function combatRestriction(character,clock={}) {
  if(character.downed?.dead) return 'Dead';
  if(character.hp!==undefined&&resourcePair(character.hp)[0]<=0) return 'Downed';
  const condition=activeConditions(character,clock).find(row=>row.preventActions || /^(unconscious|stunned|paralyzed|paralysed)$/i.test(row.name));
  return condition?.name || '';
}
export function initiativeResult(character,die,rollOff=0,clock={}) {
  const agility=Math.min(100,effectiveCharacteristicValue(character,'agility',clock));
  const modifier=evaluateEffects(Number(character.initiativeModifier||0),'initiative',collectCharacterEffects(character,clock),clock).value;
  return {die,agility,modifier,tier:tierBonus(agility),total:die+tierBonus(agility)+modifier,rollOff};
}
export const initiativeOrder=(a,b)=>Number(b.initiative)-Number(a.initiative)||Number(b.initiativeRoll?.agility||0)-Number(a.initiativeRoll?.agility||0)||Number(b.initiativeRoll?.rollOff||0)-Number(a.initiativeRoll?.rollOff||0);
export function rollD20({advantage=false,disadvantage=false}={},random=Math.random) {
  const dice=[1+Math.floor(random()*20)];
  if(Boolean(advantage)!==Boolean(disadvantage)) dice.push(1+Math.floor(random()*20));
  return {dice,die:dice.length===1?dice[0]:advantage?Math.max(...dice):Math.min(...dice)};
}
export function skillCheck(character,skillName,{catalog=[],characteristic,secondaryApproved=false,modifier=0,advantage=false,disadvantage=false,clock={}}={}) {
  const source=catalog.find(row=>row.type?.toLowerCase()==='skill'&&slug(row.title)===slug(skillName));
  const resolved=earnedSkillRank(character,skillName);
  const owned=resolved.owned;
  const normalizeStat=value=>Object.keys(CHARACTERISTIC_ALIASES).find(key=>CHARACTERISTIC_ALIASES[key].includes(String(value??'').trim().toLowerCase()));
  const primary=normalizeStat(source?.metadata?.primaryStat||source?.metadata?.characteristic||source?.primaryStat||owned?.primaryStat||owned?.characteristic||owned?.stat);
  const secondary=normalizeStat(source?.metadata?.secondaryStat||source?.secondaryStat||owned?.secondaryStat);
  const requested=characteristic?normalizeStat(characteristic):null;
  if(characteristic&&!requested)throw new Error('Unknown governing characteristic.');
  if(!primary)throw new Error(`Choose the governing characteristic for ${skillName} with the GM.`);
  if(requested&&requested!==primary&&(!secondaryApproved||requested!==secondary))throw new Error('A secondary characteristic needs a justified GM approval.');
  const stat=requested||primary;
  if(resolved.requiresReview)throw new Error('Earned skill rank requires GM review.');
  const rankModifier=resolved.modifier;
  const tier=tierBonus(effectiveCharacteristicValue(character,stat,clock));
  const check=characterCheck(character,`skills.${slug(skillName)}`,rankModifier+tier+Number(modifier||0),clock);
  const effects=check.effects||[];
  const physical=/^(strength|dexterity|agility|constitution|endurance|str|dex|agi|con|end)$/i.test(stat);
  const exhausted=physical&&character.sp!==undefined&&resourcePair(character.sp)[0]===0;
  const hasAdvantage=advantage||effects.some(row=>row.operation==='ADVANTAGE');
  const hasDisadvantage=disadvantage||exhausted||effects.some(row=>row.operation==='DISADVANTAGE');
  return {skill:skillName,characteristic:stat,rankModifier,tier,modifier:check.value,advantage:hasAdvantage&&!hasDisadvantage,disadvantage:hasDisadvantage&&!hasAdvantage};
}
export function checkResult(roll,dc,{opposed=false}={}) {
  if(!Number.isFinite(Number(dc))) throw new Error('A numeric DC or opposing total is required.');
  return opposed?roll.total>Number(dc):roll.die===1?false:roll.die===20?true:roll.total>=Number(dc);
}
export function attackResult(attack,ac,defence) {
  const hit=attack.die!==1&&(attack.die===20||attack.total>=ac);
  const defended=hit&&Boolean(defence)&&defence.die!==1&&defence.total>attack.total;
  return {hit:hit&&!defended,defended,critical:attack.die===20&&!defended,defenceRequired:hit};
}
export function counterspellResult(incoming,counter,incomingRank,counterRank,elementModifier=0) {
  const a=SPELL_RANKS.indexOf(incomingRank),b=SPELL_RANKS.indexOf(counterRank);
  if(a<0||b<0||a>b+1) throw new Error('Incoming spell exceeds the actual Counterspell rank limit.');
  if(incoming.die===1||counter.die===1) return {incomingSurvives:incoming.die!==1,counterWins:counter.die!==1,incomingFeedback:incoming.die===1,counterFeedback:counter.die===1,reroll:false};
  const counterTotal=counter.total+2*(b-a)+elementModifier;
  if(incoming.die===20&&counter.die!==20)return {incomingSurvives:true,counterWins:false};
  if(counter.die===20&&incoming.die!==20)return {incomingSurvives:false,counterWins:true};
  return {incomingSurvives:incoming.total>counterTotal,counterWins:counterTotal>incoming.total,reroll:incoming.total===counterTotal};
}

export const DEFAULT_COMBAT_ACTIONS=[
  ['command','Quick command',0,{},true],['drop','Drop held item',0],['receive','Receive handed item',0],
  ['attack','Weapon attack',1],['walk','Move',1],['swim','Swim',1],['fly','Fly',1],['climb','Climb',1,{sp:10}],
  ['jump','Meaningful jump within paid movement',0,{sp:10}],['mount-move','Move controlled mount',1],['drag','Drag held target',1,{sp:10}],
  ['grapple','Grapple',1,{sp:10}],['escape','Escape grapple',1,{sp:10}],['shove','Shove / knock prone',1,{sp:10}],['disarm','Disarm',1,{sp:10}],
  ['disengage','Disengage',1],['hide','Hide',1],['first-aid','First aid',1],['stand','Stand from prone',1],
  ['draw','Draw / ready',1],['stow','Stow item / shield',1],['swap','Swap accessible weapons',1],['retrieve','Retrieve from storage',1],['pickup','Pick up item',1],['hand','Hand item',1],
  ['accessory','Change simple accessory',1],['mount','Mount',1],['dismount','Safe dismount',1],
  ['dash','Dash',2],['climb-dash','Climbing dash',2,{sp:20}]
].map(([id,name,ap,costs={},bonus=false])=>({id:`basic:${id}`,key:id,name,kind:'basic',ap,costs,bonus}));
const manoeuvres={grapple:['Grappling','Grappling / Acrobatics'],escape:['Grappling / Acrobatics','Grappling'],shove:['Athletics','Athletics / Acrobatics'],disarm:['Relevant weapon skill / Grappling','Relevant weapon skill / Athletics'],hide:['Stealth','Perception'],drag:['Grappling','Grappling / Acrobatics']};
export const REACTIONS=['dodge','block','parry','opportunity','counterspell','prepared'];
export function spellFields(entry={}) {
  const fields={...entry.metadata,...entry.combat};
  // Parse only explicitly labelled fields in Properties/Description, before Enchantment/Lore.
  const body=String(entry.body||entry.content||'').split(/^#{1,3}\s+(?:Enchantment|Lore|Class Casting Requirements)\b/im)[0];
  const labels={'mana cost':'manaCost','base mp':'manaCost','spell rank':'spellRank','range':'range','target':'target','targets':'target','area of effect':'area','saving throw / check':'check','healing':'healing','damage':'damage','casting time':'castingTime','duration':'duration','action points':'apCost','ap cost':'apCost'};
  for(const match of body.matchAll(/^\s*(?:-\s*)?\*\*([^*]+):\*\*\s*(.+)$/gm)) {const key=labels[match[1].trim().toLowerCase()];if(key&&fields[key]===undefined)fields[key]=match[2].trim();}
  return fields;
}
// Prefer an exact saved identity, then an unambiguous title/rank match.
// Missing IDs and slugs must never match unrelated catalogue entries.
const sourceFor=(catalog,type,record)=>{
  const candidates=catalog.filter(entry=>entry.type?.toLowerCase()===type);
  const eligible=type==='spell'?candidates.filter(entry=>{
    const fields=spellFields(entry),rank=fields.spellRank??fields.rank;
    return !record.rank||!rank||slug(record.rank)===slug(rank);
  }):candidates;
  const exact=eligible.filter(entry=>(record.id&&entry.id===record.id)||(record.slug&&entry.slug===record.slug));
  if(exact.length===1)return exact[0];
  const name=slug(record.name||record.title);
  const named=eligible.filter(entry=>name&&slug(entry.title||entry.name)===name);
  return named.length===1?named[0]:undefined;
};
export const ownedSpellRecords=character=>rows(character.spells||character.activeSpells||character.knownSpells).filter(record=>record&&(record.name||record.title));
export function describeOwnedSpell(owned,catalog=[]) {
  const source=sourceFor(catalog,'spell',owned),fields=spellFields(source||owned);
  const name=String(owned.name||owned.title),rank=owned.rank||fields.spellRank||fields.rank||'';
  const identity=owned.id||owned.slug||slug(name);
  return {source,fields,name,rank,identity,key:`spell:${identity}:${slug(rank)}`,owned};
}
export function resolveOwnedSpell(character,reference,catalog=[]) {
  const input=typeof reference==='string'?{name:reference}:reference||{};
  const name=slug(input.name||input.title),rank=slug(input.rank);
  if(!name&&!input.id&&!input.key)throw new Error('Choose a known spell.');
  let matches=ownedSpellRecords(character).map(row=>describeOwnedSpell(row,catalog)).filter(row=>
    (!name||slug(row.name)===name)&&(!rank||slug(row.rank)===rank));
  if(input.key)matches=matches.filter(row=>row.key===input.key);
  else if(input.id)matches=matches.filter(row=>row.identity===input.id||row.source?.id===input.id||row.key===input.id);
  if(matches.length!==1)throw new Error(matches.length?'Choose the exact learned spell rank.':'This spell is not on the character sheet.');
  return matches[0];
}
export function ownedSpellCosts(record,{combat=false}={}) {
  const {owned,fields}=record;
  const saved=owned.costs??owned.resourceCosts??owned.cost??owned.manaCost;
  const printed=fields.manaCost??fields.cost;
  // In combat the printed base cost is adjudicated by the GM. Outside combat
  // retain the saved, trusted character-specific cost when present.
  const raw=combat?printed??saved:saved??printed;
  if(raw===undefined||raw===null||typeof raw==='string'&&!raw.trim())throw new Error('Spell cost is missing. Ask the GM to correct it.');
  if(typeof raw==='boolean')throw new Error('Invalid spell resource cost.');
  return parseResourceCosts(raw,'mp',true);
}
export function spellPaymentProblem(character,spell) {
  const restriction=combatRestriction(character);if(restriction)return restriction;
  if(spell.costProblem)return spell.costProblem;
  try{applyResourceChanges(character,{costs:spell.costs});}catch(error){return error.message;}
  return '';
}
// Explicit skill activation is distinct from GM-adjudicated generic checks.
export function skillActivationProblem(character,skillName){
  const resolved=earnedSkillRank(character,skillName);
  if(!resolved.owned)return 'Skill is not owned by this character.';
  if(resolved.requiresReview)return 'Earned skill rank requires GM review.';
  return '';
}
// Resolve explicit catalogue costs without guessing a resource or interpreting narrative text.
export function skillResourceCosts(source){
  const fields={...source,...source?.metadata};
  const raw=fields.resourceCosts??fields.costs??fields.resources??fields.cost;
  let costs={};
  if(raw!==undefined&&raw!==null&&raw!==''){
    if(typeof raw==='boolean'||typeof raw==='number'||typeof raw==='string'&&raw.trim()!==''&&Number.isFinite(Number(raw)))throw new Error('Skill resource cost needs a named resource.');
    costs=parseResourceCosts(raw,'mp',true);
  }
  for(const key of ['hp','sp','mp']){
    const value=fields[key+'Cost'];
    if(value!==undefined&&value!==null&&value!==''){
      if(typeof value==='boolean'||!Number.isFinite(Number(value))||Number(value)<0||Number(value)>1e9)throw new Error('Invalid skill resource cost.');
      const amount=Number(value);
      if(Object.hasOwn(costs,key)&&costs[key]!==amount)throw new Error('Conflicting skill resource costs require GM review.');
      if(amount)costs[key]=amount;
    }
  }
  if(Object.keys(costs).some(key=>!['hp','sp','mp'].includes(key)))throw new Error('Skill resource cost requires GM review.');
  return costs;
}
export function skillActionPoints(source){
  const fields={...source,...source?.metadata};
  const raw=fields.apCost??fields.actionPoints??1;
  if(typeof raw==='boolean'||raw===''||!Number.isInteger(Number(raw))||Number(raw)<0||Number(raw)>3)throw new Error('Skill AP cost requires GM review.');
  const ap=Number(raw);
  return {ap,bonus:ap===0};
}
// Technique costs are explicit; missing costs are not interpreted as free.
export function techniqueActivationCosts(definition){
  const fields={...definition,...definition?.metadata};
  if(fields.apCost===undefined&&fields.actionPoints===undefined)throw new Error('Technique AP cost requires GM adjudication.');
  if(fields.resourceCosts===undefined&&fields.costs===undefined&&fields.resources===undefined&&fields.cost===undefined&&!['hp','sp','mp'].some(key=>fields[key+'Cost']!==undefined))throw new Error('Technique resource costs require GM adjudication.');
  const raw=fields.resourceCosts??fields.costs??fields.resources??fields.cost;
  if(raw&&typeof raw==='object'&&!Array.isArray(raw)&&Object.values(raw).some(value=>typeof value==='boolean'||value===null))throw new Error('Invalid technique resource cost.');
  const {ap,bonus}=skillActionPoints(fields);
  return {ap,bonus,costs:skillResourceCosts(fields)};
}
export function combatOptions(character,catalog=[]) {
  const result=DEFAULT_COMBAT_ACTIONS.map(row=>({...row,checks:manoeuvres[row.key]?.join(' vs ')||'None / GM-defined task'}));
  const talents=ownedTalents(character,buildTalentCatalog(character,catalog));
  const wovenSpells=()=>ownedSpellRecords(character).map(owned=>describeOwnedSpell(owned,catalog));
  for(const talent of talents) {
    const rules=talentRules(talent,talent.rank);
    if(!rules.activation) continue;
    const choices=rules.choices.length?rules.choices:[null];
    for(const choice of choices) {
      const explicit=talentMeta(talent,'apCost')??talentMeta(talent,'actionPoints');
      const bonus=/bonus action/i.test(String(talentMeta(talent,'actionType')||''));
      const reaction=/reaction/i.test(String(talentMeta(talent,'actionType')||talent.type||''));
      const ap=explicit!==undefined?Number(explicit):bonus?0:/ultimate/i.test(String(talent.type))?3:2;
      const option={id:`talent:${talent.id}${choice?`:${choice.id}`:''}`,kind:'talent',sourceId:talent.id,name:`${talent.name} · Rank ${talent.rank}${choice?` · ${choice.label}`:''}`,rank:talent.rank,ap,bonus,reaction,costs:choice?.costs||rules.costs,choice:choice?.id||'',blocked:rules.blocked,description:choice?.description||rules.effects,talent,rules};
      if(!rules.needsSpell)result.push(option);
      else{
        const spells=wovenSpells();
        if(!spells.length)result.push({...option,blocked:option.blocked||'Choose a known spell to weave.'});
        for(const spell of spells){
          let spellCosts={},blocked=option.blocked;
          try{spellCosts=ownedSpellCosts(spell,{combat:true});}catch(error){blocked=blocked||error.message;}
          const costs={...option.costs};for(const [key,value] of Object.entries(spellCosts))costs[key]=(costs[key]||0)+value;
          result.push({...option,id:`${option.id}:${spell.key}`,name:`${option.name} · ${spell.name}${spell.rank?` (${spell.rank})`:''}`,costs,blocked,wovenSpellKey:spell.key,spellCosts});
        }
      }
    }
  }
  for(const owned of ownedSpellRecords(character)) {
    const record=describeOwnedSpell(owned,catalog),{source,fields,rank,name,key,identity}=record;
    let costs={},blocked='',ap=1;
    try{costs=ownedSpellCosts(record,{combat:true});ap=fields.apCost===undefined?spellAP(rank):Number(fields.apCost);}
    catch(error){blocked=error.message;}
    result.push({id:key,kind:'spell',sourceId:identity,name,rank,element:owned.element||owned.magicType||fields.magicalElement||fields.element,ap,costs,baseMP:costs.mp||0,description:source?.summary||owned.summary||'',fields,owned,blocked,reaction:fields.reaction===true||fields.spellType==='Counterspell'});
  }
  for(const skill of rows(character.skills??character.selectedSkills??character.character?.skills)) {
    const source=sourceFor(catalog,'skill',skill);
    const name=skill.name||skill.title;
    if(!name)continue;
    let costs={},costProblem='',apProblem='',ap=1,bonus=false;
    try{costs=skillResourceCosts(source);}catch(error){costProblem=error.message;}
    try{({ap,bonus}=skillActionPoints(source));}catch(error){apProblem=error.message;}
    result.push({id:`skill:${slug(name)}`,kind:'skill',name,ap,bonus,costs,costProblem,apProblem,fields:source?.metadata||{},description:source?.summary||'',blocked:skillActivationProblem(character,name)||costProblem||apProblem});
    // Saved selections prove ownership, never executable costs or effects.
    const resolved=earnedSkillRank(character,name);
    const learned=ownedRankTechniques(character,name);
    const seen=new Set();
    for(const technique of learned){
      const id=technique.id||slug(technique.name);
      const optionId=`technique:${slug(name)}:${id}`;
      if(seen.has(optionId))continue;
      seen.add(optionId);
      let canonical=null,eligibilityProblem='';
      try{canonical=resolveOwnedTechnique(character,name,id,technique.rank,catalog);}catch(error){eligibilityProblem=error.message;}
      // The current canonical Markdown parser returns descriptions, not executable rules.
      // Keep narrative techniques visible and fail closed until GM adjudication is wired.
      let payment={ap:0,bonus:false,costs:{}},costProblem='';
      if(canonical)try{payment=techniqueActivationCosts(canonical.technique);}catch(error){costProblem=error.message;}
      result.push({id:optionId,kind:'technique',name:canonical?.technique.name||technique.name,skillIdentity:name,techniqueIdentity:id,rank:technique.rank,...payment,costProblem,fields:canonical?.technique||{},description:canonical?.technique.description||'',eligibilityProblem,blocked:eligibilityProblem||'Technique requires GM adjudication; executable rules are not defined.'});
    }
    // Preserve historical selections, but do not execute unverified saved mechanics.
    if(resolved.owned&&!resolved.requiresReview)for(const technique of rows(skill.techniques).filter(row=>row.learned!==false)){
      const id=technique.id||slug(technique.name),optionId=`technique:${slug(name)}:${id}`;
      if(seen.has(optionId))continue;
      seen.add(optionId);
      const eligibilityProblem='Historical technique ownership and canonical rank require GM review.';
      result.push({id:optionId,kind:'technique',name:technique.name,skillIdentity:name,techniqueIdentity:id,rank:technique.rank||'',ap:0,costs:{},fields:{},description:'',eligibilityProblem,blocked:eligibilityProblem});
    }
  }
  for(const item of rows(character.inventory).filter(row=>Number(row.qty??row.quantity??1)>0)) {
    const type=String(item.type||item.itemType||item.category||''),scroll=/scroll/i.test(type),potion=/potion/i.test(type);
    if(!scroll&&!potion&&!item.effect&&!item.effects&&!item.activationCost&&!item.enchantments)continue;
    const bonus=potion&&item.accessible===true&&item.location==='potion-belt'||item.bonusAction===true;
    let ap=Number(item.apCost??(bonus?0:1)),blocked='';
    if(scroll){try{ap=spellAP(item.spell?.rank);}catch(error){blocked=error.message;}}
    result.push({id:`item:${item.id}`,kind:scroll?'scroll':'item',itemId:item.id,name:item.name,ap,bonus,costs:scroll?{}:parseResourceCosts(item.activationCost||{}),item,rank:item.spell?.rank,baseMP:0,blocked,description:item.description||'',fields:item.spell||item});
  }
  return result;
}
export function optionProblem(option,character,encounter,actorId,{reaction=false,prepaid=null,sessionId}={}) {
  if(option.kind==='skill'){const problem=skillActivationProblem(character,option.name);if(problem)return problem;}
  if(option.kind==='technique'&&!option.eligibilityProblem)try{techniqueUsageState(character.techniqueUsage?.[option.id],techniqueUsageRules(option.fields),{encounter,sessionId});}catch(error){return error.message;}
  if(option.blocked)return option.blocked;
  const restriction=combatRestriction(character,{encounter});if(restriction)return restriction;
  if(encounter?.status!=='active')return 'Combat is not active.';
  if(encounter.paused===true)return 'Combat is paused.';
  if(!reaction&&currentCombatant(encounter)?.id!==actorId)return 'Wait for your turn.';
  if(reaction&&!activeReactionWindow(encounter,actorId))return 'No eligible reaction window.';
  const state=apState(encounter,actorId);
  if(!reaction&&state.turnComplete)return 'Turn complete. Waiting for the GM to advance.';
  if(option.key==='stand'&&!activeConditions(character,{encounter}).some(row=>/prone/i.test(row.name)))return 'Not prone.';
  if(option.key==='escape'&&!state.grappledBy)return 'Not grappled.';
  if(option.key==='drag'&&!state.grappleTarget)return 'No established hold.';
  if(option.key==='jump'&&!state.movement)return 'Pay for movement first.';
  if(option.key==='attack'&&!wieldedItems(character).length)return 'No intact wielded weapon.';
  if(!Number.isInteger(option.ap)||option.ap<0||option.ap>3)return 'Invalid action point cost.';
  // A reaction's actual AP override is confirmed by the GM on the server.
  if(!reaction&&option.ap>state.ap+(prepaid?.ap||0))return 'Not enough held AP.';
  if(option.bonus&&!state.bonus&&!prepaid?.bonus)return 'Bonus action already used.';
  if(state.pendingDeathSave)return 'Resolve the turn-start death save.';
  try{
    if(option.kind==='talent'&&option.talent&&option.rules)talentUsageState(character,option.talent,option.rules,{encounter,sessionId,preview:true});
    applyResourceChanges(character,{costs:option.costs,keepAlive:option.kind==='talent'});
  }catch(error){return error.message;}
  return '';
}
export function wieldedItems(character) {
  const map=new Map();
  for(const item of [...rows(character.inventory).filter(row=>row.equipped),...Object.values(character.equipment||{})]) if(item&&typeof item==='object'&&!item.destroyed&&!(item.durability!==undefined&&resourcePair(item.durability)[0]<=0))map.set(item.id,item);
  return [...map.values()];
}
export function validateReactionEquipment(character,key) {
  const items=wieldedItems(character);
  if(key==='block') {
    if(!characterClasses(character).some(name=>['warrior','fighter','guardian','barbarian','warden','paladin'].includes(slug(name))))throw new Error('This class cannot actively block with a shield.');
    if(!items.some(row=>/shield/i.test(row.type||row.name||'')))throw new Error('Block requires a wielded, intact shield.');
  }
  if(['parry','opportunity'].includes(key)&&!items.some(row=>/weapon|sword|axe|spear|mace|dagger|hammer|staff/i.test(row.type||row.name||'')))throw new Error('A suitable intact wielded weapon is required.');
}
export function payCombatCosts(character,costs,approvedHP=false) {
  const paid={...costs};let hp=0;
  for(const key of ['sp','mp'])if(paid[key]){const available=resourceSnapshot(character,key).current;if(paid[key]>available){if(!approvedHP)throw new Error(`Not enough ${key.toUpperCase()}.`);hp+=2*(paid[key]-available);paid[key]=available;}}
  if(hp)paid.hp=(paid.hp||0)+hp;
  return {character:applyResourceChanges(character,{costs:paid}),paid};
}
export function mixedDamage(components,defences={}) {
  return Math.max(0,Math.floor(components.reduce((total,{type,amount})=>{
    if(!Number.isFinite(Number(amount))||amount<0)throw new Error('Damage must be nonnegative.');
    if((defences.immunities||[]).includes(type))return total;
    const resistance=Math.max(0,...(defences.resistances||[]).filter(row=>row.type===type).map(row=>Math.min(1,Number(row.fraction)||0)));
    return total+amount*(1-resistance)*((defences.vulnerabilities||[]).includes(type)?1.5:1);
  },0)));
}
export function changeCombatHP(character,amount,{damage=false,nonlethal=false,now=Date.now()}={}) {
  let next=copy(character);const [before,maximum]=resourcePair(next.hp);
  if(!damage&&amount>0&&character.downed?.dead)throw new Error('Ordinary healing cannot resurrect a dead character.');
  if(damage&&amount>0&&before<=0){next.downed={successes:0,failures:0,...next.downed};next.downed.failures++;next.downed.dead=next.downed.failures>=3;return next;}
  next=applyResourceChanges(next,damage?{delta:{hp:-amount}}:{restore:{hp:amount}});
  if(nonlethal&&damage&&before>0&&resourcePair(next.hp)[0]===0){writeResource(next,'hp',1,maximum);next.conditions=[...(next.conditions||[]),{id:'combat-nonlethal',name:'Unconscious',source:'Nonlethal attack',active:true,expiresAt:now+600000,effects:[]}];}
  if(resourcePair(next.hp)[0]<=0){if(before>0||!next.downed)next.downed={successes:0,failures:0,dead:false};next.activeEffects=rows(next.activeEffects).map(effect=>effect.concentration&&!effect.downedExempt?{...effect,ended:true}:effect);next.talentEffects=rows(next.talentEffects).map(effect=>effect.concentration&&!effect.downedExempt?{...effect,ended:true}:effect);}
  else {delete next.downed;if(!damage&&resourcePair(next.hp)[0]>before)next.conditions=rows(next.conditions).map(row=>row.id==='combat-nonlethal'?{...row,active:false}:row);}
  return next;
}
export function deathSave(character,die,{firstAid=false}={}) {
  if(resourcePair(character.hp)[0]>0||character.downed?.dead)throw new Error('The target is not eligible for a death save.');
  let next=copy(character);next.downed={successes:0,failures:0,...next.downed};
  if(!firstAid&&die===20)return changeCombatHP(next,1);
  if(firstAid||die>=10)next.downed.successes++;else next.downed.failures+=die===1?2:1;
  if(next.downed.successes>=3)return changeCombatHP(next,1);
  next.downed.dead=next.downed.failures>=3;return next;
}
export function feedback(character,rank,turns=0,now=Date.now()) {
  const index=SPELL_RANKS.indexOf(rank);if(index<0)throw new Error('A recorded spell rank is required for Feedback.');
  const start=[1,2,3,4,5,5,6,6][index],existing=rows(character.conditions).find(row=>row.id==='combat-feedback'&&row.active!==false&&!row.expired);
  const resulting=Math.min(6,Math.max(start,existing?Number(existing.rank)+1:0));
  let next=changeCombatHP(character,mixedDamage([{type:'psychic',amount:20*resulting}],character.damageDefences),{damage:true,now});
  next.conditions=rows(next.conditions).filter(row=>!['combat-feedback','combat-feedback-stun'].includes(row.id));
  next.conditions.push({id:'combat-feedback',name:'Spell Feedback',rank:resulting,source:`${rank} spell`,active:true,throughOwnTurn:turns+(resulting<=3?2:3),boundary:'end',effects:['focus','willpower'].map(skill=>({target:`skills.${skill}`,operation:'DISADVANTAGE'}))},{id:'combat-feedback-stun',name:'Stunned',source:'Spell Feedback',active:true,throughOwnTurn:turns+1,boundary:'end',effects:[]});
  return next;
}
