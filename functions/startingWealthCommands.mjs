import {isDeepStrictEqual} from 'node:util';
import {isCampaignMember,isLinkedCharacter,readCampaignMember} from './characterPermissions.mjs';
import {offerFor,socialClass,wealthLabel} from '../src/state/forgeOrigin.mjs';

// Shared by reward bundles and approved starting grants. Keep the existing
// denomination keys and never turn a pending offer into inventory.
export function creditCurrency(sheet,{key,amount}){
  const coins={...(sheet.coins||sheet.coinPouch||{})};
  const current=Number(coins[key]??0);
  if(!Number.isSafeInteger(current)||current<0||!Number.isSafeInteger(amount)||amount<=0||
      !Number.isSafeInteger(current+amount))throw Error('The character currency balance is invalid or would overflow.');
  coins[key]=current+amount;
  sheet.coins=coins;
}

export function createStartingWealthCommands(context,{requireCampaignGM,appendActivity}){
  const {db,doc,runTransaction,currentUser,serverTimestamp,requestId}=context;
  const uid=currentUser.uid;
  async function processRequest(campaignId,characterId,review){
    return runTransaction(db,async tx=>{
      const campaign=review?await requireCampaignGM(tx,campaignId):(await tx.get(doc(db,'campaigns',campaignId))).data();
      const linkedRef=doc(db,'campaigns',campaignId,'characters',characterId);
      const linked=(await tx.get(linkedRef)).data();
      if(!linked || linked.status!=='linked' || !isLinkedCharacter(campaign,characterId,linked,campaignId))
        throw Error('An active campaign character link is required.');
      const {ownerUid,sourceCharacterId}=linked;
      if(review ? uid===ownerUid : uid!==ownerUid)
        throw Error('Owners may submit a request but cannot review their own starting wealth.');
      const membership=await readCampaignMember({get:async ref=>{
        const snap=await tx.get(ref);
        return {exists:snap.exists(),data:()=>snap.data()};
      }},db,campaignId,campaign,ownerUid);
      if(!isCampaignMember(campaign,ownerUid,membership,campaignId))throw Error('The owner is no longer a campaign member.');
      const source=doc(db,'users',ownerUid,'characters',sourceCharacterId);
      const grantRef=doc(source,'forgeGrants','starting');
      const [privateSnap,marker]=await Promise.all([tx.get(source),tx.get(grantRef)]);
      const sheet=privateSnap.data();
      if(!sheet || sheet.ownerUid!==ownerUid || sheet.id!==sourceCharacterId ||
        !sheet.linkedCampaignIds?.includes(campaignId) || sheet.sharedCampaignId!==campaignId ||
        (campaign.membershipSchemaVersion===2 && sheet.campaignCharacterIds?.[campaignId]!==characterId))
        throw Error('This campaign no longer matches the owner’s character.');
      const grant=marker.data();
      const offer=offerFor(grant?.socialClass);
      if(!offer || offer.granted || grant.granted || !['pending-campaign','pending-gm'].includes(grant.status) ||
        !isDeepStrictEqual(sheet.startingWealth,grant) || grant.key!==offer.key || grant.amount!==offer.amount ||
        grant.version!==offer.version || linked.startingWealth?.socialClass!==offer.socialClass)
        throw Error('No pending starting wealth for this character.');
      const sameRequest=grant.status==='pending-gm' && grant.campaignId===campaignId && grant.characterId===characterId;
      let next;
      if(review){
        if(!sameRequest || !isDeepStrictEqual(linked.startingWealth,grant) || review.token!==grant.requestId ||
          !['approved','declined'].includes(review.decision)) throw Error('This starting wealth request has changed.');
        next={...grant,status:review.decision,granted:review.decision==='approved',reviewedBy:uid,reviewedAt:new Date().toISOString()};
      }else{
        if(sameRequest && isDeepStrictEqual(linked.startingWealth,grant))return {ok:true,status:grant.status,requestId:grant.requestId};
        next={...offer,status:'pending-gm',ownerUid,characterId,campaignId,requestId,requestedAt:new Date().toISOString(),
          campaignName:campaign.name||campaignId,ownerName:campaign.players?.[ownerUid]?.displayName||ownerUid,
          background:sheet.originTitle,description:String(sheet.backstory?.customDescription||sheet.backstory?.backgroundDescription||'').slice(0,12000)};
      }
      const message=review?
        `Starting wealth ${review.decision} for ${socialClass(offer.socialClass).name} · ${wealthLabel(offer)}.`:
        `Requested ${wealthLabel(offer)} for ${socialClass(offer.socialClass).name}.`;
      // Only change grant state, currency and the activity log. Progression
      // reconciliation here could mutate unrelated historical gameplay.
      tx.set(grantRef,next);
      for(const [ref,row] of [[source,sheet],[linkedRef,linked]]){
        const patch={startingWealth:next,updatedAt:serverTimestamp(),coreRevision:Number(row.coreRevision||0)+1};
        if(next.granted){
          creditCurrency(row,offer);
          patch.coins=row.coins;
        }
        appendActivity(row,{type:'starting-wealth',message,requestId:next.requestId});
        tx.update(ref,{...patch,actionLog:row.actionLog});
      }
      if(review){
        const id='starting-'+characterId+'-'+grant.requestId;
        tx.set(doc(db,'campaigns',campaignId,'events',id),{
          id,campaignId,targetCharacterId:characterId,targetOwnerUid:ownerUid,
          type:next.granted?'currency-reward':'gm-message',
          payload:next.granted?{message,amount:offer.amount,key:offer.key,bundleName:'Starting wealth'}:{message},
          status:'resolved',deliveryStatus:'delivered',acknowledged:false,createdBy:uid,
          createdAt:serverTimestamp(),resolvedAt:serverTimestamp()
        });
      }
      return {ok:true,status:next.status,requestId:next.requestId};
    });
  }
  return {
    requestStartingWealth:(campaignId,id)=>processRequest(campaignId,id),
    reviewStartingWealth:(campaignId,id,token,decision)=>processRequest(campaignId,id,{token,decision})
  };
}
