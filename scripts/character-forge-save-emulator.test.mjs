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

// Run the actual browser save API against real emulator rules and batches.
function forgeSaveApi(client,uid='alice') {
  const source=fs.readFileSync('js/firebase-auth.js','utf8');
  const start=source.indexOf('  saveCharacter: async function(');
  const end=source.indexOf('\n  },',start)+4;
  const dependencies={
    db:client,currentUser:uid?{uid}:null,currentProfile:{characters:[]},
    runTransaction,writeBatch,doc,arrayUnion,serverTimestamp,
    saveLocalProfile(){},syncCharacterToCampaigns:async()=>{},reportSyncError(){},console:{warn(){}}
  };
  return Function(...Object.keys(dependencies),'return ({'+source.slice(start,end)+'});')(...Object.values(dependencies));
}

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

import {dualPatronSheet} from './character-forge-runtime.mjs';
import * as talentSystem from '../src/state/talentModel.mjs';

test('actual two-class Forge payload saves, reloads, permits cosmetic edits and locks aliases',async()=>{
  const client=user('alice'),api=forgeSaveApi(client);
  const sheet=await dualPatronSheet(talentSystem);
  sheet.ownerUid='alice';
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
  const ref=doc(user('alice'),'users/alice/characters/vela');
  for(const patch of [{name:''},{name:'    '},{classSlugs:[]},{classSlugs:['cleric','cleric']},{classSlugs:['cleric','paladin','fighter']},
    {classPatrons:[]},{talents:{ward:{rank:1}}},{level:1},{spells:[{name:'Spark'}]},{talentClasses:['cleric','wizard']}])
    await assert.rejects(setDoc(ref,{...sheet,ownerUid:'alice',...patch}),error=>error.code==='permission-denied');
  const corrupt=structuredClone(sheet);
  for(const patrons of [corrupt.classPatrons,corrupt.religiousPatrons,corrupt.character.classPatrons,
    corrupt.character.religiousPatrons,corrupt.character.magic.patrons,corrupt.character.magic.classPatrons,corrupt.character.class.patrons])
    patrons[0].patronSlug='old-iron-saints';
  await assert.rejects(setDoc(ref,{...corrupt,ownerUid:'alice'}),error=>error.code==='permission-denied');
  assert.equal((await getDoc(ref)).exists(),false);
});

test('owner can still edit an older character without replacing historical class or patron aliases',async()=>{
  const path='users/alice/characters/legacy';
  const old={ownerUid:'alice',klass:'Cleric',level:39,character:{magic:{patrons:['Historical']}}};
  await db.doc(path).set(old);
  const ref=doc(user('alice'),path);
  await setDoc(ref,{name:'Updated'},{merge:true});
  await assert.rejects(setDoc(ref,{classSlug:'wizard'},{merge:true}),error=>error.code==='permission-denied');
  assert.deepEqual((await getDoc(ref)).data(),{...old,name:'Updated'});
});

test('identity-only saves are revision checked and cannot write an old inventory, currency or HP',async()=>{
  const client=user('alice'),api=forgeSaveApi(client);
  const sheet=await dualPatronSheet(talentSystem);
  const dest=doc(client,'users/alice/characters/'+sheet.id);
  const before={...sheet,ownerUid:'alice',coreRevision:4,coins:{gold:2},hp:[16,130],inventory:[{id:'current'}]};
  await setDoc(dest,before);
  const edit={...before,coins:{gold:0},inventory:[],hp:[1,10],name:'Vela Bright',appearance:{skin_colour:'#245bab',portraitCrop:{x:22,y:4,zoom:160}}};
  await assert.rejects(api.saveCharacter(sheet.id,edit,{throwOnError:true,identityOnly:true,expectedCoreRevision:3}),/progression changed/);
  await api.saveCharacter(sheet.id,edit,{throwOnError:true,identityOnly:true,expectedCoreRevision:4});
  const saved=(await getDoc(dest)).data();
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
  const storage=session.storage();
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
  for(const account of [env.authenticatedContext('bob'),env.unauthenticatedContext()]){
    const target=storageRef(account.storage(),file);
    await assert.rejects(getBytes(target),e=>e.code==='storage/unauthorized' || e.code==='storage/unauthenticated');
    await assert.rejects(uploadBytes(target,blob),e=>e.code==='storage/unauthorized' || e.code==='storage/unauthenticated');
  }
  await assert.rejects(api.uploadForgePortrait('other',blob),/owner/);
  await assert.rejects(api.uploadForgePortrait('../bob',blob),/Invalid character/);
  await assert.rejects(api.uploadForgePortrait('a',new Blob(['gif'],{type:'image/gif'})),/Invalid/);
  assert.equal((await getDoc(doc(session.firestore(),'users/alice/characters/a'))).data().portrait,undefined);
});
