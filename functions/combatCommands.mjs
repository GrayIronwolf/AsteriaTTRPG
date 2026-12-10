import {techniqueTargetRequirements,validateTechniqueTargets} from '../src/state/skillTechniqueModel.mjs';
import {measureGridDistance} from '../src/state/battleMapFogModel.mjs';
import {techniqueUsageRules,techniqueUsageState,recordTechniqueUsage} from '../src/state/skillTechniqueModel.mjs';
import {resolveOwnedTechnique} from '../src/state/skillProgressionModel.mjs';
import {enemyCombatOptions} from '../src/state/enemyProfileModel.mjs';
import { isDeepStrictEqual } from 'node:util';
import { randomInt, randomUUID } from 'node:crypto';
import { isCampaignGM, isLinkedCharacter, readCampaignMember, isCampaignMember } from './characterPermissions.mjs';
import { reconcileCharacterSystems } from '../src/state/characterSystems.mjs';
import { buildTalentCatalog } from '../src/state/talentModel.mjs';
import { useLearnedTalent } from '../src/state/talentMechanics.mjs';
import { applyResourceChanges, parseResourceCosts, resourceSnapshot } from '../src/state/resourceEngine.mjs';
import { resourcePair } from '../src/state/resourceValues.mjs';
import { activeConditions, makeCondition, applyCondition, removeCondition } from '../src/state/conditionModel.mjs';
import { effectTimeMs } from '../src/state/effectsEngine.mjs';
import { calculateCharacterAC, validateEquipmentChange } from '../src/systems/armour/armourSystem.mjs';
import { normalizeInventoryItems, slug } from '../src/state/liveWorkspaceModel.mjs';
import { encounterSourceResources, setEncounterResource } from '../src/state/encounterResourceModel.mjs';
import {normalizePreparedEncounters,preparedEncounterRoster} from '../src/state/preparedEncounterModel.mjs';
import {updateStagedEncounter,validatePreparedLoadRequest} from '../src/state/preparedEncounterLoadModel.mjs';
import {combatMapMovePlan,synchronizeCombatMapTokens,activeMapEncounter} from '../src/state/battleMapCombatModel.mjs';
import {battleMapTokenAppearance} from '../src/state/battleMapModel.mjs';
import {preparedMapTokenCapacity} from '../src/state/preparedBattleMapModel.mjs';
import {applyEncounterRecovery,captureEncounterRecovery,nextCompletionRecord,recoveryOperations} from './encounterRecovery.mjs';
import {validateHybridPhysicalDice,hybridD20} from '../src/state/hybridCombatDiceModel.mjs';
import {captureEncounterCompletion} from '../src/state/encounterCompletionModel.mjs';
import {applyLiveTimerCommand,resetLiveTurnTimer}
  from '../src/state/liveCombatCommandModel.mjs';
import {
  stageEncounterSchedule,releaseEncounterWave,triggerEncounterEvent
} from '../src/state/encounterWaveModel.mjs';
import { currentCombatant, initiativeResult, initiativeOrder, combatOptions, combatRestriction, optionProblem, skillActivationProblem, skillCheck, rollD20, checkResult, attackResult, counterspellResult, validateReactionEquipment, payCombatCosts, changeCombatHP, deathSave, feedback, mixedDamage, rows, SPELL_RANKS, SPELL_SKILL_ACCESS } from '../src/state/combatRules.mjs';

import {mapCell,mapCellCenter,mapCellKey,mapReachableRoutes} from '../src/state/battleMapRoutes.mjs';
import {MAP_MOVE_AP,approvedMapMovementAward,spendMapMovement,validateMapOpportunity,walkingAllowance}
  from '../src/state/battleMapMovement.mjs';
import {publicPresentationBattleMap} from '../src/state/livePresentationProjectionModel.mjs';
import {validatePhysicalDiceRecord} from '../src/state/hybridPhysicalDiceModel.mjs';

const copy=value=>JSON.parse(JSON.stringify(value));
const text=(value,max=1000)=>String(value||'').trim().slice(0,max);
const bounded=(value,min=0,max=1e9)=>{const n=Number(value);if(!Number.isFinite(n)||n<min||n>max)throw new Error('Choose a numeric value within range.');return n;};
const roll=()=>randomInt(1,21);
const numberDie=()=> (roll()-1)/20;
const combatCharacterFields=new Set(['hp','sp','mp','bp','zp','resources','resourceDefinitions','resourceState','conditions','downed','activeEffects','effects','talentResourceEffects','talentResourceState','talentStateVersion','talentEffects','talentRestBonus','talentSavingThrows','talentUsage','techniqueUsage','acModifiers','specialDamage','soulDamage','coreStateVersion','inventory','equipment']);
const ENCOUNTER_INITIATIVE_MODES=new Set(['automatic','manual','mixed']);
const initiativeMode=value=>ENCOUNTER_INITIATIVE_MODES.has(value)?value:'automatic';
const needsManualInitiative=(row,mode)=>mode==='manual'||(mode==='mixed'&&Boolean(row.characterId));
const management=new Set(['record-physical-roll',...recoveryOperations,'skip-turn','override-turn','release-wave','trigger-event','timer','map-link','map-move','map-delegate','map-token-appearance','save','stage-prepared','unstage-prepared','load-prepared','map-prepare','start','pause','resume','next','end','clear','approve','reject','window','close-window','resolve','roll','resolve-reaction','correct','condition','ambush','trigger-prepared']);
const publicPending=p=>p?{id:p.id,actorId:p.actorId,actorName:p.actorName,optionId:p.actorKind==='player'?p.optionId:'',name:p.actorKind==='player'?p.name:'Creature action',status:p.status,targetIds:p.targetIds,ap:p.ap,bonus:p.bonus,apPaid:Boolean(p.prepaidAP),costs:p.actorKind==='player'?p.costs:{},reactionWindow:p.status==='reactions',reactorId:p.window?.[p.windowIndex||0]?.actorId||'',reactionChoices:p.window?.[p.windowIndex||0]?.choices||[],reaction:p.reaction?{actorId:p.reaction.actorId,name:p.reaction.name}:null,message:p.publicMessage||''}:null;

// An extension of asteriaAction: one encounter document, existing resource/effect
// mutations and request receipts. NPC adjudication stays in the existing GM workspace.
export function createCombatCommands(context) {
  const {db,currentUser,doc,runTransaction,serverTimestamp}=context;
  return {combatCommand:async(campaignId,actorId,input={})=>{
    try{return await runTransaction(db,async tx=>{
      const encounterRef=doc(db,'campaigns',campaignId,'systems','encounter'),gmRef=doc(db,'campaigns',campaignId,'systems','gmWorkspace');
      const [campaignSnap,encounterSnap,sessionSnap,gmSnap]=await Promise.all([tx.get(doc(db,'campaigns',campaignId)),tx.get(encounterRef),tx.get(doc(db,'campaigns',campaignId,'liveSession','current')),tx.get(gmRef)]);
      const campaign=campaignSnap.data()||{},session=sessionSnap.data()||{},now=Date.now();
      const memberRecord=await readCampaignMember({get:async ref=>{
        const snap=await tx.get(ref);return {exists:snap.exists(),data:()=>snap.data()};
      }},db,campaignId,campaign,currentUser.uid);
      if(!isCampaignMember(campaign,currentUser.uid,memberRecord,campaignId)) throw new Error('Campaign membership is required.');
      const gm=isCampaignGM(campaign,currentUser.uid,memberRecord,campaignId);
      if(session.status!=='active'||effectTimeMs(session.expiresAt)<=now)throw new Error('The GM must start the live session first.');
      if(management.has(input.operation)&&!gm)throw new Error('Only the campaign GM can use this combat control.');
      let encounter={status:'ready',round:1,turnIndex:0,combatants:[],enemies:[],...encounterSnap.data()};
      if(['stage-prepared','unstage-prepared'].includes(input.operation)){
        const workspace=gmSnap.data()||{};
        const plan=normalizePreparedEncounters(workspace.preparedEncounters)
          .find(row=>row.id===input.preparedId);
        const combatState=workspace.combatState||{};
        const stagedEncounters=updateStagedEncounter(combatState.stagedEncounters,input,plan,now);
        tx.set(gmRef,{combatState:{...combatState,stagedEncounters}},{merge:true});
        return {ok:true,revision:Number(encounter.combat?.revision||0)};
      }
      if(encounter.paused===true&&!recoveryOperations.has(input.operation)&&!['resume','end','correct','condition','record-physical-roll'].includes(input.operation))
        throw new Error('Combat is paused. Resume the encounter before continuing.');
      const oldRevision=Number(encounter.combat?.revision||0);
      if(input.revision!==oldRevision)throw new Error('Combat changed. Wait for live sync and try again.');
      encounter.combat={participants:{},log:[],...encounter.combat};
      const privateState=copy(gmSnap.data()?.combatState||{pending:null});
      privateState.preparations=privateState.preparations||{};
      if(recoveryOperations.has(input.operation))return applyEncounterRecovery({
        tx,db,doc,campaignId,encounterRef,gmRef,gmSnap,encounter,privateState,input,now,
        uid:currentUser.uid,requestId:context.requestId,serverTimestamp,
        isLinked:(id,character)=>isLinkedCharacter(campaign,id,character,campaignId)
      });
      if(input.operation==='clear'&&encounter.reopened===true)
        throw Error('Complete the reopened encounter before clearing it.');
      if(encounter.status==='active'&&!encounter.combat.turnsTaken)
        encounter.combat.turnsTaken=Object.fromEntries(encounter.combatants
          .slice(0,(encounter.turnIndex??0)+1).map(row=>[row.id,true]));
      const loading=input.operation==='load-prepared';
      const prepared=loading?normalizePreparedEncounters(gmSnap.data()?.preparedEncounters)
        .find(plan=>plan.id===input.preparedId):null;
      if(loading){
        if(!gm)throw new Error('Only the campaign GM may load a prepared encounter.');
        if(encounter.status==='active')throw new Error('End active combat before loading a prepared encounter.');
        if(privateState.pending)throw new Error('Resolve the pending action before loading an encounter.');
        validatePreparedLoadRequest(input,prepared,encounter);
      }
      const incoming=loading?preparedEncounterRoster(prepared,encounter.combatants,context.requestId):
        input.operation==='save'?input.encounter?.combatants||[]:[];
      // A GM save must be able to remove a broken old link. Loading the union of
      // both rosters made even removal/clear impossible after a character left.
      const entries=['save','load-prepared'].includes(input.operation)
        ?[...incoming,...(encounter.status==='active'&&currentCombatant(encounter)?[currentCombatant(encounter)]:[])]:encounter.combatants;
      const recoverRoster=gm&&['save','load-prepared','end','clear'].includes(input.operation);
      const unavailable=new Set();
      const characterIds=[...new Set(entries.map(row=>row.characterId).filter(Boolean))];
      if(characterIds.length>60||entries.length>160)throw new Error('This encounter has too many participants.');
      const documents=new Map(),characters=new Map();
      for(const id of characterIds){
        const ref=doc(db,'campaigns',campaignId,'characters',id),snapshot=await tx.get(ref);
        if(!snapshot.exists()||!isLinkedCharacter(campaign,id,snapshot.data(),campaignId)){
          if(recoverRoster&&encounter.combatants.some(row=>row.characterId===id)){unavailable.add(id);continue;}
          throw new Error('An encounter character is no longer linked to this campaign.');
        }
        const original=snapshot.data(),privateRef=doc(db,'users',original.ownerUid,'characters',original.sourceCharacterId||id),privateSnap=await tx.get(privateRef);
        if(privateSnap.exists()&&privateSnap.data().ownerUid!==original.ownerUid)throw new Error('Character ownership does not match.');
        documents.set(id,{ref,original,privateRef,privateExists:privateSnap.exists()});
        characters.set(id,reconcileCharacterSystems({...original,id},buildTalentCatalog(original,context.catalog),{now,encounter}));
      }
      // Fetch the bound map before any transaction writes; map and encounter are
      // committed atomically. Never trust client-supplied turn order or distance.
      const mapOperation=['map-link','map-move','map-delegate','map-token-appearance'].includes(input.operation);
      const preparingMap=input.operation==='map-prepare';
      if(mapOperation&&!gm)throw new Error('Only the campaign GM can control combat maps.');
      const boundMapId=mapOperation?String(input.mapId||''):String(encounter.battleMapId||'');
      if(mapOperation&&!/^[A-Za-z0-9_-]{1,120}$/.test(boundMapId))
        throw new Error('Choose a valid battle map.');
      const mapRef=boundMapId?doc(db,'campaigns',campaignId,'battleMaps',boundMapId):null;
      const mapSnap=mapRef?await tx.get(mapRef):null;
      const boundMap=mapSnap?.exists()?mapSnap.data():null;
      if(mapOperation&&!boundMap)throw new Error('This battle map no longer exists.');
      // A prepared map reference must still exist at execution time.
      // Read before transaction writes, and do not bind until combat starts.
      const requestedPreparedMapId=loading?prepared.mapId||'':preparingMap?String(input.mapId||''):
        input.operation==='start'?String(encounter.preparedMapId||''):'';
      if(requestedPreparedMapId&&!/^[A-Za-z0-9_-]{1,120}$/.test(requestedPreparedMapId))
        throw new Error('Prepared map identifier is invalid.');
      const preparedMapRef=requestedPreparedMapId?
        doc(db,'campaigns',campaignId,'battleMaps',requestedPreparedMapId):null;
      const preparedMapSnap=preparedMapRef?await tx.get(preparedMapRef):null;
      if(preparedMapRef&&!preparedMapSnap.exists())
        throw new Error('The prepared battle map no longer exists. Refresh the library.');
      if(preparedMapSnap?.data()?.campaignId&&preparedMapSnap.data().campaignId!==campaignId)
        throw new Error('The prepared battle map belongs to another campaign.');
      if(preparedMapSnap?.data()?.combatId)
        throw new Error('The battle map is linked to another active encounter.');
      const entry=id=>encounter.combatants.find(row=>row.id===id);
      const get=id=>{const row=entry(id);if(!row)throw new Error('Participant is not in this encounter.');return row.characterId?characters.get(row.characterId):{...row,...encounterSourceResources(row),kind:'enemy'};};
      const put=(id,value)=>{
        const row=entry(id),before=get(id),hp=resourcePair(value.hp)[0];
        if(value.hp!==undefined&&value.hp!==null){
          if(hp>0){if(before.downed?.dead&&input.operation!=='correct')throw new Error('Ordinary healing cannot resurrect a dead participant.');delete value.downed;if(hp>resourcePair(before.hp)[0])value.conditions=rows(value.conditions).map(condition=>condition.id==='combat-nonlethal'?{...condition,active:false}:condition);}
          else if(!value.downed)value.downed={successes:0,failures:0,dead:false};
        }
        if(row.characterId)characters.set(row.characterId,value);else{Object.assign(row,value);encounter.enemies=encounter.enemies.map(enemy=>enemy.id===id?{...row}:enemy);}
      };
      const state=id=>encounter.combat.participants[id]||{ap:0,bonus:false,turns:0};
      const setState=(id,value)=>{encounter.combat.participants[id]={...state(id),...value};};
      const log=(message,details={})=>{encounter.combat.log=[{id:context.requestId,at:now,message,...details},...encounter.combat.log].slice(0,80);};
      const mapControlAllowed=actor=>Boolean(actor&&
        (gm||actor.characterId&&get(actor.id).ownerUid===currentUser.uid||
          input.operation==='player-map-move'&&
          state(actor.id).movementDelegateUid===currentUser.uid));
      const controlled=()=>{const actor=entry(actorId);
        if(!actor||(!gm&&!(actor.characterId&&get(actorId).ownerUid===currentUser.uid)&&
          !(input.operation==='player-map-move'&&mapControlAllowed(actor))))
          throw new Error('You cannot control this encounter participant.');
        return actor;
      };
      const requireActive=()=>{if(encounter.status!=='active')throw new Error('Combat is not active.');};
      const noPending=()=>{if(privateState.pending)throw new Error('Resolve the pending action before continuing.');};
      let queuedMovement=false;
      const validatePlayerMapMove=(actor,move,apPaid=false)=>{
        if(move.mapId!==boundMapId||!boundMap||boundMap.combatId!==encounter.combatId||
          boundMap.visibility!=='players')throw Error('This battle map is not shared for the current encounter.');
        const id=actor.id,character=get(id),s=state(id);
        if(move.requesterUid&&character.ownerUid!==move.requesterUid&&
          s.movementDelegateUid!==move.requesterUid)
          throw Error('The player no longer controls this participant.');
        if(actor.defeated||combatRestriction(character,{now,encounter})||s.pendingDeathSave||s.grappledBy)
          throw Error('This participant cannot move voluntarily.');
        const offTurn=currentCombatant(encounter)?.id!==id||s.turnComplete;
        if(offTurn&&move.outOfTurn!==true)throw Error('Confirm use of the out-of-turn movement opportunity.');
        if(offTurn&&!apPaid)validateMapOpportunity(encounter,id);
        const original=boundMap.tokens.find(row=>row.combatantId===id);
        const projection=publicPresentationBattleMap(boundMap,campaignId,boundMapId,encounter,characters);
        if(!original||!projection.tokens.some(row=>row.id===original.id))
          throw Error('No visible token is assigned to this participant.');
        if(move.origin&&(original.x!==move.origin.x||original.y!==move.origin.y))
          throw Error('The confirmed route no longer starts at the token position.');
        const dest=mapCell(move.point,boundMap.gridColumns,boundMap.gridRows,boundMap);
        if(!dest)throw Error('Choose a valid destination.');
        if(boundMap.fogEnabled&&projection.fogCells[dest.row*boundMap.gridColumns+dest.column]!=='1')
          throw Error('Choose a revealed destination.');
        const approved=move.moveKind==='approved'&&s.movement?.remaining>0;
        const walk=move.moveKind==='walk';
        if(!approved&&!walk)throw Error('This movement needs a GM-approved allowance.');
        if(offTurn&&approved)throw Error('Use the remaining approved movement during your turn.');
        if(walk&&s.movement?.remaining>0&&!offTurn)
          throw Error('Finish the current approved movement first.');
        const allowance=approved?s.movement.remaining:walkingAllowance(character,{now,encounter});
        if(!allowance)throw Error('A movement allowance has not been recorded. Ask the GM to approve the movement.');
        const ap=approved?0:MAP_MOVE_AP.walk;
        if(!apPaid&&s.ap<ap)throw Error('Not enough AP.');
        const movement=approved?s.movement:{actionId:context.requestId,kind:'walk',remaining:allowance};
        const kind=movement.routeKind||movement.kind;
        const routes=mapReachableRoutes({...boundMap,fogCells:projection.fogCells},original,allowance,{
          occupied:boundMap.tokens.filter(row=>row.id!==original.id),
          diagonalParity:movement.diagonalParity,revealedOnly:true,movementKind:kind
        });
        const route=routes.get(mapCellKey(dest));
        if(!route)throw Error('That destination is unavailable within the current movement allowance.');
        const point=mapCellCenter(dest,boundMap.gridColumns,boundMap.gridRows,boundMap);
        return {original,point,route,movement,kind,offTurn,ap,projection};
      };
      const applyPlayerMapMove=(actor,plan,playerUid,apPaid=false)=>{
        const {original,point,route,movement,kind,offTurn,ap}=plan,s=state(actor.id);
        const tokens=boundMap.tokens.map(row=>row.id===original.id?{...row,...point}:row);
        tx.update(mapRef,{tokens,updatedAt:serverTimestamp()});
        setState(actor.id,{ap:apPaid?s.ap:s.ap-ap,
          movement:offTurn?s.movement??null:spendMapMovement(movement,route.cost,route.parity),
          ...(offTurn?{outOfTurn:{round:encounter.round,kind:'move'}}:{})});
        const metres=Math.round(route.cost*100)/100;
        log(`${actor.name} moved ${metres} m${offTurn?' out of turn':''}.`,{
          actorUid:playerUid,targetId:actor.id,from:{x:original.x,y:original.y},to:point,
          metres,ap,movementKind:kind
        });
      };
      const needsMapReactionReview=(actor,plan)=>{
        if(plan.kind==='teleport'||state(actor.id).disengaged)return false;
        const visible=new Set(plan.projection.tokens.map(token=>token.id));
        return boundMap.tokens.some(token=>{
          if(!visible.has(token.id)||!token.combatantId||token.combatantId===actor.id)return false;
          const opponent=entry(token.combatantId);
          if(!opponent||opponent.defeated||state(opponent.id).ap<1||
            (token.faction?token.faction!=='hostile':opponent.kind!=='enemy'))return false;
          const character=get(opponent.id);
          if(combatRestriction(character,{now,encounter}))return false;
          try{validateReactionEquipment(character,'opportunity');return true;}
          catch{return false;}
        });
      };
      const conditionBoundary=(id,boundary)=>{
        let character=get(id);const turns=state(id).turns||0;
        for(const condition of activeConditions(character,{now,encounter}))if(!condition.pendingGMExpiry&&condition.tick?.boundary===boundary){
          const tick=condition.tick,key=`${encounter.combatId}:${id}:${turns}:${boundary}`;
          if(condition.lastTick===key)continue;
          if(tick.damage)character=changeCombatHP(character,mixedDamage(tick.damage,character.damageDefences),{damage:true,now});
          if(tick.restore)character=applyResourceChanges(character,{restore:tick.restore});
          character.conditions=rows(character.conditions).map(row=>row.id===condition.id?{...row,lastTick:key}:row);
        }
        character.conditions=rows(character.conditions).map(row=>!row.pendingGMExpiry&&row.boundary===boundary&&row.throughOwnTurn!==undefined&&row.throughOwnTurn<=turns?{...row,expired:true}:row);
        put(id,character);
      };
      const startTurn=()=>{
        const current=currentCombatant(encounter);if(!current)return;
        encounter.combat.turnsTaken={...encounter.combat.turnsTaken,[current.id]:true};
        encounter.turnTimer=resetLiveTurnTimer(encounter.turnTimer||{},now);
        const previous=state(current.id),turns=(previous.turns||0)+1;
        setState(current.id,{ap:3,bonus:true,turns,prepared:null,disengaged:false,movement:null,turnStartedAt:now,pendingDeathSave:false,turnComplete:false,apSpends:[]});
        delete privateState.preparations[current.id];
        if(privateState.apSpends)delete privateState.apSpends[current.id];
        conditionBoundary(current.id,'start');
        let character=get(current.id);
        if(previous.grappleTarget){try{character=applyResourceChanges(character,{costs:{sp:5}});log(`${current.name} maintains the grapple: 5 SP.`);}catch{setState(previous.grappleTarget,{grappledBy:null});setState(current.id,{grappleTarget:null});log(`${current.name}'s grapple ends: maintenance unpaid.`);}}
        if(character.hp!==undefined&&resourcePair(character.hp)[0]<=0&&!character.downed?.dead)setState(current.id,{pendingDeathSave:true});
        put(current.id,character);
        log(`${current.name}'s turn · round ${encounter.round}. AP refreshed to 3; bonus available.`);
      };
      const validateTargets=p=>{for(const id of p.targetIds)if(!entry(id))throw new Error('A selected target has left the encounter.');};
      const validateTechniqueSelection=(option,p,approval=null)=>{
        if(option.kind!=='technique')return;
        const actor=get(p.actorId);
        const canonical=resolveOwnedTechnique(actor,option.skillIdentity,option.techniqueIdentity,option.rank,context.catalog);
        const rules=techniqueTargetRequirements(canonical.technique);
        validateTargets(p);
        validateTechniqueTargets(rules,{actorId:p.actorId,targetIds:p.targetIds,actorConditions:activeConditions(actor,{now,encounter}),targets:p.targetIds.map(id=>({id,conditions:activeConditions(get(id),{now,encounter})}))});
        const linked=boundMap&&boundMap.combatId===encounter.combatId&&encounter.battleMapId===boundMapId;
        if(linked&&p.actorKind==='player'){
          const projection=boundMap.visibility==='players'?publicPresentationBattleMap(boundMap,campaignId,boundMapId,encounter,characters):null;
          const visible=new Set(projection?.tokens.map(token=>token.id)||[]);
          if(p.targetIds.some(id=>id!==p.actorId&&!boundMap.tokens.some(token=>token.combatantId===id&&visible.has(token.id))))throw Error('Choose an authorised visible technique target.');
        }
        const fields={...canonical.technique,...canonical.technique.metadata};
        const range=fields.rangeMetres??fields.reachMetres;
        if(range!==undefined){
          if(typeof range!=='number'||!Number.isFinite(range)||range<0)throw Error('Technique range requires GM adjudication.');
          for(const id of p.targetIds.filter(id=>id!==p.actorId)){
            const a=linked?boundMap.tokens.filter(token=>token.combatantId===p.actorId):[];
            const b=linked?boundMap.tokens.filter(token=>token.combatantId===id):[];
            if(a.length!==1||b.length!==1)throw Error('Technique range cannot be verified on the linked map.');
            const distance=measureGridDistance(a[0],b[0],boundMap.gridColumns,boundMap.gridRows,boundMap.metresPerCell,boundMap.gridType);
            if(distance.metres>range)throw Error('Technique target is outside its defined range.');
          }
        }
        if(approval&&(p.targetIds.length||rules.mode===null)&&approval.feasible!==true)throw Error('The GM must confirm technique target range, reach and feasibility.');
        if(approval&&rules.mode===null&&!text(approval.sourceReason))throw Error('Record the canonical source and GM narrative targeting decision.');
      };
      const requireTechniqueEligibility=(character,option,narrativeReview=false)=>{
        if(option.kind!=='technique')return;
        if(option.eligibilityProblem)throw new Error(option.eligibilityProblem);
        const canonical=resolveOwnedTechnique(character,option.skillIdentity,option.techniqueIdentity,option.rank,context.catalog);
        const rules=techniqueUsageRules(canonical.technique);
        techniqueUsageState(character.techniqueUsage?.[option.id],rules,{now,encounter,sessionId:session.id});
        // Until canonical executable mechanics or the explicit GM narrative route
        // are implemented, no generic sourceReason may bypass this guard.
        if(!narrativeReview)throw new Error('Use the ordinary GM-reviewed technique declaration.');
      };
      const findOption=(id,optionId,inspectTechnique=false)=>{
        const actor=get(id),creature=entry(id)?.kind==='enemy';
        if(String(optionId).startsWith('enemy:')&&(!gm||!creature))
          throw new Error('Creature-only actions require the campaign GM.');
        const options=combatOptions(actor,context.catalog);
        if(gm&&creature)options.push(...enemyCombatOptions(actor));
        const option=options.find(row=>row.id===optionId);
        if(!option)throw new Error('Choose an owned action or a defined combat action.');
        if(option.kind==='skill'){const problem=skillActivationProblem(actor,option.name);if(problem)throw new Error(problem);}
        if(!inspectTechnique)requireTechniqueEligibility(actor,option);
        return option;
      };
      const validateAction=(id,option,p,approval={})=>{
        const character=get(id),s=state(id),restriction=combatRestriction(character,{now,encounter});
        if(restriction)throw new Error(`${restriction}: voluntary actions are unavailable.`);
        if(s.pendingDeathSave)throw new Error('Resolve the turn-start death save first.');
        if(option.kind==='skill'){const problem=skillActivationProblem(character,option.name);if(problem)throw new Error(problem);}
        validateTechniqueSelection(option,p,approval);
        requireTechniqueEligibility(character,option,true);
        if(option.kind==='technique'){
          if(!gm||!text(approval.sourceReason)||approval.feasible!==true)throw Error('GM must confirm the canonical technique, feasibility and narrative decision.');
          if(!Number.isInteger(approval.apOverride)||approval.apOverride<0||approval.apOverride>3)throw Error('GM must explicitly confirm technique AP (0–3).');
          if(!approval.resourceCosts||typeof approval.resourceCosts!=='object'||Array.isArray(approval.resourceCosts)||Object.entries(approval.resourceCosts).some(([key,value])=>!['hp','sp','mp'].includes(key)||typeof value!=='number'||!Number.isFinite(value)||value<0||value>1e9))throw Error('GM must explicitly confirm HP, SP and MP costs; use an empty object for no cost.');
          if(approval.hpPayment||approval.consume?.length||approval.mapTravel||approval.voluntaryLeavesReach)throw Error('Unspecified technique mechanics require separate GM adjudication.');
          if(!option.costProblem&&(approval.apOverride!==option.ap||JSON.stringify(Object.entries(approval.resourceCosts).filter(([,v])=>v).sort())!==JSON.stringify(Object.entries(option.costs).filter(([,v])=>v).sort())))throw Error('Use the canonical technique costs.');
        }
        if(option.kind==='skill'&&option.costProblem&&approval.resourceCosts===undefined)throw new Error(option.costProblem);
        if(option.kind==='skill'&&option.apProblem&&approval.apOverride===undefined)throw new Error(option.apProblem);
        if(option.blocked&&!approval.sourceReason)throw new Error(option.blocked);
        if(option.kind==='skill'&&approval.apOverride!==undefined&&(!Number.isInteger(approval.apOverride)||approval.apOverride<0||approval.apOverride>3))throw new Error('Skill AP override must be a whole number from 0 to 3.');
        const ap=p.mapMove?.ap??(approval.apOverride===undefined?option.ap:bounded(approval.apOverride,0,3));
        if(['skill','technique'].includes(option.kind))option.bonus=ap===0;
        if(approval.apOverride!==undefined&&!approval.sourceReason)throw new Error('An explicit AP override needs its source and reason.');
        if(!Number.isInteger(ap)||(!p.ambush&&s.ap+(p.prepaidAP?.ap||0)<ap))throw new Error('Not enough AP.');
        if(option.bonus&&!s.bonus&&!p.prepaidAP?.bonus)throw new Error('The shared bonus action has already been used.');
        validateTargets(p);
        if(option.key==='shove'&&!['push','prone'].includes(p.choice))throw new Error('Choose push or prone before rolling.');
        if(['grapple','shove','disarm','drag'].includes(option.key)){
          const target=get(p.targetIds[0]);
          if(character.sizeRank!==undefined&&target.sizeRank!==undefined&&target.sizeRank>character.sizeRank+1)throw new Error('Target is more than one size rank larger.');
          if((character.sizeRank===undefined||target.sizeRank===undefined)&&!approval.sizeEligible)throw new Error('The GM must confirm size eligibility from the size chart.');
        }
        if(option.key==='drag'&&s.grappleTarget!==p.targetIds[0])throw new Error('Drag requires an existing hold on that target.');
        if(option.key==='escape'&&!s.grappledBy)throw new Error('No grapple to escape.');
        if(option.key==='jump'&&!s.movement)throw new Error('A meaningful jump must be part of already paid movement.');
        if(option.key==='stand'&&!activeConditions(character,{now,encounter}).some(row=>/prone/i.test(row.name)))throw new Error('This participant is not prone.');
        if(['fly','swim','mount-move','climb','climb-dash','hide','mount','dismount','accessory','pickup','receive','hand','attack','disarm','first-aid','draw','swap'].includes(option.key)&&!approval.feasible)throw new Error('The GM must confirm capability, reach, hands, equipment and feasibility.');
        if(option.key==='first-aid'){
          if(resourcePair(get(p.targetIds[0]).hp)[0]>0)throw new Error('First aid requires a Downed target.');
          if(get(p.targetIds[0]).downed?.dead)throw new Error('First aid cannot resurrect a dead target.');
          if(encounter.combat.firstAid?.[`${id}:${p.targetIds[0]}`]===encounter.round)throw new Error('This helper already attempted first aid on this target this round.');
          if(!approval.skill||!Number.isFinite(approval.dc))throw new Error('First aid needs an appropriate skill and a numeric GM DC.');
        }
        if(option.creatureAction){
          if(!gm||entry(id)?.kind!=='enemy')
            throw new Error('Only the GM can use a stored creature action.');
          if(!approval.feasible)throw new Error('Confirm the creature action, its range and target feasibility.');
          if(option.requiresTarget&&p.targetIds.length!==1)
            throw new Error('This creature attack requires one valid target.');
          if(option.group==='attacks'&&approval.checkType!=='attack')
            throw new Error('Creature attacks require a named attack skill and AC check.');
          if(option.group==='spells'&&!option.rank)
            throw new Error('A creature spell must have a defined spell rank.');
        }
        if(option.key==='attack'){
          const weapon=rows(character.inventory).find(row=>row.id===p.itemId);
          if(!weapon||!weapon.equipped||weapon.destroyed||weapon.durability!==undefined&&resourcePair(weapon.durability)[0]<=0)throw new Error('Choose an intact wielded weapon.');
          if(weapon.ammunitionType&&!approval.consume?.length)throw new Error('Select the required ammunition before attacking.');
          if((weapon.weaponSkill||weapon.skill)&&slug(approval.skill)!==slug(weapon.weaponSkill||weapon.skill))throw new Error('Use this weapon’s recorded attack skill.');
        }
        if(option.kind==='spell'){
          const rankIndex=SPELL_RANKS.indexOf(option.rank);if(rankIndex<0)throw new Error('The exact learned spell rank is missing.');
          if(!approval.rankEligible)throw new Error(`Confirm ${option.element||'elemental'} skill access: ${SPELL_SKILL_ACCESS[rankIndex]}${rankIndex===7?' and World unlock':''}.`);
          if(!approval.castingMethod)throw new Error('Confirm the actual class casting method and its focus, pact, conduit or recipe.');
          if(approval.personalMP!==undefined&&approval.personalMP!==option.baseMP&&!approval.sourceReason)throw new Error('A casting reduction requires its source and approved class method.');
          if(approval.castingMethod==='sorcerer'&&(!approval.consume?.length||!approval.recipeConfirmed))throw new Error('Sorcerer casting needs the exact component recipe and quantities.');
          if(approval.castingMethod==='summoner'&&(!approval.channelSkill||!Number.isFinite(approval.channelDC)))throw new Error('Summoner casting needs its fixed Focus (WIS) channel DC.');
          if(!approval.feasible)throw new Error('Confirm range, sight, eligible targets and casting time.');
          const fixed=option.fields.dc??String(option.fields.check||'').match(/\bDC\s*(\d+)/i)?.[1];
          if(fixed!==undefined&&Number(approval.dc)!==Number(fixed))throw new Error(`This source has a fixed DC of ${fixed}.`);
          if(/^(none|n\/a)$/i.test(option.fields.check||'')&&approval.checkType!=='none')throw new Error('This source has no general casting check.');
        }
        if(option.kind==='scroll'){
          if(!option.item.creatorStatistics)throw new Error('This scroll has no creator-stored casting statistics.');
          if(option.item.spell?.counterspell||/counterspell/i.test(option.item.spell?.name||''))throw new Error('A scroll cannot perform Counterspell.');
          if(!approval.feasible||(option.rank==='World'&&!approval.rankEligible))throw new Error('Confirm scroll reading, targeting and any World unlock.');
        }
        if(['item','scroll'].includes(option.kind)&&!option.item.equipped&&!['held','potion-belt'].includes(option.item.location))throw new Error('Retrieve the item before using it.');
        if(option.kind==='item'&&option.bonus&&option.item.location==='potion-belt'&&option.item.accessible!==true)throw new Error('The potion belt must be accessible.');
        if(approval.nonlethal&&!approval.feasible)throw new Error('Nonlethal intent needs GM feasibility before rolling.');
        return ap;
      };
      const begin=(p,approval)=>{
        const option=findOption(p.actorId,p.optionId,true),s=state(p.actorId);
        if(option.kind==='skill'){
          if(approval.skill&&slug(approval.skill)!==slug(option.name))throw new Error('Use the declared owned skill for this action.');
          if(!['fixed','opposed','attack','none'].includes(approval.checkType))throw new Error('Choose a GM-adjudicated check type for the declared skill.');
          approval={...approval,skill:option.name};
          if(approval.checkType==='none'&&!approval.sourceReason)throw new Error('Record why this skill action requires no roll.');
        }
        if(option.kind==='technique'){
          if(!['fixed','opposed','attack','none'].includes(approval.checkType))throw Error('Choose the technique check type.');
          if(approval.skill&&slug(approval.skill)!==slug(option.skillIdentity))throw Error('Use the learned technique’s parent skill.');
          if(approval.checkType!=='none')approval={...approval,skill:option.skillIdentity};
          else approval={...approval,skill:''};
        }
        const ap=validateAction(p.actorId,option,p,approval);
        if(p.mapMove)validatePlayerMapMove(entry(p.actorId),p.mapMove);
        if(approval.mapTravel){
          if(!boundMap||boundMap.combatId!==encounter.combatId||p.reaction)
            throw Error('Source-granted map movement requires a linked encounter map and an ordinary resolved action.');
          p.mapAward=approvedMapMovementAward(option,approval,s.movement);
        }
        if(p.outOfTurn){
          validateMapOpportunity(encounter,p.actorId);
          if(p.outOfTurn!==encounter.round)throw Error('This opportunity belongs to another round.');
          setState(p.actorId,{outOfTurn:{round:encounter.round,kind:p.mapMove?'move':'attack'}});
        }
        if(['attack','creature-attack'].includes(option.key)&&approval.checkType!=='attack')throw new Error('Weapon attacks use a named weapon skill against AC.');
        const opposed={grapple:[['grappling'],['grappling','acrobatics']],escape:[['grappling','acrobatics'],['grappling']],shove:[['athletics'],['athletics','acrobatics']],hide:[['stealth','stealth-combat'],['perception']]};
        if(opposed[option.key]){const [acting,defending]=opposed[option.key];if(approval.checkType!=='opposed'||!acting.includes(slug(approval.skill))||!defending.includes(slug(approval.opposedSkill)))throw new Error(`Use ${acting.join(' / ')} vs ${defending.join(' / ')}.`);}
        if(option.key==='disarm'&&approval.checkType!=='opposed')throw new Error('Disarm requires the opposing weapon skill / Athletics contest.');
        let character=get(p.actorId),costs={...option.costs};
        if(approval.resourceCosts!==undefined){if(!approval.sourceReason)throw new Error('A cost adjustment needs its source.');costs=parseResourceCosts(approval.resourceCosts,'mp',true);}
        if(['skill','technique'].includes(option.kind)&&Object.keys(costs).some(key=>!['hp','sp','mp'].includes(key)))throw new Error('Skill and technique costs must use HP, SP or MP.');
        if(option.kind==='spell'&&approval.personalMP!==undefined)costs.mp=bounded(approval.personalMP);
        if(approval.checkType==='fixed'&&(!approval.skill||!Number.isFinite(approval.dc)))throw new Error('Set the named skill and numeric DC before beginning.');
        if(['opposed','attack'].includes(approval.checkType)&&(!approval.skill||!p.targetIds.length))throw new Error('A named skill and target are required.');
        if(approval.checkType==='opposed'&&!approval.opposedSkill)throw new Error('Name the opposing skill before beginning.');
        if(approval.skill)skillCheck(character,approval.skill,{catalog:context.catalog,characteristic:approval.characteristic,secondaryApproved:approval.secondaryApproved,clock:{now,encounter}});
        if(approval.opposedSkill)skillCheck(get(p.targetIds[0]),approval.opposedSkill,{catalog:context.catalog,clock:{now,encounter}});
        if(option.kind==='scroll')delete costs.mp;
        if(option.kind==='scroll')p.creatorStatistics=copy(option.item.creatorStatistics);
        p.ap=p.ambush?0:ap;p.bonus=Boolean(option.bonus);p.costs=costs;p.approval=copy(approval);p.begunAt=now;p.baseMP=option.baseMP||0;p.kind=option.kind;p.key=option.key||'';p.rank=option.rank||'';
        if(option.kind==='spell'&&approval.castingMethod==='summoner'){
          const check=skillCheck(character,approval.channelSkill,{catalog:context.catalog,clock:{now,encounter}}),dice=rollD20(check,numberDie),result={...dice,total:dice.die+check.modifier};
          p.channelResult={...result,dc:approval.channelDC,success:checkResult(result,approval.channelDC)};
          if(!p.channelResult.success){const available=resourceSnapshot(character,'mp').current;if(available>=option.baseMP)costs.mp=option.baseMP;else{const fee=Math.ceil(option.baseMP/2);costs.mp=Math.min(available,fee);p.paymentShortfall=Math.max(0,fee-available);p.failedBeforeManifestation=true;if(p.paymentShortfall)p.publicMessage='Failed casting: remaining payment needs GM resolution.';}}
        }
        if(option.kind==='talent'){
          const used=useLearnedTalent(character,option.talent,{choice:option.choice,triggerConfirmed:approval.triggerConfirmed},{catalog:buildTalentCatalog(character,context.catalog),encounter,now,sessionId:session.id,spellCosts:option.spellCosts,deferEffects:true});
          character=used.character;p.costs=used.costs;p.deferred={restore:{...used.restored,...(used.bpGain?{bp:used.bpGain}:{})},effect:used.effect};
        }else{const paid=payCombatCosts(character,costs,!['skill','technique'].includes(option.kind)&&approval.hpPayment===true);character=paid.character;p.paid=paid.paid;}
        const consumptions=[...(approval.consume||[])];
        if(option.kind==='scroll'||option.kind==='item'&&(/potion|consumable/i.test(option.item.type||'')||option.item.consumable===true))consumptions.push({itemId:option.itemId,quantity:1});
        if(consumptions.length){character.inventory=copy(rows(character.inventory));for(const c of consumptions){const item=character.inventory.find(row=>row.id===c.itemId),quantity=bounded(c.quantity,1,100000);if(!Number.isInteger(quantity)||!item||Number(item.qty??1)<quantity)throw new Error('A required component, scroll or ammunition is missing.');item.qty=Number(item.qty??1)-quantity;}character.inventory=character.inventory.filter(row=>row.qty!==0);}
        if(option.kind==='item'&&option.item.charges!==undefined){const item=character.inventory.find(row=>row.id===option.itemId);if(!item||Number(item.charges)<1)throw new Error('No charges remaining.');item.charges--;}
        if(option.kind==='item'){const effect=option.item.effect||option.item.effects||{};p.deferred={restore:effect.resource?{[effect.resource]:Number(effect.amount)}:parseResourceCosts(effect)};}
        if(!p.ambush)setState(p.actorId,{ap:Math.min(3,s.ap-ap+(p.prepaidAP?.ap||0)),bonus:option.bonus?false:s.bonus,prepared:p.prepared?null:s.prepared});
        if(option.key==='first-aid')encounter.combat.firstAid={...encounter.combat.firstAid,[`${p.actorId}:${p.targetIds[0]}`]:encounter.round};
        if(option.kind==='technique'){
          const canonical=resolveOwnedTechnique(character,option.skillIdentity,option.techniqueIdentity,option.rank,context.catalog);
          const rules=techniqueUsageRules(canonical.technique);
          character={...character,techniqueUsage:{...character.techniqueUsage,[option.id]:recordTechniqueUsage(character.techniqueUsage?.[option.id],rules,{now,encounter,sessionId:session.id})}};
        }
        put(p.actorId,character);
        p.status=['attack','spell','scroll','creature-attack','creature-spell'].includes(option.key||option.kind)||approval.voluntaryLeavesReach?'reactions':'awaiting-roll';p.window=[];p.windowIndex=0;
        if(p.failedBeforeManifestation){p.status='awaiting-resolution';p.result={success:false,channel:p.channelResult};}
        log(`${p.actorName} begins ${p.actorKind==='player'?p.name:'an action'} · ${p.ap} AP${p.bonus?' · bonus used':''}.`);
      };
      const makePending=(id,option,input)=>({id:context.requestId,actorId:id,actorName:entry(id).name,actorKind:entry(id).kind,optionId:option.id,name:option.name,ap:option.ap,bonus:Boolean(option.bonus),costs:option.costs,status:'awaiting-approval',targetIds:[...new Set(input.targetIds||[])],choice:text(input.choice,100),itemId:text(input.itemId,160),swapItemId:text(input.swapItemId,160),slot:text(input.slot,80),note:text(input.note),declaredAt:now});

      if(input.operation==='save'||input.operation==='load-prepared'){
        if(loading){
          encounter.status='ready';encounter.turnIndex=0;encounter.round=1;
          encounter.preparedMapId=prepared.mapId||'';
          encounter.preparedEncounterId=prepared.id;
          encounter.initiativeMode=prepared.initiativeMode;
          encounter.name=prepared.name;
          privateState.preparedDetails={description:prepared.description,notes:prepared.notes,
            environment:prepared.environment,rewardNotes:prepared.rewardNotes};
          privateState.encounterSchedule=stageEncounterSchedule(prepared,now);
          encounter.publicEvent=null;
          // A previous encounter's turn state must never leak into a newly loaded template.
          encounter.combat.participants={};
          privateState.preparations={};
          privateState.apSpends={};
        }
        noPending();const requested=loading?{combatants:incoming}:input.encounter||{};
        if(requested.initiativeMode!==undefined){
          if(!ENCOUNTER_INITIATIVE_MODES.has(requested.initiativeMode))
            throw new Error('Choose automatic, manual, or mixed initiative.');
          if(encounter.status==='active')
            throw new Error('Initiative mode cannot change during active combat.');
          encounter.initiativeMode=requested.initiativeMode;
        }
        const oldCurrent=currentCombatant(encounter),oldIds=new Set(encounter.combatants.map(row=>row.id));
        const nextRows=(requested.combatants||[]).filter(row=>!unavailable.has(row.characterId)).map(row=>{if(!/^[A-Za-z0-9_-]{1,160}$/.test(row.id))throw new Error('Invalid participant ID.');const old=entry(row.id);if(old&&old.characterId!==row.characterId)throw new Error('Remove a participant before changing its character link.');const next=old?{...old,defeated:Boolean(row.defeated)}:row.characterId?{id:row.id,characterId:row.characterId,name:characters.get(row.characterId)?.name||'Character',kind:'player',initiative:0}: {...copy(row),kind:'enemy',...encounterSourceResources(row)};if((encounter.status!=='active'||!old)&&row.initiativeSet===true){next.initiative=bounded(row.initiative,-100,1000);next.initiativeSet=true;}return next;});
        const linkedIds=nextRows.map(row=>row.characterId).filter(Boolean);
        if(new Set(nextRows.map(row=>row.id)).size!==nextRows.length||new Set(linkedIds).size!==linkedIds.length)
          throw new Error('Duplicate participant.');
        if(loading&&prepared.playerIds.some(id=>unavailable.has(id)))
          throw Error('A character selected in the template is no longer linked to this campaign.');
        encounter.combatants=nextRows;
        for(const row of nextRows)if(!oldIds.has(row.id)){
          if(encounter.status==='active'&&!row.initiativeSet){
            if(needsManualInitiative(row,initiativeMode(encounter.initiativeMode)))
              throw Error('Set manual initiative before adding this participant.');
            const result=initiativeResult(get(row.id),roll(),roll(),{now,encounter});row.initiative=result.total;row.initiativeRoll=result;}
          if(row.initiativeSet===undefined&&!row.initiativeRoll)row.initiativeSet=false;
          setState(row.id,{ap:0,bonus:false,turns:0});
        }
        if(encounter.status==='active'){
          encounter.combatants.sort(initiativeOrder);
          if(!nextRows.some(row=>row.id===oldCurrent?.id)){
            if(!unavailable.has(oldCurrent?.characterId))throw new Error('Advance the current turn before removing its participant.');
            if(!nextRows.length)throw new Error('End combat before removing its last participant.');
            const waiting=nextRows.find(row=>!Object.hasOwn(encounter.combat.turnsTaken,row.id));
            if(!waiting){encounter.round++;encounter.combat.turnsTaken={};}
            const successor=waiting||nextRows[0];
            encounter.turnIndex=encounter.combatants.findIndex(row=>row.id===successor.id);startTurn();
          }else encounter.turnIndex=encounter.combatants.findIndex(row=>row.id===oldCurrent.id);
        }
        const retained=new Set(nextRows.map(row=>row.id));
        for(const map of [encounter.combat.participants,privateState.preparations,privateState.apSpends||{}])for(const id of Object.keys(map))if(!retained.has(id))delete map[id];
        encounter.enemies=encounter.combatants.filter(row=>row.kind!=='player').map(copy);
        if(encounter.status==='ended'&&requested.status==='ready')encounter.status='ready';
        if(boundMap&&encounter.battleMapId===boundMapId&&boundMap.combatId===encounter.combatId&&activeMapEncounter(encounter)){
          const tokens=synchronizeCombatMapTokens(boundMap,encounter,()=>randomUUID());
          tx.update(mapRef,{tokens,updatedAt:serverTimestamp()});
        }
        if(!loading&&privateState.encounterSchedule){
          // An edited manual roster must never silently edit the private wave template.
          // The existing schedule remains a snapshot of the last prepared load.
        }
        if(loading&&Array.isArray(privateState.stagedEncounters))
          privateState.stagedEncounters=privateState.stagedEncounters.filter(row=>row.id!==prepared.id);
        log(loading?'GM loaded prepared encounter: '+prepared.name+'.':'GM updated encounter participants.');
      }else if(input.operation==='map-prepare'){
        if(encounter.status==='active'||privateState.pending)
          throw new Error('End the active encounter and resolve pending actions before preparing a battle map.');
        if(encounter.battleMapId)
          throw new Error('Unlink the currently bound combat map before preparing a different map.');
        const requested=String(input.mapId||'');
        if(requested&&!preparedMapSnap)throw new Error('Choose an existing campaign battle map.');
        if(requested&&preparedMapSnap.data().combatId)
          throw new Error('This map is already in use by an active encounter.');
        if(requested){
          const capacity=preparedMapTokenCapacity(preparedMapSnap.data(),
            encounter.combatants.filter(row=>!row.characterId).length,
            encounter.combatants.filter(row=>row.characterId).length);
          if(!capacity.available)
            throw new Error('The selected map cannot hold all participants and existing markers.');
        }
        encounter.preparedMapId=requested;
        log(requested?'GM prepared battle map for the next encounter.':
          'GM cleared the prepared encounter battle map.');
      }else if(input.operation==='map-link'){
        requireActive();noPending();
        if(encounter.battleMapId&&encounter.battleMapId!==boundMapId)
          throw new Error('Unlink the existing combat map before choosing another.');
        if(boundMap.combatId&&boundMap.combatId!==encounter.combatId)
          throw new Error('This map is bound to a different encounter.');
        const tokens=synchronizeCombatMapTokens(boundMap,encounter,()=>randomUUID());
        tx.update(mapRef,{combatId:encounter.combatId,tokens,updatedAt:serverTimestamp()});
        encounter.battleMapId=boundMapId;
        log('GM linked combat encounter to a battle map.');
      }else if(input.operation==='player-map-move'){
        requireActive();noPending();const actor=controlled();
        const plan=validatePlayerMapMove(actor,input);
        if(!gm&&needsMapReactionReview(actor,plan)){
          const option=findOption(actor.id,'basic:walk');
          const p=makePending(actor.id,option,{note:'Review the confirmed map route for eligible reactions.'});
          p.name='Map movement';
          p.ap=plan.ap;
          p.mapMove={mapId:boundMapId,point:plan.point,moveKind:input.moveKind,
            outOfTurn:plan.offTurn,requesterUid:currentUser.uid,ap:plan.ap,
            origin:{x:plan.original.x,y:plan.original.y},distance:plan.route.cost,
            kind:plan.kind,diagonalParity:plan.movement.diagonalParity??0};
          if(plan.offTurn)p.outOfTurn=encounter.round;
          privateState.pending=p;
          queuedMovement=true;
          log(actor.name+' requests map movement for GM reaction review.');
        }else applyPlayerMapMove(actor,plan,currentUser.uid);
      }else if(input.operation==='map-delegate'){
        requireActive();noPending();
        if(encounter.battleMapId!==boundMapId||boundMap.combatId!==encounter.combatId)
          throw Error('This map is not linked to the current encounter.');
        const target=entry(String(input.combatantId||''));
        if(!target||!boundMap.tokens.some(row=>row.combatantId===target.id))
          throw Error('Choose a mapped combat participant.');
        const uid=String(input.delegateUid||'').trim();
        if(uid&&!/^[A-Za-z0-9_-]{1,160}$/.test(uid))
          throw Error('Choose a valid campaign member.');
        if(uid){
          const delegatedRecord=await readCampaignMember({get:async ref=>{
            const snapshot=await tx.get(ref);return {exists:snapshot.exists(),data:()=>snapshot.data()};
          }},db,campaignId,campaign,uid);
          if(!isCampaignMember(campaign,uid,delegatedRecord,campaignId)||isCampaignGM(campaign,uid,delegatedRecord,campaignId))
            throw Error('Only a participating campaign player may receive map movement authority.');
        }
        setState(target.id,{movementDelegateUid:uid||null});
        log(uid?'GM delegated map movement for '+target.name+'.':
          'GM revoked delegated map movement for '+target.name+'.',{
            actorUid:currentUser.uid,targetId:target.id,
            reason:uid?'Map movement delegated to campaign member.':'Delegated movement revoked.',
            ...(uid?{delegateUid:uid}:{})
          });
      }else if(input.operation==='map-token-appearance'){
        requireActive();
        if(encounter.battleMapId!==boundMapId||boundMap.combatId!==encounter.combatId)
          throw Error('This map is not linked to the current encounter.');
        const appearance=battleMapTokenAppearance(input.appearance||{});
        const token=boundMap.tokens.find(row=>row.id===input.tokenId);
        if(!token)throw Error('This map token no longer exists.');
        const {portrait,faction,cells,visibility,...base}=token;
        const tokens=boundMap.tokens.map(row=>row.id===token.id?{...base,...appearance}:row);
        tx.update(mapRef,{tokens,updatedAt:serverTimestamp()});
        log('GM updated the appearance and visibility of '+token.label+'.',{
          actorUid:currentUser.uid,targetId:token.combatantId||token.id,
          from:battleMapTokenAppearance({portrait,faction,cells,visibility}),to:appearance
        });
      }else if(input.operation==='map-move'){
        requireActive();noPending();
        if(encounter.battleMapId!==boundMapId)
          throw new Error('This map is not the encounter-linked battle map.');
        const plan=combatMapMovePlan({...boundMap,id:boundMapId},encounter,
          String(input.combatantId||''),input.point,
          {mode:input.mode||'movement',reason:input.reason,source:input.source});
        const tokens=boundMap.tokens.map(token=>token.combatantId===plan.actorId?
          {...token,...plan.to}:token);
        tx.update(mapRef,{tokens,updatedAt:serverTimestamp()});
        if(plan.mode==='movement'){
          const existing=encounter.combat.participants[plan.actorId]||{};
          encounter.combat.participants[plan.actorId]={
            ...existing,movement:plan.nextMovement
          };
        }
        log(plan.mode==='movement'
          ?entry(plan.actorId).name+' moved '+plan.distance.metres+' m on the map.'
          :plan.mode==='forced'
            ?'GM resolved forced movement of '+entry(plan.actorId).name+': '+plan.reason
            :'GM repositioned '+entry(plan.actorId).name+': '+plan.reason,{
            actorUid:currentUser.uid,targetId:plan.actorId,from:plan.from,to:plan.to,
            ...(plan.reason?{reason:plan.reason}:{}),
            ...(plan.source?{source:plan.source,metres:plan.distance.metres,movementKind:'forced'}:{})
          });
      }else if(input.operation==='start'){
        noPending();if(encounter.status==='active'&&encounter.combat?.version===1)throw new Error('The encounter is already active.');
        if(!encounter.combatants.length)throw new Error('Add participants first.');
        if(!['ready','ended','active'].includes(encounter.status))throw new Error('Prepare the encounter before starting combat.');
        const mode=initiativeMode(encounter.initiativeMode);
        const missing=encounter.combatants.filter(row=>needsManualInitiative(row,mode)&&!row.initiativeSet);
        if(missing.length)
          throw new Error('Set manual initiative for '+missing.map(row=>row.name||row.id).slice(0,5).join(', ')+
            (missing.length>5?' and '+(missing.length-5)+' others':'')+' before starting combat.');
        encounter.initiativeMode=mode;
        encounter.status='active';encounter.round=1;encounter.turnIndex=0;
        encounter.publicEvent=null;encounter.combatId=context.requestId;encounter.combat.participants={};encounter.combat.firstAid={};encounter.combat.turnsTaken={};encounter.combat.version=1;
        for(const row of encounter.combatants){if(!row.initiativeSet){const result=initiativeResult(get(row.id),roll(),roll(),{now,encounter});row.initiative=result.total;row.initiativeRoll=result;}setState(row.id,{ap:0,bonus:false,turns:0,turnComplete:false});}
        encounter.combatants.sort(initiativeOrder);startTurn();
        if(preparedMapRef){
          const data=preparedMapSnap.data();
          const capacity=preparedMapTokenCapacity(data,
            encounter.combatants.filter(row=>!row.characterId).length,
            encounter.combatants.filter(row=>row.characterId).length);
          if(!capacity.available)throw new Error('The prepared map cannot hold all combat participants.');
          const tokens=synchronizeCombatMapTokens(data,encounter,()=>randomUUID());
          tx.update(preparedMapRef,{
            combatId:encounter.combatId,tokens,updatedAt:serverTimestamp()
          });
          encounter.battleMapId=requestedPreparedMapId;
          log('Prepared battle map linked with combatant tokens.');
        }
      }else if(input.operation==='release-wave'){
        requireActive();noPending();
        if(input.confirmation!=='release-wave'||!input.waveId)
          throw new Error('Review and confirm the exact prepared wave.');
        const {updated,wave,enemies}=releaseEncounterWave(
          privateState.encounterSchedule,input.waveId,context.requestId,now,encounter.round
        );
        const total=encounter.combatants.length+enemies.length;
        if(total>160)throw new Error('Wave release would exceed 160 combat participants.');
        if(enemies.some(row=>encounter.combatants.some(old=>old.id===row.id)))
          throw new Error('Duplicate wave combatant identifiers.');
        const acting=currentCombatant(encounter);
        for(const enemy of enemies){
          const next={...enemy,...encounterSourceResources(enemy)};
          if(next.initiativeSet!==true){
            if(needsManualInitiative(next,initiativeMode(encounter.initiativeMode)))
              throw Error('Set manual initiative on each planned reinforcement before releasing this wave.');
            const result=initiativeResult(next,roll(),roll(),{now,encounter});
            next.initiative=result.total;next.initiativeRoll=result;
          }
          encounter.combatants.push(next);
          encounter.combat.participants[next.id]={
            ap:0,bonus:false,turns:0,turnComplete:false,apSpends:[]
          };
        }
        encounter.combatants.sort(initiativeOrder);
        // Never advance/restart the current turn when reinforcements enter.
        encounter.turnIndex=encounter.combatants.findIndex(row=>row.id===acting.id);
        encounter.enemies=encounter.combatants.filter(row=>!row.characterId).map(copy);
        if(boundMap&&boundMap.combatId===encounter.combatId){
          const tokens=synchronizeCombatMapTokens(boundMap,encounter,()=>randomUUID());
          tx.update(mapRef,{tokens,updatedAt:serverTimestamp()});
        }
        privateState.encounterSchedule=updated;
        log('GM released reinforcement wave: '+wave.name+
          ' ('+enemies.length+' enemies).');
      }else if(input.operation==='trigger-event'){
        requireActive();noPending();
        if(input.confirmation!=='trigger-event'||!input.eventId)
          throw new Error('Review and confirm the prepared encounter event.');
        const {updated,event}=triggerEncounterEvent(
          privateState.encounterSchedule,input.eventId,now,encounter.round
        );
        privateState.encounterSchedule=updated;
        encounter.publicEvent=null;
        if(event.announce){
          encounter.publicEvent={name:event.name,type:event.type,
            round:encounter.round,at:now};
        }
        // Event text does not directly mutate HP, AP, initiative or conditions.
        log('GM triggered '+event.type+' event: '+event.name+'.');
      }else if(input.operation==='pause'||input.operation==='resume'){
        requireActive();
        const pausing=input.operation==='pause';
        if(!pausing&&encounter.paused!==true)throw new Error('Combat is not paused.');
        if(pausing){
          const timer=encounter.turnTimer;
          privateState.resumeTurnTimer=Boolean(timer?.enabled&&timer.endsAt>now);
          if(timer?.enabled){
            encounter.turnTimer={...timer,enabled:false,paused:true,endsAt:null,
              remainingSeconds:Math.max(0,Math.ceil((timer.endsAt-now)/1000))};
          }
        }else{
          const timer=encounter.turnTimer;
          if(privateState.resumeTurnTimer&&timer?.remainingSeconds>0){
            encounter.turnTimer={...timer,enabled:true,paused:false,
              endsAt:now+timer.remainingSeconds*1000};
          }
          delete privateState.resumeTurnTimer;
        }
        encounter.paused=pausing;
        log(pausing?'GM paused the encounter.':'GM resumed the encounter.',{actorUid:currentUser.uid});
      }else if(input.operation==='timer'){
        if(!gm)throw new Error('Only the GM may configure the combat turn timer.');
        encounter.turnTimer=applyLiveTimerCommand(encounter.turnTimer||{},input,
          encounter.status,now);
        log('GM '+(input.mode==='configure'?'configured':
          input.mode==='disable'?'disabled':input.mode==='pause'?'paused':'resumed')+
          ' the combat turn timer.');
      }else if(input.operation==='end-turn'){
        requireActive();controlled();noPending();
        if(currentCombatant(encounter)?.id!==actorId)throw new Error('Only the current participant can end their turn.');
        if(state(actorId).pendingDeathSave)throw new Error('Resolve the pending death save before ending this turn.');
        if(state(actorId).turnComplete)throw new Error('This turn is already complete.');
        setState(actorId,{turnComplete:true});log(`${entry(actorId).name} ends their turn; unused AP held for reactions. Waiting for the GM to advance.`);
      }else if(['next','skip-turn','override-turn'].includes(input.operation)){
        requireActive();noPending();
        const current=currentCombatant(encounter);
        if(!current)throw Error('No participant is taking a turn.');
        if(state(current.id).pendingDeathSave)throw Error('Resolve the pending death save before ending this turn.');
        const reason=text(input.reason,160);
        if(input.operation!=='next'&&!reason)throw Error('Record a reason for this turn change.');
        const waiting=encounter.combatants.filter(row=>!Object.hasOwn(encounter.combat.turnsTaken,row.id));
        const override=input.operation==='override-turn';
        const target=override?waiting.find(row=>row.id===input.targetId):waiting[0];
        if(override&&!target)throw Error('Choose a participant who has not taken a turn this round.');
        conditionBoundary(current.id,'end');
        if(!target){encounter.round++;encounter.combat.turnsTaken={};}
        const successor=target||encounter.combatants[0];
        encounter.turnIndex=encounter.combatants.findIndex(row=>row.id===successor.id);
        if(input.operation!=='next'){
          setState(current.id,{turnComplete:true});
          log(`GM ${override?'overrode':'skipped'} ${current.name}'s turn: ${reason}`,{
            actorUid:currentUser.uid,reason,previousActorId:current.id,nextActorId:successor.id
          });
        }
        startTurn();
      }else if(input.operation==='end'||input.operation==='clear'){
        if(input.operation==='end'){
          requireActive();
          // The final roster, HP/SP/MP and private wave/event outcomes are
          // snapshotted before post-combat conditions or turn state are cleared.
          // Store outside the reusable prepared library and public encounter doc.
          log('GM completed combat; final state recorded for reward review.');
          const history=captureEncounterCompletion(encounter,privateState,characters,{
            endedAt:now,endedBy:currentUser.uid,sessionId:String(session.id||'')
          });
          const historyRef=doc(db,'campaigns',campaignId,'encounterHistory',history.id);
          const existingHistory=await tx.get(historyRef);
          const previous=existingHistory.data();
          const record=nextCompletionRecord(history,previous);
          const recoveryRef=doc(db,'campaigns',campaignId,'encounterHistory',history.id,'recovery','latest');
          const revisionRef=doc(db,'campaigns',campaignId,'encounterHistory',history.id,
            'completionRevisions',String(record.completionNumber));
          const checkpoint=captureEncounterRecovery(encounter,privateState,boundMap,now);
          tx.set(recoveryRef,checkpoint);
          tx.set(revisionRef,{...history,completionNumber:record.completionNumber});
          tx.set(historyRef,{...record,createdAt:previous?.createdAt??serverTimestamp(),updatedAt:serverTimestamp()});
        }
        if(privateState.pending)log(`GM closes the pending ${privateState.pending.status} action at combat end; committed costs remain spent.`);
        privateState.pending=null;privateState.preparations={};privateState.apSpends={};
        encounter.combatants=encounter.combatants.filter(row=>!unavailable.has(row.characterId));
        encounter.enemies=encounter.combatants.filter(row=>!row.characterId).map(copy);
        for(const row of encounter.combatants){const character=get(row.id);character.conditions=rows(character.conditions).map(condition=>condition.encounterId||condition.throughOwnTurn!==undefined?{...condition,encounterId:'',untilRound:0,pendingGMExpiry:true}:condition);put(row.id,character);}
        delete privateState.resumeTurnTimer;
        delete encounter.paused;
        delete encounter.reopened;
        encounter.status=input.operation==='end'?'ended':'ready';
        encounter.publicEvent=null;encounter.turnIndex=null;encounter.combat.participants={};encounter.combat.firstAid={};encounter.combat.turnsTaken={};
        for(const key of ['turnTimer','timer'])if(encounter[key])encounter[key]={...encounter[key],enabled:false,endsAt:null};
        if(boundMap&&boundMap.combatId===encounter.combatId){
          tx.update(mapRef,{combatId:'',tokens:(boundMap.tokens||[]).filter(token=>!token.combatantId),updatedAt:serverTimestamp()});
        }
        encounter.battleMapId='';
        if(input.operation==='clear'){
          encounter.combatants=[];encounter.enemies=[];encounter.turnIndex=0;encounter.round=1;
          privateState.encounterSchedule=null;encounter.publicEvent=null;
          encounter.preparedEncounterId='';encounter.initiativeMode='automatic';encounter.name='';
          delete privateState.preparedDetails;
        }
        log('Combat ended; remaining resources and conditions retained.');
      }else if(input.operation==='record-physical-roll'){
        requireActive();
        const physical=validatePhysicalDiceRecord(input,encounter.combatants);
        const participant=entry(physical.targetId);
        log('GM verified physical d'+physical.faces+' roll for '+participant.name+
          ': '+physical.result+' — '+physical.reason,{
          actorUid:currentUser.uid,targetId:physical.targetId,
          rollSource:'physical-gm-verified',dieFaces:physical.faces,
          faceResult:physical.result,reason:physical.reason
        });
      }else if(input.operation==='correct'){
        const reason=text(input.reason);if(!reason)throw new Error('A GM correction needs a recorded reason.');
        const id=input.targetId||actorId,character=get(id);
        if(input.resource){let next=input.current!==undefined?setEncounterResource(character,input.resource,bounded(input.current),input.maximum===undefined?undefined:bounded(input.maximum)):changeCombatHP(character,bounded(input.amount),{damage:input.damage===true,nonlethal:input.nonlethal===true,now});if(input.resource==='hp'&&input.current!==undefined){if(resourcePair(next.hp)[0]>0)delete next.downed;else if(!next.downed)next.downed={successes:0,failures:0,dead:false};}put(id,next);}
        if(input.ap!==undefined)setState(id,{ap:bounded(input.ap,0,3)});
        if(input.bonus!==undefined)setState(id,{bonus:input.bonus===true});
        const audit={actorUid:currentUser.uid,targetId:id,reason};
        if(input.restoreOpportunity===true){
          requireActive();noPending();
          const previous=state(id).outOfTurn;
          if(previous?.round!==encounter.round)throw Error('This participant still has their round opportunity.');
          setState(id,{outOfTurn:null});
          audit.previousOpportunity=previous;
          audit.restoredOpportunity=true;
        }
        if(input.initiative!==undefined){
          noPending();
          const participant=entry(id);
          const actingId=currentCombatant(encounter)?.id;
          audit.previousInitiative=participant.initiative??null;
          participant.initiative=bounded(input.initiative,-100,1000);
          participant.initiativeSet=true;
          if(actingId){
            encounter.combatants.sort(initiativeOrder);
            encounter.turnIndex=encounter.combatants.findIndex(row=>row.id===actingId);
          }
          audit.initiative=participant.initiative;
        }
        log(`GM correction for ${entry(id).name}: ${reason}`,audit);
      }else if(input.operation==='condition'){
        const id=input.targetId||actorId;let character=get(id);
        if(input.condition.action==='remove')character=removeCondition(character,input.condition.id,{isGM:true,uid:currentUser.uid,now});
        else character=applyCondition(character,makeCondition(input.condition,currentUser.uid,{now,encounter},`condition-${context.requestId}`),{now,encounter});
        put(id,character);log(`GM updated ${entry(id).name}'s conditions.`);
      }else if(input.operation==='death-save'){
        requireActive();controlled();if(currentCombatant(encounter)?.id!==actorId||!state(actorId).pendingDeathSave)throw new Error('No death save is due for this participant.');const die=roll();put(actorId,deathSave(get(actorId),die));setState(actorId,{pendingDeathSave:false});log(`${entry(actorId).name} death save: ${die}.`);
      }else if(input.operation==='spend-ap'){
        requireActive();controlled();noPending();
        const s=state(actorId),character=get(actorId);
        if(currentCombatant(encounter)?.id!==actorId||s.turnComplete)throw new Error('Spend AP only on your own turn before it is completed.');
        const restriction=combatRestriction(character,{now,encounter});
        if(restriction||s.pendingDeathSave)throw new Error(restriction||'Resolve the turn-start death save first.');
        const option=input.optionId?findOption(actorId,input.optionId):null;
        let ap,bonus;
        if(option){const problem=optionProblem(option,character,encounter,actorId,{sessionId:session.id});if(problem)throw new Error(problem);ap=option.ap;bonus=Boolean(option.bonus);}
        else{ap=input.ap;bonus=ap===0;}
        if(!Number.isInteger(ap)||ap<0||ap>3)throw new Error('Choose a whole AP cost from 0 to 3.');
        if(s.ap<ap)throw new Error('Not enough AP.');
        if(bonus&&!s.bonus)throw new Error('The shared bonus action has already been used.');
        if((s.apSpends||[]).length>=24)throw new Error('This turn already has the maximum number of recorded actions.');
        const name=option?.name||(bonus?'Bonus action':`${ap} AP action`);
        const spend={id:context.requestId,optionId:option?.id||'',name:entry(actorId).kind==='player'?name:'Creature action',ap,bonus,turn:s.turns,linked:false};
        const spends=[...(s.apSpends||[]),spend];
        if(entry(actorId).kind!=='player')privateState.apSpends={...privateState.apSpends,[actorId]:[...(privateState.apSpends?.[actorId]||[]),spend]};
        setState(actorId,{ap:s.ap-ap,bonus:bonus?false:s.bonus,apSpends:spends.map(row=>entry(actorId).kind==='player'?row:{...row,optionId:''})});
        log(`${entry(actorId).name} spends ${ap} AP${bonus?' · bonus used':''}: ${spend.name}.`);
      }else if(input.operation==='declare'||input.operation==='prepare'||input.operation==='ambush'){
        if(input.operation!=='ambush')requireActive();controlled();noPending();
        const option=findOption(actorId,input.optionId,true),s=state(actorId);
        if(input.operation==='ambush'){
          if(encounter.status==='active'||s.ambushUsed||!input.approval?.feasible||!input.approval?.unnoticed||option.key!=='attack')throw new Error('An opening ambush requires GM approval, an unnoticed attacker and one attack before initiative.');
        }
        const offTurn=input.operation!=='ambush'&&(currentCombatant(encounter)?.id!==actorId||s.turnComplete);
        if(offTurn){
          if(input.operation!=='declare'||input.outOfTurn!==true||!['attack','creature-attack'].includes(option.key)||
            input.spendId||s.ap<option.ap)
            throw new Error('Ordinary actions and preparation are available only on your own turn before it is completed.');
          validateMapOpportunity(encounter,actorId);
        }
        if(combatRestriction(get(actorId),{now,encounter}))throw new Error('This participant cannot act.');
        if(option.kind==='skill'&&s.pendingDeathSave)throw new Error('Resolve the turn-start death save first.');
        if(option.kind==='skill'&&input.operation==='prepare'&&(option.apProblem||option.costProblem))throw new Error('Resolve skill cost definitions with the GM before preparing this action.');
        const p=makePending(actorId,option,input);if(option.kind==='technique'){p.kind='technique';p.skillIdentity=option.skillIdentity;}validateTargets(p);validateTechniqueSelection(option,p);requireTechniqueEligibility(get(actorId),option,input.operation==='declare'&&!input.spendId&&!offTurn);
        if(offTurn){
          if(!gm&&boundMap&&boundMap.combatId===encounter.combatId){
            const share=boundMap.visibility==='players'?
              publicPresentationBattleMap(boundMap,campaignId,boundMapId,encounter,characters):null;
            const visible=new Set(share?.tokens.map(row=>row.id)||[]);
            if(p.targetIds.some(target=>!entry(target)?.characterId&&!boundMap.tokens.some(
              token=>token.combatantId===target&&visible.has(token.id))))
              throw Error('Choose an authorised visible target.');
          }
          p.outOfTurn=encounter.round;
        }
        if(input.spendId){
          if(input.operation!=='declare')throw new Error('An AP receipt can only be linked to its ordinary action.');
          const receipts=entry(actorId).kind==='player'?s.apSpends:privateState.apSpends?.[actorId];
          const spend=(receipts||[]).find(row=>row.id===input.spendId&&row.turn===s.turns&&row.optionId===option.id&&!row.linked);
          if(!spend)throw new Error('Choose an unused AP receipt for this action and turn.');
          p.prepaidAP={id:spend.id,ap:spend.ap,bonus:spend.bonus};
          if(privateState.apSpends?.[actorId])privateState.apSpends[actorId]=privateState.apSpends[actorId].map(row=>row.id===spend.id?{...row,linked:true}:row);
          setState(actorId,{apSpends:s.apSpends.map(row=>row.id===spend.id?{...row,linked:true}:row)});
        }
        if(input.operation==='prepare'){
          if(s.prepared)throw new Error('One prepared action may be declared per turn.');
          if(s.ap<option.ap||option.bonus&&!s.bonus)throw new Error('Retain enough AP and bonus use to execute this action.');
          if(!text(input.trigger)||!text(input.response))throw new Error('Enter an observable trigger and target / response conditions.');
          privateState.preparations[actorId]={...p,trigger:text(input.trigger),response:text(input.response),expiresOnTurn:s.turns+1};
          setState(actorId,{prepared:{name:entry(actorId).kind==='player'?option.name:'Prepared action',ap:option.ap,trigger:entry(actorId).kind==='player'?text(input.trigger):'GM trigger',expiresOnTurn:s.turns+1}});log(`${entry(actorId).name} prepares an action; no AP spent.`);
        }else{
          privateState.pending=p;
          if(input.operation==='ambush'){p.ambush=true;setState(actorId,{ambushUsed:true});begin(p,input.approval);}
          else if(['command','disengage'].includes(option.key))begin(p,{});
          log(`${entry(actorId).name} declares ${entry(actorId).kind==='player'?option.name:'an action'}.`);
        }
      }else if(input.operation==='approve'){
        const p=privateState.pending;if(!p||p.status!=='awaiting-approval')throw new Error('No declaration awaits approval.');
        if(!p.prepared&&!p.ambush&&!p.outOfTurn&&currentCombatant(encounter)?.id!==p.actorId)throw new Error('The declaring actor is no longer active.');
        begin(p,input.approval||{});
      }else if(input.operation==='reject'||input.operation==='cancel'){
        const p=privateState.pending;if(!p||p.status!=='awaiting-approval')throw new Error('A begun action cannot be freely cancelled or refunded.');
        if(!gm){controlled();if(p.actorId!==actorId)throw new Error('This is another participant’s declaration.');}
        privateState.pending=null;log(p.prepaidAP?'Action resolution cancelled; the player’s recorded AP spend is retained.':'Unbegun declaration cancelled; no costs spent.');
      }else if(input.operation==='trigger-prepared'){
        if(!gm)throw new Error('The GM confirms observable prepared triggers.');requireActive();noPending();
        const p=privateState.preparations[actorId];if(!p||state(actorId).turns>=p.expiresOnTurn)throw new Error('No unexpired prepared action.');
        if(!text(input.reason))throw new Error('Record how the declared trigger occurred.');
        privateState.pending={...copy(p),id:context.requestId,prepared:true,status:'awaiting-approval'};log(`Prepared trigger confirmed for ${entry(actorId).name}: ${text(input.reason)}`);
      }else if(input.operation==='window'){
        const p=privateState.pending;if(!p||p.status!=='reactions'||p.reaction)throw new Error('No open pre-roll reaction window.');
        if(p.window?.length)throw new Error('Resolve the current reaction queue first.');
        const seen=new Set();p.window=(input.reactors||[]).map(row=>{if(!entry(row.actorId)||seen.has(row.actorId)||row.actorId===p.actorId)throw new Error('Choose distinct participating reactors.');seen.add(row.actorId);return {actorId:row.actorId,choices:rows(row.choices).map(value=>value.name),reason:text(row.reason),approval:row.approval||{},abilityIds:row.abilityIds||[]};}).sort((a,b)=>encounter.combatants.findIndex(row=>row.id===a.actorId)-encounter.combatants.findIndex(row=>row.id===b.actorId));p.windowIndex=0;
        for(const row of p.window)if(!row.reason||!row.choices.length)throw new Error('Each reactor needs actual permitted choices and an awareness / range / trigger reason.');
        for(const row of p.window){
          if(row.choices.some(choice=>['dodge','block','parry'].includes(choice))&&p.approval?.checkType!=='attack')throw new Error('Ordinary active defence requires an individual incoming attack.');
          if(row.choices.includes('opportunity')&&(!p.approval?.voluntaryLeavesReach||!['walk','swim','fly','climb','dash','climb-dash','mount-move','drag'].includes(p.key)||state(p.actorId).disengaged))throw new Error('Opportunity attacks require voluntary leaving-reach movement without Disengage.');
        }
      }else if(input.operation==='pass'||input.operation==='react'||input.operation==='react-ability'){
        controlled();const p=privateState.pending,window=p?.window?.[p.windowIndex||0];if(!p?.ambush)requireActive();
        if(!p||p.status!=='reactions'||p.reaction||window?.actorId!==actorId)throw new Error('No eligible trigger is currently open for this participant.');
        if(input.operation==='pass'){p.windowIndex++;log(`${entry(actorId).name} passes the reaction.`);}
        else if(input.operation==='react-ability'){
          const option=findOption(actorId,input.optionId);
          if(!window.abilityIds.includes(option.id)&&!option.reaction)throw new Error('This owned ability does not permit reaction use.');
          if(!window.choices.includes('ability')&&!window.choices.includes('counterspell'))throw new Error('No ability reaction is available for this trigger.');
          const counter=window.choices.includes('counterspell');
          if(counter){if(p.kind!=='spell'&&p.kind!=='scroll')throw new Error('No incoming casting window.');if(SPELL_RANKS.indexOf(p.rank)>SPELL_RANKS.indexOf(option.rank)+1)throw new Error('Incoming spell exceeds your actual Counterspell rank limit.');}
          const response=makePending(actorId,option,{...input,targetIds:counter?[p.actorId]:input.targetIds});response.reaction=true;
          begin(response,{...window.approval,apOverride:window.approval.apOverride??(option.bonus?0:1),sourceReason:window.approval.sourceReason||'Defined reaction default',triggerConfirmed:true});
          p.reaction={actorId,key:counter?'counterspell':'ability',name:option.name,action:response};
        }else{
          if(combatRestriction(get(actorId),{now,encounter}))throw new Error('This participant cannot react.');
          const key=input.reaction;if(!window.choices.includes(key))throw new Error('This reaction is not permitted for the trigger.');
          if(p.ambush&&key==='dodge')throw new Error('An unaware target cannot Dodge an opening ambush.');
          if(key==='prepared'){
            const prepared=privateState.preparations[actorId];if(!prepared||state(actorId).turns>=prepared.expiresOnTurn)throw new Error('No unexpired prepared action.');
            const response={...copy(prepared),id:context.requestId,prepared:true};begin(response,window.approval||{});p.reaction={actorId,key:'ability',name:prepared.name,action:response};delete privateState.preparations[actorId];
          }else{
          if(!['dodge','block','parry','opportunity'].includes(key))throw new Error('Select a defined owned reaction ability through its source panel.');
          validateReactionEquipment(get(actorId),key);
          if(state(actorId).ap<1)throw new Error('No held AP.');
          if(key==='opportunity'&&!window.reason)throw new Error('Opportunity requires perceived voluntary leaving-reach movement.');
          put(actorId,applyResourceChanges(get(actorId),{costs:key==='opportunity'?parseResourceCosts(window.approval.resourceCosts||{}):{sp:10}}));setState(actorId,{ap:state(actorId).ap-1});
          p.reaction={actorId,key,name:key,ap:1,costs:key==='opportunity'?{}:{sp:10}};log(`${entry(actorId).name} commits ${key}: 1 held AP${key==='opportunity'?'':' + 10 SP'}.`);
          }
        }
      }else if(input.operation==='resolve-reaction'){
        const p=privateState.pending,r=p?.reaction;if(!r)throw new Error('No reaction awaits resolution.');
        if(r.key==='counterspell'){
          const a=p.approval||{},b=r.action.approval||{};
          if(!a.elementalSkill||!b.elementalSkill)throw new Error('Choose both casters’ actual elemental skills.');
          const makeRoll=(id,skill)=>{const check=skillCheck(get(id),skill,{catalog:context.catalog,clock:{now,encounter}}),d=rollD20(check,numberDie);return {...d,total:d.die+check.modifier};};
          const incoming=makeRoll(p.actorId,a.elementalSkill),counter=makeRoll(r.actorId,b.elementalSkill);
          if(b.elementRelation!=='same'&&b.elementRelation!=='opposite'&&!b.sourceReason)throw new Error('Other element relationships need approved content.');
          const result=counterspellResult(incoming,counter,p.rank,r.action.rank,b.elementRelation==='same'?-2:b.elementRelation==='opposite'?0:Number(b.elementModifier||0));
          privateState.lastClash={incoming,counter,result};
          if(result.incomingFeedback)put(p.actorId,feedback(get(p.actorId),p.rank,state(p.actorId).turns,now));
          if(result.counterFeedback)put(r.actorId,feedback(get(r.actorId),r.action.rank,state(r.actorId).turns,now));
          if(result.reroll){p.reaction={...r,reroll:true};log('Magical clash tied; reroll without additional costs.');}
          else {p.prevented=!result.incomingSurvives;p.feedbackApplied=Boolean(result.incomingFeedback);p.reaction=null;p.windowIndex++;if(p.prevented){p.windowIndex=p.window.length;p.status='awaiting-resolution';p.result={success:false,counterspell:result};}}
        }else if(['dodge','block','parry'].includes(r.key)){p.defences=[...(p.defences||[]),r];}
        else {if(!text(input.reason))throw new Error('Record the source-specific reaction result.');if(r.action?.deferred&&input.success===true){let character=applyResourceChanges(get(r.actorId),{restore:r.action.deferred.restore||{}});if(r.action.deferred.effect)character.talentEffects=[...(character.talentEffects||[]),r.action.deferred.effect];put(r.actorId,character);}for(const change of input.results||[])put(change.targetId,changeCombatHP(get(change.targetId),bounded(change.amount),{damage:change.damage===true,now}));}
        if(r.key!=='counterspell'){p.reaction=null;p.windowIndex++;}log('Reaction recorded. Later triggers must be revalidated.');
      }else if(input.operation==='close-window'){
        const p=privateState.pending;if(!p||p.status!=='reactions'||p.reaction)throw new Error('Resolve the committed reaction first.');
        if((p.windowIndex||0)<(p.window||[]).length&&!text(input.reason))throw new Error('Record why remaining reactions are closed or invalidated.');p.status='awaiting-roll';
      }else if(input.operation==='roll'){
        const p=privateState.pending;if(!p||p.status!=='awaiting-roll')throw new Error('Close pre-roll reactions before rolling.');
        if(p.kind==='technique')validateTechniqueSelection(findOption(p.actorId,p.optionId,true),p,p.approval||{});
        const a=p.approval||{},character=get(p.actorId);
        const manualDice=validateHybridPhysicalDice(input.physicalDice);
        const consumedDice=new Set();
        const recordedRoll=(key,check)=>{
          if(manualDice?.[key])consumedDice.add(key);
          return hybridD20(check,manualDice?.[key],numberDie);
        };
        if(a.checkType==='none'&&manualDice)
          throw Error('This action has no d20 check to record.');
        if(a.checkType==='none'){p.result={success:true,check:'None / N/A'};}
        else{
          if(!a.skill)throw new Error('A named skill and check type are required.');
          const check=p.kind==='scroll'?{skill:a.skill,modifier:bounded(p.creatorStatistics?.modifier,-100,1000),advantage:Boolean(a.advantage&&!a.disadvantage),disadvantage:Boolean(a.disadvantage&&!a.advantage)}:skillCheck(character,a.skill,{catalog:context.catalog,characteristic:a.characteristic,secondaryApproved:a.secondaryApproved,modifier:a.modifier,advantage:a.advantage||p.ambush,disadvantage:a.disadvantage,clock:{now,encounter}}),dice=recordedRoll('primary',check),attack={...dice,total:dice.die+check.modifier,...check};
          if(a.checkType==='attack'){
            const target=get(p.targetIds[0]);if(a.cover==='full'&&!a.bypassCover)throw new Error('Full cover blocks direct delivery.');
            const ac=target.kind==='enemy'?Number(target.ac):calculateCharacterAC(target).finalAC;
            if(!Number.isFinite(ac))throw new Error('The target’s applicable AC is missing.');
            attack.total+=a.flanking===true?2:0;let defence;
            if(attackResult(attack,ac+(a.cover==='partial'?2:a.cover==='substantial'?4:0)).hit){const reaction=p.defences?.find(row=>row.actorId===p.targetIds[0]);if(reaction){const skill={dodge:'Dodging',block:'Shield Use',parry:'Parrying'}[reaction.key],dc=skillCheck(target,skill,{catalog:context.catalog,clock:{now,encounter}}),d=recordedRoll('defence',dc);defence={...d,total:d.die+dc.modifier,key:reaction.key};}}
            p.result={attack,ac,defence:defence||null,...attackResult(attack,ac+(a.cover==='partial'?2:a.cover==='substantial'?4:0),defence)};p.result.success=p.result.hit;
          }else if(a.checkType==='opposed'){
            if(!a.opposedSkill)throw new Error('Name the opposing skill.');const check2=skillCheck(get(p.targetIds[0]),a.opposedSkill,{catalog:context.catalog,clock:{now,encounter}}),d=recordedRoll('opposed',check2),opponent={...d,total:d.die+check2.modifier,...check2};p.result={roll:attack,opponent,success:checkResult(attack,opponent.total,{opposed:true})};
          }else{if(!Number.isFinite(a.dc))throw new Error('Set the numeric DC before rolling.');p.result={roll:attack,dc:a.dc,success:checkResult(attack,a.dc)};}
        }
        if(manualDice&&Object.keys(manualDice).some(key=>!consumedDice.has(key)))
          throw Error('Physical dice were supplied for a check that did not occur.');
        p.status='awaiting-resolution';
        log(`${p.actorName}'s check recorded (${consumedDice.size?'physical/digital hybrid':'digital'}); awaiting effects.`);
      }else if(input.operation==='resolve'){
        const p=privateState.pending;if(!p||!['awaiting-resolution','awaiting-roll'].includes(p.status))throw new Error('Handle reactions and rolls before resolving.');
        const reason=text(input.reason);if(!p.result&&!reason)throw new Error('Record the GM adjudication for an unresolved source effect.');
        validateTargets(p);
        if(p.kind==='technique')validateTechniqueSelection(findOption(p.actorId,p.optionId,true),p,p.approval||{});
        if(p.kind==='technique'){
          if(!reason)throw Error('Record the GM technique adjudication.');
          if(p.approval.checkType!=='none'&&!p.result)throw Error('Resolve the technique check before applying effects.');
          if(input.durability?.length||['feedback','failed-before-manifestation'].includes(input.outcome))throw Error('Unspecified technique effects require separate GM adjudication.');
        }
        const success=p.result?.success??input.success===true;
        if(p.paymentShortfall)put(p.actorId,payCombatCosts(get(p.actorId),{mp:p.paymentShortfall},p.approval.hpPayment===true).character);
        if(!['manifested','failed-before-manifestation','feedback','countered'].includes(input.outcome||'manifested'))throw new Error('Choose the casting outcome.');
        if(p.kind==='spell'&&!p.failedBeforeManifestation&&input.outcome==='failed-before-manifestation'){
          const fee=Math.ceil(p.baseMP/2),paidMP=Number(p.paid?.mp||0),difference=fee-paidMP;
          put(p.actorId,difference>0?payCombatCosts(get(p.actorId),{mp:difference},p.approval.hpPayment).character:applyResourceChanges(get(p.actorId),{restore:{mp:-difference}}));
        }
        if(input.outcome==='feedback'&&!p.feedbackApplied)put(p.actorId,feedback(get(p.actorId),p.rank,state(p.actorId).turns,now));
        let manifests=success&&!p.prevented&&!['failed-before-manifestation','feedback','countered'].includes(input.outcome);
        if(manifests&&p.mapMove){
          const actor=entry(p.actorId);
          let plan;
          try{
            plan=validatePlayerMapMove(actor,p.mapMove,true);
          }catch(error){
            manifests=false;
            log('Map movement stopped: '+error.message,{actorUid:currentUser.uid,targetId:p.actorId});
          }
          if(plan)applyPlayerMapMove(actor,plan,p.mapMove.requesterUid,true);
        }
        if(new Set((input.results||[]).map(row=>row.targetId)).size!==(input.results||[]).length)throw new Error('Resolve each target once per damage event.');
        if(manifests){
          if(p.deferred){const targetId=p.approval.effectTargetId||p.actorId;if(![p.actorId,...p.targetIds].includes(targetId))throw new Error('Effect target changed.');let target=applyResourceChanges(get(targetId),{restore:p.deferred.restore||{}});if(p.deferred.effect)target.talentEffects=[...(target.talentEffects||[]).filter(row=>row.id!==p.deferred.effect.id),p.deferred.effect];put(targetId,target);}
          if(p.key==='first-aid')put(p.targetIds[0],deathSave(get(p.targetIds[0]),10,{firstAid:true}));
          if(p.key==='disengage')setState(p.actorId,{disengaged:true});
          if(!p.mapMove&&['walk','swim','fly','climb','dash','climb-dash','mount-move'].includes(p.key))
            setState(p.actorId,{movement:{actionId:p.id,kind:p.key,remaining:p.approval.distance??null}});
          if(p.mapAward){
            setState(p.actorId,{movement:{...p.mapAward,actionId:p.id}});
            log(`${p.name} grants ${p.mapAward.remaining} m of ${p.mapAward.routeKind} movement.`,{
              actorUid:currentUser.uid,targetId:p.actorId,source:p.optionId,reason:p.approval.sourceReason
            });
          }
          if(p.key==='grapple'){setState(p.actorId,{grappleTarget:p.targetIds[0]});setState(p.targetIds[0],{grappledBy:p.actorId});}
          if(p.key==='escape'){const holder=state(p.actorId).grappledBy;if(holder)setState(holder,{grappleTarget:null});setState(p.actorId,{grappledBy:null});}
          if(p.key==='stand'){const target=get(p.actorId);target.conditions=rows(target.conditions).map(row=>/prone/i.test(row.name)?{...row,active:false}:row);put(p.actorId,target);}
          if(p.key==='shove'&&p.choice==='prone'){const target=get(p.targetIds[0]);target.conditions=[...(target.conditions||[]),{id:`prone-${p.id}`,name:'Prone',source:'Shove',active:true,effects:[]}];put(p.targetIds[0],target);}
          if(['draw','stow','swap','retrieve','drop','disarm','hand','accessory'].includes(p.key)){
            const ownerId=p.key==='disarm'?p.targetIds[0]:p.actorId;let character=copy(get(ownerId));const item=rows(character.inventory).find(row=>row.id===p.itemId);if(!item)throw new Error('Selected item is no longer available.');
            const detach=which=>{which.equipped=false;which.equippedSlot='';for(const [slot,value] of Object.entries(character.equipment||{}))if(value?.id===which.id)delete character.equipment[slot];};
            if(['draw','swap','accessory'].includes(p.key)){
              const valid=validateEquipmentChange(character,item,p.slot);if(!valid.ok)throw new Error(valid.reason||valid.error||'Equipment change is not permitted.');
              if(p.key==='swap'){const previous=character.inventory.find(row=>row.id===p.swapItemId&&row.equipped);if(!previous)throw new Error('Select the currently wielded weapon to stow.');detach(previous);previous.location='inventory';}
              item.equipped=true;item.equippedSlot=p.slot;item.location='equipment';character.equipment={...character.equipment,[p.slot]:item};
            }else {detach(item);item.location=p.key==='retrieve'?'held':['drop','disarm'].includes(p.key)?'ground':'inventory';}
            if(p.key==='hand'){const target=copy(get(p.targetIds[0]));target.inventory=[...rows(target.inventory),{...item,location:'held'}];character.inventory=character.inventory.filter(row=>row.id!==item.id);put(p.targetIds[0],target);}
            put(ownerId,character);
          }
          if(p.kind==='technique'){
            const conditions=input.techniqueConditions??[];
            if(!Array.isArray(conditions)||conditions.length>20)throw Error('Invalid technique condition list.');
            for(const [index,record] of conditions.entries()){
              if(!record||![p.actorId,...p.targetIds].includes(record.targetId)||!record.condition?.duration?.unit)throw Error('Choose a declared target and explicit condition duration.');
              const condition=makeCondition({...record.condition,source:p.name,description:reason,allowPlayerRemoval:false},currentUser.uid,{now,encounter},'technique-'+p.id+'-'+index);
              put(record.targetId,applyCondition(get(record.targetId),condition,{now,encounter}));
            }
          }
          for(const result of input.results||[]){if(!p.targetIds.includes(result.targetId)&&result.targetId!==p.actorId)throw new Error('Results must use the declared targets.');let target=get(result.targetId);const amount=result.damage?mixedDamage(result.damage,target.damageDefences):bounded(result.healing||0);target=changeCombatHP(target,amount,{damage:Boolean(result.damage),nonlethal:p.approval.nonlethal===true,now});put(result.targetId,target);}
        }
        // Interception resolves before the selected item's durability is changed.
        for(const hit of input.durability||[]){const target=copy(get(hit.targetId)),item=rows(target.inventory).find(row=>row.id===hit.itemId);if(!item||item.durability===undefined)throw new Error('Select the struck item with recorded durability.');const [current,max]=resourcePair(item.durability);item.durability=[Math.max(0,current-bounded(hit.amount)),max];if(item.durability[0]===0){item.destroyed=true;item.equipped=false;for(const [slot,value]of Object.entries(target.equipment||{}))if(value?.id===item.id)delete target.equipment[slot];}put(hit.targetId,target);}
        log(`${p.actorName}: ${p.actorKind==='player'?p.name:'action'} ${manifests?'resolved':'failed / prevented'}.${reason?` ${reason}`:''}`,p.kind==='skill'&&p.actorKind==='player'?{skillActivity:{actionId:p.id,actorId:p.actorId,skill:p.name,ap:p.ap,costs:p.paid||p.costs||{},outcome:manifests?'resolved':'failed',checkType:p.approval?.checkType||'none'}}:{});
        privateState.lastResult={id:p.id,name:p.name,result:p.result||null,reason,outcome:input.outcome||'manifested'};privateState.pending=null;
      }else throw new Error('Unsupported combat operation.');

      encounter.combat.revision=oldRevision+1;encounter.combat.pending=publicPending(privateState.pending);
      for(const [id,character]of characters){const refs=documents.get(id),next=reconcileCharacterSystems(character,buildTalentCatalog(character,context.catalog),{now,encounter}),patch={};
        next.inventory=normalizeInventoryItems(next.inventory||[],next);
        for(const [key,value]of Object.entries(next))if(combatCharacterFields.has(key)&&value!==undefined&&!isDeepStrictEqual(refs.original[key],value))patch[key]=value;
        if(refs.original.downed&&next.downed===undefined)patch.downed=null;
        if(Object.keys(patch).length){patch.coreRevision=Number(refs.original.coreRevision||0)+1;patch.updatedAt=serverTimestamp();tx.update(refs.ref,patch);if(refs.privateExists)tx.update(refs.privateRef,patch);}
      }
      // Replace the transaction snapshot so removed participant map keys really
      // disappear; recursive merge would resurrect their old combat state.
      tx.set(encounterRef,{...encounter,updatedBy:currentUser.uid,updatedAt:serverTimestamp()});
      if(gmSnap.exists())tx.update(gmRef,{combatState:privateState});else tx.set(gmRef,{combatState:privateState});
      return {ok:true,revision:encounter.combat.revision,
        ...(queuedMovement?{queued:true,message:'Move sent to the GM for reaction review.'}:{}),
        ...(unavailable.size?{message:`Encounter synchronized. Removed ${unavailable.size} unlinked character(s) from this encounter.`}:{})};
    });}catch(error){return {ok:false,error:error.message||String(error)};}
  }};
}
