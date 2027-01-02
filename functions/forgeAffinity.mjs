import identity from '../js/asteria-forge-identity.js';
import {originIssue,selectedBackground} from '../src/state/forgeOrigin.mjs';
import {settle} from '../src/state/forgeEquipment.mjs';
import {verifyStarting} from '../src/state/forgeLanguages.mjs';
import {randomInt} from 'node:crypto';
import library from '../js/asteria-magic-data.js';
import {catalogue, selection, affinityItems} from '../src/state/forgeSkills.mjs';
import {project, reserve, confirm, validRecord} from '../src/state/forgeAffinity.mjs';
import {recordedSkillAffinity,ownedSkillRecord} from '../src/state/skillProgressionModel.mjs';
import {slug} from '../src/state/liveWorkspaceModel.mjs';
import {isCampaignMember,isCampaignGM,readCampaignMember,isLinkedCharacter} from './characterPermissions.mjs';

// The index and UID come from the callable. The browser supplies only
// cosmetic inputs and a background selection, never an entitlement.
export function reviewedProfile(catalog,build,input,uid){
  const p=input.profile;
  const race=catalog.find(row=>row.domain==='race' && row.slug===build.race);
  if(!race || race.gmOnly || race.metadata?.playable===false || !p)throw Error('Review your race and identity.');
  const issue=identity.issue(race,p,p.appearance,p.portrait,uid,Boolean(process.env.FIREBASE_STORAGE_EMULATOR_HOST));
  if(issue)throw Error(issue);
  const draft={socialClass:input.socialClass,originSlug:p.origin,origin:{customName:p.originTitle}};
  if(originIssue(draft,catalog) || selectedBackground(draft,catalog).title!==p.originTitle)
    throw Error('Review your social class and background.');
  return {name:p.name.trim(),age:p.age ?? '',gender:p.gender || '',nickname:p.nickname || '',pronouns:p.pronouns || '',
    portrait:p.portrait || '',appearance:p.appearance,origin:p.origin,originTitle:p.originTitle,race:race.title};
}

const safe=id=>{
  if(typeof id!=='string'||!/^[\w-]{1,160}$/.test(id)||Object.hasOwn(Object.prototype,id))throw Error('Invalid character or request identifier.');
  return id;
};
const sameRoll=(a,b)=>a && b && Number(a.value)===Number(b.value) && a.rank===b.rank && a.rollId===b.rollId;
const indexes=new WeakMap();
function indexFor(catalog){
  if(!indexes.has(catalog))indexes.set(catalog,catalogue(catalog));
  return indexes.get(catalog);
}

// The caller supplies only selection IDs. The catalogue defines entitlement,
// fixed values and the number of dice. Firestore independently checks the build.
export function resolveBuild(catalog,build){
  const {race,classes,skills,selected,advantage='',links={}}=build||{};
  const entry=catalog.find(row=>row.domain==='race' && row.slug===race);
  if(!entry || !Array.isArray(skills) || !Array.isArray(classes) || !classes.length || classes.length>2 ||
    new Set(classes).size!==classes.length || !Array.isArray(selected) || !links || typeof links!=='object')throw Error('Choose a valid race, class and starting skills.');
  const view=selection({skills},entry,indexFor(catalog));
  if(view.issue)throw Error(view.issue);
  const {innate,fixed}=library.raceProfile(entry);
  const required=classes.flatMap(key=>library.CLASS_MAGIC_REQUIRED[key] || []);
  const categories=classes.map(key=>slug(catalog.find(row=>row.domain==='class' && row.slug===key)?.category||''));
  const slots=library.CLASS_MAGIC_CATEGORY_SLOTS[categories[0]]+(classes.length===2?library.secondarySlots(categories[1]):0);
  const patronClasses=classes.filter((key,i)=>categories[i]==='religious-classes');
  if(categories.some(category=>!Object.hasOwn(library.CLASS_MAGIC_CATEGORY_SLOTS,category)) ||
    slots!==selected.length || new Set(selected).size!==slots || required.some(n=>!selected.includes(n)) ||
    selected.some(name=>!library.all.some(e=>e.name===name) || (innate.includes(name)&&!required.includes(name))) ||
    (classes.includes('mancer')?!selected.includes(advantage):advantage!=='') ||
    Object.keys(links).length!==patronClasses.length || patronClasses.some(k=>!selected.includes(links[k])))
    throw Error('Check the class, patron and elemental selections.');
  const magic=[...new Set([...selected,...innate])].map(title=>{
    const elementId=library.slugFor(title),chosen=selected.includes(title);
    return {kind:'magic',key:elementId+'-magic',title,elementId,source:chosen?'class':'racial',racial:innate.includes(title),
      fixed:fixed[title],patrons:patronClasses.filter(k=>links[k]===title),
      mode:advantage && chosen?(title===advantage?'advantage':'disadvantage'):''};
  });
  return {items:affinityItems(view).concat(magic),race,classes,
    startingSkills:{selected:view.selected.map(r=>r.id),racial:view.racial.rows.map(r=>r.id)},
    startingMagic:{selected,racial:innate,links,advantage,fixed}};
}

async function authorize(tx,db,cid,owner,gm,id,sheet){
  if(cid==='personal')throw Error('A campaign with a different GM is required.');
  const campaign=(await tx.get(db.doc('campaigns/'+safe(cid)))).data();
  const role=uid=>readCampaignMember(tx,db,cid,campaign,uid);
  if(!isCampaignMember(campaign,owner,await role(owner),cid))throw Error('The owner needs active campaign membership.');
  if(gm && (gm===owner || !isCampaignGM(campaign,gm,await role(gm),cid)))throw Error('Only another authorised GM can review this request.');
  if(!sheet)return {campaign,sharedId:id};
  const sharedId=sheet.campaignCharacterIds?.[cid]||id;
  const shared=await tx.get(db.doc('campaigns/'+cid+'/characters/'+safe(sharedId)));
  const row=shared.data();
  if((!sheet.linkedCampaignIds?.includes(cid) && sheet.sharedCampaignId!==cid && !sheet.campaignCharacterIds?.[cid]) ||
      row?.ownerUid!==owner || (row.sourceCharacterId||sharedId)!==id ||
      (row.status && row.status!=='linked') || !isLinkedCharacter(campaign,sharedId,row,cid))
    throw Error('The campaign character is no longer linked.');
  return {campaign,sharedId,shared};
}

// Update only the affinity on existing sheets. Retain historical keys and earned progress.
async function replaceOnSheets(tx,db,owner,id,snap,item,old,next,stamp){
  const sheet=snap.data(),mirrors=[snap];
  const links=new Set([...(sheet.linkedCampaignIds||[]),sheet.sharedCampaignId,...Object.keys(sheet.campaignCharacterIds||{})]);
  for(const cid of [...links].filter(Boolean))mirrors.push((await authorize(tx,db,cid,owner,null,id,sheet)).shared);
  const receipt=db.doc('skillAffinityReceipts/'+owner+'/characters/'+id+'/skills/'+item.key);
  const prior=(await tx.get(receipt)).data();
  if(prior?.affinity && !sameRoll(prior.affinity,old))throw Error('The recorded result changed.');
  let updated;
  for(const mirror of mirrors){
    const data=mirror.data();
    if(!ownedSkillRecord(data,item.title) || !sameRoll(recordedSkillAffinity(data,item.title),old))throw Error('Skill records disagree. Ask your GM to review them.');
    const patch={updatedAt:stamp(),coreRevision:Number(data.coreRevision||0)+1};
    for(const path of ['skillAffinityResults','affinityRolls.skills','skillAffinities','character.affinityRolls.skills','character.skillAffinities']){
      const bucket=path.split('.').reduce((o,k)=>o?.[k],data);
      const keys=Object.keys(bucket||{}).filter(k=>slug(k)===item.key);
      if(path==='skillAffinityResults' && !keys.length)keys.push(item.key);
      if(keys.length)patch[path]={...bucket,...Object.fromEntries(keys.map(k=>[k,next]))};
    }
    if(mirror===snap){
      updated={coreRevision:patch.coreRevision,skillAffinityResults:patch.skillAffinityResults};
      for(const path of Object.keys(patch).filter(k=>k.includes('ffinit') && k!=='skillAffinityResults')){
        const parts=path.split('.');
        const field=parts.pop();
        let dest=updated,source=data;
        for(const part of parts){
          source=source[part];
          dest=dest[part] ||= {...source};
        }
        dest[field]=patch[path];
      }
    }
    tx.update(mirror.ref,patch);
  }
  tx.set(receipt,{...prior,skill:item.title,affinity:next});
  return updated;
}

// One private, server-written ledger per owner and stable Forge character ID.
// Inactive entries remain reserved, even after a lost response or draft reload.
export async function forgeAffinity(db,uid,args,requestId,catalog,stamp,die=sides=>randomInt(1,sides+1)){
  const [cid,id,input]=args;
  const {op,kind,key,approval}=input||{};
  safe(id);safe(cid);safe(requestId);
  const owner=safe(op==='review'?input.ownerUid:uid);
  return db.runTransaction(async tx=>{
    const ref=db.doc('forgeAffinityDrafts/'+owner+'/characters/'+id);
    const character=db.doc('users/'+owner+'/characters/'+id);
    const [saved,personal]=await Promise.all([tx.get(ref),tx.get(character)]);
    const sheet=personal.data();
    if(sheet && sheet.ownerUid!==owner)throw Error('Character owner mismatch.');
    const ledger=saved.data()||{skills:{},magic:{},requests:{}};
    let updatedSheet;
    const response=()=>({ok:true,...(updatedSheet?{updatedSheet}:{}),bank:{skills:ledger.skills,magic:ledger.magic},requests:ledger.requests});
    if(op==='read')return response();
    if(!sheet && (await tx.get(character.collection('forgeGrants').doc('starting'))).exists)throw Error('This character ID has already been used.');
    const build=sheet || op==='review'?null:resolveBuild(catalog,input.build);
    if(op==='finish'){
      // Acknowledgement lost after the character transaction committed.
      // The browser's existing initialForge retry verifies identity and name.
      if(sheet && sheet.startingMagic && sheet.affinityRolls && ledger.seal)
        return {ok:true,rolls:sheet.affinityRolls,languages:sheet.languages,startingLanguages:sheet.startingLanguages,purchase:ledger.seal.purchase};
      if(!build)throw Error('An established character cannot be forged again.');
      const {items,...selection}=build;
      const grants=verifyStarting(catalog,build,input.additionalLanguage,input.worship);
      const rolls={skills:{},magic:{}};
      for(const item of items){
        const bucket=ledger[item.kind];
        // Before Stage 8 manual magic rolls lived in local drafts. Accept the
        // original faces once, with the same checks as a new physical roll.
        if(item.kind==='magic' && !bucket[item.key] && item.fixed==null && input.legacy?.magic?.[item.key]){
          const faces=input.legacy[item.kind][item.key];
          bucket[item.key]=confirm(reserve(item,null,{method:'manual',faces},requestId+'_'+item.key,die));
        }
        const record=project(item,bucket[item.key]);
        if(!validRecord(item,record))throw Error('Confirm the affinity for '+item.title+'.');
        rolls[item.kind][item.key]=record;
      }
      // An affinity-only review cannot authorise creation. The starting grant
      // requires a complete quote tied to this build and the same private ID.
      const purchase=input.plan===undefined && input.socialClass===undefined ? null :
        settle(catalog,build,input.socialClass,input.plan,id);
      const profile=purchase?reviewedProfile(catalog,build,input,uid):null;
      ledger.seal={...selection,rolls,...grants,worship:input.worship ?? null,purchase,profile};
      tx.set(ref,ledger);
      return {ok:true,rolls,...grants,purchase};
    }
    if(!['skills','magic'].includes(kind))throw Error('Choose a skill or element.');
    safe(key);
    const definition=indexFor(catalog).resolve(key);
    const item=build?build.items.find(i=>i.kind===kind && i.key===key):
      kind==='skills' && definition?.key===key?{key,kind,title:definition.name,catalogId:definition.id,
        source:sheet?.startingSkills?.racial?.includes(definition.id)?'racial':'selected'}:null;
    if(!item || item.fixed!=null || (sheet && !ownedSkillRecord(sheet,item.title)))throw Error('That affinity cannot be rolled.');
    const original=sheet?recordedSkillAffinity(sheet,item.title):project(item,ledger[kind][key]);
    const pending=ledger.requests[key];
    const requestRef=token=>db.doc('campaigns/'+cid+'/affinityRequests/'+safe(token));
    if(op==='request' || op==='review'){
      if(kind!=='skills' || !original?.locked)throw Error('Only confirmed skills support rerolls.');
      const review=op==='review';
      const {campaign,sharedId}=await authorize(tx,db,cid,owner,review?uid:null,id,sheet);
      if(review){
        const decision=input.decision;
        if(!pending || pending.id!==input.token || pending.campaignId!==cid || pending.status!=='requested' ||
          !['approved','declined'].includes(decision) || !sameRoll(pending.previous,original))
          throw Error('This request has changed or has already been reviewed.');
        Object.assign(pending,{status:decision,reviewedBy:uid,reviewedAt:Date.now()});
        const eventId='affinity-'+pending.id;
        tx.set(requestRef(pending.id),pending);
        tx.set(db.doc('campaigns/'+cid+'/events/'+eventId),{id:eventId,campaignId:cid,targetOwnerUid:owner,
          targetCharacterId:sharedId,type:'gm-message',payload:{message:item.title+' affinity reroll '+decision+'.'},
          status:'resolved',deliveryStatus:'delivered',acknowledged:false,createdBy:uid,createdAt:stamp(),resolvedAt:stamp()});
      }else{
        if(pending && ['requested','approved'].includes(pending.status))throw Error('This skill already has an open request.');
        if((await tx.get(requestRef(requestId))).exists)throw Error('This request was already submitted.');
        const request={id:requestId,ownerUid:owner,ownerName:campaign.players?.[owner]?.displayName||owner,
          characterId:id,characterName:String(sheet?.name||input.name||id).slice(0,100),campaignId:cid,
          campaignName:campaign.name||cid,key,skill:item.title,catalogId:item.catalogId,
          previous:{value:original.value,rank:original.rank,...(original.rollId?{rollId:original.rollId}:{})},
          reason:String(input.reason||'').trim().slice(0,500),status:'requested',requestedAt:Date.now()};
        ledger.requests[key]=request;
        tx.set(requestRef(requestId),request);
      }
      tx.set(ref,ledger);
      return review?{ok:true,status:pending.status}:response();
    }
    if(!['draw','confirm'].includes(op))throw Error('Unsupported affinity action.');
    if(approval){
      if(kind!=='skills' || !pending || pending.id!==approval || pending.campaignId!==cid ||
          pending.status!=='approved' || !sameRoll(pending.previous,original))throw Error('No matching reroll approval.');
      await authorize(tx,db,cid,owner,pending.reviewedBy,id,sheet);
    }else if(sheet)throw Error('Changing a saved affinity requires GM approval.');
    const prior=approval?pending.replacement:ledger[kind][key];
    if(prior?.locked && prior.dice.length>=(item.mode?2:1))return response();
    if(op==='confirm' && input.method==='digital' && (!prior || prior.dice.length<(item.mode?2:1) || input.rollId!==prior.rollId))
      throw Error('Review the recorded digital result before confirming.');
    if(op==='confirm' && !['digital','manual'].includes(input.method))throw Error('Choose manual or digital dice.');
    let raw=reserve(item,prior,input,requestId,die);
    if(op==='confirm'){
      if(input.method!=='digital' && prior && !prior.locked)throw Error('Confirm the reserved digital roll.');
      raw=confirm(raw);
      if(approval){
        raw.history=[...(original.history||[]),{...original,history:[],requestId:approval,approvedBy:pending.reviewedBy,
          reason:pending.reason,campaignId:cid}];
        if(sheet)updatedSheet=await replaceOnSheets(tx,db,owner,id,personal,item,original,project(item,raw),stamp);
        pending.status='used';
        pending.usedAt=Date.now();
        delete pending.replacement;
        tx.set(requestRef(approval),pending);
      }
      ledger.seal=null;
    }else if(input.method!=='digital')throw Error('Manual dice require confirmation.');
    if(approval && !raw.locked)pending.replacement=raw;
    else ledger[kind][key]=raw;
    tx.set(ref,ledger);
    return response();
  });
}
