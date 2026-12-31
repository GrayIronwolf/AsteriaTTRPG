import {techniqueUsageRules,techniqueUsageDisplay} from '../state/skillTechniqueModel.mjs';
import React, { useEffect, useRef, useState } from 'react';
import { firebaseService } from '../firebase/asteriaFirebaseService.js';
import { Modal } from '../components/WorkspaceUI.jsx';
import { AsteriaIcon } from '../components/AsteriaIcons.jsx';
import { skillEmblemArtwork } from '../art/skillEmblems.mjs';

import { MASTERY_RANKS, rankIndex, emblemPresentation } from '../art/skillEmblemRanks.mjs';
export { MASTERY_RANKS };

export function SkillEmblem({skill}) {
  const evolution=emblemPresentation(skill);
  return <div className="asteria-skill-emblem" aria-hidden="true" data-emblem-rank={evolution.index+1}
    style={{'--emblem-glow':evolution.glow+'px'}}>
    <svg className="asteria-emblem-ornaments" viewBox="0 0 100 100" focusable="false">
      {Array.from({length:evolution.rings},(_,i)=><circle key={'ring-'+i} cx="50" cy="50" r={47-i*3.5} className={'emblem-ring emblem-ring-'+i}/>)}
      {Array.from({length:evolution.accents},(_,i)=><path key={'accent-'+i} d="M50 4L53 9L50 14L47 9Z" transform={'rotate('+i*360/evolution.accents+' 50 50)'} className="emblem-accent"/>)}
      {Array.from({length:evolution.runes},(_,i)=><path key={'rune-'+i} d="M48 16V23M48 17L52 19L48 21" transform={'rotate('+(i+.5)*360/evolution.runes+' 50 50)'} className="emblem-rune"/>)}
    </svg>
    <svg className="asteria-icon" width="52" height="52" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false" dangerouslySetInnerHTML={{__html:skillEmblemArtwork(skill)}}/>
  </div>;
}
export function MasterySkillCard({skill,onSelect,onOpen,checkPreview,selected=false,rankAnimating=false,forgeControls}) {
  const index=rankIndex(skill.rankName),rank=skill.requiresReview?['GM Review','#92999E',null]:MASTERY_RANKS[index];
  const lastTap=useRef(null);
  const touchOpenAt=useRef(0);
  const touchStart=useRef(null);
  const onPointerDown=event=>{
    touchStart.current=event.pointerType==='touch'&&event.isPrimary?{x:event.clientX,y:event.clientY,id:event.pointerId}:null;
  };
  const onPointerUp=event=>{
    const start=touchStart.current;
    touchStart.current=null;
    if(!start||start.id!==event.pointerId||Math.hypot(event.clientX-start.x,event.clientY-start.y)>12){lastTap.current=null;return;}
    const now=Date.now(),previous=lastTap.current;
    onSelect?.();
    if(previous&&now-previous.time<=350&&Math.hypot(event.clientX-previous.x,event.clientY-previous.y)<=24){
      lastTap.current=null;touchOpenAt.current=now;onOpen?.();
    }else lastTap.current={time:now,x:event.clientX,y:event.clientY};
  };
  const checkText=checkPreview?.available?`GM check total: ${checkPreview.total>=0?'+':''}${checkPreview.total}`:checkPreview?.reason||'GM check unavailable';
  return <article title={checkText} className={'asteria-mastery-card'+(selected?' is-selected':'')+(rankAnimating?' is-rank-revealing':'')}
    style={{'--skill-rank-color':rank[1]}} tabIndex={0} role="button"
    aria-label={skill.name+', '+rank[0]+'. Double click to view skill details.'}
    aria-pressed={selected} aria-busy={rankAnimating} data-skill-card-id={skill.id}
    onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={()=>{lastTap.current=null;touchStart.current=null;}}
    onClick={()=>{if(Date.now()-touchOpenAt.current>500)onSelect?.();}}
    onDoubleClick={()=>{if(Date.now()-touchOpenAt.current>500)onOpen?.();}}
    onKeyDown={e=>{if(e.repeat)return;if(e.key==='Enter'){e.preventDefault();onOpen?.();}else if(e.key===' '){e.preventDefault();onSelect?.();}}}
    {...forgeControls}>
    <svg className="asteria-mastery-frame" viewBox="0 0 140 200" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path className="mastery-frame-shadow" d="M19 3H121L137 19V181L121 197H19L3 181V19Z"/>
      <path className="mastery-frame-edge" d="M19 3H121L137 19V181L121 197H19L3 181V19Z"/>
      <path className="mastery-frame-inset" d="M22 10H118L130 22V178L118 190H22L10 178V22Z"/>
      <path className="mastery-frame-line" d="M25 14H115L126 25V175L115 186H25L14 175V25Z"/>
      <g className="mastery-corner-bezels">
        <path d="M14 39V25L25 14H39L32 20H27L20 27V32Z"/>
        <path d="M101 14H115L126 25V39L120 32V27L113 20H108Z"/>
        <path d="M126 161V175L115 186H101L108 180H113L120 173V168Z"/>
        <path d="M39 186H25L14 175V161L20 168V173L27 180H32Z"/>
      </g>
    </svg>
    {rankAnimating?<span className="asteria-rank-reveal-light" aria-hidden="true"/>:null}
    <span className="asteria-mastery-name">{skill.name}</span>
    <SkillEmblem skill={skill}/>
    <span className="asteria-mastery-footer">
      <span className="asteria-mastery-rank-name">{rank[0]}</span>
      <span className="asteria-mastery-divider" aria-hidden="true"/>
      <strong className="asteria-mastery-modifier">{skill.requiresReview?'—':`${rank[2]>0?'+':''}${rank[2]}`}</strong>
    </span>
  </article>;
}
function resourceValue(record,key) {
  const source=record?.costs||record?.resourceCosts||record?.resources||{};
  const value=source[key]??source[key.toUpperCase()]??record?.[key+'Cost'];
  return Number.isFinite(Number(value))?Number(value):0;
}
function selectedTechnique(skill,index) {
  const key=MASTERY_RANKS[index][0];
  return skill.techniquesByRank?.[key]||null;
}
// Render the text conventions used in the skill vault without injecting HTML.
function skillText(value) {
  return String(value||'').replace(/^#{1,6}\s+.*(?:\r?\n|$)/gm, line =>
    line.startsWith('# ') ? '' : line.replace(/^#+\s+/, ''))
    .replace(/^\s*---+\s*$/gm,'').replace(/\*\*(.+?)\*\*/g,'$1')
    .replace(/^[*-] /gm,'• ').replace(/\n{3,}/g,'\n\n').trim();
}
export function MasterySkillWindow({skill,affinityContext,onClose,onTrain,onChooseTechnique,onActivate,activationUnavailable='',trainingUnavailable='',requestContext=null,techniqueCombat=null,preview=null}) {
  const [overview,setOverview]=useState('');
  const [confirmedAffinity,setConfirmedAffinity]=useState(null);
  const [rolling,setRolling]=useState(false);
  const [rollError,setRollError]=useState('');
  const rollLock=useRef(false);
  const rollAffinity=async()=>{
    if(!affinityContext?.owner || rollLock.current)return;
    rollLock.current=true;setRolling(true);setRollError('');
    try{
      const result=await firebaseService.rollSkillAffinity(affinityContext.campaignId,affinityContext.characterId,skill.name);
      if(!result?.ok)throw Error(result?.error || 'Affinity could not be saved.');
      setConfirmedAffinity(result.affinity);
    }catch(error){setRollError(error.message);}
    finally{rollLock.current=false;setRolling(false);}
  };
  const affinityValue=skill.affinityValue ?? confirmedAffinity?.value;
  const maximumRank=skill.maximumRank ?? (confirmedAffinity?MASTERY_RANKS.findIndex(([name])=>name===confirmedAffinity.rank)+1:null);
  const [intent,setIntent]=useState('');
  const [requestStatus,setRequestStatus]=useState('');
  const [requestBusy,setRequestBusy]=useState(false);
  const requestLock=useRef(false),receipt=useRef(null);
  const submitActivationRequest=async(payload,confirmation)=>{
    if(!requestContext?.editable||activationUnavailable||skill.requiresReview||requestLock.current||
      requestStatus.endsWith('request sent to GM.'))return;
    requestLock.current=true;setRequestBusy(true);setRequestStatus('');
    const fingerprint=JSON.stringify(payload);
    if(receipt.current?.fingerprint!==fingerprint)receipt.current={fingerprint,operationId:crypto.randomUUID()};
    try{
      const result=await firebaseService.universalCheckAction({...payload,operationId:receipt.current.operationId});
      if(!result?.ok)throw Error(result?.error||'Activation request failed.');
      setRequestStatus(confirmation);
    }catch(error){setRequestStatus(error.message||'Activation request failed. Retry with the same request.');}
    finally{requestLock.current=false;setRequestBusy(false);}
  };
  const requestSkill=()=>submitActivationRequest({campaignId:requestContext?.campaignId,
    characterId:requestContext?.characterId,action:'request-skill',skill:skill.name,
    description:intent.trim()},'Skill request sent to GM.');
  const [loadError,setLoadError]=useState('');
  useEffect(()=>{
    if(!skill.catalogId||!window.AsteriaContent) return;
    let current=true;
    window.AsteriaContent.ensureEntry(skill.catalogId).then(entry=>{
      if(current)setOverview(entry?.sections?.Overview||'');
    }).catch(()=>{if(current)setLoadError('Full description could not be loaded. Reopen the skill to retry.');});
    return ()=>{current=false;};
  },[skill.catalogId]);
  const currentIndex=rankIndex(skill.rankName);
  const [active,setActive]=useState(currentIndex);
  useEffect(()=>setActive(currentIndex),[currentIndex]);
  const locked=skill.requiresReview||active>currentIndex;
  const restricted=maximumRank!=null&&active>=maximumRank;
  const rank=MASTERY_RANKS[active];
  const atCurrentRank=!skill.requiresReview&&active===currentIndex;
  const atAffinityLimit=maximumRank!=null&&currentIndex+1>=maximumRank;
  let trainingNotice=trainingUnavailable;
  if(skill.requiresReview) trainingNotice='Earned skill rank requires GM review. No rank has been assigned or changed.';
  else if(!atCurrentRank) trainingNotice='Select your current rank to train.';
  else if(currentIndex===MASTERY_RANKS.length-1) trainingNotice='Grandmaster is the highest skill rank.';
  else if(skill.affinityNotice) trainingNotice=skill.affinityNotice;
  else if(maximumRank==null) trainingNotice='Roll Skill Affinity before training.';
  else if(atAffinityLimit) trainingNotice=`Your D100 Skill Affinity limits this skill to ${MASTERY_RANKS[maximumRank-1][0]}.`;
  else if(skill.pendingTechnique?.options?.length) trainingNotice='Choose your pending skill technique before training again.';
  const technique=!locked&&active>0?selectedTechnique(skill,active):null;
  const techniqueName=typeof technique==='string'?technique:technique?.name||technique?.title;
  const requestTechnique=()=>submitActivationRequest({campaignId:requestContext?.campaignId,
    characterId:requestContext?.characterId,action:'request-technique',skill:skill.name,
    technique:technique?.id||techniqueName,rank:rank[0],description:intent.trim()},
    'Technique request sent to GM.');
  const techniqueKey=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const techniqueOption=techniqueCombat?.options?.find(option=>option.kind==='technique'&&option.id.startsWith('technique:'+techniqueKey(skill.name)+':')&&option.rank===rank[0]&&techniqueKey(option.name)===techniqueKey(techniqueName));
  const usageId=techniqueOption?.id||'technique:'+techniqueKey(skill.name)+':'+(technique?.id||techniqueKey(techniqueName));
  const usage=skill.techniqueUsage?.[usageId];
  let usageDisplay=null;
  try{if(techniqueOption)usageDisplay=techniqueUsageDisplay(usage,techniqueUsageRules(techniqueOption.fields),{encounter:techniqueCombat?.encounter,sessionId:techniqueCombat?.sessionId});}catch{}
  const techniqueProblem=techniqueCombat?.active?
    techniqueCombat.unavailable||techniqueOption?.blocked||(!techniqueOption?'Technique requires GM adjudication; no executable combat action is defined.':''):
    !requestContext?.editable?'Technique activation requires a connected character owner.':'';
  const techniqueText=typeof technique==='object'?technique?.description||technique?.effects||technique?.summary:'';
  const previewRankKey=event=>{
    const last=MASTERY_RANKS.length-1;
    const target={ArrowRight:active===last?0:active+1,ArrowLeft:active===0?last:active-1,Home:0,End:last}[event.key];
    if(target==null)return;
    event.preventDefault();
    setActive(target);
    event.currentTarget.querySelectorAll('[role="tab"]')[target].focus();
  };
  return <Modal title={skill.name} eyebrow={preview?'Skill information':'Skill mastery'} onClose={onClose}>
    <div className="asteria-mastery-window" data-forge-preview={preview?'true':undefined} style={{'--skill-rank-color':rank[1]}}>
      <div className="asteria-mastery-ranks" role="tablist" aria-label="Skill ranks" onKeyDown={preview?previewRankKey:undefined}>
        {MASTERY_RANKS.map(([name,color],index)=><button key={name} type="button" role="tab" tabIndex={preview && active!==index ? -1 : undefined} aria-selected={active===index} className={active===index?'active':''} data-current-rank={!skill.requiresReview&&index===currentIndex?'true':undefined} style={{'--tab-color':color}} onClick={()=>setActive(index)}>
          <span>{name}</span>{skill.requiresReview||index>currentIndex?<AsteriaIcon name="lock" size={15}/>:null}
        </button>)}
      </div>
      {preview ? preview({active,rank,overview,skillText}) : <>
      <section className="asteria-mastery-content" aria-label="Skill progression">
        <dl className="react-detail-list">
          <div><dt>Current Skill Rank</dt><dd>{skill.rankName || 'GM review required'}</dd></div>
          <div><dt>D100 Skill Affinity</dt><dd>{affinityValue ?? (skill.affinityNotice?'GM review required':'Unrolled')}</dd></div>
          <div><dt>Maximum Achievable Rank</dt><dd>{maximumRank?MASTERY_RANKS[maximumRank-1][0]:'Undetermined'}</dd></div>
          <div><dt>Training Progress</dt><dd>{skill.training?.successes ?? skill.successes ?? 0} successes</dd></div>
        </dl>
        {affinityValue==null&&!skill.affinityNotice&&affinityContext?.owner?<button type="button" disabled={rolling} onClick={rollAffinity}>{rolling?'Rolling…':'Roll Skill Affinity (D100)'}</button>:null}
        {rollError?<p role="alert">{rollError}</p>:null}
      </section>
      <div className="asteria-mastery-content"><h3>Resource Costs</h3>
        <div className="asteria-mastery-resources">{['hp','sp','mp'].map(key=><span key={key} className={'resource-'+key}><b>{key.toUpperCase()}</b> {resourceValue(skill,key)}</span>)}</div>
      </div>
      <div className={'asteria-mastery-rank-body'+(locked?' is-locked':'')}>
        {!locked?<div className="asteria-mastery-content">
          <h3>Skill Description</h3>
          <div className="asteria-mastery-description">{skillText(overview||skill.description||skill.summary)||'Skill information has not yet been published.'}</div>
          {loadError?<p role="status">{loadError}</p>:null}
          <h3>Skill Technique</h3>
          <div className="asteria-mastery-technique">{active===0?'No skill technique is awarded at Novice rank.':techniqueName?<><b>{skillText(techniqueName)}</b><p>{skillText(techniqueText)}</p></> :skill.techniqueSelectionUnavailable===rank[0]?'No techniques have been defined for this rank in the canonical skill catalog.':'No selected technique is recorded for this rank.'}</div>
          {techniqueName&&techniqueCombat?<div className="asteria-mastery-actions">
            <button type="button" className="primary"
              disabled={Boolean(techniqueProblem)||requestBusy||requestStatus.endsWith('request sent to GM.')||
                Boolean(techniqueCombat?.active&&!techniqueOption)}
              onClick={()=>techniqueCombat?.active?techniqueCombat.review(techniqueOption):requestTechnique()}>
              {requestBusy?'Sending…':techniqueCombat?.active?'Use Technique':'Request Technique Use'}
            </button>
            {usage?<p>Recorded uses: {usage.count||0}{usage.reset?' · '+usage.reset.replaceAll('-',' '):''}</p>:null}
            {usageDisplay?.remaining!=null?<p>Remaining uses: {usageDisplay.remaining}</p>:null}
            {Number(usage?.readyAt||0)>Date.now()?<p>Time cooldown active until {new Date(usage.readyAt).toLocaleTimeString()}</p>:null}
            {usageDisplay?.readyRound!=null?<p>Available in round {usageDisplay.readyRound}</p>:null}
            {techniqueProblem?<p role="status">{techniqueProblem}</p>:null}
          </div>:null}
        </div>:<div className="asteria-mastery-content asteria-mastery-concealed" aria-hidden="true"><div/><div/><div/><div/></div>}
        {locked?<div className="asteria-mastery-lock" role="status"><AsteriaIcon name="lock" size={54}/><b>Rank locked</b><span>{restricted?'This rank exceeds the character\'s recorded D100 Skill Affinity limit.':'Rank information becomes available when this rank is achieved.'}</span></div>:null}
      </div>
      {!skill.requiresReview&&active===currentIndex&&skill.pendingTechnique?.rank===skill.rankName&&skill.pendingTechnique.options?.length?
        <SkillTechniqueOffers skill={skill} disabled={Boolean(trainingUnavailable)} onChooseTechnique={onChooseTechnique}/>:null}
      {active===currentIndex&&skill.training?<p role="status" className="asteria-skill-training-progress">
        Training: {skill.training.successes||0}/3 successes in {skill.training.attempts||0} attempts.
        {skill.training.exhausted?' Start a new training cycle.':''}
      </p>:null}
      {onActivate||requestContext?<div className="asteria-mastery-actions">
        {requestContext?<label>What are you attempting? <textarea maxLength={500} value={intent} disabled={Boolean(activationUnavailable)||requestBusy||requestStatus.endsWith('request sent to GM.')} onChange={event=>setIntent(event.target.value)}/></label>:null}
        <button type="button" className="primary" disabled={!atCurrentRank||Boolean(activationUnavailable)||requestBusy||requestStatus.endsWith('request sent to GM.')} onClick={onActivate||requestSkill}>{requestBusy?'Sending…':onActivate?'Use Skill in Combat':'Request Skill Use'}</button>
        {activationUnavailable||requestStatus?<p role="status">{activationUnavailable||requestStatus}</p>:null}
      </div>:null}
      {atCurrentRank?<div className="asteria-mastery-actions">
        <button type="button" disabled={Boolean(trainingNotice)} onClick={()=>onTrain?.('self')}>Self Training</button>
        <button type="button" disabled={Boolean(trainingNotice)} onClick={()=>onTrain?.('teacher')}>Teacher Training</button>
      </div>:null}
      {trainingNotice?<p className="asteria-mastery-training-notice" role="status">{trainingNotice}</p>:null}
      </>}
    </div>
  </Modal>;
}

export function SkillTechniqueOffers({skill,disabled=false,onChooseTechnique}) {
  if(skill.requiresReview||skill.pendingTechnique?.rank!==skill.rankName||!skill.pendingTechnique?.options?.length)return null;
  return (<section className="asteria-skill-offers" aria-label="Choose unlocked skill technique">
          <h3>Choose one {skill.rankName} Skill Technique</h3>
          <p>Choose one of the randomly offered techniques. The selection is saved permanently for this rank.</p>
          <div className="asteria-skill-offer-list">{skill.pendingTechnique.options.map(option=>
            <button key={option.id} type="button" disabled={disabled} onClick={()=>onChooseTechnique?.(option.id)}>
              <strong>{skillText(option.name)}</strong><span>{skillText(option.description)}</span>
            </button>
          )}</div>
        </section>);
}
