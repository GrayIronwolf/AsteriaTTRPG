import React from 'react';
import {useAsyncAction} from '../components/useAsyncAction.js';
import {firebaseService} from '../firebase/asteriaFirebaseService.js';
import {displayWealth} from '../state/forgeOrigin.mjs';

export function StartingWealth({character,campaignId}){
  const {run,busy,message}=useAsyncAction();
  const grant=character.startingWealth;
  const offer=displayWealth(grant);
  if(!offer)return null;
  const needsRequest=campaignId && (grant.status==='pending-campaign' ||
    grant.status==='pending-gm' && (grant.campaignId!==campaignId || grant.characterId!==character.id));
  const canSubmit=needsRequest && character.ownerUid===firebaseService.currentUser()?.uid;
  return <section className="react-title-manager" aria-label="Starting wealth">
    <h3>{offer.group.name}</h3>
    <p>{offer.value} · {offer.locked?'Locked':'Issued'} · {needsRequest?'GM approval required':offer.status}</p>
    {canSubmit && <button type="button" disabled={busy}
      onClick={()=>run(()=>firebaseService.requestStartingWealth(campaignId,character.id),'Request sent to your campaign GM.')}>
      Request GM approval</button>}
    {message && <p role="status">{message}</p>}
  </section>;
}

export function WealthRequests({campaignId,characters}){
  const {run,busy,message}=useAsyncAction();
  const pending=Object.entries(characters||{}).filter(([id,row])=>{
    const grant=row.startingWealth;
    return grant?.status==='pending-gm' && grant.campaignId===campaignId && grant.characterId===id &&
      grant.ownerUid===row.ownerUid && row.status==='linked' && displayWealth(grant);
  });
  if(!pending.length && !message)return null;
  return <section className="react-title-manager"><h3>Starting Wealth Requests</h3>
    {pending.map(([id,row])=>{
      const grant=row.startingWealth;
      const {group,value}=displayWealth(grant);
      const own=row.ownerUid===firebaseService.currentUser()?.uid;
      const decide=decision=>run(()=>firebaseService.reviewStartingWealth(campaignId,id,grant.requestId,decision),
        'Starting wealth '+decision+'.');
      return <article key={id} style={{overflowWrap:'anywhere'}}>
        {(row.image||row.portrait) && <img width="56" height="64" style={{objectFit:'cover'}} src={row.image||row.portrait} alt=""/>}
        <strong>{row.name} · {grant.ownerName}</strong>
        <p>{grant.campaignName} · {group.name} · {grant.background}</p>
        {grant.description && <p style={{whiteSpace:'pre-wrap'}}>{grant.description}</p>}
        <p>{value} · Locked</p>
        {own?<p>Another GM must review this request.</p>:<>
          <button className="primary" type="button" disabled={busy} onClick={()=>decide('approved')}>Approve</button>
          <button type="button" disabled={busy} onClick={()=>decide('declined')}>Decline</button>
        </>}
      </article>;
    })}
    {message && <p role="status">{message}</p>}
  </section>;
}
