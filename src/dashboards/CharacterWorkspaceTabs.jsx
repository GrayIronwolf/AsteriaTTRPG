import {StartingWealth} from './StartingWealth.jsx';
import {FAMILY,familySummary,storyFrom} from '../state/forgeOrigin.mjs';
import { spellPaymentProblem } from '../state/combatRules.mjs';
import { universalSkillPreview } from '../state/universalCheckModel.mjs';
import { CombatActionButton } from './CombatPanel.jsx';
import { questType } from '../state/questWorkflowModel.mjs';
import { useAsyncAction as useAction } from '../components/useAsyncAction.js';
import { QuestDetails, QuestObjectives } from '../components/QuestDetails.jsx';
import { QUEST_STATUSES, questIsClosed, questProgress } from '../state/questWorkflowModel.mjs';
import React, { useEffect, useRef, useState } from 'react';
import { EmptyState, FilterControl, Modal, Panel, ResourceBar, SearchField, StatusPill, Tabs } from '../components/WorkspaceUI.jsx';
import { firebaseService } from '../firebase/asteriaFirebaseService.js';
import { questRewardClaimed, questRewardSummary } from '../state/questRewardModel.mjs';
import { CHARACTERISTICS, characteristicCap, characteristicTier, characteristicValue, sessionRemainingMs } from '../state/liveWorkspaceModel.mjs';
import { characterClasses, knownMagic, knownSpells, quests, raceTraits, selectedSkills } from './characterWorkspaceData.js';
import { MasterySkillCard, MasterySkillWindow, SkillTechniqueOffers } from './SkillMasteryUI.jsx';
import { trainingRequirements } from '../state/skillTrainingModel.mjs';
import { qualifiedPlayerTeachers } from '../state/skillTeacherModel.mjs';
import { SKILL_RANKS } from '../state/liveWorkspaceModel.mjs';
import '../styles/skill-mastery.css';
import {enqueueNotifications,dismissNotification,skillRankNotifications,readNotifications,saveNotifications,recoverSkillTechniques} from '../state/notificationQueue.mjs';

function formatDuration(milliseconds) {
  const seconds=Math.max(0,Math.floor(milliseconds/1000));
  return `${String(Math.floor(seconds/3600)).padStart(2,'0')}:${String(Math.floor(seconds%3600/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
}

export function SessionGate({ session }) {
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
  return <div className={`react-session-gate ${session.editable?'open':'locked'}`} role="status">
    <b>{session.editable?'Live editing enabled':'Dashboard locked'}</b>
    <span>{session.editable?`Session ends automatically in ${formatDuration(sessionRemainingMs(session,now))}`:session.status==='expired'?'The 10-hour session limit was reached.':session.status==='paused'?'The GM paused this session.':'The GM must start the session to enable gameplay actions.'}</span>
  </div>;
}



function InfoModal({ record, title, eyebrow, onClose }) {
  if(!record) return null;
  const effects=Array.isArray(record.effects)?record.effects:record.effects?[record.effects]:[];
  return <Modal title={title||record.name} eyebrow={eyebrow} onClose={onClose} footer={<button className="primary" onClick={onClose}>Close</button>}>
    {record.image?<img className="react-record-art" src={record.image} alt=""/>:null}
    <p>{record.description||record.summary||'Information coming soon.'}</p>
    {effects.length?<><h3>Effects</h3><ul>{effects.map((effect,index)=><li key={index}>{typeof effect==='object'?effect.description||effect.name||JSON.stringify(effect):effect}</li>)}</ul></>:null}
    {record.body?<div className="react-source-preview">{String(record.body).slice(0,4000)}</div>:null}
  </Modal>;
}

function CharacteristicsPanel({ campaignId, character, editable }) {
  const action=useAction();
  const [draft,setDraft]=useState({});
  useEffect(()=>setDraft({}),[character.id]);
  const staged=Object.values(draft).reduce((sum,value)=>sum+Number(value||0),0);
  const available=Math.max(0,Number(character.cp||0)-staged);
  const change=(key,delta)=>setDraft(current=>{
    const value=characteristicValue(character,key);
    const cap=characteristicCap(character,key);
    const currentAmount=Number(current[key]||0);
    const nextAmount=Math.max(0,Math.min(currentAmount+delta,Math.max(0,cap-value)));
    if(delta>0 && available<1) return current;
    const next={...current,[key]:nextAmount};
    if(!nextAmount) delete next[key];
    return next;
  });
  const apply=async()=>{
    const result=await action.run(()=>firebaseService.spendCPBatch(campaignId,character.id,draft),`Applied ${staged} Characteristic Point${staged===1?'':'s'}.`);
    if(result?.ok) setDraft({});
  };
  return <section className="react-characteristics-panel react-characteristics-parchment" aria-label="Characteristics">
    <header className="react-characteristics-heading"><h2>Characteristics</h2><StatusPill>{available} CP available</StatusPill></header>
    <p className="react-help">Stage available Characteristic Points with the controls below. Constitution, Endurance, and Wisdom each add 10 maximum HP, SP, or MP per applied point.</p>
    <div className="react-characteristic-gallery">{CHARACTERISTICS.map(stat=>{
      const base=characteristicValue(character,stat.key);
      const pending=Number(draft[stat.key]||0);
      const value=base+pending;
      const tier=characteristicTier(value);
      const cap=characteristicCap(character,stat.key);
      return <article key={stat.key} className="react-characteristic-paper react-characteristic-paper--card" data-characteristic={stat.key}>
        <header><h3>{stat.label}</h3><span>{stat.short}</span></header>
        <strong>{value}</strong>
        <small>{tier.label}</small>
        <small>Tier Cap {cap}</small>
        <div className="react-characteristic-controls">
          <button className="react-characteristic-stepper" aria-label={`Remove staged point from ${stat.label}`} disabled={!editable||action.busy||pending<1} onClick={()=>change(stat.key,-1)} type="button">−</button>
          <span>{pending?`+${pending} staged`:'No change'}</span>
          <button className="react-characteristic-stepper" aria-label={`Add point to ${stat.label}`} disabled={!editable||action.busy||available<1||value>=cap} onClick={()=>change(stat.key,1)} type="button">+</button>
        </div>
      </article>;
    })}</div>
    <div className="react-characteristics-apply"><span>{staged} CP staged</span><button className="primary" disabled={!editable||action.busy||staged<1} onClick={apply} type="button">Apply Characteristic Points</button></div>
    <p className="react-action-message" role="status">{action.message}</p>
  </section>;
}

function detailLabel(value) {
  return String(value || '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .replace(/\b\w/g, letter => letter.toUpperCase());
}

function detailValue(value) {
  if(Array.isArray(value)) return value.filter(Boolean).join(', ');
  if(value && typeof value === 'object') {
    return Object.entries(value)
      .filter(([, entry]) => entry !== '' && entry !== null && entry !== undefined && entry !== false)
      .map(([key, entry]) => `${detailLabel(key)}: ${detailValue(entry)}`)
      .join('; ');
  }
  return value === 0 ? '0' : String(value || '').trim();
}

function detailRows(source = {}, preferred = [], extra = []) {
  const ignored = new Set(['image', 'portrait', 'characterImage', 'id', 'slug']);
  const keys = [...new Set([...preferred, ...Object.keys(source || {})])];
  return keys.filter(key => !ignored.has(key)).map(key => ({
    key,
    label: detailLabel(key),
    value: detailValue(source?.[key])
  })).filter(row => row.value).concat(extra.filter(row => row?.value));
}

function CharacterDetailPanel({ title, rows, emptyMessage }) {
  return <Panel title={title} className="react-character-detail-panel">
    {rows.length ? <dl className="react-detail-list react-character-detail-list">{rows.map(row => <div key={`${title}-${row.key || row.label}`}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl> : <p className="react-quiet-state">{emptyMessage}</p>}
  </Panel>;
}

export function CharacterTab({ campaignId, character, editable }) {
  const [trait,setTrait]=useState(null);
  const traits=raceTraits(character);
  const progression=window.AsteriaProgression?.progressSummary?.({...character})||{xp:Number(character.xp||0),xpMax:Number(character.xpMax||1000)};
  const schema=character.character || {};
  const schemaOrigin=schema.origin || {};
  const appearance={...(schema.appearance || {}),...(character.appearance || {})};
  const origin=storyFrom(character);
  for(const key of ['birthplacePath','customBirthplace','backgroundId'])delete origin[key];
  if(origin.customDescription)delete origin.backgroundDescription;
  const family={...(schema.family_tree || {}),...(character.family_tree || {})};
  const race=typeof character.race==='object' ? character.race.title || character.race.name : character.race || schema.race?.title;
  const campaign=character.campaignName || character.campaign || 'Linked campaign';
  const identityRows=[
    {key:'name',label:'Name',value:character.name || 'Unnamed Character'},
    {key:'race',label:'Race',value:race || 'Unselected'},
    {key:'class',label:'Class',value:characterClasses(character).join(' / ') || 'Unselected'},
    {key:'campaign',label:'Campaign',value:campaign},
    {key:'age',label:'Age',value:detailValue(character.age)},
    {key:'pronouns',label:'Pronouns',value:detailValue(character.pronouns)}
  ].filter(row=>row.value);
  const appearanceRows=detailRows(appearance,['height','weight','body_type','body_build','skin_colour','fur_colour','scale_colour','feather_colour','hair_style','hair_colour','eye_colour','facial_hair','scars','markings','tattoos','accessories','special_features']);
  const originRows=detailRows(origin,['birthplace','history','backstory','personality','goals','ideals','flaws','notes'],[
    {key:'origin',label:'Origin',value:detailValue(character.originTitle || schemaOrigin.title || character.origin)}
  ]).sort((left,right)=>left.key==='origin'?-1:right.key==='origin'?1:0);
  for(const key of Object.keys(FAMILY))family[key]=familySummary(family[key]);
  const familyRows=detailRows(family,Object.keys(FAMILY));
  const portrait=character.image || character.portrait || appearance.image || appearance.portrait;
  return <div className="react-character-tab-grid">
    <div className="react-character-primary-column">
      <Panel title="Character Identity" className="react-character-identity-panel"><div className="react-character-identity-summary">{portrait?<img src={portrait} alt={`${character.name||'Character'} portrait`}/>:<span>{String(character.name||'?').charAt(0)}</span>}<dl className="react-detail-list">{identityRows.map(row=><div key={row.key}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl></div></Panel>
      <Panel title="Progression"><ResourceBar label="XP" kind="xp" value={progression.xp} maximum={progression.xpMax}/><dl className="react-detail-list"><div><dt>Level</dt><dd>{Number(character.level||0)}</dd></div><div><dt>CP</dt><dd>{Number(character.cp||0)}</dd></div><div><dt>TP</dt><dd>{Number(character.tp||0)}</dd></div></dl></Panel>
    </div>
    <CharacteristicsPanel campaignId={campaignId} character={character} editable={editable}/>
    <div className="react-character-information-grid">
      <CharacterDetailPanel title="Appearance" rows={appearanceRows} emptyMessage="Appearance details have not been recorded yet."/>
      <StartingWealth campaignId={campaignId} character={character}/>
      <CharacterDetailPanel title="Origin & Background" rows={originRows} emptyMessage="Origin and background details have not been recorded yet."/>
      <CharacterDetailPanel title="Family & Personal History" rows={familyRows} emptyMessage="Family information has not been recorded yet."/>
    </div>
    <Panel title="Racial Traits" className="react-full-panel"><div className="react-card-gallery">{traits.map(record=><button className="react-record-card" key={record.id} onClick={()=>setTrait(record)}><b>{record.name}</b><span>{record.description}</span><small>Open full trait</small></button>)}{!traits.length?<EmptyState title="Racial traits coming soon"/>:null}</div></Panel>
    <InfoModal record={trait} eyebrow={`${character.race||'Race'} Trait`} onClose={()=>setTrait(null)}/>
  </div>;
}

export { TalentsTab } from './ClassTalentTree.jsx';

export function SkillsTab({ campaignId, character, editable, online=true, clock={}, characters=[], bookAdvance=null, onBookAdvanceConsumed, notificationHost=null, resolvedSkills, combat }) {
  const skills=resolvedSkills ?? selectedSkills(character);
  const [details,setDetails]=useState(null);
  const [query,setQuery]=useState('');
  const [category,setCategory]=useState('All');
  const [pending,setPending]=useState(null);
  const [highlighted,setHighlighted]=useState(null);
  const seenSkills=useRef(null);
  const [newSkillIds,setNewSkillIds]=useState([]);
  const skillScope=JSON.stringify([campaignId,character.id]);
  useEffect(()=>{
    const ids=new Set(skills.map(skill=>skill.id));
    const previous=seenSkills.current;
    seenSkills.current={scope:skillScope,ids};
    if(!previous||previous.scope!==skillScope){setNewSkillIds([]);return;}
    const added=[...ids].filter(id=>!previous.ids.has(id));
    if(added.length)setNewSkillIds(current=>[...new Set([...current,...added])]);
  },[skillScope,skills]);
  const [trainingMode,setTrainingMode]=useState('self');
  const [teacherId,setTeacherId]=useState('');
  const [npcTeachers,setNpcTeachers]=useState([]);
  const [npcTeacherStatus,setNpcTeacherStatus]=useState('');
  const [trainingOutcome,setTrainingOutcome]=useState(null);
  const [localReveal,setLocalReveal]=useState(null);
  const rankReveal=notificationHost?notificationHost.rankReveal:localReveal;
  const setRankReveal=setLocalReveal;
  const startReveal=event=>{if(notificationHost)notificationHost.startReveal(event);else setLocalReveal(event);};
  const [noticeState,setNoticeState]=useState(()=>({scope:skillScope,queue:readNotifications(window.localStorage,skillScope)}));
  const notices=noticeState.scope===skillScope?noticeState.queue:[];
  const setNotices=update=>setNoticeState(current=>{
    const queue=current.scope===skillScope?current.queue:readNotifications(window.localStorage,skillScope);
    return {scope:skillScope,queue:typeof update==='function'?update(queue):update};
  });
  const delivered=useRef(new Set());
  const noticeScope=useRef(skillScope);
  const head=notificationHost||rankReveal?null:notices[0];
  const revealScope=useRef(skillScope);
  revealScope.current=skillScope;
  const mounted=useRef(false);
  const galleryRef=useRef(null);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{setRankReveal(null);setTrainingOutcome(null);setNoticeState({scope:skillScope,queue:readNotifications(window.localStorage,skillScope)});delivered.current.clear();noticeScope.current=skillScope;},[skillScope]);
  useEffect(()=>{
    if(!notificationHost&&noticeState.scope===skillScope)saveNotifications(window.localStorage,skillScope,noticeState.queue);
  },[noticeState,skillScope]);
  useEffect(()=>{
    if(notificationHost||rankReveal||pending||bookAdvance||!editable||!online)return;
    setNoticeState(current=>{
      if(current.scope!==skillScope)return current;
      const next=recoverSkillTechniques(current.queue,skills);
      return JSON.stringify(next)===JSON.stringify(current.queue)?current:{scope:skillScope,queue:next};
    });
  },[skills,rankReveal,pending,bookAdvance,editable,online,skillScope]);
  useEffect(()=>{
    if(notificationHost||!rankReveal||rankReveal.scope!==skillScope)return;
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const card=Array.from(galleryRef.current?.querySelectorAll('[data-skill-card-id]')||[]).find(node=>node.dataset.skillCardId===String(rankReveal.id));
    card?.scrollIntoView({block:'nearest',behavior:'instant'});
    const swap=window.setTimeout(()=>setRankReveal(current=>current?.token===rankReveal.token?{...current,revealed:true}:current),reduced?0:1000);
    const done=window.setTimeout(()=>{setTrainingOutcome(rankReveal.outcome);const entries=skillRankNotifications(rankReveal.id,rankReveal.skillName,rankReveal.previousRank,rankReveal.nextRank,rankReveal.hasTechnique);const fresh=entries.filter(entry=>!delivered.current.has(entry.id));fresh.forEach(entry=>delivered.current.add(entry.id));setNotices(current=>enqueueNotifications(current,fresh));setRankReveal(null);},reduced?0:2000);
    return()=>{window.clearTimeout(swap);window.clearTimeout(done);};
  },[rankReveal?.token,skillScope]);
  useEffect(()=>{
    if(notificationHost||!rankReveal||rankReveal.scope!==skillScope)return;
    const entries=skillRankNotifications(rankReveal.id,rankReveal.skillName,rankReveal.previousRank,rankReveal.nextRank,rankReveal.hasTechnique);
    setNotices(current=>enqueueNotifications(current,entries));
  },[rankReveal?.token,skillScope]);
  useEffect(()=>{
    if(!notificationHost||!rankReveal||rankReveal.scope!==skillScope)return;
    const card=Array.from(galleryRef.current?.querySelectorAll('[data-skill-card-id]')||[]).find(node=>node.dataset.skillCardId===String(rankReveal.id));
    card?.scrollIntoView({block:'nearest',behavior:'instant'});
  },[rankReveal?.token,skillScope]);
  const seenBookAdvance=useRef(null);
  useEffect(()=>{
    if(!bookAdvance||bookAdvance.scope!==skillScope||seenBookAdvance.current===bookAdvance.token||rankReveal)return;
    const skill=skills.find(row=>row.name===bookAdvance.skillName);
    if(!skill||skill.rankName!==bookAdvance.toRank)return;
    const from=SKILL_RANKS.indexOf(bookAdvance.fromRank),to=SKILL_RANKS.indexOf(bookAdvance.toRank);
    seenBookAdvance.current=bookAdvance.token;
    onBookAdvanceConsumed?.(bookAdvance.token);
    if(from<0||to!==from+1)return;
    setDetails(null);setPending(null);setQuery('');setCategory('All');setHighlighted(skill.id);setTrainingOutcome(null);
        startReveal({scope:skillScope,id:skill.id,skillName:skill.name,hasTechnique:bookAdvance.techniquePending,previousRank:bookAdvance.fromRank,nextRank:bookAdvance.toRank,outcome:{completed:true,nextRank:bookAdvance.toRank,source:'book',skillName:skill.name},token:bookAdvance.token,revealed:false});
  },[bookAdvance,skillScope,skills,rankReveal,onBookAdvanceConsumed]);
  const [showAddSkill,setShowAddSkill]=useState(false);
  const [skillSearch,setSkillSearch]=useState('');
  const [requestedSkill,setRequestedSkill]=useState('');
  const action=useAction();
  useEffect(()=>{setPending(null);setDetails(null);setHighlighted(null);},[campaignId,character.id]);
  const categories=['All',...new Set(skills.map(skill=>skill.category).filter(Boolean))];
  const visible=skills.filter(skill=>(category==='All'||skill.category===category)&&
    `${skill.name} ${skill.rankName} ${skill.category} ${skill.description||''}`.toLowerCase().includes(query.toLowerCase()));
  const selected=skills.find(skill=>skill.id===pending);
  const trainingRule=selected?trainingRequirements(selected.rankName,trainingMode):null;
  const activeTraining=selected?.training?.mode===trainingMode&&selected.training.currentRank===selected.rankName&&!selected.training.exhausted?selected.training:null;
  const qualifiedTeachers=skill=>qualifiedPlayerTeachers(characters,skill?.name,SKILL_RANKS[skill?.rank],character.id);
  useEffect(()=>{
    if(trainingMode!=='teacher'||!pending||!campaignId||!online){setNpcTeachers([]);setNpcTeacherStatus('');return;}
    const skill=skills.find(row=>row.id===pending);
    if(!skill)return;
    let cancelled=false;
    setNpcTeachers([]);setNpcTeacherStatus('Loading approved NPC teachers...');
    firebaseService.listSkillTrainers(campaignId,character.id,skill.name).then(result=>{
      if(cancelled)return;
      setNpcTeachers(result?.ok&&Array.isArray(result.teachers)?result.teachers:[]);
      setNpcTeacherStatus(result?.ok?'':result?.error||'NPC teachers could not be loaded.');
    }).catch(error=>{if(!cancelled)setNpcTeacherStatus(error?.message||'NPC teachers could not be loaded.');});
    return()=>{cancelled=true;};
  },[trainingMode,pending,campaignId,character.id,online]);
  const skillCatalogue=(window.ASTERIA_UNIVERSAL_COMPENDIUM_INDEX?.entries||[]).filter(row=>
    String(row.type||row.metadata?.type||row.domain||'').toLowerCase()==='skill');
  const eligibleNewSkills=skillCatalogue.filter(row=>{
    const name=String(row.title||row.name||'');
    return !skills.some(skill=>skill.name.toLowerCase()===name.toLowerCase())&&
      !(character.skillAcquisitionRequests||[]).some(req=>req.status==='pending'&&req.skillName?.toLowerCase()===name.toLowerCase())&&
      name.toLowerCase().includes(skillSearch.toLowerCase());
  }).slice(0,80);
  const pendingRequests=(character.skillAcquisitionRequests||[]).filter(row=>row.status==='pending');
  const openedSkill=skills.find(skill=>skill.id===details);
  const recordTraining=async()=>{
    if(!selected||!trainingRule||!editable||!online||action.busy||rankReveal)return;
    if(trainingMode==='teacher'&&!teacherId)return;
    const result=await action.run(
      ()=>firebaseService.rollSkillTraining(campaignId,character.id,selected.name,trainingMode,trainingMode==='teacher'?teacherId:''),
      'Training roll recorded.'
    );
    if(result?.ok&&mounted.current&&revealScope.current===skillScope){
      setPending(null);
      if(result.training?.completed&&result.training.nextRank===trainingRule.next&&SKILL_RANKS.indexOf(result.training.nextRank)>SKILL_RANKS.indexOf(selected.rankName)){
        setDetails(null);setQuery('');setCategory('All');setHighlighted(selected.id);setTrainingOutcome(null);
                startReveal({scope:skillScope,id:selected.id,skillName:selected.name,hasTechnique:Boolean(result.progress?.pendingTechnique?.options?.length),previousRank:selected.rankName,nextRank:result.training.nextRank,outcome:result.training,token:Date.now(),revealed:false});
      }else setTrainingOutcome(result.training);
    }
  };
  const chooseTechnique=async (skill,techniqueId)=>{
    if(!editable||!online||action.busy)return;
    await action.run(()=>firebaseService.chooseSkillTechnique(campaignId,character.id,skill.name,techniqueId),
      'Skill technique saved.');
  };
  const noticeSkill=skills.find(skill=>skill.id===head?.skillId);
  const resolveNoticeTechnique=async id=>{
    if(head?.type!=='skill-technique'||!noticeSkill||!editable||!online||action.busy)return;
    const result=await action.run(()=>firebaseService.chooseSkillTechnique(campaignId,character.id,noticeSkill.name,id),'Skill technique saved.');
    if(result?.ok&&revealScope.current===skillScope)setNotices(current=>dismissNotification(current,head.id));
  };
  const closeNotice=()=>{if(head?.type==='skill-rank')setNotices(current=>dismissNotification(current,head.id));};
  const submitSkillRequest=async()=>{
    if(!requestedSkill||!campaignId||!editable||!online||action.busy)return;
    const result=await action.run(()=>firebaseService.requestNewSkill(campaignId,character.id,requestedSkill),'New skill request sent to the GM.');
    if(result?.ok){setShowAddSkill(false);setRequestedSkill('');setSkillSearch('');}
  };
  return <Panel title="Character Skills" action={<><StatusPill>{visible.length} of {skills.length}</StatusPill> <button type="button" disabled={!campaignId||!editable||!online||action.busy} onClick={()=>setShowAddSkill(true)}>Add New Skill</button></>}>
    <div className="react-content-toolbar">
      <SearchField value={query} onChange={setQuery} placeholder="Search selected skills..."/>
      <FilterControl label="Category" value={category} onChange={setCategory}>
        {categories.map(value=><option key={value}>{value}</option>)}
      </FilterControl>
    </div>
    <p className="react-help">Select a card to inspect its skill ranks. Training progress is recorded separately from GM-requested skill checks.</p>
    {skills.some(skill=>newSkillIds.includes(skill.id))?<div role="status" className="react-help"><b>New skills acquired:</b> {skills.filter(skill=>newSkillIds.includes(skill.id)).map(skill=><button type="button" key={skill.id} onClick={()=>{setQuery('');setCategory('All');setHighlighted(skill.id);setDetails(skill.id);setNewSkillIds(current=>current.filter(id=>id!==skill.id));}}>{skill.name}</button>)} <button type="button" onClick={()=>setNewSkillIds([])}>Dismiss</button></div>:null}
    <div ref={galleryRef} className="asteria-mastery-gallery">{visible.map(skill=>{
      const preview=universalSkillPreview(character,skill,clock);
      const reveal=rankReveal?.scope===skillScope&&rankReveal.id===skill.id?rankReveal:null;
      const displaySkill=reveal?{...skill,rankName:reveal.revealed?reveal.nextRank:reveal.previousRank}:skill;
      return <MasterySkillCard key={skill.id} skill={displaySkill} rankAnimating={Boolean(reveal)} checkPreview={preview} selected={highlighted===skill.id} onSelect={()=>setHighlighted(skill.id)} onOpen={()=>{if(!rankReveal){setHighlighted(skill.id);setDetails(skill.id)}}}/>;
    })}{!visible.length?<EmptyState title={skills.length?'No matching skills':'No selected skills'}/>:null}</div>
    {pendingRequests.length?<p className="react-help" role="status">Pending GM approval: {pendingRequests.map(row=>row.skillName).join(', ')}</p>:null}
    <p role="status">{action.message}</p>
    {showAddSkill?<Modal title="Add New Skill" eyebrow="Request GM approval" busy={action.busy} onClose={()=>setShowAddSkill(false)}
      footer={<><button type="button" disabled={action.busy} onClick={()=>setShowAddSkill(false)}>Cancel</button>
        <button className="primary" type="button" disabled={!requestedSkill||action.busy} onClick={submitSkillRequest}>Send Request to GM</button></>}>
      <p>Select a new skill from the existing Asteria catalogue. On GM approval, it is automatically learned at Novice.</p>
      <label>Search skills<input type="search" value={skillSearch} onChange={event=>{setSkillSearch(event.target.value);setRequestedSkill('');}} placeholder="Search available skills"/></label>
      <label>Available skills<select value={requestedSkill} onChange={event=>setRequestedSkill(event.target.value)}>
        <option value="">Choose a skill</option>{eligibleNewSkills.map(row=><option key={row.id||row.title} value={row.id||row.title}>{row.title||row.name}</option>)}
      </select></label>
      {!eligibleNewSkills.length?<p className="react-help">No eligible skills match your search.</p>:null}
    </Modal>:null}
    {openedSkill?<MasterySkillWindow key={openedSkill.id} skill={openedSkill} affinityContext={{campaignId,characterId:character.id,owner:online && firebaseService.currentUser()?.uid===character.ownerUid}} onClose={()=>setDetails(null)}
      onActivate={combat?.active?()=>{const option=combat.options.find(row=>row.kind==='skill'&&row.name===openedSkill.name);if(option&&combat.editable&&!combat.busy){setDetails(null);combat.select(option);}}:undefined}
      techniqueCombat={{active:combat?.active,options:combat?.options||[],unavailable:!editable||!online||!campaignId?'Technique activation requires a connected owner session.':combat?.active&&(!combat.editable||combat.busy)?'Combat activation unavailable.':'',review:option=>{if(combat?.active&&combat.editable&&!combat.busy&&!option.blocked){setDetails(null);combat.select(option);}}}}
      requestContext={!combat?.active?{campaignId,characterId:character.id,editable:editable&&online&&Boolean(campaignId)}:null}
      activationUnavailable={!editable||!online||!campaignId?'Skill activation requires an active connected owner session.':combat?.active?(!combat.editable?'Combat activation unavailable.':combat.busy?'A combat action is in progress.':!combat.options.some(row=>row.kind==='skill'&&row.name===openedSkill.name)?'No combat action is defined for this skill.':''):''}
      trainingUnavailable={!online?'Reconnect to train.':!editable?'Training requires the character owner and an active campaign session.':action.busy?'Wait for the current action to finish.':''}
      onChooseTechnique={id=>chooseTechnique(openedSkill,id)}
      onTrain={type=>{setTrainingMode(type);setTeacherId('');setDetails(null);setPending(openedSkill.id)}}/>:null}
    {head?<Modal key={head.id} title={head.type==='skill-rank'?'Skill Rank Up':'Select Skill Technique'} eyebrow="Skill mastery" busy={action.busy} dismissible={head.type==='skill-rank'} queuedWindows={notices.slice(1).map(entry=>({id:entry.id,title:entry.type==='skill-technique'?'Select Skill Technique':'Skill Rank Up',summary:entry.skillName+' · '+entry.toRank}))} onClose={closeNotice} footer={head.type==='skill-rank'?<button type="button" className="primary" onClick={closeNotice}>Continue</button>:null}>
      {notices.length>1?<p className="asteria-notification-queued" aria-label="Queued notifications">{notices.length-1} notification{notices.length===2?'':'s'} waiting · {notices.slice(1).map(entry=>entry.type==='skill-technique'?'Select Skill Technique':'Skill Rank Up').join(' · ')}</p>:null}
      {head.type==='skill-rank'?<div className="asteria-rank-notice"><strong>{head.skillName}</strong><p>{head.fromRank} → {head.toRank}</p></div>:noticeSkill?.pendingTechnique?.rank===head.toRank?<SkillTechniqueOffers skill={noticeSkill} disabled={!editable||!online||action.busy} onChooseTechnique={resolveNoticeTechnique}/>:<p role="status">Waiting for confirmed technique options…</p>}
      {head.type==='skill-technique'?<p role="status">{action.message}</p>:null}
    </Modal>:null}
    {trainingOutcome?<div className="react-help" role="status">
      {trainingOutcome.source==='book'?`${trainingOutcome.skillName}: Skill Book consumed.`:<>Training roll: {trainingOutcome.studentD20}
      {trainingOutcome.teacherD20!=null?' versus teacher '+trainingOutcome.teacherD20:''}.
      {trainingOutcome.success?' Success.':' Failed.'}</>}
      {trainingOutcome.completed?' Advanced to '+trainingOutcome.nextRank+'.':''}
      {!trainingOutcome.completed?' '+trainingOutcome.successes+'/3 successes.':''}
    </div>:null}
    {selected?<Modal title={`Train ${selected.name} — ${trainingMode==='self'?'Self Training':'Teacher Training'}`}
      eyebrow="Skill Training Rolls" busy={action.busy} onClose={()=>setPending(null)}
      footer={<><button type="button" onClick={()=>setPending(null)} disabled={action.busy}>Cancel</button>
      <button className="primary" type="button" disabled={!trainingRule||!editable||!online||action.busy||(trainingMode==='teacher'&&!teacherId)}
        onClick={recordTraining}>Roll D20 Training Check</button></>}>
      {trainingRule?<dl className="react-detail-list"><div><dt>Current rank</dt><dd>{selected.rankName}</dd></div><div><dt>Target rank</dt><dd>{trainingRule.next}</dd></div><div><dt>{trainingMode==='self'?'Required DC':'Maximum roll difference'}</dt><dd>{trainingRule.dc??trainingRule.gap}</dd></div><div><dt>Successes</dt><dd>{activeTraining?.successes||0}/{trainingRule.required}</dd></div><div><dt>Remaining attempts</dt><dd>{Math.max(0,trainingRule.attempts-(activeTraining?.attempts||0))}</dd></div></dl>:<p>Training is unavailable for this rank.</p>}
      <p>Training rolls are resolved on the server. Successes are applied automatically according to the selected training method.</p>
      {trainingMode==='teacher'?<><label>Teacher character or GM-approved NPC
        <select value={teacherId} onChange={event=>setTeacherId(event.target.value)}>
          <option value="">Choose eligible teacher</option>
          {qualifiedTeachers(selected).map(row=><option key={'player:'+row.id} value={row.id}>{row.name} (Player Character)</option>)}
          {npcTeachers.map(row=><option key={row.id} value={row.id}>{row.name} (NPC · {row.rank})</option>)}
        </select>
      </label>{npcTeacherStatus?<p role="status" className="react-help">{npcTeacherStatus}</p>:null}
      {!qualifiedTeachers(selected).length&&!npcTeachers.length&&!npcTeacherStatus?<p className="react-help">No approved teachers for this target skill rank.</p>:null}</>:<p>Self Training uses a raw D20 and requires three consecutive successes.</p>}
    </Modal>:null}
  </Panel>;
}

export function SpellsTab({ campaignId, character, editable, combat }) {
  const spells=knownSpells(character),elements=knownMagic(character);
  const [filter,setFilter]=useState('All'),[query,setQuery]=useState(''),[details,setDetails]=useState(null),[pending,setPending]=useState(null);
  const action=useAction();
  useEffect(()=>{setPending(null);setDetails(null);},[character.id,combat?.active]);
  const visible=spells.filter(spell=>(filter==='All'||spell.element.toLowerCase().includes(filter.toLowerCase()))&&`${spell.name} ${spell.element} ${spell.rank} ${spell.summary||''}`.toLowerCase().includes(query.toLowerCase()));
  const selected=spells.find(row=>row.key===pending);
  const problem=selected?spellPaymentProblem(character,selected):'';
  const cast=async()=>{
    if(!selected||!editable||combat?.active||action.busy||problem)return;
    const result=await action.run(()=>firebaseService.castSpell(campaignId,character.id,{name:selected.name,key:selected.key,rank:selected.rank,expectedCoreRevision:Number(character.coreRevision||0)},selected.costs),`${selected.name} cast once.`);
    if(result?.ok)setPending(null);
  };
  const costLabel=spell=>spell.costProblem||Object.entries(spell.costs).map(([key,value])=>`${value} ${key.toUpperCase()}`).join(' | ')||'No resource cost';
  return <Panel title="Spells" action={<StatusPill>{visible.length} of {spells.length}</StatusPill>}><div className="react-content-toolbar"><SearchField value={query} onChange={setQuery} placeholder="Search known spells..."/></div><div className="react-filter-tabs"><button className={filter==='All'?'active':''} onClick={()=>setFilter('All')}>All</button>{elements.map(element=><button key={element} className={filter===element?'active':''} onClick={()=>setFilter(element)}>{element}</button>)}</div><div className="react-card-gallery">{visible.map(spell=>{
    const option=combat?.options?.find(row=>row.id===spell.key),reason=spellPaymentProblem(character,spell);
    return <article className="react-spell-card" key={spell.key}><b>{spell.name}</b><div className="react-small-card-image">{spell.image?<img src={spell.image} alt="" loading="lazy"/>:<span>{spell.name.charAt(0)}</span>}</div><small>{spell.element} | {spell.rank}</small><small>{combat?.active&&option?costLabel({...spell,costs:option.costs,costProblem:option.blocked}):costLabel(spell)}</small><div><button onClick={()=>setDetails(spell)}>Details</button>{combat?.active?(option?<CombatActionButton combat={combat} option={option} className="primary">Review combat cast</CombatActionButton>:<button disabled>Unavailable in combat</button>):<button className="primary" disabled={!editable||action.busy||Boolean(reason)} title={reason||undefined} onClick={()=>setPending(spell.key)}>Cast</button>}</div></article>;
  })}{!visible.length?<EmptyState title={spells.length?'No matching spells':'No known spells'}/>:null}</div><p role="status">{action.message}</p><InfoModal record={details} eyebrow={`${details?.element||''} Spell`} onClose={()=>setDetails(null)}/>{selected&&!combat?.active?<Modal title={`Cast ${selected.name}?`} eyebrow="Spell Confirmation" busy={action.busy} onClose={()=>setPending(null)} footer={<><button disabled={action.busy} onClick={()=>setPending(null)}>Cancel</button><button className="primary" disabled={!editable||action.busy||Boolean(problem)} onClick={cast}>Confirm cast</button></>}><p>{costLabel(selected)}</p>{problem?<p role="status">{problem}</p>:null}</Modal>:null}</Panel>;
}

export function QuestTab({ campaignId, character, partyWorkspace, editable }) {
  const [type,setType]=useState('All');
  const rows=quests(character,partyWorkspace);const action=useAction();
  const [query,setQuery]=useState('');const [status,setStatus]=useState('All');
  const ownedAssignments=new Set((Array.isArray(character.quests||character.questLog)?character.quests||character.questLog:[]).map(quest=>String(quest.id||quest.slug||'')));
  const visible=rows.filter(quest=>(status==='All'||quest.status===status)&&(type==='All'||questType(quest)===type)&&`${quest.name} ${quest.description||''} ${quest.questGiver||''} ${quest.location||''}`.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>Number(Boolean(b.tracked))-Number(Boolean(a.tracked)));
  const updateStatus=async(quest,nextStatus)=>{
    const result=await action.run(()=>firebaseService.updateQuest(campaignId,character.id,quest.id,nextStatus),nextStatus==='Awaiting Review'?'Submitted to the GM for review.':'Quest status updated.');
    if(result?.ok&&result.rewardApplied) action.setMessage(result.rewardSummary?`Rewards received: ${result.rewardSummary}`:'Quest completed.');
  };
  const progress=(quest,patch)=>action.run(()=>firebaseService.updateQuestProgress(campaignId,character.id,quest.id,patch),'Quest progress saved.');
  return <Panel title="Quests & History" action={<StatusPill>{visible.length} of {rows.length}</StatusPill>}>
    <div className="react-content-toolbar"><SearchField value={query} onChange={setQuery} placeholder="Search quests, givers or locations..."/><FilterControl label="Status" value={status} onChange={setStatus}>{['All',...QUEST_STATUSES].map(value=><option key={value}>{value}</option>)}</FilterControl><FilterControl label="Quest Type" value={type} onChange={setType}>{['All',...new Set(rows.map(questType))].map(value=><option key={value}>{value}</option>)}</FilterControl></div>
    <div className="react-quest-list">{visible.map(quest=>{
      const reward=questRewardSummary(quest.reward);const claimed=questRewardClaimed(quest);const canEdit=editable&&ownedAssignments.has(quest.id);const open=!questIsClosed(quest) && quest.status!=='Pending';
      return <article key={quest.id} className={`status-${String(quest.status||'active').toLowerCase().replaceAll(' ','-')} ${quest.tracked?'tracked':''}`}>
        <div><header><b>{quest.name}</b><StatusPill tone={quest.status==='Completed'?'success':quest.status==='Failed'?'danger':'info'}>{quest.status||'Active'}</StatusPill>{quest.tracked?<StatusPill>Tracked</StatusPill>:null}{claimed?<StatusPill tone="success">Reward Claimed</StatusPill>:null}</header>
          <p>{quest.description||'No quest description recorded.'}</p><QuestDetails quest={quest}/>
          <QuestObjectives quest={quest} editable={canEdit&&open&&quest.status!=='Awaiting Review'} busy={action.busy} onProgress={patch=>progress(quest,patch)}/>
          {reward?<p className="react-quest-reward"><b>Reward:</b> {reward}</p>:null}
          {quest.requiresGMApproval&&open?<p className="react-help">{quest.status==='Awaiting Review'?'The GM is reviewing your completion.':'Complete the required objectives, then submit this quest to the GM.'}</p>:null}
          {canEdit&&quest.status==='Pending'?<div className="react-action-row"><button className="primary" disabled={action.busy} onClick={()=>updateStatus(quest,'Accepted')}>Accept Quest</button><button disabled={action.busy} onClick={()=>updateStatus(quest,'Declined')}>Decline Quest</button></div>:null}
          {canEdit?<div className="react-action-row"><button disabled={action.busy} onClick={()=>progress(quest,{tracked:!quest.tracked})}>{quest.tracked?'Untrack':'Track Quest'}</button>
            {quest.status==='Accepted'?<button disabled={action.busy} onClick={()=>updateStatus(quest,'Active')}>Begin Quest</button>:null}{open&&quest.status!=='Awaiting Review'?<><button disabled={action.busy} onClick={()=>updateStatus(quest,quest.status==='On Hold'?'Active':'On Hold')}>{quest.status==='On Hold'?'Resume':'Put On Hold'}</button><button className="primary" disabled={action.busy||!questProgress(quest).ready} onClick={()=>updateStatus(quest,quest.requiresGMApproval?'Awaiting Review':'Completed')}>{quest.requiresGMApproval?'Submit for GM Review':'Complete & Claim Reward'}</button></>:null}
            {quest.status==='Awaiting Review'?<button disabled={action.busy} onClick={()=>updateStatus(quest,'Active')}>Withdraw Submission</button>:null}
          </div>:null}
          {Array.isArray(quest.history)&&quest.history.length?<details><summary>Quest History</summary><ul>{quest.history.map((entry,index)=><li key={index}>{entry.status}{entry.at?` · ${new Date(entry.at).toLocaleString()}`:''}{entry.note?` — ${entry.note}`:''}</li>)}</ul></details>:null}
        </div>
      </article>;
    })}{!visible.length?<EmptyState title={rows.length?'No matching quests':'No quests recorded'}/>:null}</div><p role="status">{action.message}</p>
  </Panel>;
}

export function JournalTab({ campaignId, character, editable }) {
  const [title,setTitle]=useState('');const [body,setBody]=useState('');const [query,setQuery]=useState('');const [view,setView]=useState('Current');const action=useAction();const entries=Array.isArray(character.journal)?character.journal:[];
  const visible=entries.filter(entry=>(view==='All'||(view==='Archived')===Boolean(entry.archived))&&`${entry.title||''} ${entry.body||entry.text||entry}`.toLowerCase().includes(query.toLowerCase())).sort((left,right)=>new Date(right.createdAt||0)-new Date(left.createdAt||0));
  const add=async()=>{if(!body.trim())return action.setMessage('Write a journal entry first.');const result=await action.run(()=>firebaseService.addJournalEntry(campaignId,character.id,{title,body}),'Journal entry saved.');if(result?.ok){setTitle('');setBody('');}};
  return <div className="react-journal-grid"><Panel title="New Journal Entry"><label>Title<input disabled={!editable} value={title} onChange={event=>setTitle(event.target.value)}/></label><label>Entry<textarea disabled={!editable} rows="8" value={body} onChange={event=>setBody(event.target.value)}/></label><button className="primary" disabled={!editable||action.busy} onClick={add}>Save Entry</button><p>{action.message}</p></Panel><Panel title="Journal" action={<StatusPill>{visible.length} entries</StatusPill>}><div className="react-content-toolbar"><SearchField value={query} onChange={setQuery} placeholder="Search journal..."/><FilterControl label="Entries" value={view} onChange={setView}>{['Current','Archived','All'].map(value=><option key={value}>{value}</option>)}</FilterControl></div><div className="react-journal-list">{visible.map((entry,index)=><article key={entry.id||index} className={entry.archived?'archived':''}><header><b>{entry.title||'Journal Entry'}</b>{entry.unread?<StatusPill tone="info">Unread</StatusPill>:entry.archived?<StatusPill>Archived</StatusPill>:null}</header><small>{entry.createdAt?new Date(entry.createdAt).toLocaleString():''}</small><p>{entry.body||entry.text||entry}</p></article>)}{!visible.length?<EmptyState title={entries.length?'No matching entries':'No journal entries'}/>:null}</div></Panel></div>;
}

export function PartyTab({ campaignId, character, characters, partyWorkspace, messages, presence, editable }) {
  const [message,setMessage]=useState('');const [notes,setNotes]=useState(partyWorkspace.sharedNotes||'');const [section,setSection]=useState('overview');const [organizationName,setOrganizationName]=useState('');const [organizationType,setOrganizationType]=useState('Adventure Party');const action=useAction();
  useEffect(()=>setNotes(partyWorkspace.sharedNotes||''),[partyWorkspace.sharedNotes]);
  const send=async()=>{const result=await action.run(()=>firebaseService.sendPartyMessage(campaignId,character.id,message),'Message sent.');if(result?.ok)setMessage('');};
  const organizations=Array.isArray(partyWorkspace.organizations)?partyWorkspace.organizations:[];
  const current=organizations.find(value=>value.id===section);
  const create=async()=>{const result=await action.run(()=>firebaseService.createPartyOrganization(campaignId,character.id,{name:organizationName,type:organizationType}),'Organization created.');if(result?.ok){setOrganizationName('');setSection(result.organization.id);}};
  const tabs=[{id:'overview',label:'Party Overview',icon:'party'},{id:'create',label:'Form Organization',icon:'character'},...organizations.map(value=>({id:value.id,label:value.name,icon:'party'}))];
  const onlineIds=new Set(Array.isArray(presence)?presence.map(record=>record.characterId||record.id):Object.entries(presence||{}).filter(([,value])=>value?.online!==false).map(([id,value])=>value?.characterId||id));
  const MemberCard=({member})=>{const portrait=member.image||member.portrait||member.characterImage;const hp=Array.isArray(member.hp)?member.hp:[0,0];const online=onlineIds.has(member.id);return <article className="react-party-member-card"><span className="react-party-member-portrait">{portrait?<img src={portrait} alt="" loading="lazy"/>:String(member.name||'?').charAt(0)}<i className={online?'online':'offline'}/></span><div><b>{member.name}</b><small>{member.klass||member.class||'Adventurer'} | Level {Number(member.level||0)}</small><ResourceBar compact label="HP" kind="hp" value={hp[0]} maximum={hp[1]}/><small>{online?'Online':'Away'}</small></div></article>;};
  return <div className="react-party-container"><Tabs tabs={tabs} active={section} onChange={setSection} ariaLabel="Party and organization menu"/>{section==='overview'?<div className="react-party-workspace"><Panel title="Party Members"><div className="react-member-grid">{Object.values(characters).map(member=><MemberCard key={member.id} member={member}/>)}</div></Panel><Panel title="Shared Notes"><textarea disabled={!editable} rows="10" value={notes} onChange={event=>setNotes(event.target.value)}/><button className="primary" disabled={!editable||action.busy} onClick={()=>action.run(()=>firebaseService.updatePartyNotes(campaignId,notes),'Shared notes saved.')}>Save Shared Notes</button></Panel><Panel title="Live Party Chat" className="react-party-chat"><div className="react-chat-log">{messages.map(row=><article key={row.id}><header><b>{row.characterName||'Party Member'}</b><small>{row.createdAt?new Date(row.createdAt.toDate?row.createdAt.toDate():row.createdAt).toLocaleTimeString():''}</small></header><p>{row.text}</p></article>)}{!messages.length?<EmptyState title="No party messages"/>:null}</div><div className="react-chat-compose"><input disabled={!editable} value={message} onChange={event=>setMessage(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&message.trim())send();}} placeholder={editable?'Message the party...':'Chat unlocks when the session starts.'}/><button className="primary" disabled={!editable||action.busy||!message.trim()} onClick={send}>Send</button></div></Panel></div>:null}{section==='create'?<Panel title="Form a Party or Organization"><p>Create an Adventure Party, business, guild, mercenary company, or another campaign organization.</p><div className="react-form-grid"><label>Organization Type<select disabled={!editable} value={organizationType} onChange={event=>setOrganizationType(event.target.value)}>{['Adventure Party','Business','Guild','Mercenary Company','Religious Order','Custom Organization'].map(value=><option key={value}>{value}</option>)}</select></label><label>Name<input disabled={!editable} value={organizationName} onChange={event=>setOrganizationName(event.target.value)} placeholder="Organization name"/></label></div><button className="primary" disabled={!editable||action.busy||!organizationName.trim()} onClick={create}>Create Organization</button></Panel>:null}{current?<div className="react-organization-workspace"><Panel title={current.name} eyebrow={current.type} action={<StatusPill>{(current.memberCharacterIds||[]).length} member(s)</StatusPill>}><div className="react-member-grid">{(current.memberCharacterIds||[]).map(id=>characters[id]).filter(Boolean).map(member=><MemberCard key={member.id} member={member}/>)}</div></Panel><Panel title="Organization Notes"><p>{current.notes||'Organization notes and shared resources can be developed here during future sessions.'}</p></Panel></div>:null}<p>{action.message}</p></div>;
}

export function ActivityLog({ character }) {
  const rows=Array.isArray(character.actionLog)?character.actionLog:[];
  return <Panel title="Action / Resource Log" className="react-action-log"><div>{rows.slice(0,20).map(row=><article key={row.id}><span>{row.at?new Date(row.at).toLocaleTimeString():''}</span><p>{row.message||row.type}</p></article>)}{!rows.length?<p>No live-session actions recorded yet.</p>:null}</div></Panel>;
}
