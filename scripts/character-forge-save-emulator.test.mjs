import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {ref as storageRef,uploadBytes,uploadBytesResumable,getDownloadURL,getBytes} from 'firebase/storage';
import {doc,getDoc,setDoc,deleteDoc,runTransaction,writeBatch,arrayUnion,serverTimestamp} from 'firebase/firestore';

let env,db;
const user=uid=>env.authenticatedContext(uid).firestore();
before(async()=>{
  env=await initializeTestEnvironment({projectId:'demo-asteria',storage:{rules:fs.readFileSync('storage.rules','utf8')},firestore:{rules:fs.readFileSync('firestore.rules','utf8')}});
});
after(async()=>{await env?.cleanup();});
async function adminOperation(path,operation){
  let result;
  await env.withSecurityRulesDisabled(async context=>{result=await operation(doc(context.firestore(),path));});
  return result;
}
beforeEach(async()=>{
  await env.clearFirestore();
  db={doc:path=>({
    get:()=>adminOperation(path,async ref=>{const snap=await getDoc(ref);return {exists:snap.exists(),data:()=>snap.data()};}),
    set:value=>adminOperation(path,ref=>setDoc(ref,value)),delete:()=>adminOperation(path,ref=>deleteDoc(ref))
  })};
  await db.doc('users/alice/characters/a').set({id:'a',ownerUid:'alice'});
  await db.doc('campaigns/c/characters/a').set({id:'a',ownerUid:'alice'});
});

import {forgeSaveApi} from './helpers/forge-save-harness.mjs';

test('Forge saves and edits atomically under deployed ownership rules without losing links',async()=>{
  const client=user('alice'),api=forgeSaveApi(client);
  const character={id:'forge',ownerUid:'alice',name:'First',linkedCampaignIds:['c'],campaignCharacterIds:{c:'a'}};
  assert.equal(await api.saveCharacter('forge',character,{throwOnError:true}),true);
  character.name='Edited';
  assert.equal(await api.saveCharacter('forge',character,{throwOnError:true}),true);
  const saved=(await getDoc(doc(client,'users/alice/characters/forge'))).data();
  assert.equal(saved.name,'Edited');assert.equal(saved.ownerUid,'alice');
  assert.deepEqual(saved.campaignCharacterIds,{c:'a'});assert.deepEqual(saved.linkedCampaignIds,['c']);
  assert.deepEqual((await getDoc(doc(client,'users/alice'))).data().characters,['forge']);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().ownerUid,'alice');
});

test('Forge rules reject foreign and signed-out writes, including forged owner fields',async()=>{
  assert.equal(await forgeSaveApi(user('bob'),'bob').saveCharacter('a',{ownerUid:'alice'}),false);
  // Lie to the browser API about the session; Firestore still sees bob.
  await assert.rejects(forgeSaveApi(user('bob')).saveCharacter('a',{ownerUid:'alice'},{throwOnError:true}),e=>e.code==='permission-denied');
  await assert.rejects(forgeSaveApi(env.unauthenticatedContext().firestore()).saveCharacter('a',{ownerUid:'alice'},{throwOnError:true}),e=>e.code==='permission-denied');
  assert.equal((await db.doc('users/alice/characters/a').get()).data().ownerUid,'alice');
});

test('a rejected Forge batch leaves no profile entry and can retry the same ID',async()=>{
  const client=user('alice'),api=forgeSaveApi(client);
  await db.doc('users/alice/characters/retry').set({ownerUid:'bob',name:'Foreign record'});
  await assert.rejects(api.saveCharacter('retry',{ownerUid:'alice',name:'Retry'},{throwOnError:true}),e=>e.code==='permission-denied');
  assert.equal((await db.doc('users/alice').get()).exists,false);
  assert.equal((await db.doc('users/alice/characters/retry').get()).data().name,'Foreign record');
  await db.doc('users/alice/characters/retry').delete();
  assert.equal(await api.saveCharacter('retry',{ownerUid:'alice',name:'Retry'},{throwOnError:true}),true);
  assert.deepEqual((await getDoc(doc(client,'users/alice'))).data().characters,['retry']);
});


test('stale Forge edits cannot overwrite a newer skill rank, training or GM correction',async()=>{
  const api=forgeSaveApi(user('alice'));
  const progress={alchemy:{rankName:'Initiate',training:{successes:1}}};
  await db.doc('users/alice/characters/a').set({ownerUid:'alice',coreRevision:2,skillProgress:progress});
  const edit={ownerUid:'alice',name:'Edited',skillProgress:{alchemy:{rankName:'Novice'}}};
  await assert.rejects(api.saveCharacter('a',edit,{throwOnError:true,expectedCoreRevision:1}),/progression changed/);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().skillProgress,progress);
  assert.equal(await api.saveCharacter('a',{...edit,skillProgress:progress},{expectedCoreRevision:2}),true);
});

import {dualPatronSheet,startClasses,fillSkills,fillCharacteristics,chooseMeals} from './character-forge-runtime.mjs';
import * as talentSystem from '../src/state/talentModel.mjs';

test('actual two-class Forge payload saves, reloads, permits cosmetic edits and locks aliases',async()=>{
  const client=user('alice'),api=forgeSaveApi(client);
  const sheet=await dualPatronSheet(talentSystem);
  sheet.ownerUid='alice';
  await confirmSheet(sheet);
  const ref=doc(client,'users/alice/characters/'+sheet.id);
  assert.equal(await api.saveCharacter(sheet.id,sheet,{throwOnError:true}),true);
  const persisted=(await getDoc(ref)).data();
  assert.equal(persisted.level,0);
  assert.deepEqual(persisted.classPatrons,sheet.classPatrons);
  assert.deepEqual(persisted.spells,[]);
  assert.equal(await api.saveCharacter(sheet.id,{...sheet,name:'Revised'},{throwOnError:true,expectedCoreRevision:0}),true);
  for(const patch of [{klass:'Fighter'},{secondaryClassSlugs:[]},{classSlugs:['fighter','paladin']},{talentClass:'fighter'},
    {classes:['Fighter']},{classInfo:{classes:[]}},{classPatrons:[]},{character:{class:{slug:'fighter'}}},
    {character:{magic:{patrons:[]}}},{character:{talentClasses:['fighter']}},{forgeClassVersion:1}]){
    await assert.rejects(setDoc(ref,patch,{merge:true}),error=>error.code==='permission-denied');
  }
  const result=(await getDoc(ref)).data();
  assert.equal(result.name,'Revised');
  assert.deepEqual(result.classSlugs,['cleric','paladin']);
  assert.deepEqual(result.classPatrons,sheet.classPatrons);
});

test('new Forge writes require a valid class list, confirmed patronage and a clean Level 0 sheet',async()=>{
  const sheet=await dualPatronSheet(talentSystem);
  const client=user('alice');
  const ref=doc(client,'users/alice/characters/vela');
  await confirmSheet({...sheet,id:'vela'});
  const attempt=payload=>{
    const batch=writeBatch(client);
    batch.set(ref,{...payload,ownerUid:'alice'});
    batch.set(doc(ref,'forgeGrants','starting'),sheet.startingWealth);
    batch.set(doc(ref,'forgeGrants','skills'),payload.startingSkills);
    batch.set(doc(ref,'forgeGrants','magic'),payload.startingMagic);
    batch.set(doc(ref,'forgeGrants','magicAffinities'),payload.magicAffinities);
    return batch.commit();
  };
  for(const patch of [{name:''},{name:'    '},{classSlugs:[]},{classSlugs:['cleric','cleric']},{classSlugs:['cleric','paladin','fighter']},
    {classPatrons:[]},{talents:{ward:{rank:1}}},{level:1},{spells:[{name:'Spark'}]},{talentClasses:['cleric','wizard']}])
    await assert.rejects(attempt({...sheet,...patch}),error=>error.code==='permission-denied');
  const corrupt=structuredClone(sheet);
  for(const patrons of [corrupt.classPatrons,corrupt.religiousPatrons,corrupt.character.classPatrons,
    corrupt.character.religiousPatrons,corrupt.character.magic.patrons,corrupt.character.magic.classPatrons,corrupt.character.class.patrons])
    patrons[0].patronSlug='old-iron-saints';
  await assert.rejects(attempt(corrupt),error=>error.code==='permission-denied');
  assert.equal((await getDoc(ref)).exists(),false);
});

test('owner can still edit an older character without replacing historical class or patron aliases',async()=>{
  const path='users/alice/characters/legacy';
  const old={ownerUid:'alice',klass:'Cleric',level:39,startingWealth:'Old ledger',coins:{gold:8},actionLog:[{id:'trade'}],character:{magic:{patrons:['Historical']}}};
  await db.doc(path).set(old);
  const ref=doc(user('alice'),path);
  await setDoc(ref,{name:'Updated'},{merge:true});
  await assert.rejects(setDoc(ref,{classSlug:'wizard'},{merge:true}),error=>error.code==='permission-denied');
  await assert.rejects(setDoc(ref,{startingWealth:offerFor('wealthy')},{merge:true}),error=>error.code==='permission-denied');
  assert.deepEqual((await getDoc(ref)).data(),{...old,name:'Updated'});
});

test('identity-only saves are revision checked and cannot write an old inventory, currency or HP',async()=>{
  const client=user('alice'),api=forgeSaveApi(client);
  const sheet=await dualPatronSheet(talentSystem);
  await confirmSheet(sheet);
  const dest=doc(client,'users/alice/characters/'+sheet.id);
  const before={...sheet,ownerUid:'alice',coreRevision:4,coins:{gold:2},hp:[16,130],inventory:[{id:'current'}]};
  // This fixture represents a progressed character, not a new starting wallet.
  await api.saveCharacter(sheet.id,{...sheet,ownerUid:'alice'},{throwOnError:true});
  await db.doc(dest.path).set(before);
  const edit={...before,coins:{gold:0},inventory:[],hp:[1,10],name:'Vela Bright',appearance:{skin_colour:'#245bab',portraitCrop:{x:22,y:4,zoom:160}}};
  await assert.rejects(api.saveCharacter(sheet.id,edit,{throwOnError:true,identityOnly:true,expectedCoreRevision:3}),/progression changed/);
  await api.saveCharacter(sheet.id,edit,{throwOnError:true,identityOnly:true,expectedCoreRevision:4});
  await api.saveCharacter(sheet.id,{...edit,backstory:{birthplace:'Original town',goals:'Go home'},
    family_tree:{guardians:[{name:'Sera'}]}},{throwOnError:true,identityOnly:true,storyDirty:true,expectedCoreRevision:4});
  const saved=(await getDoc(dest)).data();
  assert.equal(saved.backstory.goals,'Go home');
  assert.equal(saved.family_tree.guardians[0].name,'Sera');
  assert.equal(saved.name,'Vela Bright');
  assert.deepEqual(saved.appearance,edit.appearance);
  for(const key of ['coins','inventory','hp','classSlugs','classPatrons','talents','affinityRolls']) assert.deepEqual(saved[key],before[key]);
  await assert.rejects(setDoc(dest,{name:'    '},{merge:true}),error=>error.code==='permission-denied');
});

test('portrait uploads use the signed-in owner, never overwrite an old object and deny cross-account reads and writes',async()=>{
  const source=fs.readFileSync('js/firebase-auth.js','utf8');
  const start=source.indexOf('  uploadForgePortrait: async function(');
  const end=source.indexOf('\n  },',start)+4;
  const session=env.authenticatedContext('alice');
  const bucket='gs://demo-asteria.appspot.com';
  const storage=session.storage(bucket);
  const currentUser={uid:'alice'};
  const deps={storage,db:session.firestore(),currentUser,auth:{currentUser},doc,getDoc,storageRef,uploadBytesResumable,
    getDownloadURL,galleryUploadError:error=>error.message,firebaseMode:'emulator'};
  const api=Function(...Object.keys(deps),'return ({isReady:()=>true,'+source.slice(start,end)+'})')(...Object.values(deps));
  const blob=new Blob([fs.readFileSync('assets/ui/forge/patron-scenes.webp')],{type:'image/webp'});
  const progress=[];
  const one=await api.uploadForgePortrait('a',blob,n=>progress.push(n));
  const two=await api.uploadForgePortrait('a',blob);
  assert.notEqual(one,two);
  assert.equal(progress.at(-1),100);
  const file=storageRef(storage,one).fullPath;
  assert.ok(file.startsWith('users/alice/characters/a/gallery/portrait-'));
  assert.equal((await getBytes(storageRef(storage,file))).byteLength,blob.size);
  const draft=await api.uploadForgePortrait('',blob);
  assert.ok(storageRef(storage,draft).fullPath.startsWith('users/alice/characters/draft-'));
  const {default:identity}=await import('../js/asteria-forge-identity.js');
  assert.equal(identity.issue({metadata:{}},{name:'Mira'},{portrait:draft},draft,'alice',true),'');
  assert.ok(identity.issue({metadata:{}},{name:'Mira'},{portrait:draft},draft,'alice',false));
  assert.ok(identity.issue({metadata:{}},{name:'Mira'},{portrait:draft},draft,'bob',true));
  for(const account of [env.authenticatedContext('bob'),env.unauthenticatedContext()]){
    const target=storageRef(account.storage(bucket),file);
    await assert.rejects(getBytes(target),e=>e.code==='storage/unauthorized' || e.code==='storage/unauthenticated');
    await assert.rejects(uploadBytes(target,blob),e=>e.code==='storage/unauthorized' || e.code==='storage/unauthenticated');
  }
  await assert.rejects(api.uploadForgePortrait('other',blob),/owner/);
  await assert.rejects(api.uploadForgePortrait('../bob',blob),/Invalid character/);
  await assert.rejects(api.uploadForgePortrait('a',new Blob(['gif'],{type:'image/gif'})),/Invalid/);
  assert.equal((await getDoc(doc(session.firestore(),'users/alice/characters/a'))).data().portrait,undefined);
});

import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {executeAction} from '../functions/handler.mjs';
import {initialWallet,offerFor,SOCIAL_CLASSES} from '../src/state/forgeOrigin.mjs';
import {characterCurrencyCopper} from '../src/state/shopTransactionModel.mjs';

let admin,adminDb;
before(()=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^(127\.0\.0\.1|localhost):\d+$/);
  admin=initializeApp({projectId:'demo-asteria'},'forge-origin-test');
  adminDb=getFirestore(admin);
});
after(async()=>{if(admin)await deleteApp(admin);});
const invoke=(uid,action,requestId,...args)=>executeAction(adminDb,uid,{action,requestId,args},()=>FieldValue.serverTimestamp());
import {randomUUID} from 'node:crypto';
import {resolveBuild} from '../functions/forgeAffinity.mjs';
function profile(s){
  const {name,age,gender,pronouns,nickname,appearance,portrait,origin,originTitle}=s;
  return {name,age,gender,pronouns,nickname,appearance,portrait:portrait || '',origin,originTitle};
}
function selections(s){
  return {race:s.character.race.slug,classes:s.classSlugs,skills:s.startingSkills.selected,
    selected:s.magicTypes,links:s.patronMagicTypes,advantage:s.startingMagic.advantage};
}
// Run the real callable for every allowed creation fixture. Never seed a
// permission marker directly, even for the catalogue and racial matrix.
async function confirmSheet(s,plan=chooseMeals(s.character.race.slug)){
  const build=selections(s);
  const submit=payload=>invoke('alice','forgeAffinity',randomUUID(),'personal',s.id,{...payload,build});
  for(const item of resolveBuild(canonical.entries,build).items){
    if(item.fixed!=null)continue;
    const previous=s.affinityRolls[item.kind][item.key];
    const faces=(previous?.dice || [previous?.value??64]).slice(0,item.mode?2:1).map(Number);
    await submit({op:'confirm',kind:item.kind,key:item.key,method:'manual',faces});
  }
  const {rolls,languages,startingLanguages,purchase}=await submit({op:'finish',profile:profile(s),socialClass:s.startingWealth.socialClass,plan,additionalLanguage:s.startingLanguages?.additional,worship:s.backstory?.worship});
  Object.assign(s,{languages,startingLanguages,...purchase});
  s.character.equipment={pack:purchase.startingEquipment.pack,items:purchase.inventory};
  s.character.affinityRolls=s.affinityRolls=rolls;
  s.character.magic.affinities=s.character.magicAffinities=s.magicAffinities=rolls.magic;
  s.character.skillAffinities=s.skillAffinities=rolls.skills;
  // Independent aliases, as in the serialized browser payload.
  Object.assign(s,JSON.parse(JSON.stringify(s)));
}
async function startWallet(tier,source){
  const template=source ?? await dualPatronSheet(talentSystem);
  const id='hero-'+tier;
  const sheet={...template,id,ownerUid:'alice',origin:'custom',originTitle:'Court envoy',
    backstory:{customDescription:'Served at court'},startingWealth:offerFor(tier),coins:initialWallet(tier)};
  sheet.character.origin={slug:sheet.origin,title:sheet.originTitle,data:sheet.backstory};
  const client=user('alice'),api=forgeSaveApi(client);
  const ref=doc(client,'users/alice/characters/'+id);
  const options={throwOnError:true,initialForge:true};
  await confirmSheet(sheet);
  const save=()=>api.saveCharacter(id,structuredClone(sheet),options);
  return {id,sheet,ref,save,client};
}

test('actual atomic save checks all six tiers and refuses forged balances, repeat credits and deleted ID replay',async()=>{
  for(const [i,{id:tier}] of SOCIAL_CLASSES.entries()){
    const {sheet,id,save,ref,client}=await startWallet(tier);
    const marker=doc(ref,'forgeGrants','starting');
    const tamper=writeBatch(client);
    tamper.set(ref,{...sheet,coins:{gold:999}});
    tamper.set(marker,sheet.startingWealth);
    tamper.set(doc(ref,'forgeGrants','skills'),sheet.startingSkills);
    tamper.set(doc(ref,'forgeGrants','magic'),sheet.startingMagic);
    tamper.set(doc(ref,'forgeGrants','magicAffinities'),sheet.magicAffinities);
    await assert.rejects(tamper.commit(),e=>e.code==='permission-denied');
    assert.deepEqual(await Promise.all([save(),save()]),[true,true]);
    const saved=(await getDoc(ref)).data();
    assert.equal(characterCurrencyCopper(saved),[20,100,1000,3000,0,0][i]);
    assert.equal(saved.startingWealth.status,i>=4?'pending-campaign':'not-required');
    for(const patch of [{startingWealth:{granted:true,status:'approved'}},{coins:{gold:1}},{coinPouch:{gold:1}},{origin:'noble'}])
      await assert.rejects(setDoc(ref,patch,{merge:true}),e=>e.code==='permission-denied');
    await assert.rejects(deleteDoc(marker),e=>e.code==='permission-denied');
    await assert.rejects(setDoc(doc(user('bob'),ref.path),{name:'Stolen'},{merge:true}),e=>e.code==='permission-denied');
    await adminDb.doc(ref.path).update({coins:{copper:7},coreRevision:4});
    await save();
    assert.deepEqual((await getDoc(ref)).data().coins,{copper:7},id);
    await deleteDoc(ref);
    await assert.rejects(save(),e=>e.code==='permission-denied');
  }
});
async function linkWallet(h,campaignId='coast',characterId='linked',v2=true){
  const {id,ref}=h;
  const source=adminDb.doc(ref.path);
  const campaign=adminDb.doc('campaigns/'+campaignId);
  await campaign.set({id:campaignId,name:'The Coast',membershipSchemaVersion:v2?2:1,ownerUid:'gm',
    roles:{alice:'player',bob:'player'},playerCharacterLinks:{[characterId]:'alice'},
    players:{alice:{displayName:'Alice',characterIds:[characterId]}}});
  if(v2)for(const uid of ['alice','bob'])
    await campaign.collection('members').doc(uid).set({uid,campaignId,role:'player',status:'active'});
  await source.update({sharedCampaignId:campaignId,linkedCampaignIds:[campaignId],campaignCharacterIds:{[campaignId]:characterId}});
  const shared=campaign.collection('characters').doc(characterId);
  await shared.set({...((await source.get()).data()),id:characterId,sourceCharacterId:id,status:'linked'});
  const request=(token,uid='alice')=>invoke(uid,'requestStartingWealth',token,campaignId,characterId);
  const review=(token,requestId,decision='approved',uid='gm')=>invoke(uid,'reviewStartingWealth',token,campaignId,characterId,requestId,decision);
  return {source,campaign,shared,request,review};
}

test('only an active linked owner submits, only a different authorized GM decides, concurrent approvals issue once',async()=>{
  const h=await startWallet('upper');
  await h.save();
  const {source,campaign,shared,request,review}=await linkWallet(h);
  await assert.rejects(request('other','bob'),/another account/);
  await assert.rejects(review('premature','ask'),/changed/);
  const pending=await request('ask');
  assert.equal(pending.status,'pending-gm');
  assert.equal((await request('again')).requestId,'ask');
  const record=(await shared.get()).data();
  assert.equal(record.startingWealth.description,'Served at court');
  assert.equal(record.startingWealth.ownerName,'Alice');
  assert.equal(characterCurrencyCopper(record),0);
  await campaign.collection('liveSession').doc('current').set({id:'live',status:'active',expiresAt:new Date(Date.now()+3600000)});
  const adjustment=await invoke('alice','updateCampaignCharacterCurrency','inflate','coast','linked','gold',20);
  assert.equal(adjustment.ok,false);
  assert.match(adjustment.error,/GM currency grant/);
  assert.equal(characterCurrencyCopper((await source.get()).data()),0);
  await assert.rejects(review('player','ask','approved','bob'),/Only the GM/);
  await assert.rejects(review('outsider','ask','approved','stranger'),/membership/);
  await campaign.collection('members').doc('alice').update({role:'co-gm'});
  await assert.rejects(review('self','ask','approved','alice'),/own starting wealth/);
  await campaign.collection('members').doc('alice').update({status:'inactive'});
  await assert.rejects(review('inactive','ask'),/member/);
  await campaign.collection('members').doc('alice').update({role:'player',status:'active'});
  await assert.rejects(setDoc(doc(user('alice'),shared.path),{coins:{gold:20}},{merge:true}),e=>e.code==='permission-denied');
  for(const row of [source,shared])await row.update({coins:{gold:2,silver:4},actionLog:[{id:'prior'}]});
  const results=await Promise.allSettled([review('yes1','ask'),review('yes2','ask')]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(results));
  assert.equal((await review(results[0].status==='fulfilled'?'yes1':'yes2','ask')).status,'approved');
  await assert.rejects(request('tryagain'),/No pending/);
  await h.save();
  for(const row of [source,shared]){
    const saved=(await row.get()).data();
    assert.deepEqual(saved.coins,{gold:22,silver:4});
    assert.equal(saved.startingWealth.status,'approved');
    assert.equal(saved.actionLog[1].id,'prior');
    assert.deepEqual(saved.inventory,h.sheet.inventory);
  }
  const events=await campaign.collection('events').get();
  assert.equal(events.size,1);
  assert.equal(events.docs[0].data().payload.amount,20);
  const second=await linkWallet(h,'new','newId');
  await assert.rejects(second.request('rejoin'),/No pending/);
  assert.equal((await second.shared.get()).data().coins.gold,22);
});

test('detached and superseded requests fail, decline is final and keeps gameplay and wallets intact',async()=>{
  const h=await startWallet('wealthy');
  await h.save();
  const old=await linkWallet(h,'old','first',false);
  await old.request('firstRequest');
  await old.shared.update({status:'unlinked'});
  await assert.rejects(old.review('old1','firstRequest'),/active campaign/);
  const next=await linkWallet(h);
  await next.request('secondRequest');
  await old.shared.update({status:'linked'});
  await assert.rejects(old.review('old2','firstRequest'),/no longer matches/);
  await assert.rejects(next.review('wrong','firstRequest'),/changed/);
  assert.equal((await next.review('no','secondRequest','declined')).status,'declined');
  await assert.rejects(next.review('later','secondRequest'),/No pending/);
  for(const row of [next.source,next.shared]){
    const saved=(await row.get()).data();
    assert.equal(saved.startingWealth.status,'declined');
    assert.equal(characterCurrencyCopper(saved),0);
    assert.deepEqual(saved.classPatrons,h.sheet.classPatrons);
  }
  assert.equal((await next.shared.get()).data().status,'linked');
});

test('a legacy campaign import must preserve both the locked offer and empty wallet',async()=>{
  const h=await startWallet('wealthy');
  await h.save();
  await adminDb.doc('campaigns/v1').set({id:'v1',ownerUid:'gm',roles:{alice:'player'},playerUids:['alice']});
  const dest=doc(h.client,'campaigns/v1/characters/'+h.id);
  const projected={...(await getDoc(h.ref)).data(),sharedCampaignId:'v1',sourceCharacterId:h.id,status:'linked'};
  const withoutOffer={...projected};
  delete withoutOffer.startingWealth;
  for(const invalid of [withoutOffer,{...projected,coins:{gold:1}}]){
    await assert.rejects(setDoc(dest,invalid),e=>e.code==='permission-denied');
  }
  await setDoc(dest,projected);
  assert.equal((await getDoc(dest)).data().startingWealth.status,'pending-campaign');
});

test('a direct Forge batch cannot omit a roll, forge racial math or inflate starting resources',async()=>{
  const {sheet,client,ref,save}=await startWallet('skilled');
  for(const corrupt of [
    s=>delete s.characteristicRolls.strength,
    s=>{s.characteristicRolls.strength.value=25;s.characteristics.strength=s.character.characteristics.strength=26;},
    s=>{s.characteristicRolls.strength.value=10.5;s.characteristics.strength=s.character.characteristics.strength=11.5;},
    s=>{s.characteristicRolls.dexterity.formula='4d20';},
    s=>{s.characteristics.strength=s.character.characteristics.strength=10;},
    s=>{s.character.race.slug='unknown';},
    s=>{s.characteristicRules.tierCaps.strength.maxScore=s.character.characteristic_rules.tierCaps.strength.maxScore=100;},
    s=>{s.mp=[999,999];},
    s=>{s.resourceMods.sp=500;}
  ]){
    const changed=structuredClone(sheet);
    corrupt(changed);
    const batch=writeBatch(client);
    batch.set(ref,changed);
    batch.set(doc(ref,'forgeGrants','starting'),changed.startingWealth);
    if(changed.startingSkills)batch.set(doc(ref,'forgeGrants','skills'),changed.startingSkills);
    batch.set(doc(ref,'forgeGrants','magic'),changed.startingMagic);
    batch.set(doc(ref,'forgeGrants','magicAffinities'),changed.magicAffinities);
    await assert.rejects(batch.commit(),e=>e.code==='permission-denied');
  }
  assert.equal((await getDoc(ref)).exists(),false);
  assert.equal(await save(),true);
  const before=(await getDoc(ref)).data();
  assert.deepEqual(before.characteristicRolls,sheet.characteristicRolls);
  await assert.rejects(setDoc(ref,{characteristicRolls:{strength:{value:14}}},{merge:true}),e=>e.code==='permission-denied');
  assert.deepEqual((await getDoc(ref)).data().characteristicRolls,before.characteristicRolls);
});

import canonical from '../data/compendium.js';
import {raceRules,keys,poolFor,finalValue} from '../src/state/forgeCharacteristics.mjs';
import {diceResult} from '../src/state/diceRollModel.mjs';

import library from '../js/asteria-magic-data.js';
function setMagicForRace(s,race){
  const {innate,fixed}=library.raceProfile(race);
  const types=library.all.map(e=>e.name).filter(n=>!innate.includes(n) && fixed[n]==null).slice(0,3);
  const links={cleric:types[0],paladin:types[1]};
  s.startingMagic={selected:types,racial:innate,links,advantage:'',fixed};
  const sub=s.character.magic;
  s.magicTypes=sub.types=types;
  s.racialMagicTypes=sub.racialTypes=innate;
  s.patronMagicTypes=sub.patronLinkedTypes=links;
  s.patronMagicType=sub.patronLinkedType=links.cleric;
  const rolls=Object.fromEntries([...types,...innate].map(name=>{
    const elementId=library.slugFor(name);
    return [elementId+'-magic',{value:fixed[name]??42,locked:true,elementId,fixed:fixed[name]!=null}];
  }));
  s.magicAffinities=s.affinityRolls.magic=s.character.magicAffinities=s.character.affinityRolls.magic=sub.affinities=rolls;
}

test('all compiled racial profiles accept a dual religious sheet, including nine digital results',async()=>{
  const seen=new Set();
  const {client,sheet}=await startWallet('upper');
  const api=forgeSaveApi(client);
  for(const race of canonical.entries.filter(e=>e.domain==='race' && !e.gmOnly && e.metadata.playable!==false)){
    const rules=raceRules(race);
    const key=JSON.stringify([rules.modifiers,rules.tierCaps,rules.statRolls]);
    if(seen.has(key))continue;
    seen.add(key);
    const s=structuredClone(sheet);
    s.id='stats-'+race.slug;
    s.race=race.title;
    s.character.race={slug:race.slug,title:race.title};
    // The previous race's portrait is no longer an eligible selection.
    s.character.image=s.image=s.character.portrait=s.portrait=race.imagePath || '';
    setMagicForRace(s,race);
    s.characteristicRules=s.character.characteristic_rules=rules;
    for(const k of keys){
      const formula=rules.statRolls[k],pool=poolFor(formula);
      const id='fixture-roll-'+k;
      const roll=pool && diceResult({pool:[pool],modifier:0,label:k},sides=>sides,100,id);
      const value=roll?.total ?? 10;
      s.characteristicRolls[k]=roll ? {source:'server-digital',value,formula,requestId:id,roll} :
        {source:'manual',formula,value};
      s.characteristics[k]=s.character.characteristics[k]=finalValue(value,rules,k);
    }
    for(const [id,k] of [['hp','constitution'],['sp','endurance'],['mp','wisdom']])s[id]=Array(2).fill(10+10*s.characteristics[k]);
    await confirmSheet(s);
    assert.equal(await api.saveCharacter(s.id,s,{throwOnError:true,initialForge:true}),true,race.slug);
    assert.deepEqual((await getDoc(doc(client,'users/alice/characters/'+s.id))).data().characteristics,s.characteristics);
  }
  assert.ok(seen.size>=13);
});

test('the creation transaction accepts only six canonical picks, exact racial grants and Novice gameplay data',async()=>{
  const {sheet,ref,client,save}=await startWallet('working');
  const marker=doc(ref,'forgeGrants','skills');
  for(const receipt of [null,{selected:[],racial:[]}]){
    const batch=writeBatch(client);
    batch.set(ref,sheet);
    batch.set(doc(ref,'forgeGrants','starting'),sheet.startingWealth);
    batch.set(doc(ref,'forgeGrants','magic'),sheet.startingMagic);
    batch.set(doc(ref,'forgeGrants','magicAffinities'),sheet.magicAffinities);
    if(receipt)batch.set(marker,receipt);
    await assert.rejects(batch.commit(),e=>e.code==='permission-denied');
    assert.equal((await getDoc(ref)).exists(),false);
  }
  const attempt=async corrupt=>{
    const changed=structuredClone(sheet);
    corrupt(changed);
    const batch=writeBatch(client);
    batch.set(ref,changed);
    batch.set(doc(ref,'forgeGrants','starting'),changed.startingWealth);
    if(changed.startingSkills)batch.set(doc(ref,'forgeGrants','skills'),changed.startingSkills);
    batch.set(doc(ref,'forgeGrants','magic'),changed.startingMagic);
    batch.set(doc(ref,'forgeGrants','magicAffinities'),changed.magicAffinities);
    await assert.rejects(batch.commit(),e=>e.code==='permission-denied');
    assert.equal((await getDoc(ref)).exists(),false);
  };
  for(const corrupt of [
    s=>delete s.startingSkills,
    s=>s.startingSkills.selected.pop(),
    s=>s.startingSkills.selected.push('extra'),
    s=>s.startingSkills.selected[1]=s.startingSkills.selected[0],
    s=>s.startingSkills.selected[0]='skill:unknown',
    s=>s.startingSkills.selected.reverse(),
    s=>s.startingSkills.racial.push(s.startingSkills.selected[0]),
    s=>s.skills.Swimming=1,
    s=>s.skills.Archery=8,
    s=>s.character.skills[0]='Other',
    s=>s.selectedSkills=['Other'],
    s=>s.skillProgress.archery.successes=2,
    s=>s.skillProgress.stealth.rankName='Master',
    s=>s.skillProgress.archery.techniquesByRank.Initiate={name:'Unauthorised'},
    s=>s.professions=['Artisan'],
    s=>s.affinityRolls.skills.stealth={value:100,locked:true}
  ])await attempt(corrupt);
  assert.equal(await save(),true);
  const current=(await getDoc(ref)).data();
  assert.deepEqual(current.startingSkills,sheet.startingSkills);
  assert.deepEqual((await db.doc(marker.path).get()).data(),sheet.startingSkills);
  await assert.rejects(deleteDoc(marker),e=>e.code==='permission-denied');
  await assert.rejects(setDoc(marker,{selected:[]}),e=>e.code==='permission-denied');
  for(const patch of [{skills:{Swimming:1}},{skillProgress:{stealth:{rankName:'Grandmaster'}}},
    {startingSkills:{selected:[]}},{character:{skills:['Stealth']}}])
    await assert.rejects(setDoc(ref,patch,{merge:true}),e=>e.code==='permission-denied');
  assert.deepEqual((await getDoc(ref)).data(),current);
});

test('every public skill including punctuation round-trips through the compiled Forge rules',async()=>{
  const {catalogue,initialSkills,selection}=await import('../src/state/forgeSkills.mjs');
  const index=catalogue(canonical.entries);
  const {sheet,client}=await startWallet('common');
  const race=canonical.entries.find(e=>e.domain==='race'&&e.slug===sheet.character.race.slug);
  const api=forgeSaveApi(client);
  for(let start=0;start<index.rows.length;start+=6){
    const picked=Array.from({length:6},(_,i)=>index.rows[(start+i)%index.rows.length].id);
    const data=initialSkills(selection({skills:picked},race,index));
    const next={...sheet,id:'catalogue-'+start,...data,character:{...sheet.character,skills:Object.keys(data.skills)}};
    await confirmSheet(next);
    assert.equal(await api.saveCharacter(next.id,next,{throwOnError:true,initialForge:true}),true);
    const saved=(await getDoc(doc(client,'users/alice/characters/'+next.id))).data();
    assert.deepEqual(saved.startingSkills.selected,picked);
  }
});

test('atomic magic receipt rejects forged access, broken patron links and altered history',async()=>{
  const {sheet,client,ref,save}=await startWallet('skilled');
  const marker=doc(ref,'forgeGrants','magic');
  for(const tamper of [
    s=>delete s.startingMagic,
    s=>s.startingMagic.selected.push('Chaos Magic'),
    s=>s.startingMagic.selected[1]=s.startingMagic.selected[0],
    s=>s.startingMagic.selected[2]='Unknown Magic',
    s=>s.startingMagic.racial.push('Spirit Magic'),
    s=>s.startingMagic.links.paladin='Dark Magic',
    s=>delete s.startingMagic.links.cleric,
    s=>s.startingMagic.advantage='Fire Magic',
    s=>s.gmGrantedMagicTypes.push('Fate Magic'),
    s=>s.character.magic.spells=['Fireball'],
    s=>s.magicAffinities['fire-magic'].value=150,
    s=>s.character.magic.types=[],
    s=>s.magicRules.slots=4,
    s=>s.startingMagic.fixed={'Water Magic':100}
  ]){
    const s=structuredClone(sheet);
    tamper(s);
    const batch=writeBatch(client);
    batch.set(ref,s);
    batch.set(doc(ref,'forgeGrants','starting'),s.startingWealth);
    batch.set(doc(ref,'forgeGrants','skills'),s.startingSkills);
    if(s.startingMagic)batch.set(marker,s.startingMagic);
    batch.set(doc(ref,'forgeGrants','magicAffinities'),s.magicAffinities);
    await assert.rejects(batch.commit(),e=>e.code==='permission-denied');
    assert.equal((await getDoc(ref)).exists(),false);
  }
  assert.equal(await save(),true);
  assert.deepEqual((await db.doc(marker.path).get()).data(),sheet.startingMagic);
  await assert.rejects(deleteDoc(marker),e=>e.code==='permission-denied');
  for(const patch of [{magicTypes:['Fate Magic']},{character:{magic:{types:[]}}},{gmGrantedMagicTypes:['Time Magic']},
    {magicAffinities:{'fire-magic':{value:99}}},{startingMagic:{links:{cleric:'Earth Magic'}}}])
    await assert.rejects(setDoc(ref,patch,{merge:true}),e=>e.code==='permission-denied');
});

test('maximum Druid and Mancer allocation saves six class elements plus a separate racial affinity',async()=>{
  const {api,click,writes,messages}=startClasses(talentSystem);
  click({phase3Class:'druid'});
  click({phase3ClassMode:'multi'});
  click({phase3Class:'mancer'});
  const d=api.draft();
  d.details.name='Vela';
  fillCharacteristics(d);
  Object.assign(d,{socialClass:'skilled',originSlug:'scholar',
    skills:['Stealth','Survival','Athletics','Archery','Shield Use','Alchemy']});
  api.navigateForge('Magic');
  for(const name of ['Light','Fire','Life','Air','Abyssal'])api.toggleMagicType(name+' Magic');
  api.handleInput({target:{dataset:{phase3MancerAdvantage:''},value:'Fire Magic',closest:()=>null}});
  const items=api.selectedAffinityItems(api.draft()).filter(i=>i.kind==='magic');
  assert.equal(items.length,7);
  for(const {key,mode} of items){
    for(const [i,v] of (mode?[32,67]:[42]).entries()){
      api.handleInput({target:{dataset:{phase3AffinityKind:'magic',phase3AffinityKey:key,phase3AffinityValue:String(i)},
        value:String(v),closest:()=>null}});
    }
    api.lockAffinityRoll('magic',key);
  }
  await fillSkills(api,d);
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,1,messages.join(' '));
  const {sheet,ref,save}=await startWallet('skilled',JSON.parse(JSON.stringify(writes[0][1])));
  assert.equal(sheet.magicAffinities['water-magic'].value,42);
  assert.equal(sheet.magicAffinities['fire-magic'].value,67);
  assert.equal(sheet.magicAffinities['earth-magic'].value,32);
  const missing=sheet.startingMagic.selected.indexOf('Earth Magic');
  assert.ok(missing>=0);
  const swap=(from,to)=>{
    for(const types of [sheet.startingMagic.selected,sheet.magicTypes,sheet.character.magic.types,
      sheet.mancerAffinity.disadvantage,sheet.character.magic.mancerAffinity.disadvantage]){
      types[types.indexOf(from+' Magic')]=to+' Magic';
    }
    for(const rolls of [sheet.magicAffinities,sheet.affinityRolls.magic,sheet.character.magicAffinities,
      sheet.character.affinityRolls.magic,sheet.character.magic.affinities]){
      const old=from.toLowerCase()+'-magic',key=to.toLowerCase()+'-magic';
      rolls[key]={...rolls[old],key,elementId:to.toLowerCase(),title:to+' Magic'};
      delete rolls[old];
    }
  };
  swap('Earth','Spirit');
  await assert.rejects(save(),e=>e.code==='permission-denied');
  swap('Spirit','Earth');
  assert.equal(await save(),true);
  const receipt=doc(ref,'forgeGrants','magicAffinities');
  await assert.rejects(getDoc(receipt),e=>e.code==='permission-denied');
  assert.deepEqual((await db.doc(receipt.path).get()).data(),sheet.magicAffinities);
});

test('Stage 8 reserves digital draws across concurrent submissions and validates every alias at creation',async()=>{
  const h=await startWallet('common');
  const build=selections(h.sheet);
  const action=args=>invoke('alice','forgeAffinity',randomUUID(),'personal','reserved',{build,...args});
  const spec={kind:'skills',key:'archery',method:'digital'};
  const [a,b]=await Promise.all([action({...spec,op:'draw'}),action({...spec,op:'draw'})]);
  const roll=a.bank.skills.archery;
  assert.deepEqual(roll,b.bank.skills.archery);
  assert.equal(roll.dice.length,1);
  assert.equal(roll.locked,false);
  assert.equal(roll.originalD100,roll.roll.results[0].faces[0]);
  await assert.rejects(action({...spec,op:'confirm',method:'manual',faces:[100]}),/digital/);
  await assert.rejects(action({...spec,op:'confirm',rollId:'wrong'}),/digital/);
  await action({...spec,op:'confirm',rollId:roll.rollId});
  const repeat=await action({...spec,op:'draw'});
  assert.equal(repeat.bank.skills.archery.rollId,roll.rollId);
  assert.equal(repeat.bank.skills.archery.locked,true);
  await assert.rejects(action({op:'finish'}),/Confirm/);
  for(const value of [0,101,3.4,'12',null])await assert.rejects(action({op:'confirm',kind:'skills',key:'stealth',method:'manual',faces:[value]}));
  const privateRef=doc(h.client,'forgeAffinityDrafts/alice/characters/'+h.id);
  await assert.rejects(getDoc(privateRef),e=>e.code==='permission-denied');
  await assert.rejects(setDoc(privateRef,{seal:{}}),e=>e.code==='permission-denied');
  const forged=structuredClone(h.sheet);
  for(const bucket of [forged.affinityRolls.skills,forged.character.affinityRolls.skills,forged.skillAffinities,forged.character.skillAffinities]){
    Object.assign(bucket.archery,{value:100,dice:[100],rank:'Grandmaster',rankModifier:5,affinityRange:'99-100'});
  }
  await assert.rejects(forgeSaveApi(h.client).saveCharacter(h.id,forged,{throwOnError:true,initialForge:true}),e=>e.code==='permission-denied');
  assert.equal(await h.save(),true);
  await assert.rejects(setDoc(h.ref,{skillAffinities:{archery:{value:100}}},{merge:true}),e=>e.code==='permission-denied');
});

test('GM approval binds one skill to its owner and campaign and updates all records without training',async()=>{
  const h=await startWallet('common');
  await h.save();
  const {source,shared}=await linkWallet(h);
  const before=(await source.get()).data();
  const act=(uid,op,extra={},cid='coast')=>invoke(uid,'forgeAffinity',randomUUID(),cid,h.id,{kind:'skills',key:'archery',op,...extra});
  await assert.rejects(act('alice','request',{},'personal'));
  await assert.rejects(act('alice','request',{kind:'magic',key:'fire-magic'}));
  const ask=async()=> (await act('alice','request',{reason:'Physical die fell off the table'})).requests.archery.id;
  const decide=(uid,token,decision)=>act(uid,'review',{token,ownerUid:'alice',decision});
  let token=await ask();
  const req='campaigns/coast/affinityRequests/'+token;
  assert.equal((await getDoc(doc(user('gm'),req))).data().previous.rank,before.skillAffinities.archery.rank);
  await assert.rejects(getDoc(doc(user('bob'),req)),e=>e.code==='permission-denied');
  await assert.rejects(setDoc(doc(user('gm'),req),{status:'approved'},{merge:true}),e=>e.code==='permission-denied');
  for(const uid of ['alice','bob'])await assert.rejects(decide(uid,token,'approved'));
  await decide('gm',token,'declined');
  await assert.rejects(act('alice','confirm',{approval:token,method:'manual',faces:[90]}));
  token=await ask();
  await decide('gm',token,'approved');
  await assert.rejects(decide('gm',token,'approved'));
  const payload={approval:token,method:'manual',faces:[99]};
  await assert.rejects(act('alice','confirm',{...payload,key:'stealth'}));
  await assert.rejects(act('alice','confirm',payload,'other'));
  const attempts=await Promise.allSettled([act('alice','confirm',payload),act('alice','confirm',payload)]);
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
  for(const ref of [source,shared]){
    const row=(await ref.get()).data();
    const record=row.skillAffinityResults.archery;
    assert.equal(record.rank,'Grandmaster');
    assert.equal(record.history[0].value,before.skillAffinities.archery.value);
    assert.equal(record.history[0].approvedBy,'gm');
    for(const bucket of [row.affinityRolls.skills,row.character.affinityRolls.skills,row.skillAffinities,row.character.skillAffinities])assert.deepEqual(bucket.archery,record);
    assert.deepEqual(row.skillProgress,before.skillProgress);
    assert.deepEqual(row.magicAffinities,before.magicAffinities);
    assert.deepEqual(row.coins,before.coins);
  }
  assert.equal((await adminDb.doc('campaigns/coast/events/affinity-'+token).get()).data().targetOwnerUid,'alice');
  await assert.rejects(act('alice','confirm',payload));
});

test('draft approvals preserve the original lock until the authorised digital replacement is confirmed',async()=>{
  const h=await startWallet('common');
  await adminDb.doc('campaigns/north').set({ownerUid:'gm',roles:{alice:'player'}});
  const build=selections(h.sheet);
  const act=(uid,op,extra={})=>invoke(uid,'forgeAffinity',randomUUID(),'north',h.id,
    {op,build,kind:'skills',key:'archery',...extra});
  const pending=await act('alice','request',{name:'Vela'});
  const approval=pending.requests.archery.id;
  const original=h.sheet.skillAffinities.archery;
  assert.deepEqual((await act('alice','finish')).rolls.skills.archery,original);
  await act('gm','review',{token:approval,decision:'approved',ownerUid:'alice'});
  const spec={approval,method:'digital'};
  const reserved=(await act('alice','draw',spec)).requests.archery.replacement;
  assert.deepEqual((await act('alice','draw',spec)).requests.archery.replacement,reserved);
  assert.deepEqual((await act('alice','finish')).rolls.skills.archery,original);
  await act('alice','confirm',{...spec,rollId:reserved.rollId});
  await assert.rejects(h.save(),e=>e.code==='permission-denied');
  const current=(await act('alice','finish')).rolls.skills.archery;
  assert.equal(current.history[0].rollId,original.rollId);
  assert.equal(current.value,reserved.originalD100);
  await assert.rejects(act('alice','draw',spec));
  await confirmSheet(h.sheet);
  assert.equal(await h.save(),true);
});

test('Air Pixie fixed Air and opposing Earth resolve to 100 and 0 without rolling or consuming extra slots',async()=>{
  const build={race:'air-pixie',classes:['fighter'],selected:['Earth Magic'],
    skills:['Archery','Survival','Stealth','Athletics','Shield Use','Alchemy']};
  const execute=input=>invoke('alice','forgeAffinity',randomUUID(),'personal','fixed',{build,...input});
  for(const i of resolveBuild(canonical.entries,build).items){
    if(i.kind==='skills')await execute({op:'confirm',kind:i.kind,key:i.key,method:'manual',faces:[45]});
    else {
      await assert.rejects(execute({op:'draw',kind:i.kind,key:i.key,method:'digital'}),/cannot be rolled/);
      await assert.rejects(execute({op:'confirm',kind:i.kind,key:i.key,method:'manual',faces:[67]}),/cannot be rolled/);
    }
  }
  const {magic}= (await execute({op:'finish'})).rolls;
  assert.deepEqual(Object.keys(magic).sort(),['air-magic','earth-magic']);
  assert.equal(magic['air-magic'].value,100);
  assert.equal(magic['earth-magic'].value,0);
  for(const r of Object.values(magic)){
    assert.ok(r.locked && r.fixed);
    assert.deepEqual(r.dice,[]);
    assert.equal(r.rollId,undefined);
  }
});

test('Stage 9 verifies canonical grants at creation and forbids extra or duplicate languages on player writes',async()=>{
  const h=await startWallet('common');
  const build=selections(h.sheet);
  const finish=extra=>invoke('alice','forgeAffinity',randomUUID(),'personal',h.id,{op:'finish',build,...extra});
  for(const additionalLanguage of ['common','missing',['ursan','sprite']])
    await assert.rejects(finish({additionalLanguage}),/language/);
  await assert.rejects(finish({worship:{relationship:'divinePatron'}}),/deity/);
  await assert.rejects(finish({worship:{relationship:'devotee',deityId:'absent',pantheon:'absent'}}),/deity/);
  h.sheet.startingLanguages.additional='sprite';
  await confirmSheet(h.sheet);
  assert.deepEqual(h.sheet.languages,['common','aquatic','sprite']);
  const api=forgeSaveApi(h.client);
  const attacks=[{languages:['common','aquatic','sprite','ursan']},{languages:['common','common']},
    {startingLanguages:{racial:['ursan'],additional:'sprite'}},{gmGrantedLanguages:['ursan']},
    {knownLanguages:['ursan']},{character:{...h.sheet.character,languages:['ursan']}}];
  for(const patch of attacks){
    await assert.rejects(api.saveCharacter(h.id,{...h.sheet,...patch},{throwOnError:true,initialForge:true}),e=>e.code==='permission-denied');
  }
  assert.equal(await h.save(),true);
  for(const patch of attacks)await assert.rejects(setDoc(h.ref,patch,{merge:true}),e=>e.code==='permission-denied');
  const faith={relationship:'worshipper',deityId:'religion:content-theology-ignaros-index',deityName:'Ignaros',pantheon:'Pantheon of Elements'};
  await setDoc(h.ref,{backstory:{worship:faith}},{merge:true});
  await assert.rejects(setDoc(h.ref,{backstory:{worship:{relationship:'divinePatron'}}},{merge:true}),e=>e.code==='permission-denied');
  const {shared}=await linkWallet(h);
  await assert.rejects(setDoc(doc(h.client,shared.path),{gmGrantedLanguages:['ursan']},{merge:true}),e=>e.code==='permission-denied');
  await setDoc(doc(user('gm'),shared.path),{gmGrantedLanguages:['ursan']},{merge:true});
  assert.deepEqual((await shared.get()).data().gmGrantedLanguages,['ursan']);
  const ref=db.doc('users/alice/characters/a');
  await ref.set({ownerUid:'alice',languages:['ursan','aquatic','common','sprite'],languageTraining:{dragmirian:4}});
  const legacy=doc(h.client,'users/alice/characters/a');
  await assert.rejects(setDoc(legacy,{languages:['ursan']},{merge:true}),e=>e.code==='permission-denied');
  await setDoc(legacy,{backstory:{ideals:'Protect the coast'}},{merge:true});
  assert.equal((await getDoc(legacy)).data().languages.length,4);
  assert.equal((await getDoc(legacy)).data().languageTraining.dragmirian,4);
});

test('Stage 10 binds actual purchases and inventory to the same one-time wallet, including a lost acknowledgement',async()=>{
  const h=await startWallet('common'), s=h.sheet;
  const id=slug=>canonical.entries.find(row=>row.domain==='item' && row.slug===slug).id;
  const plan={...chooseMeals(s.character.race.slug),free:['standard-bedroll','flint-and-steel','hemp-rope-15m'].map(id),
    cart:[{id:id('waterskin'),qty:2},{id:id('medium-food-ration'),qty:2}]};
  const finish=(socialClass,order)=>invoke('alice','forgeAffinity',randomUUID(),'personal',h.id,
    {op:'finish',build:selections(s),profile:profile(s),socialClass,plan:order});
  for(const order of [{...plan,spent:0},{...plan,free:[...plan.free,id('small-cooking-pot')]},
    {...plan,pack:'explorer-pack'},{...plan,cart:[{id:id('waterskin'),qty:1,price:0}]},
    {...plan,cart:[{id:id('alpha-rat-beast-core'),qty:1}]},{...plan,cart:[{id:id('waterskin'),qty:-1}]}])
    await assert.rejects(finish('common',order));
  await assert.rejects(finish('upper',plan),/locked/);
  await confirmSheet(s,plan);
  const api=forgeSaveApi(h.client);
  assert.deepEqual(s.coins,{silver:9,copper:38});
  assert.equal(s.startingEquipment.spent,62);
  const patches=[{inventory:[]},{inventory:[...s.inventory,s.inventory[0]]},{equipment:{Back:s.inventory[0]}},
    {character:{...s.character,equipment:{items:[],pack:null}}},{bags:[{items:s.inventory}]},{coins:{silver:10}},
    {startingEquipment:{...s.startingEquipment,spent:0}},{startingWealth:offerFor('upper')}];
  for(const patch of patches){
    await assert.rejects(api.saveCharacter(h.id,structuredClone({...s,...patch}),{throwOnError:true,initialForge:true}),
      e=>e.code==='permission-denied');
  }
  assert.equal((await getDoc(h.ref)).exists(),false);
  // A new, valid, lower-cost quote also invalidates the older cart.
  await finish('working',chooseMeals(s.character.race.slug));
  await assert.rejects(h.save(),e=>e.code==='permission-denied');
  await confirmSheet(s,plan);
  assert.deepEqual(await Promise.all([h.save(),h.save()]),[true,true]);
  const first=(await getDoc(h.ref)).data();
  assert.equal(first.inventory.find(i=>i.catalogId==='waterskin').qty,3);
  assert.equal(first.inventory.find(i=>i.catalogId==='medium-food-ration').qty,5);
  assert.equal(first.inventory.length,5);
  for(const patch of patches.slice(0,7))await assert.rejects(setDoc(h.ref,patch,{merge:true}),e=>e.code==='permission-denied');
  await adminDb.doc(h.ref.path).update({coins:{copper:7},inventory:[{id:'earned',qty:2}],coreRevision:9});
  const recovered=await finish('common',plan);
  assert.deepEqual(recovered.purchase.startingEquipment,s.startingEquipment);
  assert.equal(await h.save(),true);
  const after=(await getDoc(h.ref)).data();
  assert.deepEqual(after.inventory,[{id:'earned',qty:2}]);
  assert.deepEqual(after.coins,{copper:7});
});

test('Stage 11 saves across two owner sessions, rejects stale copies and atomically retires just the forged draft',async()=>{
  const {sheet,client,ref,id}=await startWallet('wealthy');
  const a=forgeSaveApi(client), b=forgeSaveApi(user('alice')), foreign=forgeSaveApi(user('bob'),'bob');
  const draft={ownerUid:'alice',originCreationId:id,editCharacterId:'',origin:{backstory:'An unfinished tale\nwith a second line'},affinityRolls:sheet.affinityRolls};
  assert.equal(await a.saveForgeDraft('new',draft,0),1);
  const loaded=await b.loadForgeDraft('new');
  assert.deepEqual(JSON.parse(loaded.payload),draft);
  assert.equal(await foreign.loadForgeDraft('new'),null);
  const path='users/alice/forgeDrafts/new';
  for(const db of [user('bob'),env.unauthenticatedContext().firestore()]){
    await assert.rejects(getDoc(doc(db,path)),e=>e.code==='permission-denied');
    await assert.rejects(deleteDoc(doc(db,path)),e=>e.code==='permission-denied');
    await assert.rejects(setDoc(doc(db,path),{...loaded,revision:2,updatedAt:serverTimestamp()}),e=>e.code==='permission-denied');
  }
  await assert.rejects(setDoc(doc(client,path),{...loaded,revision:9,updatedAt:serverTimestamp()}),e=>e.code==='permission-denied');
  await assert.rejects(setDoc(doc(client,path),{...loaded,revision:2,payload:{level:22},updatedAt:serverTimestamp()}),e=>e.code==='permission-denied');
  assert.equal(await b.saveForgeDraft('new',draft,1),2);
  await assert.rejects(a.saveForgeDraft('new',draft,1),/changed/);
  const save=(api,revision,patch={})=>api.saveCharacter(id,structuredClone({...sheet,...patch}),
    {initialForge:true,throwOnError:true,draftSlot:'new',draftRevision:revision});
  await assert.rejects(save(a,1),/draft changed/);
  await assert.rejects(save(b,2,{level:99}),e=>e.code==='permission-denied');
  assert.equal((await a.loadForgeDraft('new')).revision,2);
  assert.equal((await getDoc(ref)).exists(),false);
  assert.deepEqual(await Promise.all([save(b,2),save(a,2)]),[true,true]);
  assert.equal(await a.loadForgeDraft('new'),null);
  await assert.rejects(a.saveForgeDraft('new',draft,0),/changed/);
  const original=(await getDoc(ref)).data();
  assert.equal(original.level,0);
  assert.equal(original.startingWealth.granted,false);
  assert.deepEqual(original.coins,{});
  assert.deepEqual(original.inventory,sheet.inventory);
  assert.deepEqual((await getDoc(doc(client,'users/alice'))).data().characters,[id]);
  const edit='edit-'+id;
  assert.equal(await a.saveForgeDraft(edit,{...draft,editCharacterId:id},0),1);
  const biography='The lost crown\nRecovered at dawn.';
  const edited={...sheet,level:20,coins:{gold:999},backstory:{...sheet.backstory,backstory:biography}};
  edited.character.backstory=edited.character.origin.data=edited.backstory;
  assert.ok(await b.saveCharacter(id,edited,{identityOnly:true,storyDirty:true,throwOnError:true,draftSlot:edit,draftRevision:1}));
  assert.equal(await a.loadForgeDraft(edit),null);
  const final=(await getDoc(ref)).data();
  assert.equal(final.backstory.backstory,biography);
  for(const key of ['coins','level','inventory','affinityRolls','hp','classSlugs','classPatrons'])assert.deepEqual(final[key],original[key]);
});

test('Stage 11 validates identity, race artwork and background independently before accepting the reviewed sheet',async()=>{
  const {sheet,client,ref,id,save}=await startWallet('working');
  const api=forgeSaveApi(client);
  const review=p=>invoke('alice','forgeAffinity',randomUUID(),'personal',id,{op:'finish',plan:chooseMeals(sheet.character.race.slug),
    build:selections(sheet),socialClass:'working',profile:p});
  const valid=profile(sheet);
  for(const patch of [{name:'  '},{origin:'scholar'},{originTitle:''},{age:{}},
    {appearance:{height:-10}},{appearance:{feature_unpublished:'yes'}},{portrait:'javascript:bad'},
    {portrait:'https://firebasestorage.googleapis.com/v0/b/other/o/users%2Falice%2Fcharacters%2Fdraft-1%2Fgallery%2Fportrait-1.webp'},
    {portrait:'https://firebasestorage.googleapis.com/v0/b/asteria-ttrpg.firebasestorage.app/o/users%2Fbob%2Fcharacters%2Fdraft-1%2Fgallery%2Fportrait-1.webp'}])
    await assert.rejects(review({...valid,...patch}));
  await assert.rejects(review(undefined));
  for(const patch of [{name:'Changed'},{age:{}},{race:'Other'},{origin:'scholar'},{portrait:'https://invalid.example'},
    {appearance:{height:-10}},{character:{...sheet.character,gender:'Changed'}}])
    await assert.rejects(api.saveCharacter(id,{...sheet,...patch},{initialForge:true,throwOnError:true}),e=>e.code==='permission-denied');
  assert.equal((await getDoc(ref)).exists(),false);
  assert.equal(await save(),true);
});
