import {auditLegacySkillPromotion} from '../state/skillAffinityReconciliation.mjs';
import {campaignMembershipRole,isGameMasterRole} from '../state/campaignMembershipAccess.mjs';
import {PlayerSessionLibraryWorkspace} from './SessionLibraryWorkspace.jsx';
import {PlayerCampaignAmbience} from './CampaignSoundboardWorkspace.jsx';
import {PlayerSessionRecordingWorkspace,PlayerRecordingNotice} from './SessionRecordingWorkspace.jsx';
import { PlayerInformation } from './PlayerInformation.jsx';
import { PlayerUniversalCheckPopup } from './UniversalCheckWorkspace.jsx';
import {PlayerBattleMapView} from './BattleMapWorkspace.jsx';
import {AdvancedDiceWorkspace} from './AdvancedDiceWorkspace.jsx';
import {PlayerAsteriaCalendar} from './AsteriaCalendarWorkspace.jsx';
import {PlayerWeatherEnvironment} from './WeatherEnvironmentWorkspace.jsx';
import {PlayerWorldAtlas} from './WorldAtlasWorkspace.jsx';
import { reconcileCharacterSystems } from '../state/characterSystems.mjs';
import { resolveDashboardTab } from '../state/dashboardNavigation.mjs';
import {dashboardTabs} from '../state/dashboardMenuModel.mjs';
import { useCharacterSystemsSync } from '../sessions/useCharacterSystemsSync.js';
import { talentCatalog, selectedSkills } from './characterWorkspaceData.js';
import { gmReturnContext, returnToGM } from '../app/gmCharacterNavigation.mjs';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AsteriaAppShell, DashboardNavigation, Modal, StatusPill } from '../components/WorkspaceUI.jsx';
import { DashboardInformationRow } from '../components/DashboardInformation.jsx';
import { DashboardHeaderFold } from '../components/DashboardHeaderFold.jsx';
import { firebaseService } from '../firebase/asteriaFirebaseService.js';
import { enqueueNotifications,dismissNotification,readNotifications,saveNotifications,recoverSkillTechniques,skillRankNotifications,campaignNotificationEntries,reconcileCampaignNotifications,notificationPreview } from '../state/notificationQueue.mjs';
import { SkillTechniqueOffers } from './SkillMasteryUI.jsx';
import { acknowledgeGameplayNotice } from '../state/gameplayIntegrationView.mjs';
import { characterKnowsIdentify, normalizeCharacterStorages } from '../state/liveWorkspaceModel.mjs';
import { questRewardSummary } from '../state/questRewardModel.mjs';
import { useCampaignLiveData } from '../sessions/useCampaignLiveData.js';
import { useOwnedCharacterData } from '../sessions/useOwnedCharacterData.js';
import { mirrorCharacterSnapshot, openLegacyView } from '../app/legacyBridge.js';
import { DashboardSettingsTab, GalleryTab } from './CharacterGallerySettings.jsx';
import { InventoryWorkspace } from './InventoryWorkspace.jsx';
import {PlayerCraftingRecipes} from './CraftingRecipeWorkspace.jsx';
import {PlayerEnhancementWorkshop} from './ItemEnhancementWorkspace.jsx';
import {PlayerCraftingServices} from './CraftingServicesWorkspace.jsx';
import { PlayerItemRequestCenter } from './PlayerItemExchange.jsx';
import { PlayerDashboardOverview } from './PlayerDashboardOverview.jsx';
import { CombatDashboardLayout, useCombatPanel } from './CombatPanel.jsx';
import {
  CharacterTab,
  JournalTab,
  PartyTab,
  SessionGate,
  SkillsTab,
  SpellsTab,
  TalentsTab
} from './CharacterWorkspaceTabs.jsx';

const CHARACTER_TABS = dashboardTabs('player');

function values(value) { return Array.isArray(value) ? value : []; }

function LootModal({ campaignId, character, event, editable, onResolved, queuedWindows=[] }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const reward = values(character.pendingItemRewards).find(item => String(item.id) === String(event.id)) || {
    id: event.id,
    campaignId: event.campaignId,
    campaignName: event.payload?.campaignName,
    item: event.payload?.item,
    message: event.payload?.message,
    status: 'pending'
  };
  const slots = window.AsteriaInventory?.inferSlots?.(reward.item) || [];
  const [slot, setSlot] = useState(slots[0] || '');
  const storages=normalizeCharacterStorages(character);
  const [storageId,setStorageId]=useState(storages[0]?.id||'');
  const resolve = async action => {
    setBusy(true);
    const result = await firebaseService.resolveLoot(campaignId, character.id, reward, action, action==='equip'?slot:storageId);
    setBusy(false);
    setMessage(result?.ok?'Reward resolved.':result?.error||'The reward could not be resolved.');
    if(result?.ok) onResolved?.();
  };
  const identify=async()=>{setBusy(true);const result=await firebaseService.identifyLootReward(campaignId,character.id,reward.id);setMessage(result?.ok?'Item identified.':result?.error||'The item could not be identified.');setBusy(false);};
  const unknown=reward.item?.identified===false;
  return <Modal queuedWindows={queuedWindows} title={reward.item?.name || 'Loot Reward'} eyebrow={reward.campaignName || 'Campaign Reward'} busy={busy} dismissible={false} onClose={() => {}} footer={<div className="react-modal-actions"><button disabled={!editable || busy} onClick={() => resolve('declined')}>Decline</button>{unknown?<button disabled={!editable||busy||!characterKnowsIdentify(character)} title={characterKnowsIdentify(character)?'Cast Identify':'Identify spell required'} onClick={identify}>Identify</button>:null}<button className="primary" disabled={!editable || busy || !storages.length} title={storages.length?'Add this reward to storage':'Create a storage container first'} onClick={() => resolve('inventory')}>Add to Storage</button>{slots.length ? <button className="primary" disabled={!editable || busy} onClick={() => resolve('equip')}>Equip</button> : null}</div>}>
    <div className="react-loot-hero">{reward.item?.image ? <img src={reward.item.image} alt="" /> : <span>{String(reward.item?.name || '?').charAt(0)}</span>}<div><p>{reward.message || 'The GM awarded an item.'}</p><StatusPill>{unknown?'Unknown':reward.item?.itemClass || 'Common'}</StatusPill><p>Quantity {Number(reward.item?.qty || 1)}</p><p>{unknown?'Description: ???':reward.item?.description||reward.item?.summary||'Information coming soon.'}</p></div></div>
    <label>Inventory Storage<select disabled={!storages.length} value={storageId} onChange={event=>setStorageId(event.target.value)}>{!storages.length?<option value="">Create a storage container first</option>:null}{storages.map(storage=><option key={storage.id} value={storage.id}>{storage.name}</option>)}</select></label>
    {slots.length ? <label>Equipment slot<select value={slot} onChange={event => setSlot(event.target.value)}>{slots.map(value => <option key={value}>{value}</option>)}</select></label> : null}
    <p>{message}</p>
  </Modal>;
}

function XPModal({ event, onClose, queuedWindows=[] }) {
  return <Modal queuedWindows={queuedWindows} title="XP Received" eyebrow="Campaign Progression" onClose={onClose} footer={<button className="primary" onClick={onClose}>Continue</button>}><div className="react-xp-reward"><strong>+{Number(event.payload?.amount || 0).toLocaleString()} XP</strong><p>{event.payload?.reason || 'Campaign reward'}</p>{event.payload?.leveled ? <StatusPill tone="success">Level {event.payload?.toLevel}</StatusPill> : null}</div></Modal>;
}

function QuestAssignmentModal({ event, onClose, onOpen, queuedWindows=[] }) {
  const reward=questRewardSummary(event.payload?.reward||{});
  return <Modal queuedWindows={queuedWindows} title={event.payload?.title||'New Quest'} eyebrow={event.type==='quest-updated'?'Quest Updated':'Quest Assigned'} onClose={onClose} footer={<div className="react-modal-actions"><button onClick={onClose}>Dismiss</button><button className="primary" onClick={onOpen}>Open Quest Log</button></div>}>
    <p>{event.payload?.objective||'The GM assigned a new quest to this character.'}</p>
    {event.payload?.status?<p><b>Status:</b> {event.payload.status}</p>:null}
    {event.payload?.questGiver?<p><b>Quest giver:</b> {event.payload.questGiver}</p>:null}
    {event.payload?.deadline?<p><b>In-world deadline:</b> {event.payload.deadline}</p>:null}
    {event.payload?.note?<p>{event.payload.note}</p>:null}
    {event.payload?.rewardSummary?<p><b>Rewards received:</b> {event.payload.rewardSummary}</p>:null}
    {reward?<p className="react-quest-assignment-reward"><b>Reward:</b> {reward}</p>:null}
  </Modal>;
}

function MagicRewardModal({ campaignId, character, event, onResolved, queuedWindows=[] }) {
  const [busy, setBusy] = useState(false);
  const magicType = event.payload?.magicType || 'Unknown Magic';
  const info = window.ASTERIA_MAGIC_LIBRARY?.all?.find(item => item.name === magicType) || {};
  const respond = async accepted => {
    setBusy(true);
    const result = await firebaseService.respondMagicReward(campaignId, character.id, event.id, accepted);
    setBusy(false);
    if(result?.ok) onResolved?.();
  };
  return <Modal queuedWindows={queuedWindows} title={magicType} eyebrow="New Magical Element" busy={busy} dismissible={false} onClose={() => {}} footer={<div className="react-modal-actions"><button disabled={busy} onClick={() => respond(false)}>Decline</button><button className="primary" disabled={busy} onClick={() => respond(true)}>Accept Element</button></div>}>
    <div className="react-magic-reward" style={{ '--magic-color':info.color || '#26d9ff' }}><span>{String(info.label || magicType).charAt(0)}</span><div><h3>{magicType}</h3><p>{event.payload?.message || 'The GM granted access to a new magical element.'}</p><p>{info.description || 'Accepting adds this element to the character as a GM-granted affinity.'}</p></div></div>
  </Modal>;
}

export function CharacterDashboard({ campaignId, characterId, embedded=false }) {
  const live = useCampaignLiveData(campaignId, { mode: 'character', characterId });
  if(live.campaign?.membershipSchemaVersion===2){
    if(live.membershipLoading)return <div className="react-route-state">Verifying campaign membership...</div>;
    const uid=firebaseService.currentUser()?.uid;
    const role=campaignMembershipRole(live.campaign,uid,live.membership,campaignId);
    if(!role||(!isGameMasterRole(role)&&live.character&&live.character.ownerUid!==uid))
      return <div className="react-route-state" role="alert">You do not have access to this character dashboard.</div>;
  }
  return <CharacterDashboardContent campaignId={campaignId} characterId={characterId} live={live} embedded={embedded}/>;
}

export function OwnedCharacterDashboard({characterId}) {
  const live=useOwnedCharacterData(characterId);
  useEffect(()=>{
    const linked=live.character?.sharedCampaignId || live.character?.linkedCampaignIds?.[0];
    if(linked)window.AsteriaReactMigration?.openCharacter(linked,live.character?.campaignCharacterIds?.[linked]||characterId);
  },[live.character,characterId]);
  return <CharacterDashboardContent campaignId="" characterId={characterId} live={live}/>;
}

function CharacterDashboardContent({campaignId,characterId,live,embedded=false}) {
  const [tab, setTab] = useState('dashboard');
  const [bookAdvance,setBookAdvance]=useState(null);
  const bookScope=JSON.stringify([campaignId,characterId]);
  const currentBookScope=useRef(bookScope);
  currentBookScope.current=bookScope;
  const handleBookAdvance=reading=>{
    if(currentBookScope.current!==bookScope||reading?.kind!=='advance')return;
    setBookAdvance({...reading,scope:bookScope,token:Date.now()});setTab('skills');
  };
  const [acknowledged, setAcknowledged] = useState(() => new Set());
  const processedLoot = useRef(new Set());
  const processedMagic = useRef(new Set());
  const pendingNoticeAcknowledgements=useRef(new Set());
  const [noticeError,setNoticeError]=useState('');
  const [queueState,setQueueState]=useState(()=>({scope:bookScope,queue:readNotifications(window.localStorage,bookScope)}));
  const queue=queueState.scope===bookScope?queueState.queue:[];
  const [dashboardReveal,setDashboardReveal]=useState(null);
  const revealActive=dashboardReveal?.scope===bookScope;
  const revealTokens=useRef(new Set());
  const [techniqueBusy,setTechniqueBusy]=useState(false);
  const setQueue=update=>setQueueState(current=>{const previous=current.scope===bookScope?current.queue:readNotifications(window.localStorage,bookScope);const next=update(previous);return JSON.stringify(next)===JSON.stringify(previous)&&current.scope===bookScope?current:{scope:bookScope,queue:next};});
  const startReveal=event=>{
    if(event.scope!==bookScope||currentBookScope.current!==bookScope||revealTokens.current.has(event.token))return;
    revealTokens.current.add(event.token);
    setQueue(current=>enqueueNotifications(current,skillRankNotifications(event.id,event.skillName,event.previousRank,event.nextRank,event.hasTechnique)));
    setDashboardReveal({...event,startedAt:Date.now(),revealed:false});
  };
  useEffect(()=>{
    if(!dashboardReveal||dashboardReveal.scope!==bookScope)return;
    const token=dashboardReveal.token;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const swap=window.setTimeout(()=>setDashboardReveal(current=>current?.token===token?{...current,revealed:true}:current),reduced?0:1000);
    const done=window.setTimeout(()=>setDashboardReveal(current=>current?.token===token?null:current),reduced?0:2000);
    return()=>{window.clearTimeout(swap);window.clearTimeout(done);};
  },[dashboardReveal?.token,bookScope]);
  const rawCharacter = live.character;
  const catalog = useMemo(()=>rawCharacter?talentCatalog(rawCharacter):[],[rawCharacter]);
  const character = useMemo(()=>rawCharacter?reconcileCharacterSystems(rawCharacter,catalog,{grantIncrease:true,encounter:live.encounter,now:live.clock}):null,[rawCharacter,catalog,live.encounter,live.clock]);
  const uid = firebaseService.currentUser()?.uid;
  const isOwner = window.AsteriaCharacterAccess.owns(character, uid);
  const repairAttempt=useRef('');
  useEffect(()=>{
    if(!campaignId || !isOwner || !live.online || !rawCharacter)return;
    const findings=auditLegacySkillPromotion(rawCharacter);
    if(!findings.some(row=>row.legacyShape))return;
    const marker=JSON.stringify([campaignId,characterId,rawCharacter.coreRevision,findings]);
    if(repairAttempt.current===marker)return;
    repairAttempt.current=marker;
    firebaseService.reconcileLegacySkillRanks(campaignId,characterId).catch(()=>{repairAttempt.current='';});
  },[campaignId,characterId,isOwner,live.online,rawCharacter]);
  const editable = Boolean(campaignId && isOwner && live.session?.editable);
  const combat=useCombatPanel(campaignId,character||{id:characterId},live.encounter,editable && live.online && !live.error,'',live.session?.id);
  const gmReturn = gmReturnContext(live.campaign, character, uid, window, live.membership);
  useEffect(()=>{
    setAcknowledged(new Set());
    setBookAdvance(null);
    setQueueState({scope:bookScope,queue:readNotifications(window.localStorage,bookScope)});setDashboardReveal(null);revealTokens.current.clear();setTechniqueBusy(false);
    processedLoot.current.clear();
    processedMagic.current.clear();
    pendingNoticeAcknowledgements.current.clear();
    setNoticeError('');
  },[campaignId,characterId]);
  useEffect(()=>{
    const openTab=event=>{if(CHARACTER_TABS.some(tabRecord=>tabRecord.id===event.detail?.tab) && (campaignId || !['quest','information','party','crafting','asteria-calendar','weather-environment','world-atlas','session-library','soundboard','session-recordings'].includes(event.detail?.tab)))setTab(event.detail.tab);};
    window.addEventListener('asteria:open-character-tab',openTab);
    return()=>window.removeEventListener('asteria:open-character-tab',openTab);
  },[campaignId]);
  useEffect(() => {
    mirrorCharacterSnapshot(rawCharacter);
    if(campaignId && rawCharacter?.id && isOwner) {
      Promise.resolve()
        .then(() => firebaseService.mirrorOwnedCharacter(rawCharacter.sourceCharacterId||rawCharacter.id,rawCharacter))
        .catch(() => {});
    }
  }, [rawCharacter, isOwner, campaignId]);
  const coreSyncError=useCharacterSystemsSync(campaignId,isOwner&&rawCharacter?{[characterId]:rawCharacter}:{},live.encounter,live.session?.editable,live.online&&!live.error);
  const entries=isOwner?campaignNotificationEntries(live.events,characterId,acknowledged,processedLoot.current,processedMagic.current,editable):[];
  const skills=useMemo(()=>character?selectedSkills(character):[],[character]);
  useEffect(()=>{if(queueState.scope===bookScope&&isOwner)saveNotifications(window.localStorage,bookScope,queueState.queue);},[queueState,bookScope,isOwner]);
  useEffect(()=>{
    if(!isOwner||live.loading||!character||!live.online||live.error)return;
    setQueue(previous=>{
      const next=reconcileCampaignNotifications(previous,entries);
      return revealActive||bookAdvance||techniqueBusy?next:recoverSkillTechniques(next,skills);
    });
  },[live.events,character,isOwner,editable,acknowledged,bookScope,live.loading,live.online,live.error,revealActive,bookAdvance,techniqueBusy]);
  const head=isOwner&&!revealActive&&!bookAdvance?queue[0]:null;
  const queuedWindows=queue.slice(1).map(notificationPreview);
  const event=live.events.find(row=>row.id===head?.eventId);
  const noticeSkill=skills.find(row=>row.id===head?.skillId);
  const dismissHead=()=>{if(head)setQueue(current=>dismissNotification(current,head.id));};
  const resolveTechnique=async id=>{
    if(!editable||!live.online||live.error||techniqueBusy||head?.type!=='skill-technique'||!noticeSkill)return;
    setTechniqueBusy(true);setNoticeError('');
    try{const result=await firebaseService.chooseSkillTechnique(campaignId,characterId,noticeSkill.name,id);
      if(currentBookScope.current!==bookScope)return;
      if(!result?.ok)throw Error(result?.error||'Technique selection failed.');
      dismissHead();
    }catch(error){setNoticeError(error.message);}finally{if(currentBookScope.current===bookScope)setTechniqueBusy(false);}
  };
  const acknowledgeNotice=async (event,openQuest=false)=>{
    if(!event || pendingNoticeAcknowledgements.current.has(event.id))return;
    pendingNoticeAcknowledgements.current.add(event.id);
    setNoticeError('');
    try{
      await acknowledgeGameplayNotice(event,id=>
        firebaseService.acknowledgeEvent(campaignId,id,{status:'acknowledged'}));
      setAcknowledged(previous=>new Set([...previous,event.id]));
      if(currentBookScope.current===bookScope){dismissHead();if(openQuest)setTab('quest');}
    }catch(error){
      setNoticeError(error?.message||'Could not acknowledge this notification. Retry to continue.');
    }finally{
      pendingNoticeAcknowledgements.current.delete(event.id);
    }
  };
  const resolvedLoot=()=>{if(event){processedLoot.current.add(event.id);dismissHead();}};
  const resolvedMagic=()=>{if(event){processedMagic.current.add(event.id);dismissHead();}};
  if(live.error && !character) return <div className="react-route-state" role="alert">{live.error}</div>;
  if(live.loading) return <div className="react-route-state">Connecting Character Dashboard...</div>;
  if(!character) return <div className="react-route-state" role="alert">This character is unavailable. Return to your campaigns and check its link.</div>;
  if(!campaignId && !isOwner) return <div className="react-route-state" role="alert">Only the owner can view this unassigned character.</div>;
  if(!isOwner && window.AsteriaCharacterAccess.isGM(live.campaign, uid, live.membership) && !window.AsteriaCharacterAccess.isLinked(live.campaign, character)) return <div className="react-route-state" role="alert">This character is not linked to your campaign.</div>;
  const tabs=CHARACTER_TABS.filter(item=>campaignId || !['quest','information','party','crafting','battle-maps','asteria-calendar','weather-environment','world-atlas'].includes(item.id));
  const activeTab = resolveDashboardTab(tabs, tab);
  const navigate=next=>{if(tabs.some(item=>item.id===next))setTab(next);else window.toast?.('Link this character to a campaign to view campaign information.');};
  const resourceEditable = editable && live.online && !live.error && !combat.active;
  const updateResource = (resource, amount) => firebaseService.updateResource(campaignId, character.id, resource, amount, { source:'Character Dashboard HUD',expectedCoreRevision:Number(character.coreRevision || 0) });
  return <AsteriaAppShell
    className={embedded?'react-character-dashboard react-dashboard-embedded':'react-character-dashboard asteria-canvas-workspace-mode'}
    showHeader={false}
  >
    {!embedded?<DashboardHeaderFold scope="player"/>:null}
    {gmReturn ? <button type="button" className="react-gm-return" onClick={() => returnToGM(gmReturn)}>← Back to GM Dashboard</button> : null}
    {campaignId?<SessionGate session={live.session} />:<div className="react-unassigned-dashboard" role="status"><b>Unassigned character</b><p>You can inspect this character now. Link a campaign and join an active session to use gameplay actions.</p><div className="react-action-row"><button onClick={()=>openLegacyView('workspace',()=>window.AsteriaWorkspace?.openDashboard?.('campaigns'))}>Link a campaign</button><button onClick={()=>openLegacyView('workspace',()=>window.AsteriaGameplay?.openCharacterForgeHub?.())}>Back to Character Forge</button></div></div>}
    <DashboardInformationRow campaign={live.campaign || {}} session={live.session} character={character} partyWorkspace={live.partyWorkspace} editable={resourceEditable} onResourceChange={updateResource} online={live.online} connectionState={live.connectionState} error={live.error || coreSyncError} loading={live.loading} />
    {campaignId?<PlayerRecordingNotice key={campaignId} campaignId={campaignId}/>:null}
    <div className="asteria-dashboard-body" data-dashboard-role="player">
    <DashboardNavigation role="player" storageScope={characterId+":"+uid} tabs={tabs} active={activeTab} onChange={navigate} ariaLabel="Character Dashboard menu" />
    <div className="asteria-dashboard-page-content">
    <CombatDashboardLayout combat={combat}>
    {activeTab === 'dashboard' ? <><PlayerDashboardOverview rankReveal={revealActive?dashboardReveal:null} resolvedSkills={skills} combat={combat} isGM={window.AsteriaCharacterAccess.isGM(live.campaign,uid,live.membership)} sessionEditable={live.session?.editable} clock={{encounter:live.encounter,now:live.clock,sessionId:live.session?.id}} abilityEditable={editable && live.online && !live.error} campaignId={campaignId} campaign={live.campaign || {}} character={character} characters={live.characters} partyWorkspace={live.partyWorkspace} editable={editable} canEditLayout={isOwner} onNavigate={navigate} /></> : null}
    {activeTab === 'character' ? <CharacterTab campaignId={campaignId} character={character} editable={editable} /> : null}
    {activeTab === 'talents' ? <TalentsTab campaignId={campaignId} character={character} editable={editable && live.online && !live.error} characters={live.characters} encounter={live.encounter} combat={combat} clock={{encounter:live.encounter,now:live.clock,sessionId:live.session?.id}} /> : null}
    {activeTab === 'skills' ? <SkillsTab combat={combat} resolvedSkills={skills} notificationHost={{startReveal,rankReveal:revealActive?dashboardReveal:null}} bookAdvance={bookAdvance?.scope===bookScope?bookAdvance:null} onBookAdvanceConsumed={token=>setBookAdvance(current=>current?.token===token?null:current)} clock={{encounter:live.encounter,now:live.clock}} campaignId={campaignId} character={character} characters={live.characters} editable={editable} online={live.online&&!live.error} /> : null}
    {activeTab === 'spells' ? <SpellsTab campaignId={campaignId} character={character} editable={editable && live.online && !live.error} combat={combat} /> : null}
    {activeTab === 'crafting' && campaignId ? <div className="react-crafting-workspace">
      <PlayerCraftingRecipes campaignId={campaignId} character={character} editable={editable}/>
      <PlayerEnhancementWorkshop campaignId={campaignId} character={character} editable={editable}/>
      <PlayerCraftingServices campaignId={campaignId} character={character} editable={editable}/>
    </div> : null}
    {activeTab === 'inventory' ? <InventoryWorkspace onSkillBookAdvance={handleBookAdvance} campaignId={campaignId} character={character} characters={live.characters} ecosystem={live.itemEcosystem} editable={editable} events={live.events} partyLoot={live.partyLoot} combat={combat} online={live.online&&!live.error} /> : null}
    {['information','quest'].includes(activeTab) ? <PlayerInformation key={`${character.id}-${activeTab}`} campaignId={campaignId} character={character} partyWorkspace={live.partyWorkspace} events={live.events} editable={editable} isOwner={isOwner} initialTab={activeTab==='quest'?'quests':'news'}/> : null}
    {activeTab === 'journal' ? <JournalTab campaignId={campaignId} character={character} editable={editable} /> : null}
    {activeTab === 'party' ? <PartyTab campaignId={campaignId} character={character} characters={live.characters} partyWorkspace={live.partyWorkspace} messages={live.partyChat} presence={live.presence} editable={editable} /> : null}
    {activeTab === 'gallery' ? <GalleryTab campaignId={campaignId} character={character} editable={editable} /> : null}
    {activeTab === 'battle-maps' && campaignId ? <PlayerBattleMapView campaignId={campaignId} encounter={live.encounter} character={character}/> : null}
    {activeTab === 'advanced-dice' ? <AdvancedDiceWorkspace role="player" ownedCharacterId={isOwner?(character?.sourceCharacterId||characterId):""}/> : null}
    {activeTab === 'asteria-calendar' && campaignId ? <PlayerAsteriaCalendar campaignId={campaignId}/> : null}
    {activeTab === 'weather-environment' && campaignId ? <PlayerWeatherEnvironment campaignId={campaignId}/> : null}
    {activeTab === 'world-atlas' && campaignId ? <PlayerWorldAtlas campaignId={campaignId}/> : null}
    {activeTab === 'session-library' && campaignId ? <PlayerSessionLibraryWorkspace campaignId={campaignId}/> : null}
    {activeTab === 'soundboard' && campaignId ? <PlayerCampaignAmbience campaignId={campaignId}/> : null}
    {activeTab === 'session-recordings' && campaignId ? <PlayerSessionRecordingWorkspace campaignId={campaignId}/> : null}
    {activeTab === 'settings' ? <DashboardSettingsTab campaignId={campaignId} character={character} editable={isOwner}
      onNavigate={navigate} /> : null}
    {campaignId&&isOwner?<PlayerUniversalCheckPopup campaignId={campaignId} characterId={characterId} online={live.online&&!live.error} canvasSettingsAvailable={activeTab==='dashboard'}/>:null}
    {campaignId?<PlayerItemRequestCenter campaignId={campaignId} character={character} characters={live.characters} ecosystem={live.itemEcosystem} editable={editable} />:null}
    </CombatDashboardLayout>
    {noticeError?<p className="react-action-message" role="alert">{noticeError}</p>:null}
    {head?.type==='skill-rank'?<Modal key={head.id} title="Skill Rank Up" eyebrow="Skill mastery" queuedWindows={queuedWindows} onClose={dismissHead} footer={<button className="primary" onClick={dismissHead}>Continue</button>}><div className="asteria-rank-notice"><strong>{head.skillName}</strong><p>{head.fromRank} → {head.toRank}</p></div></Modal>:
    head?.type==='skill-technique'?<Modal key={head.id} title="Select Skill Technique" eyebrow="Skill mastery" queuedWindows={queuedWindows} dismissible={false} busy={techniqueBusy} onClose={()=>{}}>{noticeSkill?.pendingTechnique?.rank===head.toRank?<SkillTechniqueOffers skill={noticeSkill} disabled={!editable||!live.online||!!live.error||techniqueBusy} onChooseTechnique={resolveTechnique}/>:<p role="status">Waiting for confirmed technique options…</p>}{noticeError?<p role="alert">{noticeError}</p>:null}</Modal>:
    event&&head?.type==='loot-reward'&&editable?<LootModal key={head.id} queuedWindows={queuedWindows} campaignId={campaignId} character={character} event={event} editable={editable} onResolved={resolvedLoot}/>:
    event&&head?.type==='magic-element-reward'&&editable?<MagicRewardModal key={head.id} queuedWindows={queuedWindows} campaignId={campaignId} character={character} event={event} onResolved={resolvedMagic}/>:
    event&&['quest-assigned','quest-updated'].includes(head?.type)?<QuestAssignmentModal key={head.id} queuedWindows={queuedWindows} event={event} onClose={()=>acknowledgeNotice(event,false)} onOpen={()=>acknowledgeNotice(event,true)}/>:
    event&&head?.type==='xp-reward'?<XPModal key={head.id} queuedWindows={queuedWindows} event={event} onClose={()=>acknowledgeNotice(event)}/>:null}
    </div>
    </div>
  </AsteriaAppShell>;
}
