import React,{useEffect,useState} from 'react';
import {firebaseService} from '../firebase/asteriaFirebaseService.js';
import {useAsyncAction} from '../components/useAsyncAction.js';

export function AffinityRequests({campaignId}){
  const [requests,setRequests]=useState([]);
  const {busy,run,message}=useAsyncAction();
  useEffect(()=>firebaseService.subscribeAffinityRequests(campaignId,setRequests),[campaignId]);
  if(!requests.length && !message)return null;
  return <section className="react-title-manager" aria-label="Affinity reroll requests">
    <h3>Skill Affinity Rerolls</h3>
    {requests.map(row=>{
      const own=row.ownerUid===firebaseService.currentUser()?.uid;
      const decide=value=>run(()=>firebaseService.reviewAffinityRequest(campaignId,row,value),'Reroll '+value+'.');
      return <article key={row.id} style={{overflowWrap:'anywhere'}}>
        <strong>{row.characterName} · {row.ownerName}</strong>
        <p>{row.campaignName} · {row.skill} · D100 {row.previous.value} · {row.previous.rank} cap</p>
        {row.reason && <p>{row.reason}</p>}
        {own?<p>Another GM must review your request.</p>:<>
          <button type="button" disabled={busy} onClick={()=>decide('approved')}>Approve</button>
          <button type="button" disabled={busy} onClick={()=>decide('declined')}>Decline</button>
        </>}
      </article>;
    })}
    {message && <p role="status">{message}</p>}
  </section>;
}
