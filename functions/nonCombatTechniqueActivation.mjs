// Transactional non-combat use of an earned, canonical skill technique.
// Narrative effects are recorded for GM adjudication, never inferred from prose.
import {resolveOwnedTechnique} from '../src/state/skillProgressionModel.mjs';
import {techniqueUsageRules,techniqueUsageState,recordTechniqueUsage,
  techniqueTargetRequirements,validateTechniqueTargets} from '../src/state/skillTechniqueModel.mjs';
import {skillResourceCosts,combatRestriction} from '../src/state/combatRules.mjs';
import {applyResourceChanges} from '../src/state/resourceEngine.mjs';
import {universalAutomaticModifiers} from '../src/state/universalCheckModel.mjs';
import {isLinkedCharacter} from './characterPermissions.mjs';
import {randomUUID} from 'node:crypto';

const ensure=(condition,message)=>{if(!condition)throw Error(message);};
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(value);
const label=(value,max=300)=>typeof value==='string'?value.trim().slice(0,max):'';
const slug=value=>String(value||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const doc=(db,campaignId,id)=>db.doc('campaigns/'+campaignId+'/characters/'+id);
const conditions=character=>Array.isArray(character?.conditions)?character.conditions:[];
const confirmedCosts=input=>{
  ensure(input&&typeof input==='object'&&!Array.isArray(input),'GM must explicitly confirm HP, SP and MP costs, including no cost.');
  const entries=Object.entries(input);
  ensure(entries.length<=3&&entries.every(([key,value])=>['hp','sp','mp'].includes(key)&&
    typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1000000000),'Invalid GM technique resource costs.');
  return Object.fromEntries(entries.filter(([,value])=>value>0));
};
const sameCosts=(a,b)=>JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());

async function techniqueContext(tx,db,campaignId){
  const encounter=await tx.get(db.doc('campaigns/'+campaignId+'/systems/encounter'));
  ensure(encounter.data()?.status!=='active','Use the combat action interface during combat.');
  const session=await tx.get(db.doc('campaigns/'+campaignId+'/liveSession/current'));
  const info=session.data()||{};
  const active=info.status==='active';
  return {now:Date.now(),sessionId:active?(info.id||'current'):null};
}
const techniqueKey=(skill,technique)=>'technique:'+slug(skill)+':'+slug(technique);
const resolvedTechnique=(character,row,catalog)=>{
  const canonical=resolveOwnedTechnique(character,row.skill,row.techniqueIdentity,row.techniqueRank,catalog);
  ensure(canonical.technique.name===row.technique,'Canonical technique changed; GM review is required.');
  return canonical;
};
export async function requestNonCombatTechnique({tx,db,campaignId,campaign,uid,input,catalog,stamp}){
  ensure(identifier(input.characterId)&&label(input.skill,100)&&label(input.technique,100)&&label(input.rank,40),
    'Choose a learned technique and its earned rank.');
  const characterRef=doc(db,campaignId,input.characterId),snapshot=await tx.get(characterRef);
  ensure(snapshot.exists,'Character not found.');
  const character=snapshot.data();
  ensure(character.ownerUid===uid&&isLinkedCharacter(campaign,input.characterId,character,campaignId),
    'Only the linked character owner may request a technique.');
  ensure(!combatRestriction(character),'Character cannot act.');
  const canonical=resolveOwnedTechnique(character,input.skill,input.technique,input.rank,catalog);
  const clock=await techniqueContext(tx,db,campaignId);
  const usageId=techniqueKey(canonical.skill,canonical.technique.id);
  const rules=techniqueUsageRules(canonical.technique);
  techniqueUsageState(character.techniqueUsage?.[usageId],rules,clock);
  const id=randomUUID();
  const row={id,campaignId,characterId:input.characterId,ownerUid:uid,
    characterName:label(character.name,100)||input.characterId,
    type:'technique',skill:canonical.skill,technique:canonical.technique.name,
    techniqueIdentity:canonical.technique.id,techniqueRank:canonical.rank,
    usageId,description:label(input.description,500),status:'awaiting-approval',
    playerInitiated:true,attempt:1,history:[],notificationRevision:0,groupId:null,
    createdAt:stamp(),updatedAt:stamp()};
  tx.create(db.doc('campaigns/'+campaignId+'/checkRequests/'+id),row);
  return {ok:true,id};
}
export async function approveNonCombatTechnique({tx,db,campaignId,campaign,uid,input,row,catalog,stamp}){
  ensure(row.type==='technique'&&row.playerInitiated&&row.status==='awaiting-approval',
    'No technique request awaits approval.');
  ensure(label(input.reason,400).length>=3,'GM must record the technique adjudication and feasibility.');
  ensure(['fixed','none'].includes(input.checkType),'Choose a fixed check or GM narrative resolution.');
  if(input.checkType==='fixed')
    ensure(Number.isSafeInteger(input.dc)&&input.dc>=0&&input.dc<=1000,'Invalid technique DC.');
  const actorRef=doc(db,campaignId,row.characterId),snapshot=await tx.get(actorRef);
  ensure(snapshot.exists,'Character not found.');
  const character=snapshot.data();
  ensure(character.ownerUid===row.ownerUid&&isLinkedCharacter(campaign,row.characterId,character,campaignId),
    'Character is no longer linked.');
  ensure(!combatRestriction(character),'Character cannot act.');
  const canonical=resolvedTechnique(character,row,catalog);
  const clock=await techniqueContext(tx,db,campaignId);
  const rules=techniqueUsageRules(canonical.technique);
  techniqueUsageState(character.techniqueUsage?.[row.usageId],rules,clock);
  const targets=input.targetIds??[];
  ensure(Array.isArray(targets)&&targets.length<=20&&targets.every(identifier),
    'Invalid technique targets.');
  const targetRows=[];
  for(const id of new Set(targets)){
    if(id===row.characterId)targetRows.push({id,conditions:conditions(character)});
    else {
      const target=await tx.get(doc(db,campaignId,id));
      ensure(target.exists&&isLinkedCharacter(campaign,id,target.data(),campaignId),
        'Technique target is not a linked character.');
      targetRows.push({id,conditions:conditions(target.data())});
    }
  }
  validateTechniqueTargets(techniqueTargetRequirements(canonical.technique),{
    actorId:row.characterId,targetIds:targets,actorConditions:conditions(character),targets:targetRows
  });
  const source={...canonical.technique,...canonical.technique.metadata};
  const explicitCosts=['resourceCosts','costs','resources','cost','hpCost','spCost','mpCost']
    .some(key=>source[key]!==undefined);
  const costs=confirmedCosts(input.resourceCosts);
  if(explicitCosts)ensure(sameCosts(costs,skillResourceCosts(canonical.technique)),
    'Use the canonical technique costs.');
  // Both the shared and private sheets are updated together. No cost or usage
  // can be applied twice because the request status and receipt are transactional.
  const privateId=character.sourceCharacterId||row.characterId;
  ensure(identifier(privateId),'Invalid private character link.');
  const privateRef=db.doc('users/'+row.ownerUid+'/characters/'+privateId);
  const privateSnapshot=await tx.get(privateRef);
  ensure(privateSnapshot.exists,'Private character sheet missing; repair the link before using a technique.');
  const personal=privateSnapshot.data();
  ensure(!personal.ownerUid||personal.ownerUid===row.ownerUid,'Private character ownership mismatch.');
  ensure(JSON.stringify(personal.techniqueUsage||{})===JSON.stringify(character.techniqueUsage||{}),
    'Technique usage is not synchronized. Reconcile before approval.');
  const next=applyResourceChanges(character,{costs});
  for(const key of Object.keys(costs))
    ensure(JSON.stringify(personal[key])===JSON.stringify(character[key]),
      'Character resources are not synchronized. Reconcile before approval.');
  const use=recordTechniqueUsage(character.techniqueUsage?.[row.usageId],rules,clock);
  const revision=Math.max(Number(character.coreRevision||0),Number(personal.coreRevision||0))+1;
  const patch={techniqueUsage:{...(character.techniqueUsage||{}),[row.usageId]:use},
    coreRevision:revision,updatedAt:stamp()};
  for(const key of Object.keys(costs))patch[key]=next[key];
  let modifier=null;
  if(input.checkType==='fixed'){
    modifier=universalAutomaticModifiers(character,{type:'skill',skill:row.skill,
      characteristic:input.characteristic||canonical.skillPrimaryStat||undefined});
  }
  tx.update(actorRef,patch);
  tx.update(privateRef,patch);
  return {status:input.checkType==='fixed'?'pending':'awaiting-adjudication',
    checkType:input.checkType,earnedRank:canonical.earnedRank,techniqueRank:canonical.rank,
    resourceCosts:costs,resourcePaid:true,usageRecorded:true,usageSnapshot:use,gmUid:uid,
    gmApprovalReason:label(input.reason,400),targetIds:targets,
    dc:input.checkType==='fixed'?input.dc:null,
    characteristic:modifier?.characteristic||null,modifiers:modifier?.entries||[],
    modifierTotal:modifier?.total||0,advantage:modifier?.advantage||false,
    disadvantage:modifier?.disadvantage||false,advantageSources:modifier?.advantageSources||[],
    approvedAt:stamp(),updatedAt:stamp()};
}
export function resolveTechniqueOutcome(row,input,stamp){
  ensure(row.type==='technique'&&['submitted','awaiting-adjudication'].includes(row.status),
    'Technique is not awaiting GM resolution.');
  ensure(['success','failure','critical-success','critical-failure','narrative'].includes(input.outcome),
    'Choose a technique outcome.');
  ensure(label(input.effectNotes,500).length>=3,'Record the GM-adjudicated effects or narrative result.');
  return {status:'acknowledged',gmOutcome:input.outcome,effectNotes:label(input.effectNotes,500),
    acknowledgedAt:stamp(),updatedAt:stamp()};
}
