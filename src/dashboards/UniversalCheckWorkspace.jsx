import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {firebaseService} from '../firebase/asteriaFirebaseService.js';
import {UNIVERSAL_CHECK_TYPES,UNIVERSAL_CHECK_RANKS,UNIVERSAL_CHARACTERISTICS} from '../state/universalCheckModel.mjs';

const timestamp=value=>value?.toDate?.()?.toLocaleString?.()||'';
const checkEpoch=value=>Number(value?.seconds||0)*1000||Number(value?.toMillis?.()||0);
const modifierLabel=value=>Number(value)>=0?'+'+value:String(value);
const sourceLabel=row=>row.context?(row.context.label+(row.context.detail?' · '+row.context.detail:'')):'';
function useRequests(campaignId,gm){
  const [rows,setRows]=useState([]);
  useEffect(()=>{
    setRows([]);
    if(!campaignId)return;
    return firebaseService.subscribeUniversalChecks(campaignId,setRows,{gm});
  },[campaignId,gm]);
  return rows;
}
function useAction(campaignId){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const outstanding=useRef(null);
  const send=async data=>{
    if(busy)return null;
    setBusy(true);setError('');
    const fingerprint=JSON.stringify(data);
    if(outstanding.current?.fingerprint!==fingerprint){
      outstanding.current={fingerprint,operationId:crypto.randomUUID()};
    }
    try{
      const result=await firebaseService.universalCheckAction({campaignId,...data,operationId:outstanding.current.operationId});
      if(!result?.ok)throw Error(result?.error||'Check action failed.');
      outstanding.current=null;
      return result;
    }catch(e){setError(e.message||'Check action failed.');return null;}
    finally{setBusy(false);}
  };
  return {send,busy,error};
}
function Breakdown({row}){
  return <div>
    <p><strong>Roll:</strong> 1d20 {row.advantage?'(advantage: roll twice, use higher)':row.disadvantage?'(disadvantage: roll twice, use lower)':''}</p>
    <ul>{(row.modifiers||[]).map((entry,index)=><li key={index}>{entry.label}: {modifierLabel(entry.value)}</li>)}</ul>
    {(row.advantageSources||[]).length?<p><strong>Dice conditions:</strong> {row.advantageSources.map(x=>x.label+' ('+x.operation.toLowerCase()+')').join('; ')}</p>:null}
    <p><strong>Total modifier:</strong> {modifierLabel(row.modifierTotal)}</p>
  </div>;
}
function SkillActivityDetails({row}){
  if(!row.playerInitiated&&!row.earnedRank&&!row.resourcePaid)return null;
  return <div className="react-skill-activity-details">
    {row.technique?<p>Learned technique: {row.technique} · {row.techniqueRank}</p>:null}
    {row.earnedRank?<p>Earned rank: {row.earnedRank}</p>:null}
    {row.characteristic?<p>Governing characteristic: {row.characteristic}</p>:null}
    {row.resourcePaid?<p>Resources paid: {Object.entries(row.resourceCosts||{}).map(([key,value])=>value+' '+key.toUpperCase()).join(', ')||'None'}</p>:null}
    {row.approvedAt?<p>Approved: {timestamp(row.approvedAt)||'Recorded'}</p>:null}
    {row.usageRecorded?<p>Technique use recorded{row.usageSnapshot?.reset?' · reset: '+row.usageSnapshot.reset:''}{row.usageSnapshot?.readyAt?' · cooldown until '+new Date(row.usageSnapshot.readyAt).toLocaleString():''}</p>:null}
    {row.targetIds?.length?<p>Approved targets: {row.targetIds.join(', ')}</p>:null}
    {row.gmApprovalReason?<p>GM approval: {row.gmApprovalReason}</p>:null}
    {row.effectNotes?<p>GM-adjudicated effect: {row.effectNotes}</p>:null}
  </div>;
}
function PreviousAttempts({row}){
  if(!row.history?.length)return null;
  return <details><summary>Previous attempts ({row.history.length})</summary>
    {row.history.map((entry,index)=><article key={index}>
      <strong>Attempt {entry.attempt}</strong>
      <SkillActivityDetails row={entry}/>
      {entry.modifiers?.length?<Breakdown row={entry}/>:null}
      <Result row={entry}/>
    </article>)}
  </details>;
}
function Result({row}){
  const result=row.result;
  if(!result)return null;
  const final=row.gmOutcome||result.outcome;
  const dice=row.dice?.second!=null?row.dice.first+' / '+row.dice.second+' → '+row.dice.die:row.dice?.die;
  return <div role="status">
    <p><strong>{final}</strong> — {row.mode==='digital'?'Server digital dice':row.mode==='physical'?'Player-reported physical dice':'Player-reported outcome'}
      {dice!=null?' ('+dice+')':''}{result.total!=null?' · Total '+result.total:''}
      {row.gmOutcome?<span> · GM override: {row.gmOverrideReason}</span>:null}
    </p>
    {row.groupId?<p>Group: {row.groupOutcome?row.groupOutcome.outcome+(row.groupOutcome.winnerId?' · Winning request: '+row.groupOutcome.winnerId:''):'Awaiting other participants'}</p>:null}
  </div>;
}
function TechniqueGMControls({row,roster,online,busy,send}){
  const [checkType,setCheckType]=useState('fixed'),[characteristic,setCharacteristic]=useState(''),
    [dc,setDc]=useState(15),[reason,setReason]=useState(''),[costs,setCosts]=useState({hp:0,sp:0,mp:0}),
    [targetIds,setTargetIds]=useState([]);
  const confirmedCosts=Object.fromEntries(Object.entries(costs).map(([key,value])=>[key,Number(value)]));
  const validCosts=Object.values(confirmedCosts).every(value=>Number.isFinite(value)&&value>=0&&value<=1000000000);
  const validDC=checkType==='none'||dc!==''&&Number.isInteger(Number(dc))&&Number(dc)>=0&&Number(dc)<=1000;
  return <section className="react-technique-approval" aria-label="Approve technique request">
    <p>Confirm technique feasibility, targets, HP/SP/MP payment and any canonical limitations. Narrative effects require GM adjudication and are not applied automatically.</p>
    <label>Resolution <select value={checkType} onChange={event=>setCheckType(event.target.value)}>
      <option value="fixed">Player d20 check</option><option value="none">GM narrative (no roll)</option>
    </select></label>
    {checkType==='fixed'?<>
      <label>Governing characteristic <select value={characteristic} onChange={event=>setCharacteristic(event.target.value)}>
        <option value="">Choose characteristic</option>
        {UNIVERSAL_CHARACTERISTICS.map(name=><option key={name} value={name}>{name}</option>)}
      </select></label>
      <label>Difficulty Class <input type="number" min="0" max="1000" value={dc} onChange={event=>setDc(event.target.value)}/></label>
    </>:null}
    <fieldset><legend>GM-confirmed resource costs (enter 0 if none)</legend>
      {['hp','sp','mp'].map(key=><label key={key}>{key.toUpperCase()} <input type="number" min="0" max="1000000000" step="any"
        value={costs[key]} onChange={event=>setCosts(current=>({...current,[key]:event.target.value}))}/></label>)}
    </fieldset>
    <fieldset><legend>Linked-character targets (if applicable)</legend>
      {roster.map(([id,character])=><label key={id} style={{display:'block'}}>
        <input type="checkbox" checked={targetIds.includes(id)} onChange={event=>setTargetIds(current=>event.target.checked?[...current,id]:current.filter(value=>value!==id))}/>
        {character.name||id}
      </label>)}
    </fieldset>
    <label>GM feasibility and source decision <textarea value={reason} maxLength={400} onChange={event=>setReason(event.target.value)}/></label>
    <button type="button" disabled={!online||busy||!validCosts||!validDC||(checkType==='fixed'&&!characteristic)||reason.trim().length<3}
      onClick={()=>send({action:'approve-technique',requestId:row.id,checkType,
        characteristic,dc:Number(dc),resourceCosts:confirmedCosts,targetIds,reason})}>Approve technique use</button>
    <button type="button" disabled={!online||busy} onClick={()=>send({action:'cancel',requestId:row.id})}>Decline technique request</button>
  </section>;
}
function TechniqueGMResolution({row,online,busy,send}){
  const [outcome,setOutcome]=useState('narrative'),[effectNotes,setEffectNotes]=useState('');
  return <section className="react-technique-resolution" aria-label="Resolve technique">
    <p>Record the outcome and GM-adjudicated effects. Mechanical changes, if any, must use the existing GM controls.</p>
    <label>Outcome <select value={outcome} onChange={event=>setOutcome(event.target.value)}>
      {['narrative','success','failure','critical-success','critical-failure'].map(value=><option key={value}>{value}</option>)}
    </select></label>
    <label>Adjudicated effects or narrative <textarea value={effectNotes} maxLength={500}
      onChange={event=>setEffectNotes(event.target.value)}/></label>
    <button type="button" disabled={!online||busy||effectNotes.trim().length<3}
      onClick={()=>send({action:'resolve-technique',requestId:row.id,outcome,effectNotes})}>Resolve technique</button>
  </section>;
}
export function GMUniversalCheckManager({campaignId,characters={},online=true}){
  const rows=useRequests(campaignId,true),{send,busy,error}=useAction(campaignId);
  const [characterIds,setCharacterIds]=useState([]),[type,setType]=useState('skill'),
    [skill,setSkill]=useState(''),[characteristic,setCharacteristic]=useState(''),
    [rankOverride,setRankOverride]=useState(''),[dc,setDc]=useState(15),
    [description,setDescription]=useState(''),[npcName,setNpcName]=useState(''),
    [modifier,setModifier]=useState(0),[advantage,setAdvantage]=useState(false),
    [disadvantage,setDisadvantage]=useState(false),[requiredSuccesses,setRequiredSuccesses]=useState(''),
    [overrideReasons,setOverrideReasons]=useState({});
  const roster=Object.entries(characters).filter(([,character])=>character?.ownerUid);
  const multi=type==='group'||type==='opposed';
  const chosen=characterIds.filter(id=>roster.some(([key])=>key===id));
  const submit=async event=>{
    event.preventDefault();
    if(!online)return;
    const chosenIds=multi?chosen:chosen.slice(0,1);
    const result=await send({action:'create',type,characterId:chosenIds[0],
      ...(multi?{characterIds:chosenIds}:{}),skill,characteristic,rankOverride,
      dc:type==='opposed'?0:Number(dc),description,npcName,requiredSuccesses:requiredSuccesses===''?0:Number(requiredSuccesses),
      modifiers:[{label:'Situational modifier',value:Number(modifier)}],advantage,disadvantage});
    if(result){setDescription('');setModifier(0);}
  };
  return <section className="react-panel" aria-label="Universal check manager">
    <h3>Universal Check Requests</h3>
    {!online?<p role="status">Reconnect to create or manage check requests.</p>:null}
    <form onSubmit={submit}>
      <label>Check type <select value={type} onChange={event=>{setType(event.target.value);setCharacterIds([]);}}>
        {UNIVERSAL_CHECK_TYPES.map(value=><option key={value} value={value}>{value}</option>)}
      </select></label>
      <fieldset><legend>{multi?'Choose participants':'Choose a player character'}</legend>
        {roster.map(([id,character])=><label key={id} style={{display:'block'}}>
          <input type={multi?'checkbox':'radio'} name="check-participant" checked={chosen.includes(id)}
            onChange={event=>setCharacterIds(previous=>multi?
              event.target.checked?[...previous.filter(value=>value!==id),id]:previous.filter(value=>value!==id):[id])}/>
          {character.name||id}
        </label>)}
      </fieldset>
      <label>Skill or check name <input value={skill} onChange={event=>setSkill(event.target.value)} required={type!=='characteristic'&&type!=='saving'}/></label>
      <label>Governing characteristic <select value={characteristic} required onChange={event=>setCharacteristic(event.target.value)}>
        <option value="">Choose a characteristic</option>
        {UNIVERSAL_CHARACTERISTICS.map(value=><option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>Legacy skill rank conversion, if required <select value={rankOverride} onChange={event=>setRankOverride(event.target.value)}>
        <option value="">Use character's approved named rank</option>
        {Object.keys(UNIVERSAL_CHECK_RANKS).map(value=><option key={value}>{value}</option>)}
      </select></label>
      {type!=='opposed'?<label>Difficulty Class <input type="number" min="0" max="1000" required value={dc} onChange={event=>setDc(event.target.value)}/></label>
        :<p>Opposed checks compare both participants' totals. Exact ties remain tied.</p>}
      {type==='group'?<label>Successes required (blank = majority) <input type="number" min="1" max={chosen.length||10}
        value={requiredSuccesses} onChange={event=>setRequiredSuccesses(event.target.value)}/></label>:null}
      <label>Situational modifier <input type="number" min="-100" max="100" required value={modifier} onChange={event=>setModifier(event.target.value)}/></label>
      <label><input type="checkbox" checked={advantage} onChange={event=>setAdvantage(event.target.checked)}/> GM advantage</label>
      <label><input type="checkbox" checked={disadvantage} onChange={event=>setDisadvantage(event.target.checked)}/> GM disadvantage</label>
      <label>NPC (optional) <input value={npcName} onChange={event=>setNpcName(event.target.value)}/></label>
      <label>Instructions <textarea value={description} onChange={event=>setDescription(event.target.value)}/></label>
      <button disabled={!online||busy||!characteristic||(multi?chosen.length<2||type==='opposed'&&chosen.length!==2:chosen.length!==1)}>
        {busy?'Submitting…':'Send Check Request'}
      </button>
    </form>
    {error?<p role="alert">{error}</p>:null}
    <h4>Request history ({rows.length})</h4>
    {!rows.length?<p>No check requests yet.</p>:null}
    {rows.map(row=><article key={row.id} className="react-panel">
      <h5>{row.characterName} — {row.technique||row.skill||row.characteristic}</h5>
      <p>{row.type} {row.dc!=null?'· DC '+row.dc:''} · {row.status} · Attempt {row.attempt}
        {timestamp(row.createdAt)?' · '+timestamp(row.createdAt):''}</p>
      {sourceLabel(row)?<p><b>Interaction:</b> {sourceLabel(row)}</p>:null}
      {row.description?<p>{row.description}</p>:null}
      <details><summary>Frozen modifiers</summary><Breakdown row={row}/></details>
      <SkillActivityDetails row={row}/>
      <Result row={row}/>
      {row.status==='awaiting-approval'&&row.type==='technique'?
        <TechniqueGMControls key={row.id} row={row} roster={roster} online={online} busy={busy} send={send}/>:null}
      {row.status==='awaiting-approval'&&row.type!=='technique'?<>
        <p>Player-requested skill activation. Set the governing characteristic and DC using the controls above.</p>
        <button type="button" disabled={!online||busy||!characteristic||dc===''||!Number.isInteger(Number(dc))||Number(dc)<0||Number(dc)>1000} onClick={()=>send({action:'approve-skill',requestId:row.id,characteristic,dc:Number(dc)})}>Approve skill request</button>
        <button type="button" disabled={!online||busy} onClick={()=>send({action:'cancel',requestId:row.id})}>Decline skill request</button>
      </>:null}
      {row.status==='pending'?<>
        <button type="button" disabled={!online||busy} onClick={()=>send({action:'resend',requestId:row.id})}>Resend notification</button>
        <button type="button" disabled={!online||busy} onClick={()=>send({action:'cancel',requestId:row.id})}>Cancel{row.groupId?' group':''}</button>
      </>:null}
      {row.type==='technique'&&['submitted','awaiting-adjudication'].includes(row.status)?
        <TechniqueGMResolution key={row.id} row={row} online={online} busy={busy} send={send}/>:null}
      {row.status==='submitted'&&row.type!=='technique'?<button type="button" disabled={!online||busy} onClick={()=>send({action:'acknowledge',requestId:row.id})}>Acknowledge</button>:null}
      {['submitted','acknowledged'].includes(row.status)&&row.type!=='technique'?<>
        <button type="button" disabled={!online||busy} onClick={()=>send({action:'reroll',requestId:row.id})}>Request reroll{row.groupId?' for group':''}</button>
        <label>Override reason <input value={overrideReasons[row.id]||''}
          onChange={event=>setOverrideReasons(previous=>({...previous,[row.id]:event.target.value}))}/></label>
        <button type="button" disabled={!online||busy||(overrideReasons[row.id]||'').trim().length<3}
          onClick={()=>send({action:'override',requestId:row.id,outcome:'success',reason:overrideReasons[row.id]})}>Override success</button>
        <button type="button" disabled={!online||busy||(overrideReasons[row.id]||'').trim().length<3}
          onClick={()=>send({action:'override',requestId:row.id,outcome:'failure',reason:overrideReasons[row.id]})}>Override failure</button>
      </>:null}
      <PreviousAttempts row={row}/>
    </article>)}
  </section>;
}
export function GMUniversalCheckNotification({campaignId,onOpen}){
  const rows=useRequests(campaignId,true);
  const previous=useRef(null);
  const [newResults,setNewResults]=useState([]);
  useEffect(()=>{previous.current=null;setNewResults([]);},[campaignId]);
  useEffect(()=>{
    const state=new Map(rows.map(row=>[row.id,row.status+':'+row.attempt]));
    if(previous.current){
      const incoming=rows.filter(row=>row.status==='submitted'&&previous.current.get(row.id)!==row.status+':'+row.attempt);
      if(incoming.length)setNewResults(old=>[...incoming.map(row=>row.id),...old].slice(0,20));
    }
    previous.current=state;
  },[rows]);
  const selected=rows.filter(row=>newResults.includes(row.id));
  const awaiting=rows.filter(row=>row.status==='awaiting-approval');
  if(!selected.length&&!awaiting.length)return null;
  return <aside className="react-panel" role="status" aria-label="New universal check results">
    {awaiting.length?<><p>Skill and technique requests awaiting GM approval: {awaiting.length}</p><ul>{awaiting.map(row=><li key={row.id}>{row.characterName}: {row.technique||row.skill}{row.description?' — '+row.description:''}</li>)}</ul></>:null}
    <strong>New player check results ({selected.length})</strong>
    <ul>{selected.map(row=><li key={row.id}>{row.characterName}: {row.skill||row.characteristic} — {row.result?.outcome||'submitted'}
      <button type="button" onClick={()=>setNewResults(previous=>previous.filter(id=>id!==row.id))}>Dismiss</button></li>)}</ul>
    {onOpen?<button type="button" onClick={onOpen}>Open check manager</button>:null}
  </aside>;
}
export function PlayerUniversalCheckPopup({campaignId,characterId,online=true,canvasSettingsAvailable=false}){
  const rows=useRequests(campaignId,false).filter(row=>row.characterId===characterId)
    .sort((a,b)=>checkEpoch(b.createdAt)-checkEpoch(a.createdAt)||String(b.id).localeCompare(String(a.id)));
  const {send,busy,error}=useAction(campaignId);
  const [first,setFirst]=useState(''),[second,setSecond]=useState(''),[reported,setReported]=useState('success');
  const [hidden,setHidden]=useState([]),[showHistory,setShowHistory]=useState(false);
  const [historyTarget,setHistoryTarget]=useState(null);
  useEffect(()=>{
    setHistoryTarget(canvasSettingsAvailable?
      document.getElementById('asteria-player-check-history-setting'):null);
  },[canvasSettingsAvailable,campaignId,characterId]);
  const awaiting=rows.filter(row=>row.playerInitiated&&row.status==='awaiting-approval');
  const declined=rows.filter(row=>row.playerInitiated&&row.status==='cancelled'&&!row.resourcePaid);
  const noticeScope=JSON.stringify([campaignId,characterId]);
  const [dismissedNotices,setDismissedNotices]=useState({scope:'',ids:[]});
  const dismissed=dismissedNotices.scope===noticeScope?dismissedNotices.ids:[];
  useEffect(()=>{
    let ids=[];try{ids=JSON.parse(localStorage.getItem('asteria:skill-request-notices:'+noticeScope)||'[]');}catch{/* storage unavailable */}
    setDismissedNotices({scope:noticeScope,ids:Array.isArray(ids)?ids:[]});setHidden([]);setFirst('');setSecond('');
  },[noticeScope]);
  const dismissNotice=id=>{const ids=[...new Set([...dismissed,id])].slice(-200);setDismissedNotices({scope:noticeScope,ids});try{localStorage.setItem('asteria:skill-request-notices:'+noticeScope,JSON.stringify(ids));}catch{/* storage unavailable */}};
  const pending=rows.filter(row=>row.status==='pending');
  const row=pending.find(item=>!hidden.includes(item.id+':'+item.attempt+':'+item.notificationRevision));
  const hasDouble=row?.advantage||row?.disadvantage;
  const submit=async data=>{
    if(!online||!row)return;
    const result=await send({action:'submit',requestId:row.id,...data});
    if(result){setFirst('');setSecond('');}
  };
  const historyControls=<div className="react-player-check-history-settings">
    <button type="button" aria-expanded={showHistory} onClick={()=>setShowHistory(!showHistory)}>
      Check history ({rows.length})</button>
    {showHistory?<div className="react-panel">
      <h4>My Check History</h4>
      {rows.map(entry=><article key={entry.id}><strong>{entry.technique||entry.skill||entry.characteristic}</strong> · {entry.status} · Attempt {entry.attempt}
        {sourceLabel(entry)?' · '+sourceLabel(entry):''}
        {entry.dc!=null?' · DC '+entry.dc:''}
        <SkillActivityDetails row={entry}/>
        {entry.playerInitiated&&entry.modifiers?.length?<details><summary>Recorded modifiers</summary><Breakdown row={entry}/></details>:null}
        <Result row={entry}/>
        <PreviousAttempts row={entry}/>
      </article>)}
    </div>:null}
  </div>;
  return <section aria-label="Player check requests">
    {awaiting.length?<div role="status"><strong>Awaiting GM approval</strong><ul>{awaiting.map(entry=><li key={entry.id}>{entry.technique||entry.skill}{entry.description?' — '+entry.description:''}</li>)}</ul></div>:null}
    {declined.filter(entry=>!dismissed.includes(entry.id)).map(entry=><div key={entry.id} role="status">GM declined {entry.technique||entry.skill}. No resources were spent. <button type="button" onClick={()=>dismissNotice(entry.id)}>Dismiss</button></div>)}
    {pending.length?<button type="button" onClick={()=>setHidden([])}>Pending GM check requests: {pending.length}</button>:null}
    {!online?<p role="status">Offline — check requests are read-only until synchronization resumes.</p>:null}
    {canvasSettingsAvailable?(historyTarget?createPortal(historyControls,historyTarget):null):historyControls}
    {row?<div role="dialog" aria-modal="true" aria-label="GM check request" className="react-panel">
      <h3>{row.type==='technique'?'Technique Request Approved':row.playerInitiated?'Skill Request Approved':'GM Check Request'}</h3>
      <SkillActivityDetails row={row}/>
      {sourceLabel(row)?<p><strong>Interaction:</strong> {sourceLabel(row)}</p>:null}
      <p>{row.description}</p>
      <p>{row.npcName?row.npcName+' — ':''}{row.type}: {row.skill||row.characteristic}
        {row.dc!=null?', DC '+row.dc:', opposed total'} · Attempt {row.attempt}</p>
      <Breakdown row={row}/>
      <button type="button" disabled={!online||busy} onClick={()=>submit({mode:'digital'})}>Roll digital dice (server)</button>
      <fieldset><legend>Physical dice — player-reported</legend>
        <label>First d20 <input type="number" min="1" max="20" value={first} onChange={event=>setFirst(event.target.value)}/></label>
        {hasDouble?<label>Second d20 <input type="number" min="1" max="20" value={second} onChange={event=>setSecond(event.target.value)}/></label>:null}
        <button type="button" disabled={!online||busy||!Number.isInteger(Number(first))||Number(first)<1||Number(first)>20||
          hasDouble&&(!Number.isInteger(Number(second))||Number(second)<1||Number(second)>20)}
          onClick={()=>submit({mode:'physical',die:Number(first),...(hasDouble?{secondDie:Number(second)}:{})})}>
          Submit physical roll
        </button>
      </fieldset>
      {row.type!=='opposed'?<label>Manual outcome
        <select value={reported} onChange={event=>setReported(event.target.value)}>
          <option value="success">Success</option><option value="failure">Failure</option>
        </select>
        <button type="button" disabled={!online||busy} onClick={()=>submit({mode:'manual',reported})}>Self-report result</button>
      </label>:null}
      <button type="button" onClick={()=>setHidden(previous=>[...previous,row.id+':'+row.attempt+':'+row.notificationRevision])}>Dismiss popup (keep pending)</button>
      {error?<p role="alert">{error}</p>:null}
    </div>:null}
  </section>;
}
