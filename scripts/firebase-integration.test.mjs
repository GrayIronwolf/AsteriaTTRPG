import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {ref,uploadBytes,getBytes,deleteObject} from 'firebase/storage';
import {doc,setDoc,getDoc,updateDoc,getDocs,collection,onSnapshot,writeBatch,Timestamp,deleteDoc,query,where} from 'firebase/firestore';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {synchronizeCombatPresentation,synchronizeBattleMapPresentation} from '../functions/livePresentationProjectionTriggers.mjs';
import {executeAction} from '../functions/handler.mjs';
import {merchantStockIdentity} from '../src/state/merchantInventoryModel.mjs';
import {accessInvite} from '../functions/invitations.mjs';
import {createCampaignIdentity,previewCampaignUCN} from '../functions/campaignUCN.mjs';
import {stageLegacyMemberships} from '../functions/campaignMembership.mjs';
import {prepareCampaignCutover} from '../functions/campaignAccessCutover.mjs';
import {campaignJoinRequest} from '../functions/campaignJoinRequests.mjs';
import {listCampaignPlayerRoster} from '../functions/campaignPlayerRoster.mjs';
import {moderateCampaignMember} from '../functions/campaignMemberControls.mjs';
import {changeCampaignMemberRole,setCampaignCoGmPermission,listCampaignMembershipActivity} from '../functions/campaignRolePermissions.mjs';
import {listPendingCampaignJoinRequests,reviewCampaignJoinRequest,setCampaignJoinApprovalMode} from '../functions/campaignJoinApproval.mjs';
import {campaignCharacterLink} from '../functions/campaignCharacterLinks.mjs';
import {listPendingCampaignCharacterLinks,reviewCampaignCharacterLink} from '../functions/campaignCharacterApproval.mjs';
import {changeCampaignCharacterLifecycle,listCampaignCharacterLifecycle} from '../functions/campaignCharacterLifecycle.mjs';
import {issueSecureCampaignInvitation,assertSecureInvitationEligible} from '../functions/campaignSecureInvitations.mjs';
import {listSecureCampaignInvitations,changeSecureCampaignInvitation} from '../functions/campaignInvitationManager.mjs';
import {previewSecureCampaignInvitation,acceptSecureCampaignInvitation} from '../functions/campaignInvitationAcceptance.mjs';
import {sendCampaignEmailInvitations,resendCampaignEmailInvitation} from '../functions/campaignEmailInvitations.mjs';
import {listCampaignNotifications,markCampaignNotificationRead,notifyVerifiedEmailRecipient} from '../functions/campaignNotifications.mjs';
import {browserCampaignLink,browserOwnedSubscription,browserCampaignSubscription} from './helpers/campaign-link-harness.mjs';
import {encounterPlayerRoster} from '../src/state/campaignCharacterRecords.mjs';
import '../js/character-access.js';
const projectId='demo-asteria';
let env,adminApp,db;
const campaign={ownerUid:'gm',gmUids:['gm'],playerUids:['alice','bob'],roles:{gm:'gm',alice:'player',bob:'player'},players:{alice:{uid:'alice',role:'player',characterIds:['a']},bob:{uid:'bob',role:'player',characterIds:['b']}},party:['a','b'],characters:{a:{ownerUid:'alice'},b:{ownerUid:'bob'}},playerCharacterLinks:{a:'alice',b:'bob'},ucn:'123456789012'};
const sheet=(id,uid)=>({id,ownerUid:uid,sourceCharacterId:id,sharedCampaignId:'c',linkedCampaignIds:['c'],name:id,level:1,xp:0,cp:2,tp:2,hp:[8,10],mp:[10,10],sp:[10,10],bp:[0,5],coins:{copper:100},inventory:[{id:'sword',instanceId:'sword',name:'Sword',qty:2,marketPrice:50,marketValue:20,storageId:'bag',storageSlot:0}],storages:[{id:'bag',name:'Bag',rows:4,cols:4,maxSlots:16}],spells:[{name:'Spark',cost:'3 MP'}],skills:[{name:'Perception',rank:1}]});
const user=uid=>env.authenticatedContext(uid).firestore();
const action=(uid,name,args,requestId=crypto.randomUUID())=>executeAction(db,uid,{action:name,args,requestId},()=>FieldValue.serverTimestamp());
before(async()=>{
  env=await initializeTestEnvironment({projectId,firestore:{rules:fs.readFileSync('firestore.rules','utf8')},storage:{rules:fs.readFileSync('storage.rules','utf8')}});
  adminApp=initializeApp({projectId});db=getFirestore(adminApp);
});
after(async()=>{await env?.cleanup();await deleteApp(adminApp);});
beforeEach(async()=>{
  await env.clearFirestore();
  const batch=db.batch();batch.set(db.doc('campaigns/c'),campaign);
  for(const [id,uid] of [['a','alice'],['b','bob']]) {batch.set(db.doc(`campaigns/c/characters/${id}`),sheet(id,uid));batch.set(db.doc(`users/${uid}/characters/${id}`),sheet(id,uid));}
  batch.set(db.doc('campaigns/c/liveSession/current'),{id:'s',status:'active',expiresAt:new Date(Date.now()+3600000)});
  batch.set(db.doc('campaigns/c/systems/gmWorkspace'),{privateNotes:'GM only'});
  batch.set(db.doc('campaigns/c/systems/itemEcosystem'),{shops:[],playerItemRequests:[]});
  batch.set(db.doc('campaignInvites/123456789012'),{campaignId:'c',ownerUid:'gm',status:'active'});
  await batch.commit();
});
test('player custom items are published and delivered together',async()=>{
  const result=await action('alice','updateCharacterInventory',['c','a',{type:'create-custom-item',storageId:'bag',item:{name:'Copper Lantern',type:'Equipment',marketValue:1,marketPrice:5}}]);
  assert.equal(result.ok,true,result.error);
  const catalog=await db.collection('customItems').get();
  assert.equal(catalog.size,1);
  const definition=catalog.docs[0].data();
  const inventory=(await db.doc('campaigns/c/characters/a').get()).data().inventory;
  const created=inventory.find(item=>item.definitionId===definition.definitionId);
  assert.ok(created);
  assert.equal(created.catalogId,definition.id);
  assert.notEqual(created.instanceId,definition.id);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,inventory);
});

test('failed custom item storage does not publish an orphan catalog entry',async()=>{
  await db.doc('campaigns/c/characters/a').update({storages:[{id:'bag',name:'Bag',rows:1,cols:1,maxSlots:1}]});
  const result=await action('alice','updateCharacterInventory',['c','a',{type:'create-custom-item',storageId:'bag',item:{name:'Blocked Lantern',marketValue:1,marketPrice:5}}]);
  assert.equal(result.ok,false);
  assert.equal((await db.collection('customItems').get()).size,0);
});

test('GM custom reward catalog and recipient reward appear atomically',async()=>{
  const result=await action('gm','createCustomLootReward',['c','a',{name:'Mystery Vial',type:'Potion',marketValue:1,marketPrice:5,qty:2},{message:'Found in the cellar'}]);
  assert.equal(result.ok,true,result.error);
  assert.equal((await db.collection('customItems').get()).size,1);
  const character=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(character.pendingItemRewards.length,1);
  assert.equal(character.pendingItemRewards[0].item.qty,2);
  assert.equal((await db.doc(`campaigns/c/events/${result.eventId}`).get()).data().type,'loot-reward');
});

test('GM custom spellbooks retain their compendium spell metadata',async()=>{
  const result=await action('gm','createCustomLootReward',['c','a',{
    name:'Spark Spellbook',type:'Spellbook',isSpellbook:true,
    marketValue:5,marketPrice:10,compendiumSpellId:'spell:spark',
    compendiumSpellRoute:'#spell-spark',spell:{id:'spell:spark',name:'Spark',rank:'Weak',element:'Fire',manaCost:'3 MP'}
  },{}]);
  assert.equal(result.ok,true,result.error);
  const reward=(await db.doc('campaigns/c/characters/a').get()).data().pendingItemRewards[0].item;
  assert.equal(reward.spell.id,'spell:spark');
  assert.equal(reward.spell.manaCost,'3 MP');
  assert.equal(reward.compendiumSpellId,'spell:spark');
});

test('non GM cannot create a custom reward for another character',async()=>{
  const result=await action('alice','createCustomLootReward',['c','b',{name:'Unapproved Item',marketValue:1,marketPrice:5}]);
  assert.equal(result.ok,false);
  assert.equal((await db.collection('customItems').get()).size,0);
});

test('members read characters; outsiders and signed-out visitors cannot',async()=>{
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/characters/b')));
  await assertFails(getDoc(doc(user('eve'),'campaigns/c/characters/a')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),'campaigns/c')));
  await assertFails(getDoc(doc(user('eve'),'campaigns/c')));
});
test('dashboard layouts are private per account, persist across reads, and do not alter gameplay',async()=>{
 const key='gm-c',alice=doc(user('alice'),'users/alice/dashboardLayouts/'+key);
 const bob=doc(user('bob'),'users/bob/dashboardLayouts/'+key);
 const data={layout:{version:4,mode:'custom',order:['encounter','xp'],hidden:[],
   placements:{encounter:{x:0,y:0,w:6,h:5},xp:{x:6,y:0,w:4,h:4}},lockedPositions:['xp']}};
 await assertSucceeds(setDoc(alice,data));
 await assertSucceeds(setDoc(bob,{layout:{version:4,mode:'default'}}));
 const reopened=await assertSucceeds(getDoc(doc(user('alice'),'users/alice/dashboardLayouts/'+key)));
 assert.deepEqual(reopened.data().layout,data.layout);
 await assertFails(getDoc(doc(user('bob'),'users/alice/dashboardLayouts/'+key)));
 await assertFails(setDoc(doc(user('bob'),'users/alice/dashboardLayouts/'+key),data));
 assert.equal((await assertSucceeds(getDoc(bob))).data().layout.mode,'default');
 assert.equal((await db.doc('campaigns/c/characters/a').get()).data().ownerUid,'alice');
});

test('private GM notes are inaccessible to players',async()=>{
  await assertSucceeds(getDoc(doc(user('gm'),'campaigns/c/systems/gmWorkspace')));
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/systems/gmWorkspace')));
});

test('canvas content modes and resized geometry persist privately without changing gameplay',async()=>{
 const {defaultDashboardLayout,normalizeDashboardLayout}=await import('../src/state/dashboardLayoutModel.mjs');
 for(const role of ['gm','player']){
  const value=defaultDashboardLayout(role),key=role==='gm'?'gmCanvas':'playerCanvas';
  const id=role==='gm'?'gmResources':'armour';
  value[key].defaultContentSizing='fixed';value[key].contentSizing={[id]:'proportional'};
  value[key].contentScale={[id]:1.3};
  value[key].freeform.positions[id]={x:-100,y:800,w:350,h:420};
  const layout=normalizeDashboardLayout(value,role),reference=doc(user('alice'),'users/alice/dashboardLayouts/'+role+'-c');
  await assertSucceeds(setDoc(reference,{layout}));
  const reopened=(await assertSucceeds(getDoc(reference))).data().layout;
  assert.deepEqual(reopened,layout);
  await assertFails(getDoc(doc(user('bob'),'users/alice/dashboardLayouts/'+role+'-c')));
  await assertFails(setDoc(doc(user('bob'),'users/alice/dashboardLayouts/'+role+'-c'),{layout}));
  if(role==='player'){
   const preferences={dashboardLayout:layout};
   const client=user('alice'),batch=writeBatch(client);
   batch.update(doc(client,'campaigns/c/characters/a'),{dashboardPreferences:preferences});
   batch.update(doc(client,'users/alice/characters/a'),{dashboardPreferences:preferences});
   await assertSucceeds(batch.commit());
   const character=(await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/characters/a')))).data();
   assert.deepEqual(character.dashboardPreferences.dashboardLayout.playerCanvas,layout.playerCanvas);
   assert.deepEqual(character.hp,[8,10]);assert.equal(character.ownerUid,'alice');
  }
 }
});

test('window appearance survives a fresh owner session and stays scoped to the dashboard',async()=>{
 const {defaultDashboardLayout,normalizeDashboardLayout}=await import('../src/state/dashboardLayoutModel.mjs');
 const {normalizeDashboardPreferences}=await import('../src/state/liveWorkspaceModel.mjs');
 const appearance={theme:'fae',colour:'#1598AA',style:'Chrome',intensity:0,swatches:['#223344']};
 const gm=defaultDashboardLayout('gm');
 gm.gmCanvas.windowAppearance=appearance;
 gm.gmCanvas.pinned=['gmResources'];
 const path='users/gm/dashboardLayouts/gm-c';
 await assertSucceeds(setDoc(doc(user('gm'),path),{layout:normalizeDashboardLayout(gm,'gm')}));
 const restored=(await assertSucceeds(getDoc(doc(user('gm'),path)))).data().layout;
 assert.deepEqual(restored.gmCanvas,gm.gmCanvas);
 await assertFails(getDoc(doc(user('alice'),path)));
 await assertFails(setDoc(doc(user('alice'),path),{layout:gm}));
 assert.equal((await getDoc(doc(user('gm'),path+'2'))).exists(),false);
 const player=defaultDashboardLayout('player');
 player.playerCanvas.windowAppearance={...appearance,theme:'crimson',intensity:89};
 const dashboardPreferences=normalizeDashboardPreferences({dashboardPreferences:{dashboardLayout:player}});
 const client=user('alice'),batch=writeBatch(client);
 const paths=['campaigns/c/characters/a','users/alice/characters/a'];
 const before=await Promise.all(paths.map(async key=>(await db.doc(key).get()).data()));
 for(const key of paths)batch.update(doc(client,key),{dashboardPreferences});
 await assertSucceeds(batch.commit());
 const secondSession=user('alice');
 for(const [index,key] of paths.entries()){
   const sheet=(await assertSucceeds(getDoc(doc(secondSession,key)))).data();
   assert.deepEqual(sheet,{...before[index],dashboardPreferences});
   assert.deepEqual(normalizeDashboardPreferences(sheet).dashboardLayout.playerCanvas,player.playerCanvas);
 }
 await assertFails(updateDoc(doc(user('bob'),paths[0]),{dashboardPreferences}));
 await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),paths[1])));
 assert.deepEqual((await getDoc(doc(user('gm'),path))).data().layout,restored);
});

test('encounter and map projections stay in sync when turns, fog and publication change',async()=>{
  const encounter=db.doc('campaigns/c/systems/encounter');
  const canonical=db.doc('campaigns/c/battleMaps/forest');
  const mapPath='campaigns/c/battleMapsPublic/forest';
  const combatPath='campaigns/c/combatPublic/current';
  await encounter.set({status:'active',combatId:'forest-fight',battleMapId:'forest',turnIndex:0,round:2,
    combat:{version:1,revision:3,participants:{}},privateNotes:'Private plan',
    combatants:[{id:'enemy',name:'Unseen threat'},{id:'hero',name:'Alice',characterId:'a'}]});
  await canonical.set({id:'forest',combatId:'forest-fight',name:'Forest',visibility:'players',
    storagePath:'campaigns/c/battleMaps/forest/scene.png',kind:'image',contentType:'image/png',
    gridColumns:2,gridRows:2,width:800,height:800,fogEnabled:true,fogCells:'1000',
    tokens:[{id:'hidden-marker',combatantId:'enemy',label:'Unseen threat',kind:'creature',x:80,y:80},
      {id:'visible-marker',combatantId:'hero',label:'Alice',kind:'character',x:20,y:20}]});
  await synchronizeCombatPresentation(db,'c');
  const mine=path=>assertSucceeds(getDoc(doc(user('alice'),path)));
  assert.equal((await mine(combatPath)).data().turnIndex,-1);
  assert.equal((await mine(combatPath)).data().battleMapId,'forest');
  assert.deepEqual((await mine(mapPath)).data().tokens.map(t=>t.id),['visible-marker']);
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/battleMaps/forest')));
  await canonical.update({fogCells:'1111'});
  await synchronizeBattleMapPresentation(db,'c','forest');
  assert.equal((await mine(mapPath)).data().activeTokenId,'hidden-marker');
  assert.equal((await mine(combatPath)).data().turnIndex,0);
  await encounter.update({turnIndex:1});
  await synchronizeCombatPresentation(db,'c');
  assert.equal((await mine(mapPath)).data().activeTokenId,'visible-marker');
  await canonical.update({visibility:'gm'});
  await synchronizeBattleMapPresentation(db,'c','forest');
  assert.equal((await mine(mapPath)).exists(),false);
  assert.equal((await mine(combatPath)).data().battleMapId,undefined);
  assert.doesNotMatch(JSON.stringify((await mine(combatPath)).data()),/Private plan|Unseen threat/);
});

test('concurrent player token moves spend AP once and a GM can conceal a live token',async()=>{
  const encounter=db.doc('campaigns/c/systems/encounter');
  const map=db.doc('campaigns/c/battleMaps/arena');
  const snapshot=()=>getDoc(doc(user('alice'),'campaigns/c/battleMapsPublic/arena'));
  await db.doc('campaigns/c/characters/a').update({movement:9});
  await encounter.set({status:'active',combatId:'arena-fight',battleMapId:'arena',turnIndex:0,round:1,
    combatants:[{id:'hero',name:'Alice',kind:'player',characterId:'a'}],
    combat:{version:1,revision:1,participants:{hero:{ap:3,turns:1}},log:[]}});
  await map.set({id:'arena',combatId:'arena-fight',name:'Arena',visibility:'players',
    storagePath:'campaigns/c/battleMaps/arena/scene.png',kind:'image',contentType:'image/png',
    gridColumns:4,gridRows:4,metresPerCell:3,width:800,height:800,fogEnabled:false,
    tokens:[{id:'hero-token',combatantId:'hero',label:'Alice',kind:'character',x:12.5,y:12.5}]});
  const move=(uid,point,requestId)=>action(uid,'combatCommand',['c','hero',{
    operation:'player-map-move',mapId:'arena',moveKind:'walk',revision:1,point
  }],requestId);
  assert.match((await move('bob',{x:37.5,y:12.5},'other-owner')).error,/cannot control/);
  const destinations=[{x:37.5,y:12.5},{x:12.5,y:37.5}];
  const results=await Promise.all(destinations.map((point,i)=>move('alice',point,'move-'+i)));
  const winning=results.findIndex(row=>row.ok);
  assert.notEqual(winning,-1,JSON.stringify(results));
  assert.equal(results.filter(row=>row.ok).length,1);
  assert.match(results[1-winning].error,/Combat changed/);
  assert.deepEqual(await move('alice',destinations[winning],'move-'+winning),results[winning]);
  assert.equal((await encounter.get()).data().combat.participants.hero.ap,2);
  await synchronizeCombatPresentation(db,'c');
  const visible=(await assertSucceeds(snapshot())).data();
  assert.deepEqual(visible.tokens[0],{id:'hero-token',kind:'character',label:'Alice',...destinations[winning]});
  const update={operation:'map-token-appearance',mapId:'arena',tokenId:'hero-token',
    revision:2,appearance:{portrait:'/images/private-portrait.webp',visibility:'gm'}};
  assert.match((await action('alice','combatCommand',['c','encounter',update])).error,/campaign GM/);
  const hidden=await action('gm','combatCommand',['c','encounter',update]);
  assert.equal(hidden.ok,true,hidden.error);
  await synchronizeBattleMapPresentation(db,'c','arena');
  const concealed=(await assertSucceeds(snapshot())).data();
  assert.deepEqual(concealed.tokens,[]);
  assert.equal(concealed.activeTokenId,'');
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/battleMaps/arena')));
});

test('Combat recovery uses one authoritative transaction across concurrent GM sessions',async()=>{
  const ref=db.doc('campaigns/c/systems/encounter');
  const command=(operation,revision,details={},requestId=crypto.randomUUID())=>
    action('gm','combatCommand',['c','encounter',{operation,revision,...details}],requestId);
  const combatants=[{id:'player-a',characterId:'a',initiative:20,initiativeSet:true},
    {id:'player-b',characterId:'b',initiative:10,initiativeSet:true}];
  assert.equal((await command('save',0,{encounter:{combatants}})).ok,true);
  assert.equal((await command('start',1)).ok,true);
  const started=(await ref.get()).data();
  const results=await Promise.all([command('next',2),command('next',2)]);
  assert.equal(results.filter(row=>row.ok).length,1);
  assert.match(results.find(row=>!row.ok).error,/Combat changed/);
  const advanced=(await ref.get()).data();
  assert.equal(advanced.round,1);
  assert.equal(advanced.combatants[advanced.turnIndex].id,'player-b');
  const capture={name:'Before the next action'};
  const replay=[await command('save-snapshot',3,capture,'stable-save'),await command('save-snapshot',3,capture,'stable-save')];
  assert.deepEqual(...replay);
  const index='campaigns/c/encounterHistory/'+started.combatId+'/recovery/snapshotIndex';
  const reconnected=await assertSucceeds(getDoc(doc(user('gm'),index)));
  assert.deepEqual(reconnected.data().entries.map(row=>row.name),[capture.name]);
  assert.equal((await command('end',3)).ok,true);
  const reopen={encounterId:started.combatId,expectedHistoryRevision:1,reason:'Resume original fight'};
  assert.equal((await command('reopen',4,reopen)).ok,true);
  const restored=(await ref.get()).data();
  assert.equal(restored.combatId,started.combatId);
  assert.equal(restored.paused,true);
  assert.equal(restored.turnIndex,advanced.turnIndex);
  assert.deepEqual(restored.combat.participants,advanced.combat.participants);
});

test('Combat Command Centre prepared plans and completed history are GM-only, and revocation takes effect immediately',async()=>{
  const history='campaigns/c/encounterHistory/combat-1';
  const workspace='campaigns/c/systems/gmWorkspace';
  await db.doc(history).set({
    id:'combat-1',status:'pending-review',revision:1,
    name:'Fixture encounter',participants:[{characterId:'a',kind:'player'}],
    notes:'Secret GM encounter outcome',rewards:[],deliveries:{}
  });
  await db.doc(workspace).set({
    preparedEncounters:[{id:'plan-1',name:'Unrevealed enemy reinforcements'}]
  },{merge:true});

  const gmHistory=doc(user('gm'),history);
  assert.equal((await assertSucceeds(getDoc(gmHistory))).data().name,'Fixture encounter');
  await assertSucceeds(getDocs(collection(user('gm'),'campaigns/c/encounterHistory')));
  const index=history+'/recovery/snapshotIndex',checkpoint=history+'/recovery/private';
  const edition=history+'/completionRevisions/1';
  await db.doc(index).set({entries:[{id:'private',name:'Before the fight'}]});
  await db.doc(checkpoint).set({encounter:{name:'Hidden enemies'}});
  await db.doc(edition).set({rounds:3});
  await assertSucceeds(getDoc(doc(user('gm'),index)));
  await assertSucceeds(getDoc(doc(user('gm'),edition)));
  await assertFails(getDoc(doc(user('gm'),checkpoint)));
  await assertFails(setDoc(doc(user('gm'),checkpoint),{encounter:{}}));
  await assertFails(updateDoc(doc(user('gm'),index),{entries:[]}));
  await assertFails(deleteDoc(doc(user('gm'),edition)));
  for(const uid of ['alice','bob','eve']){
    await assertFails(getDoc(doc(user(uid),index)));
    await assertFails(getDoc(doc(user(uid),checkpoint)));
    await assertFails(getDoc(doc(user(uid),edition)));
  }
  await assertSucceeds(getDoc(doc(user('gm'),workspace)));
  for(const uid of ['alice','bob','eve']){
    await assertFails(getDoc(doc(user(uid),history)));
    await assertFails(getDocs(collection(user(uid),'campaigns/c/encounterHistory')));
    await assertFails(getDoc(doc(user(uid),workspace)));
  }
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),history)));
  await assertFails(getDocs(collection(env.unauthenticatedContext().firestore(),'campaigns/c/encounterHistory')));
  // History is a server-owned receipt: even GMs cannot forge or edit it directly.
  for(const uid of ['gm','alice']){
    await assertFails(setDoc(doc(user(uid),'campaigns/c/encounterHistory/forged'),{status:'approved'}));
  }
  await assertFails(updateDoc(gmHistory,{status:'approved'}));
  await assertFails(deleteDoc(gmHistory));

  await db.doc('campaigns/c').update({
    gmUids:['gm','alice'],roles:{gm:'gm',alice:'gm',bob:'player'}
  });
  await assertSucceeds(getDoc(doc(user('alice'),history)));
  await assertSucceeds(getDoc(doc(user('alice'),workspace)));

  await db.doc('campaigns/c').update({
    gmUids:['gm'],roles:{gm:'gm',alice:'player',bob:'player'}
  });
  await assertFails(getDoc(doc(user('alice'),history)));
  await assertFails(getDoc(doc(user('alice'),workspace)));
  assert.equal((await assertSucceeds(getDoc(gmHistory))).data().status,'pending-review');
});

test('public username email enumeration is denied',async()=>{
  await db.doc('usernames/alice').set({uid:'alice',email:'private@example.test'});
  await assertFails(getDoc(doc(user('bob'),'usernames/alice')));
  await assertFails(getDocs(collection(env.unauthenticatedContext().firestore(),'usernames')));
});
test('players cannot forge progression, inventory or trade state directly',async()=>{
  for(const patch of [{xp:99999},{inventory:[]},{coins:{gold:999}},{ownerUid:'alice'}]) await assertFails(updateDoc(doc(user('alice'),'campaigns/c/characters/b'),patch));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/characters/a'),{xp:99999}));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/systems/itemEcosystem'),{shops:[{id:'free'}]}));
  await assertSucceeds(updateDoc(doc(user('gm'),'campaigns/c/characters/a'),{xp:100}));
});
test('cosmetic owner edits work but cannot change ownership or class',async()=>{
  await assertSucceeds(updateDoc(doc(user('alice'),'campaigns/c/characters/a'),{name:'Aster'}));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/characters/a'),{ownerUid:'bob'}));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/characters/a'),{klass:'Mage'}));
});
test('character-link hijacking is denied even with a forged private copy',async()=>{
  await assertFails(setDoc(doc(user('alice'),'users/alice/characters/b'),sheet('b','alice')));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c'),{lastLinkedCharacterId:'b','playerCharacterLinks.b':'alice','characters.b.ownerUid':'alice','players.alice.characterIds':['a','b']}));
  await assertFails(setDoc(doc(user('eve'),'campaigns/c/characters/evil'),sheet('evil','eve')));
});
test('presence requires campaign membership',async()=>{
  await assertSucceeds(setDoc(doc(user('alice'),'campaigns/c/sessions/s/presence/alice'),{state:'online'}));
  await assertFails(setDoc(doc(user('eve'),'campaigns/c/sessions/s/presence/eve'),{state:'online'}));
});
test('shared notes work during active sessions, but cannot overwrite organizations',async()=>{
  const ref=doc(user('alice'),'campaigns/c/systems/party-workspace');
  await assertSucceeds(setDoc(ref,{sharedNotes:'Hello',sessionId:'s',updatedBy:'alice',updatedAt:Timestamp.now()}));
  await assertFails(updateDoc(ref,{organizations:[{owner:'alice'}]}));
  await db.doc('campaigns/c/liveSession/current').update({status:'paused'});
  await assertFails(updateDoc(ref,{sharedNotes:'paused change'}));
});
test('authenticated resource action writes character, private mirror and event atomically',async()=>{
  const result=await action('alice','updateCampaignCharacterResource',['c','a','hp',-2]);assert.equal(result.ok,true,result.error);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data().hp,[6,10]);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().hp,[6,10]);
  assert.equal((await db.collection('campaigns/c/events').get()).size,1);
});
test('same request ID cannot duplicate a resource charge',async()=>{
  const args=['c','a','hp',-2];const results=await Promise.all([action('alice','updateCampaignCharacterResource',args,'once'),action('alice','updateCampaignCharacterResource',args,'once')]);
  for(const result of results) assert.equal(result.ok,true,result.error);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data().hp,[6,10]);
  assert.equal((await db.collection('campaigns/c/events').get()).size,1);
});
test('actions reject outsiders, other characters, expired sessions and malformed values',async()=>{
  for(const uid of ['bob','eve']) assert.equal((await action(uid,'updateCampaignCharacterResource',['c','a','hp',2])).ok,false);
  await assert.rejects(action('','updateCampaignCharacterResource',['c','a','hp',2]));
  await assert.rejects(action('alice','updateCampaignCharacterResource',['c','a','hp',Infinity]));
  await db.doc('campaigns/c/liveSession/current').update({expiresAt:new Date(Date.now()-1000)});
  assert.equal((await action('alice','updateCampaignCharacterResource',['c','a','hp',2])).ok,false);
});
test('spell charges use saved costs, not client supplied costs',async()=>{
  const result=await action('alice','castCharacterSpell',['c','a',{name:'Spark',cost:0},{mp:0}]);assert.equal(result.ok,true,result.error);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data().mp,[7,10]);
  assert.equal((await action('alice','castCharacterSpell',['c','a',{name:'Unknown'},{}])).ok,false);
});
test('players cannot create arbitrary items or seed arbitrary skill ranks',async()=>{
  assert.equal((await action('alice','updateCharacterInventory',['c','a',{type:'add-item',item:{name:'Free gold'}}])).ok,false);
  const result=await action('alice','recordSkillSuccess',['c','a',{name:'Perception',rank:6}]);assert.equal(result.ok,false);
  assert.equal((await action('alice','recordSkillSuccess',['c','a',{name:'Invented',rank:6}])).ok,false);
});
test('give requests escrow once, require intended recipient and resolve once',async()=>{
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:1}]);assert.equal(created.ok,true,created.error);
  const id=created.request.id;
  assert.equal((await action('alice','respondLiveItemRequest',['c','b',id,true,{}])).ok,false);
  const accepted=await action('bob','respondLiveItemRequest',['c','b',id,true,{}]);assert.equal(accepted.ok,true,accepted.error);
  assert.equal((await action('bob','respondLiveItemRequest',['c','b',id,true,{}])).ok,false);
  const a=(await db.doc('campaigns/c/characters/a').get()).data();const b=(await db.doc('campaigns/c/characters/b').get()).data();
  assert.equal(a.inventory.reduce((n,i)=>n+i.qty,0),1);assert.equal(b.inventory.reduce((n,i)=>n+i.qty,0),3);
});
test('Phase 1.2: accepting an item gift updates both owner mirrors before acknowledgement',async()=>{
  await db.doc('users/alice/characters/a').update({journal:['Private sender journal']});
  await db.doc('users/bob/characters/b').update({journal:['Private recipient journal']});
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:1}]);
  assert.equal(created.ok,true,created.error);
  const done=await action('bob','respondLiveItemRequest',['c','b',created.request.id,true,{}]);
  assert.equal(done.ok,true,done.error);
  for(const [id,uid] of [['a','alice'],['b','bob']]){
    const campaign=(await db.doc(`campaigns/c/characters/${id}`).get()).data();
    const owner=(await db.doc(`users/${uid}/characters/${id}`).get()).data();
    assert.deepEqual(owner.inventory,campaign.inventory,`${id}: inventory mirrored`);
    assert.equal(owner.coreRevision,campaign.coreRevision,`${id}: revision mirrored`);
    assert.deepEqual(owner.journal,[`Private ${id==='a'?'sender':'recipient'} journal`]);
  }
  const second=await action('bob','respondLiveItemRequest',['c','b',created.request.id,true,{}]);
  assert.equal(second.ok,false);
});

test('Phase 1.2: trade finalize synchronizes both players and rejects replay',async()=>{
  const bob=(await db.doc('campaigns/c/characters/b').get()).data();
  bob.inventory.push({id:'token',instanceId:'token',name:'Moon Token',qty:1,marketValue:2,marketPrice:5,storageId:'bag',storageSlot:1});
  await db.doc('campaigns/c/characters/b').set(bob);
  await db.doc('users/bob/characters/b').set(bob);
  const offer=await action('alice','createLiveItemRequest',['c','a','b','sword','trade',{quantity:1}]);
  assert.equal(offer.ok,true,offer.error);
  const ready=await action('bob','respondLiveItemRequest',['c','b',offer.request.id,true,{exchangeItemId:'token',exchangeQuantity:1}]);
  assert.equal(ready.ok,true,ready.error);assert.equal(ready.awaitingSender,true);
  const afterReady=(await db.doc('campaigns/c/characters/b').get()).data();
  assert.deepEqual((await db.doc('users/bob/characters/b').get()).data().inventory,afterReady.inventory);
  const final=await action('alice','finalizeLiveItemTrade',['c','a',offer.request.id,true]);
  assert.equal(final.ok,true,final.error);
  for(const [id,uid] of [['a','alice'],['b','bob']]){
    const shared=(await db.doc(`campaigns/c/characters/${id}`).get()).data();
    const privateCopy=(await db.doc(`users/${uid}/characters/${id}`).get()).data();
    assert.deepEqual(privateCopy.inventory,shared.inventory);
    assert.equal(privateCopy.coreRevision,shared.coreRevision);
  }
  const sender=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(sender.inventory.some(item=>item.name==='Moon Token'),true);
  assert.equal((await action('alice','finalizeLiveItemTrade',['c','a',offer.request.id,true])).ok,false);
});

test('Phase 1.2: selling to another player moves currency and items in one transaction',async()=>{
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','sell',{quantity:1,priceCopper:50}]);
  assert.equal(created.ok,true,created.error);
  const result=await action('bob','respondLiveItemRequest',['c','b',created.request.id,true,{}]);
  assert.equal(result.ok,true,result.error);
  const total=coins=>Object.entries({royal_platinum:10000000000,royal_crown:100000000,platinum_crown:1000000,gold:10000,silver:100,copper:1}).reduce((sum,[unit,value])=>sum+Number(coins?.[unit]||0)*value,0);
  for(const [id,uid,wallet] of [['a','alice',150],['b','bob',50]]){
    const shared=(await db.doc(`campaigns/c/characters/${id}`).get()).data();
    const owner=(await db.doc(`users/${uid}/characters/${id}`).get()).data();
    assert.deepEqual(owner.inventory,shared.inventory);
    assert.deepEqual(owner.coins,shared.coins);
    assert.equal(total(shared.coins),wallet);
  }
});

test('Phase 1.2: full recipient storage rejects a gift without partial item or currency changes',async()=>{
  for(const id of ['campaigns/c/characters/b','users/bob/characters/b']){
    const stored=(await db.doc(id).get()).data();
    await db.doc(id).update({
      storages:[{id:'bag',name:'Bag',rows:1,cols:1,maxSlots:1}],
      inventory:stored.inventory.map(item=>({...item,stackable:false}))
    });
  }
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:1}]);
  assert.equal(created.ok,true,created.error);
  const before=[];
  for(const id of ['campaigns/c/characters/a','users/alice/characters/a','campaigns/c/characters/b','users/bob/characters/b'])
    before.push((await db.doc(id).get()).data());
  const response=await action('bob','respondLiveItemRequest',['c','b',created.request.id,true,{}]);
  assert.equal(response.ok,false);
  for(const [i,id] of ['campaigns/c/characters/a','users/alice/characters/a','campaigns/c/characters/b','users/bob/characters/b'].entries())
    assert.deepEqual((await db.doc(id).get()).data(),before[i],`untouched ${id}`);
  const request=(await db.doc('campaigns/c/itemRequests/'+created.request.id).get()).data();
  assert.equal(request.status,'pending');
});

test('Phase 1.2: missing or mismatched counterparty owner prevents cross-account transfer',async()=>{
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:1}]);
  assert.equal(created.ok,true,created.error);
  await db.doc('users/alice/characters/a').delete();
  const result=await action('bob','respondLiveItemRequest',['c','b',created.request.id,true,{}]);
  assert.equal(result.ok,false);
  assert.equal((await db.doc('campaigns/c/itemRequests/'+created.request.id).get()).data().status,'pending');
  assert.equal((await db.doc('campaigns/c/characters/b').get()).data().inventory.reduce((n,i)=>n+i.qty,0),2);
});

test('Phase 1.2: trade result acknowledgement never overwrites private character profile',async()=>{
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:1}]);
  assert.equal(created.ok,true,created.error);
  const received=await action('bob','respondLiveItemRequest',['c','b',created.request.id,true,{}]);
  assert.equal(received.ok,true,received.error);
  await db.doc('users/alice/characters/a').update({name:'Private Forge Name',journal:['Owner notes']});
  const acknowledgment=await action('alice','acknowledgeLiveItemRequest',['c','a',created.request.id]);
  assert.equal(acknowledgment.ok,true,acknowledgment.error);
  const owner=(await db.doc('users/alice/characters/a').get()).data();
  assert.equal(owner.name,'Private Forge Name');
  assert.deepEqual(owner.journal,['Owner notes']);
});

test('Phase 2.2: sender can withdraw a pending escrowed gift after the session ends',async()=>{
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:1}]);
  assert.equal(created.ok,true,created.error);
  await db.doc('campaigns/c/liveSession/current').update({status:'ended'});
  const cancelled=await action('alice','cancelLiveItemRequest',['c','a',created.request.id]);
  assert.equal(cancelled.ok,true,cancelled.error);
  assert.equal(cancelled.escrowReturned,true);
  const request=(await db.doc('campaigns/c/itemRequests/'+created.request.id).get()).data();
  assert.equal(request.status,'cancelled');
  assert.equal(request.recipientNotice,'unread');
  assert.equal(request.senderNotice,'acknowledged');
  const shared=(await db.doc('campaigns/c/characters/a').get()).data();
  const owner=(await db.doc('users/alice/characters/a').get()).data();
  assert.deepEqual(owner.inventory,shared.inventory);
  assert.equal(shared.inventory.reduce((n,item)=>n+item.qty,0),2);
  const again=await action('alice','cancelLiveItemRequest',['c','a',created.request.id]);
  assert.equal(again.ok,false);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory.reduce((n,item)=>n+item.qty,0),2);
  assert.equal((await action('bob','cancelLiveItemRequest',['c','b',created.request.id])).ok,false);
});

test('Phase 2.2: recipient can decline a pending request without a live session',async()=>{
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:1}]);
  assert.equal(created.ok,true,created.error);
  await db.doc('campaigns/c/liveSession/current').update({status:'ended'});
  const declined=await action('bob','respondLiveItemRequest',['c','b',created.request.id,false,{}]);
  assert.equal(declined.ok,true,declined.error);
  assert.equal((await db.doc('campaigns/c/itemRequests/'+created.request.id).get()).data().status,'declined');
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory.reduce((n,item)=>n+item.qty,0),2);
  assert.equal((await action('bob','respondLiveItemRequest',['c','b',created.request.id,true,{}])).ok,false);
});

test('Phase 2.2: either trade participant can withdraw counteroffer outside session, restoring both escrow stacks',async()=>{
  for(const id of ['campaigns/c/characters/b','users/bob/characters/b']){
    const before=(await db.doc(id).get()).data();
    before.inventory.push({id:'token',instanceId:'token',name:'Moon Token',qty:1,storageId:'bag',storageSlot:1,stackable:false});
    await db.doc(id).update({inventory:before.inventory});
  }
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','trade',{quantity:1,requestedItem:'Moon Token'}]);
  assert.equal(created.ok,true,created.error);
  const ready=await action('bob','respondLiveItemRequest',['c','b',created.request.id,true,{exchangeItemId:'token',exchangeQuantity:1}]);
  assert.equal(ready.ok,true,ready.error);
  assert.equal(ready.awaitingSender,true);
  await db.doc('campaigns/c/liveSession/current').update({status:'ended'});
  assert.equal((await action('alice','finalizeLiveItemTrade',['c','a',created.request.id,true])).ok,false);
  const withdrawn=await action('bob','cancelLiveItemRequest',['c','b',created.request.id]);
  assert.equal(withdrawn.ok,true,withdrawn.error);
  for(const [id,uid,expectedName] of [['a','alice','Sword'],['b','bob','Moon Token']]){
    const shared=(await db.doc('campaigns/c/characters/'+id).get()).data();
    const owned=(await db.doc('users/'+uid+'/characters/'+id).get()).data();
    assert.deepEqual(owned.inventory,shared.inventory);
    assert.equal(shared.inventory.some(item=>item.name===expectedName),true);
  }
  const sender=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(sender.inventory.reduce((n,item)=>n+Number(item.qty||0),0),2);
  const recipient=(await db.doc('campaigns/c/characters/b').get()).data();
  assert.equal(recipient.inventory.some(item=>item.id==='token'||item.name==='Moon Token'),true);
  const result=(await db.doc('campaigns/c/itemRequests/'+created.request.id).get()).data();
  assert.equal(result.status,'cancelled');
  assert.equal(result.resolution.escrowReturned,true);
  assert.equal(result.senderNotice,'unread');
  assert.equal((await action('alice','cancelLiveItemRequest',['c','a',created.request.id])).ok,false);
  assert.equal((await action('bob','finalizeLiveItemTrade',['c','b',created.request.id,true])).ok,false);
});

test('Phase 2.2: fully occupied bags preserve both returned escrow items as overflow',async()=>{
  for(const id of ['campaigns/c/characters/a','users/alice/characters/a']){
    const before=(await db.doc(id).get()).data();
    await db.doc(id).update({inventory:before.inventory.map(item=>({...item,stackable:false}))});
  }
  for(const id of ['campaigns/c/characters/b','users/bob/characters/b']){
    const before=(await db.doc(id).get()).data();
    before.inventory.push({id:'token',instanceId:'token',name:'Moon Token',qty:1,storageId:'bag',storageSlot:1,stackable:false});
    await db.doc(id).update({inventory:before.inventory});
  }
  const made=await action('alice','createLiveItemRequest',['c','a','b','sword','trade',{quantity:1}]);
  assert.equal(made.ok,true,made.error);
  const ready=await action('bob','respondLiveItemRequest',['c','b',made.request.id,true,{exchangeItemId:'token',exchangeQuantity:1}]);
  assert.equal(ready.ok,true,ready.error);
  for(const id of ['campaigns/c/characters/a','users/alice/characters/a','campaigns/c/characters/b','users/bob/characters/b']){
    await db.doc(id).update({storages:[{id:'bag',name:'Bag',rows:1,cols:1,maxSlots:1}]});
  }
  await db.doc('campaigns/c/liveSession/current').update({status:'expired'});
  const withdrawn=await action('alice','cancelLiveItemRequest',['c','a',made.request.id]);
  assert.equal(withdrawn.ok,true,withdrawn.error);
  assert.equal(withdrawn.returnedToOverflow,true);
  const alice=(await db.doc('campaigns/c/characters/a').get()).data();
  const bob=(await db.doc('campaigns/c/characters/b').get()).data();
  assert.equal(alice.inventory.reduce((n,i)=>n+Number(i.qty||0),0),2);
  assert.equal(bob.inventory.some(i=>i.name==='Moon Token'),true);
  assert.equal(alice.inventory.some(i=>i.storageSlot===null||i.storageSlot===-1),true);
  assert.equal(bob.inventory.some(i=>i.storageSlot===null||i.storageSlot===-1),true);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,alice.inventory);
  assert.deepEqual((await db.doc('users/bob/characters/b').get()).data().inventory,bob.inventory);
  assert.equal((await db.doc('campaigns/c/itemRequests/'+made.request.id).get()).data().returnedToOverflow,true);
});

test('Phase 2.2: sender may reject a counteroffer after the session ends, acceptance remains blocked',async()=>{
  for(const id of ['campaigns/c/characters/b','users/bob/characters/b']){
    const data=(await db.doc(id).get()).data();
    data.inventory.push({id:'token',instanceId:'token',name:'Rune',qty:1,storageId:'bag',storageSlot:1});
    await db.doc(id).update({inventory:data.inventory});
  }
  const made=await action('alice','createLiveItemRequest',['c','a','b','sword','trade',{quantity:1}]);
  assert.equal(made.ok,true,made.error);
  assert.equal((await action('bob','respondLiveItemRequest',['c','b',made.request.id,true,{exchangeItemId:'token',exchangeQuantity:1}])).ok,true);
  await db.doc('campaigns/c/liveSession/current').update({status:'ended'});
  const rejected=await action('alice','finalizeLiveItemTrade',['c','a',made.request.id,false]);
  assert.equal(rejected.ok,true,rejected.error);
  assert.equal((await db.doc('campaigns/c/itemRequests/'+made.request.id).get()).data().status,'declined');
  const sender=(await db.doc('campaigns/c/characters/a').get()).data();
  const recipient=(await db.doc('campaigns/c/characters/b').get()).data();
  assert.equal(sender.inventory.reduce((n,item)=>n+item.qty,0),2);
  assert.equal(recipient.inventory.some(item=>item.name==='Rune'),true);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,sender.inventory);
  assert.deepEqual((await db.doc('users/bob/characters/b').get()).data().inventory,recipient.inventory);
});

test('Phase 1.3: trades are invisible to other campaign members but available to both players and GM',async()=>{
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:1,note:'Private party handoff'}]);
  assert.equal(created.ok,true,created.error);
  const requestId=created.request.id;
  await db.doc('campaigns/c').update({
    playerUids:['alice','bob','eve'],roles:{gm:'gm',alice:'player',bob:'player',eve:'player'}
  });
  const path='campaigns/c/itemRequests/'+requestId;
  await assertSucceeds(getDoc(doc(user('alice'),path)));
  await assertSucceeds(getDoc(doc(user('bob'),path)));
  await assertSucceeds(getDoc(doc(user('gm'),path)));
  await assertFails(getDoc(doc(user('eve'),path)));
  const requests=collection(user('alice'),'campaigns/c/itemRequests');
  const mine=await assertSucceeds(getDocs(query(requests,where('fromOwnerUid','==','alice'))));
  assert.equal(mine.size,1);
  const theirs=await assertSucceeds(getDocs(query(collection(user('bob'),'campaigns/c/itemRequests'),where('toOwnerUid','==','bob'))));
  assert.equal(theirs.size,1);
  await assertFails(getDocs(collection(user('eve'),'campaigns/c/itemRequests')));
  await assertFails(getDoc(doc(user('eve'),'campaigns/c/systems/itemEcosystem')));
  await assertSucceeds(getDoc(doc(user('gm'),'campaigns/c/systems/itemEcosystem')));
  await assertFails(updateDoc(doc(user('alice'),path),{status:'accepted'}));
  await assertFails(setDoc(doc(user('bob'),'campaigns/c/itemRequests/fake'),{id:'fake'}));
  const saved=(await db.doc(path).get()).data();
  assert.equal(saved.status,'pending');
  assert.equal(saved.note,'Private party handoff');
});

test('Phase 1.3: request receipt replay neither re-escrows items nor duplicates private trades',async()=>{
  const args=['c','a','b','sword','give',{quantity:1}];
  const [first,again]=await Promise.all([
    action('alice','createLiveItemRequest',args,'trade-exactly-once'),
    action('alice','createLiveItemRequest',args,'trade-exactly-once')
  ]);
  assert.equal(first.ok,true,first.error);
  assert.deepEqual(again,first);
  assert.equal((await db.collection('campaigns/c/itemRequests').get()).size,1);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory.reduce((n,item)=>n+item.qty,0),1);
  const conflict=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:2}],'trade-exactly-once');
  assert.equal(conflict.ok,false);
  assert.match(conflict.error||'',/Request ID has already been used/);
});

test('Phase 1.3: legacy GM migration protects private trades and preserves public shops',async()=>{
  const legacy={
    id:'item-request-historic',version:2,fromOwnerUid:'alice',toOwnerUid:'bob',
    fromCharacterId:'a',toCharacterId:'b',mode:'trade',item:{name:'Ancient Ring',qty:1},
    note:'Secret bargaining',status:'pending',createdAt:new Date().toISOString()
  };
  await db.doc('campaigns/c/systems/itemEcosystem').set({
    shops:[{id:'market',name:'Market',status:'open',stock:[]}],
    playerItemRequests:[legacy],directTrades:[]
  });
  assert.equal((await action('alice','syncCampaignItemPrivacy',['c','a'])).ok,false);
  const migrated=await action('gm','syncCampaignItemPrivacy',['c','a']);
  assert.equal(migrated.ok,true,migrated.error);
  assert.equal(migrated.migrated,1);
  assert.deepEqual((await db.doc('campaigns/c/systems/itemEcosystem').get()).data().playerItemRequests,[]);
  const row=(await db.doc('campaigns/c/itemRequests/item-request-historic').get()).data();
  assert.equal(row.note,'Secret bargaining');
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/systems/itemEcosystem')));
  await assertSucceeds(getDoc(doc(user('bob'),'campaigns/c/itemRequests/item-request-historic')));
  const shop=(await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/systems/itemPublic')))).data().shops[0];
  assert.equal(shop.name,'Market');
  const retry=await action('gm','syncCampaignItemPrivacy',['c','a']);
  assert.equal(retry.ok,true,retry.error);
  assert.equal(retry.migrated,0);
  assert.equal((await db.collection('campaigns/c/itemRequests').get()).size,1);
});

test('Phase 1.3: no browser may inject private details into public shop records',async()=>{
  await assertFails(setDoc(doc(user('alice'),'campaigns/c/systems/itemPublic'),{shops:[],playerItemRequests:[]}));
  await assertFails(setDoc(doc(user('gm'),'campaigns/c/systems/itemPublic'),{shops:[],playerItemRequests:[]}));
  await assertSucceeds(setDoc(doc(user('gm'),'campaigns/c/systems/itemPublic'),{
    version:'asteria-item-public-v1',shops:[],partyLoot:[],sharedStorages:[]
  }));
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c/systems/itemPublic'),{directTrades:[{note:'secret'}]}));
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/systems/itemPublic')));
});

test('Phase 1.3: failed trade acknowledgement cannot rewrite a settled request',async()=>{
  const created=await action('alice','createLiveItemRequest',['c','a','b','sword','give',{quantity:1}]);
  assert.equal(created.ok,true,created.error);
  const id=created.request.id;
  assert.equal((await action('bob','respondLiveItemRequest',['c','b',id,true,{}])).ok,true);
  const sent=await action('alice','acknowledgeLiveItemRequest',['c','a',id]);
  assert.equal(sent.ok,true,sent.error);
  const request=(await db.doc('campaigns/c/itemRequests/'+id).get()).data();
  assert.equal(request.senderNotice,'acknowledged');
  assert.equal((await action('bob','respondLiveItemRequest',['c','b',id,true,{}])).ok,false);
  assert.equal((await db.collection('campaigns/c/itemRequests').get()).size,1);
});

test('invitation preview discloses a summary; valid join grants membership',async()=>{
  const preview=await accessInvite(db,'eve','123456789012',false);assert.deepEqual(Object.keys(preview).sort(),['id','name','ucn']);
  assert.equal((await db.doc('campaigns/c').get()).data().playerUids.includes('eve'),false);
  await accessInvite(db,'eve','123456789012',true);
  await assertSucceeds(getDoc(doc(user('eve'),'campaigns/c')));
  assert.equal((await db.doc('campaigns/c').get()).data().roles.eve,'player');
});
test('server-owned staged membership is separate from legacy access',async()=>{
  const before=await db.doc('campaigns/c').get();
  const report=await stageLegacyMemberships(db,'gm','c',{write:true});
  assert.equal(report.staged,3);
  assert.equal((await db.doc('campaigns/c/members/gm').get()).data().role,'owner');
  assert.equal((await db.doc('campaigns/c/members/alice').get()).data().role,'player');
  assert.equal((await db.doc('campaigns/c/members/bob').get()).data().role,'player');
  assert.equal((await db.doc('campaigns/c').get()).data().membershipSchemaVersion,undefined);
  assert.deepEqual((await db.doc('campaigns/c').get()).data(),before.data());
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/members/alice')));
  await assertFails(getDoc(doc(user('gm'),'campaigns/c/members/alice')));
  await assertFails(setDoc(doc(user('alice'),'campaigns/c/members/alice'),{uid:'alice',role:'owner',status:'active'}));
  await assertFails(setDoc(doc(user('gm'),'campaigns/c/members/alice'),{uid:'alice',role:'owner',status:'active'}));
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/characters/a')));
  const again=await stageLegacyMemberships(db,'gm','c',{write:true});
  assert.equal(again.staged,0);
});
test('membership staging fails closed for nonowners and banned-user conflicts',async()=>{
  await assert.rejects(stageLegacyMemberships(db,'alice','c',{write:true}),/Only the campaign owner/);
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'player',status:'banned',revision:5});
  const report=await stageLegacyMemberships(db,'gm','c');
  assert.equal(report.canStage,false);
  await assert.rejects(stageLegacyMemberships(db,'gm','c',{write:true}),/blocked/);
  assert.equal((await db.doc('campaigns/c/members/alice').get()).data().status,'banned');
  assert.equal((await db.doc('campaigns/c/members/gm').get()).exists,false);
});
test('server UCN allocation reserves both identities and preserves legacy join',async()=>{
  const code='000000000789';
  const identity=await createCampaignIdentity(db,'gm','Test Citadel',{
    nextCode:()=>code,nextId:()=> 'camp-server-allocated'
  });
  assert.deepEqual(identity,{id:'camp-server-allocated',name:'Test Citadel',ucn:code});
  assert.equal((await db.doc('campaignDirectory/'+code).get()).data().campaignId,identity.id);
  assert.equal((await db.doc('campaignInvites/'+code).get()).data().ownerUid,'gm');
  await assertSucceeds(getDoc(doc(user('gm'),'campaigns/camp-server-allocated')));
  await assertFails(getDoc(doc(user('alice'),'campaigns/camp-server-allocated')));
  await assertFails(getDoc(doc(user('alice'),'campaignDirectory/'+code)));
  await assertFails(setDoc(doc(user('alice'),'campaignDirectory/000000001234'),{campaignId:'fake'}));
  assert.deepEqual(await previewCampaignUCN(db,'alice',code),{...identity,joinMode:'legacy'});
  const joined=await accessInvite(db,'alice',code,true);
  assert.equal(joined.roles.alice,'player');
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/camp-server-allocated')));
});
test('campaign UCN cannot be modified by owner or players after allocation',async()=>{
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c'),{ucn:'000000000000'}));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c'),{ucn:'000000000001'}));
  await assertSucceeds(updateDoc(doc(user('gm'),'campaigns/c'),{name:'Safe rename'}));
  assert.equal((await db.doc('campaigns/c').get()).data().ucn,'123456789012');
});
test('forged invites cannot grant campaign membership',async()=>{
  await db.doc('campaignInvites/999999999999').set({campaignId:'c',ownerUid:'eve',status:'active'});
  assert.equal(await accessInvite(db,'eve','999999999999',true),null);
});
test('two clients receive an update and unsubscribed clients stop receiving',async()=>{
  const first=user('alice'),second=user('bob');const values=[];
  let unsubscribe;
  const changed=new Promise((resolve,reject)=>{
    unsubscribe=onSnapshot(doc(second,'campaigns/c/characters/a'),snapshot=>{values.push(snapshot.data().name);if(snapshot.data().name==='Updated')resolve();},reject);
  });
  await updateDoc(doc(first,'campaigns/c/characters/a'),{name:'Updated'});
  await Promise.race([changed,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Listener timed out')),5000))]);
  unsubscribe();const count=values.length;
  await updateDoc(doc(first,'campaigns/c/characters/a'),{name:'Later'});
  await new Promise(resolve=>setTimeout(resolve,100));assert.equal(values.length,count);
});

test('private Account avatars are owner-only, size and MIME restricted',async()=>{
  const path='users/alice/profile/avatar';
  const alice=env.authenticatedContext('alice').storage();
  const bob=env.authenticatedContext('bob').storage();
  await assertFails(getBytes(ref(bob,path)));
  await assertFails(uploadBytes(ref(bob,path),new Uint8Array([1,2,3]),{contentType:'image/webp'}));
  await assertFails(uploadBytes(ref(alice,path),new Uint8Array([1]),{contentType:'image/svg+xml'}));
  await assertFails(uploadBytes(ref(alice,path),new Uint8Array(2*1024*1024+1),{contentType:'image/webp'}));
  await assertSucceeds(uploadBytes(ref(alice,path),new Uint8Array([1,2,3]),{contentType:'image/webp'}));
  await assertSucceeds(getBytes(ref(alice,path)));
  await assertFails(getBytes(ref(bob,path)));
  await assertFails(deleteObject(ref(bob,path)));
  await assertSucceeds(deleteObject(ref(alice,path)));
});
test('gallery reads require ownership or campaign membership; uploads enforce MIME',async()=>{
  const path='users/alice/characters/a/gallery/photo.png';
  const owner=env.authenticatedContext('alice').storage();
  await assertSucceeds(uploadBytes(ref(owner,path),new Uint8Array([137,80,78,71]),{contentType:'image/png',customMetadata:{campaignId:'c'}}));
  await assertSucceeds(getBytes(ref(env.authenticatedContext('bob').storage(),path)));
  await assertFails(getBytes(ref(env.authenticatedContext('eve').storage(),path)));
  await assertFails(uploadBytes(ref(env.authenticatedContext('bob').storage(),path),new Uint8Array([1]),{contentType:'image/png'}));
  await assertFails(uploadBytes(ref(owner,'users/alice/characters/a/gallery/file.html'),new Uint8Array([1]),{contentType:'text/html'}));
  await deleteObject(ref(owner,path));
});
test('campaign artwork permissions allow GM upload and member read only',async()=>{
  const path='campaigns/c/artwork/cover.png';
  const gm=env.authenticatedContext('gm').storage();
  await assertSucceeds(uploadBytes(ref(gm,path),new Uint8Array([137,80,78,71]),{contentType:'image/png'}));
  await assertSucceeds(getBytes(ref(env.authenticatedContext('alice').storage(),path)));
  await assertFails(getBytes(ref(env.authenticatedContext('eve').storage(),path)));
  await assertFails(uploadBytes(ref(env.authenticatedContext('alice').storage(),'campaigns/c/artwork/player.png'),new Uint8Array([1]),{contentType:'image/png'}));
  await assertFails(uploadBytes(ref(gm,'campaigns/c/artwork/unsafe.svg'),new Uint8Array([1]),{contentType:'image/svg+xml'}));
  await assertSucceeds(deleteObject(ref(gm,path)));
});
for(const membershipSchemaVersion of [1,2]){
  test(`WEBM battle map bytes and projections follow campaign membership schema ${membershipSchemaVersion}`,async t=>{
    const campaignId=`battle-map-v${membershipSchemaVersion}`;
    const mapId='00000000-0000-4000-8000-000000000001';
    const mapPath=`campaigns/${campaignId}/battleMaps/${mapId}`;
    const sharedPath=`campaigns/${campaignId}/battleMapsPublic/${mapId}`;
    const storagePath=`${mapPath}/scene.webm`;
    const storage=uid=>(uid?env.authenticatedContext(uid):env.unauthenticatedContext()).storage();
    const readBytes=uid=>getBytes(ref(storage(uid),storagePath));
    const campaignRef=db.doc(`campaigns/${campaignId}`);
    await campaignRef.set({ownerUid:'gm',membershipSchemaVersion,
      gmUids:['co-gm'],playerUids:membershipSchemaVersion===1?['player']:['removed']});
    if(membershipSchemaVersion===2){
      for(const [uid,role,status] of [['co-gm','co-gm','active'],['player','player','active'],['removed','player','removed']])
        await campaignRef.collection('members').doc(uid).set({uid,campaignId,role,status});
    }
    const record=doc(user('gm'),mapPath);
    const payload=Uint8Array.of(0x1a,0x45,0xdf,0xa3);
    const object=ref(storage('gm'),storagePath);
    await assertSucceeds(setDoc(record,{id:mapId,campaignId,name:'Cavern Preview',visibility:'gm',
      contentType:'video/webm',kind:'video',storagePath,width:1920,height:1080,createdBy:'gm',
      createdAt:Timestamp.now(),updatedAt:Timestamp.now(),gridColumns:2,gridRows:2,gridOpacity:40,
      gridVisible:true,fogEnabled:true,fogCells:'1000',tokens:[
        {id:'secret',label:'Ambush',kind:'marker',visibility:'gm',x:25,y:25}
      ]}));
    await assertSucceeds(uploadBytes(object,payload,{contentType:'video/webm'}));
    t.after(()=>deleteObject(object));
    for(const uid of ['gm','co-gm']){
      assert.equal((await assertSucceeds(getDoc(doc(user(uid),mapPath)))).data().storagePath,storagePath);
      assert.deepEqual(new Uint8Array(await assertSucceeds(readBytes(uid))),payload);
    }
    for(const uid of ['player','removed','outsider',null])await assertFails(readBytes(uid));

    await assertSucceeds(updateDoc(record,{visibility:'players',updatedAt:Timestamp.now()}));
    await synchronizeBattleMapPresentation(db,campaignId,mapId);
    const shared=await assertSucceeds(getDoc(doc(user('player'),sharedPath)));
    assert.equal(shared.data().contentType,'video/webm');
    assert.equal(shared.data().storagePath,undefined);
    assert.deepEqual(shared.data().tokens,[]);
    await assertFails(getDoc(doc(user('player'),mapPath)));
    assert.deepEqual(new Uint8Array(await assertSucceeds(readBytes('player'))),payload);
    for(const uid of ['removed','outsider',null])await assertFails(readBytes(uid));
    if(membershipSchemaVersion===2){
      await campaignRef.collection('members').doc('player').update({status:'removed'});
      await assertFails(readBytes('player'));
    }
  });
}
test('GM campaign artwork updates cannot alter gameplay or owner fields',async()=>{
  const gm=user('gm');
  const image='https://example.org/campaign.webp';
  await assertSucceeds(updateDoc(doc(gm,'campaigns/c'),{image,imagePath:'campaigns/c/artwork/cover.webp'}));
  const newImage='https://example.org/other.webp';
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c'),{image:newImage,imagePath:'campaigns/c/artwork/player.webp'}));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c'),{ownerUid:'alice'}));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c'),{party:['hijacked']}));
});
test('owner can link a new private character atomically; cannot delete and reimport live state',async()=>{
  const own=user('alice');await setDoc(doc(own,'users/alice/characters/new'),sheet('new','alice'));
  const batch=writeBatch(own);batch.set(doc(own,'campaigns/c/characters/new'),sheet('new','alice'));
  batch.update(doc(own,'campaigns/c'),{lastLinkedCharacterId:'new',party:['a','b','new'],'players.alice.characterIds':['a','new'],'characters.new':{ownerUid:'alice'},'playerCharacterLinks.new':'alice'});
  await assertSucceeds(batch.commit());
  const deletion=writeBatch(own);deletion.delete(doc(own,'campaigns/c/characters/new'));await assertFails(deletion.commit());
});
test('browser link imports a newly forged second character for a player and a GM',async()=>{
  for(const uid of ['alice','gm']) {
    const own=user(uid),character={...sheet(`ty-${uid}`,uid),sharedCampaignId:'',linkedCampaignIds:[],name:'Ty',klass:'Artificer / Bloodhunter',campaign:'Unassigned'};
    await setDoc(doc(own,`users/${uid}/characters/${character.id}`),character);
    const linked=await browserCampaignLink(own,uid)('c',character);
    assert.ok(linked.party.includes(character.id));
    assert.equal((await getDoc(doc(own,`campaigns/c/characters/${character.id}`))).data().ownerUid,uid);
  }
});
test('browser link handles a Forge save still pending when campaign linking starts',async()=>{
  const own=user('alice'),character={...sheet('ty','alice'),sharedCampaignId:'',linkedCampaignIds:[],name:'Ty'};
  const linked=await browserCampaignLink(own,'alice')('c',character);
  assert.ok(linked.party.includes('ty'));
  assert.equal((await getDoc(doc(own,'users/alice/characters/ty'))).data().sharedCampaignId,'c');
});
test('browser link supports older campaigns without optional roster maps',async()=>{
  await db.doc('campaigns/c').update({players:FieldValue.delete(),characters:FieldValue.delete(),playerCharacterLinks:FieldValue.delete()});
  const own=user('alice'),character={...sheet('ty','alice'),sharedCampaignId:'',linkedCampaignIds:[],name:'Ty'};
  await setDoc(doc(own,'users/alice/characters/ty'),character);
  assert.ok((await browserCampaignLink(own,'alice')('c',character)).party.includes('ty'));
});
test('browser link is idempotent, preserves the first PC and refuses foreign ownership',async()=>{
  const own=user('alice'),link=browserCampaignLink(own,'alice');
  const before=(await db.doc('campaigns/c/characters/a').get()).data();
  const character={...sheet('ty','alice'),sharedCampaignId:'',linkedCampaignIds:[],name:'Ty'};
  await link('c',character);
  await db.doc('users/alice/characters/ty').update({hp:[4,10],inventory:[{id:'gift',qty:3}]});
  await link('c',character);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data(),before);
  assert.deepEqual((await db.doc('users/alice/characters/ty').get()).data().hp,[4,10]);
  assert.equal((await db.doc('users/alice/characters/ty').get()).data().inventory[0].id,'gift');
  assert.equal((await db.doc('campaigns/c').get()).data().party.filter(id=>id==='ty').length,1);
  await assert.rejects(browserCampaignLink(user('gm'),'gm')('c',character),/Only the character owner/);
  await assert.rejects(browserCampaignLink(user('eve'),'eve')('c',{...character,ownerUid:'eve'}));
});
test('unassigned dashboard subscription reads only its authenticated owner and rejects stale foreign mirrors',async()=>{
  await db.doc('users/alice/characters/ty').set({id:'ty',ownerUid:'alice',name:'Ty'});
  await db.doc('users/gm/characters/a').set({...sheet('a','gm')});
  const read=(uid,id)=>new Promise((resolve,reject)=>{
    let stop=()=>{};
    const timeout=setTimeout(()=>{stop();reject(new Error('Owner subscription timed out'));},5000);
    stop=browserOwnedSubscription(user(uid),uid)(id,value=>{stop();clearTimeout(timeout);resolve(value);},error=>{stop();clearTimeout(timeout);reject(error);});
  });
  assert.equal((await read('alice','ty')).name,'Ty');
  assert.equal(await read('bob','ty'),null);
  assert.equal(await read('gm','ty'),null);
  assert.equal(await read('gm','a'),null);
});
test('loot rewards cannot be acknowledged or claimed twice directly',async()=>{
  await db.doc('campaigns/c/events/loot').set({type:'loot-reward',targetCharacterId:'a',targetOwnerUid:'alice',acknowledged:false,status:'delivered',payload:{item:{name:'Gem',qty:1,marketPrice:100,marketValue:50}}});
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/events/loot'),{status:'accepted',acknowledged:true,acknowledgedBy:'alice'}));
  const first=await action('alice','resolveLootReward',['c','a','loot','inventory','bag']);assert.equal(first.ok,true,first.error);
  const second=await action('alice','resolveLootReward',['c','a','loot','inventory','bag']);assert.equal(second.applied,false);
});

test('callable transport rejects unauthenticated callers and accepts Firebase Auth users',async()=>{
  const {initializeApp:clientApp,deleteApp:deleteClient}=await import('firebase/app');
  const {getAuth,connectAuthEmulator,signInAnonymously,signOut}=await import('firebase/auth');
  const {getFunctions,connectFunctionsEmulator,httpsCallable}=await import('firebase/functions');
  // Exercise the production onCall wrapper over local TCP. The full Functions
  // emulator uses Unix sockets unavailable in some hosted development sandboxes.
  const {default:express}=await import('express');
  const {asteriaAction}=await import('../functions/index.mjs');
  const http=express();http.use(express.json());
  http.post('/demo-asteria/us-central1/asteriaAction',asteriaAction);
  const server=await new Promise(resolve=>{const value=http.listen(0,'127.0.0.1',()=>resolve(value));});
  const app=clientApp({projectId,apiKey:'demo-key',appId:'demo-app'},'callable-test');
  try {
    const auth=getAuth(app);connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
    const functions=getFunctions(app,'us-central1');connectFunctionsEmulator(functions,'127.0.0.1',server.address().port);
    const call=httpsCallable(functions,'asteriaAction');
    await assert.rejects(call({action:'updateCampaignCharacterResource',args:['c','a','hp',-1],requestId:'unauth'}),error=>error.code==='functions/unauthenticated');
    const {user:authed}=await signInAnonymously(auth);
    await db.doc('campaigns/c').update({playerUids:['alice','bob',authed.uid]});
    await db.doc('campaigns/c/characters/authed').set(sheet('authed',authed.uid));
    const result=await call({action:'updateCampaignCharacterResource',args:['c','authed','hp',-1],requestId:'transport'});
    assert.equal(result.data.ok,true,result.data.error);
    assert.deepEqual((await db.doc('campaigns/c/characters/authed').get()).data().hp,[7,10]);
    await signOut(auth);
  } finally {await deleteClient(app);await new Promise(resolve=>server.close(resolve));}
});

test('Phase 2.3: shop checkout rejects partial fulfilment and stale quotes without charging the player',async()=>{
  await db.doc('campaigns/c/systems/itemEcosystem').set({
    shops:[{id:'merchant',status:'open',buyModifier:1,sellModifier:1,currencyCopper:500,stock:[
      {qty:2,item:{name:'Health Potion',definitionId:'base:potion',material:'Glass',marketPrice:0.3,marketValue:0.1}}
    ]}]
  });
  const before=(await db.doc('campaigns/c/characters/a').get()).data();
  const failed=await action('alice','buyLiveShopItem',['c','a','merchant',0,3]);
  assert.equal(failed.ok,false);assert.match(failed.error,/stock/i);
  const stale=await action('alice','buyLiveShopItem',['c','a','merchant',0,1,{unitPriceCopper:35}]);
  assert.equal(stale.ok,false);assert.match(stale.error,/price changed/i);
  const variant=await action('alice','buyLiveShopItem',['c','a','merchant',0,1,{variantKey:'not-the-item'}]);
  assert.equal(variant.ok,false);assert.match(variant.error,/item changed/i);
  const unchanged=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.deepEqual(unchanged.coins,before.coins);
  assert.deepEqual(unchanged.inventory,before.inventory);
  assert.equal((await db.doc('campaigns/c/systems/itemEcosystem').get()).data().shops[0].stock[0].qty,2);
  const success=await action('alice','buyLiveShopItem',['c','a','merchant',0,2,{unitPriceCopper:30}]);
  assert.equal(success.ok,true,success.error);
  assert.equal(success.quantity,2);assert.equal(success.cost,60);
  const after=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(after.coins.copper,40);
  assert.equal((await db.doc('campaigns/c/systems/itemEcosystem').get()).data().shops[0].stock[0].qty,0);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,after.inventory);
  assert.equal((await db.doc('campaigns/c/systems/itemPublic').get()).data().shops[0].stock[0].qty,0);
  assert.equal((await action('alice','buyLiveShopItem',['c','a','merchant',0,1])).ok,false);
});

test('Phase 2.3: shop sale never combines the same named item with different quality or material',async()=>{
  const item={id:'sword',instanceId:'sword',name:'Sword',definitionId:'base:sword',
    qty:2,material:'Mithril',quality:'Superior',enchantments:[{name:'Winterbite',rank:2}],
    marketValue:0.1,marketPrice:0.5,storageId:'bag',storageSlot:0};
  for(const path of ['campaigns/c/characters/a','users/alice/characters/a'])
    await db.doc(path).update({inventory:[item]});
  await db.doc('campaigns/c/systems/itemEcosystem').set({shops:[{
    id:'smith',status:'open',buyModifier:1,sellModifier:1,currencyCopper:200,
    stock:[{qty:4,item:{name:'Sword',definitionId:'base:sword',material:'Iron',
      quality:'Common',marketValue:0.1,marketPrice:0.5}}]
  }]});
  const sold=await action('alice','sellLiveShopItem',['c','a','smith','sword',2,{unitPriceCopper:10}]);
  assert.equal(sold.ok,true,sold.error);assert.equal(sold.quantity,2);assert.equal(sold.value,20);
  const shop=(await db.doc('campaigns/c/systems/itemEcosystem').get()).data().shops[0];
  assert.equal(shop.stock.length,2);
  assert.equal(shop.stock[0].qty,4);
  assert.equal(shop.stock[1].qty,2);
  assert.equal(shop.stock[1].item.material,'Mithril');
  assert.equal(shop.stock[1].item.quality,'Superior');
  assert.deepEqual(shop.stock[1].item.enchantments,[{name:'Winterbite',rank:2}]);
  assert.equal(shop.stock[1].item.ownerUid,undefined);
  assert.equal(shop.stock[1].item.storageId,undefined);
  const shared=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(shared.inventory.length,0);
  assert.equal(Number(shared.coins.silver||0)*100+Number(shared.coins.copper||0),120);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,shared.inventory);
  assert.equal((await db.doc('campaigns/c/systems/itemPublic').get()).data().shops[0].stock.length,2);
  assert.equal((await action('alice','sellLiveShopItem',['c','a','smith','sword',1])).ok,false);
});

test('Phase 2.3: compatible shop variants stack while differing enchantments remain separate',async()=>{
  const sharedItem={id:'sword',instanceId:'sword',name:'Sword',definitionId:'base:sword',
    material:'Iron',quality:'Common',marketValue:0.1,marketPrice:0.5,qty:2,storageId:'bag',storageSlot:0};
  for(const path of ['campaigns/c/characters/a','users/alice/characters/a'])
    await db.doc(path).update({inventory:[sharedItem]});
  const stocked={...sharedItem,qty:1,location:'shop'};
  for(const key of ['instanceId','storageId','storageSlot'])delete stocked[key];
  await db.doc('campaigns/c/systems/itemEcosystem').set({shops:[{
    id:'smith',status:'open',buyModifier:1,sellModifier:1,currencyCopper:100,stock:[{qty:3,item:stocked}]
  }]});
  const one=await action('alice','sellLiveShopItem',['c','a','smith','sword',1]);
  assert.equal(one.ok,true,one.error);
  const stock=(await db.doc('campaigns/c/systems/itemEcosystem').get()).data().shops[0].stock;
  assert.equal(stock.length,1);
  assert.equal(stock[0].qty,4);
  const remaining=(await db.doc('campaigns/c/characters/a').get()).data().inventory[0];
  assert.equal(remaining.qty,1);
  assert.equal((await db.doc('users/alice/characters/a').get()).data().inventory[0].qty,1);
});

test('Phase 2.3: insufficient buyer funds, merchant funds and visitor restrictions roll back atomically',async()=>{
  const item={id:'sword',name:'Sword',definitionId:'base:sword',marketValue:1,marketPrice:2,qty:2,storageId:'bag',storageSlot:0};
  for(const path of ['campaigns/c/characters/a','users/alice/characters/a'])
    await db.doc(path).update({inventory:[item]});
  await db.doc('campaigns/c/systems/itemEcosystem').set({shops:[{
    id:'shop',status:'open',visitorCharacterIds:['b'],buyModifier:1,sellModifier:1,currencyCopper:5,
    stock:[{qty:1,item:{name:'Ring',marketValue:1,marketPrice:2}}]
  }]});
  const visitor=await action('alice','sellLiveShopItem',['c','a','shop','sword']);
  assert.equal(visitor.ok,false);assert.match(visitor.error,/visiting/i);
  const shopState=(await db.doc('campaigns/c/systems/itemEcosystem').get()).data();
  shopState.shops[0].visitorCharacterIds=[];
  await db.doc('campaigns/c/systems/itemEcosystem').set(shopState);
  const unaffordable=await action('alice','buyLiveShopItem',['c','a','shop',0,1]);
  assert.equal(unaffordable.ok,false);assert.match(unaffordable.error,/currency/i);
  const poorMerchant=await action('alice','sellLiveShopItem',['c','a','shop','sword',1]);
  assert.equal(poorMerchant.ok,false);assert.match(poorMerchant.error,/afford/i);
  const shop=(await db.doc('campaigns/c/systems/itemEcosystem').get()).data().shops[0];
  assert.equal(shop.currencyCopper,5);
  assert.equal(shop.stock[0].qty,1);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory[0].qty,2);
  assert.equal((await db.doc('users/alice/characters/a').get()).data().inventory[0].qty,2);
});

test('shop purchase updates stock and currency and rejects exhausted stock',async()=>{
  await db.doc('campaigns/c/systems/itemEcosystem').set({shops:[{id:'shop',status:'open',buyModifier:1,currencyCopper:1000,stock:[{qty:1,item:{name:'Gem',marketPrice:0.1,marketValue:0.05}}]}]});
  const first=await action('alice','buyLiveShopItem',['c','a','shop',0,1]);assert.equal(first.ok,true,first.error);
  assert.equal((await action('alice','buyLiveShopItem',['c','a','shop',0,1])).ok,false);
  const sheet=(await db.doc('campaigns/c/characters/a').get()).data();assert.equal(sheet.coins.copper,90);
});
test('CP, talents, currency, rest, and organization commands execute against canonical state',async()=>{
  await db.doc('campaigns/c/characters/a').update({klass:'Ranger',tp:20,cp:4,characteristics:{strength:1,wisdom:1}});
  for(const [name,args] of [
    ['spendCharacteristicPoints',['c','a','strength',1]],
    ['spendCharacteristicAllocations',['c','a',{wisdom:1}]],
    ['purchaseTalentRank',['c','a',{name:'Animal Companion',tier:5,maxRank:100}]],
    ['updateCampaignCharacterCurrency',['c','a','copper',5]],
    ['takeCampaignCharacterRest',['c','a','short',{}]],
    ['createPartyOrganization',['c','a',{name:'Party'}]],
    ['updateCharacterInventory',['c','a',{type:'create-storage',name:'Pack',rows:2,cols:2}]]
  ]) {const result=await action('alice',name,args);assert.equal(result.ok,true,name+': '+result.error);}
});


test('Forge owner query returns own sheet while GM retains linked campaign access',async()=>{
  await db.doc('users/gm/characters/own').set({id:'own',ownerUid:'gm'});
  await db.doc('users/gm/characters/stale').set({id:'stale',ownerUid:'alice'});
  const own=await assertSucceeds(getDocs(query(collection(user('gm'),'users/gm/characters'),where('ownerUid','==','gm'))));
  assert.deepEqual(own.docs.map(record=>record.id),['own']);
  await assertSucceeds(getDoc(doc(user('gm'),'campaigns/c/characters/a')));
  await assertFails(getDoc(doc(user('gm'),'users/alice/characters/a')));
  const player=await assertSucceeds(getDocs(query(collection(user('alice'),'users/alice/characters'),where('ownerUid','==','alice'))));
  assert.deepEqual(player.docs.map(record=>record.id),['a']);
});
test('GM cannot read an unrelated character using either private or campaign path',async()=>{
  await db.doc('campaigns/other').set({...campaign,ownerUid:'other-gm',gmUids:[],roles:{eve:'player'},playerUids:['eve']});
  await db.doc('campaigns/other/characters/e').set(sheet('e','eve'));
  await db.doc('users/eve/characters/e').set(sheet('e','eve'));
  await assertFails(getDoc(doc(user('gm'),'campaigns/other/characters/e')));
  await assertFails(getDoc(doc(user('gm'),'users/eve/characters/e')));
});
test('private Forge writes and deletion are owner only; recursive rules cannot bypass owner validation',async()=>{
  await assertFails(setDoc(doc(user('gm'),'users/gm/characters/foreign'),{id:'foreign',ownerUid:'alice'}));
  await assertFails(setDoc(doc(user('gm'),'users/gm/characters/a'),sheet('a','gm')));
  await assertFails(updateDoc(doc(user('gm'),'users/alice/characters/a'),{name:'Hijacked'}));
  await assertFails(deleteDoc(doc(user('gm'),'users/alice/characters/a')));
  await assertSucceeds(updateDoc(doc(user('alice'),'users/alice/characters/a'),{name:'My character'}));
  await assertFails(updateDoc(doc(user('alice'),'users/alice/characters/a'),{ownerUid:'gm'}));
  await assertSucceeds(deleteDoc(doc(user('alice'),'users/alice/characters/a')));
});
test('GM campaign edits preserve ownership and callable actions cannot impersonate a player',async()=>{
  await assertSucceeds(updateDoc(doc(user('gm'),'campaigns/c/characters/a'),{hp:[9,10]}));
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c/characters/a'),{ownerUid:'gm'}));
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c/characters/a'),{sourceCharacterId:'other'}));
  assert.equal((await action('gm','updateCampaignCharacterResource',['c','a','hp',1])).ok,false);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().ownerUid,'alice');
});


test('unlinked owner sheets and existing account settings still save normally',async()=>{
  const own=user('gm');
  await assertSucceeds(setDoc(doc(own,'users/gm/characters/own'),{id:'own',ownerUid:'gm',name:'New Character'}));
  await assertSucceeds(updateDoc(doc(own,'users/gm/characters/own'),{name:'Updated'}));
  await assertSucceeds(setDoc(doc(own,'users/gm/settings/appState'),{selected:'own'}));
  await assertSucceeds(setDoc(doc(own,'users/gm'),{characters:['own']}));
});

const reviewQuest=(patch={})=>({id:'rescue',title:'Rescue villagers',status:'Active',requiresGMApproval:true,objectives:[{id:'villagers',text:'Rescue villagers',target:3}],progress:{},reward:{xp:2000,currency:{key:'gold',amount:2},items:[{name:'Quest Potion',qty:1}]},...patch});
const seedQuest=async quest=>{
 await db.doc('campaigns/c/characters/a').update({quests:[quest]});
 await db.doc('users/alice/characters/a').update({quests:[quest]});
};
const liveSheet=async()=>(await db.doc('campaigns/c/characters/a').get()).data();
// A 2,000 XP reward takes the level-one fixture to level two with 0 XP remaining.
const assertQuestXP=character=>{assert.equal(character.level,2);assert.equal(character.xp,0);assert.equal(character.cp,5);assert.equal(character.tp,5);};
test('quest submission gives no rewards; concurrent GM approvals award once to the real owner and notify listeners',async()=>{
 await seedQuest(reviewQuest());
 assert.equal((await action('alice','updateCharacterQuest',['c','a','rescue','Completed'])).ok,false);
 assert.equal((await action('alice','updateCharacterQuest',['c','a','rescue','Awaiting Review'])).ok,false);
 assert.equal((await action('bob','updateQuestProgress',['c','a','rescue',{objectiveId:'villagers',current:3}])).ok,false);
 await assertFails(updateDoc(doc(user('alice'),'campaigns/c/characters/a'),{quests:[reviewQuest({status:'Completed'})]}));
 const progress=await action('alice','updateQuestProgress',['c','a','rescue',{objectiveId:'villagers',current:3}]);assert.equal(progress.ok,true,progress.error);
 const submit=await action('alice','updateCharacterQuest',['c','a','rescue','Awaiting Review']);assert.equal(submit.ok,true,submit.error);
 const submitted=await liveSheet();assert.equal(submitted.xp,0);assert.equal(submitted.coins.gold,undefined);assert.equal(submitted.inventory.length,1);
 const observed=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{unsubscribe();reject(new Error('Quest snapshot timed out'));},10000);const unsubscribe=onSnapshot(doc(user('alice'),'campaigns/c/characters/a'),snapshot=>{if(snapshot.data()?.quests?.[0]?.status==='Completed'){clearTimeout(timer);unsubscribe();resolve(snapshot.data());}},reject);});
 const results=await Promise.all([action('gm','reviewCharacterQuest',['c','a','rescue','Completed','Village saved']),action('gm','reviewCharacterQuest',['c','a','rescue','Completed','Village saved'])]);
 assert.ok(results.every(result=>result.ok),JSON.stringify(results));assert.equal(results.filter(result=>result.rewardApplied).length,1);
 const live=await observed;const own=(await db.doc('users/alice/characters/a').get()).data();
 assertQuestXP(live);assert.equal(live.coins.gold,2);assert.equal(live.inventory.filter(item=>item.name==='Quest Potion').reduce((n,item)=>n+item.qty,0),1);
 assert.equal(live.quests[0].rewardStatus,'claimed');assert.equal(live.ownerUid,'alice');assert.deepEqual(own.quests,live.quests);assert.equal(own.xp,live.xp);
 assert.equal((await db.doc('users/gm/characters/a').get()).exists,false);
 const events=await db.collection('campaigns/c/events').where('type','==','quest-updated').get();assert.ok(events.size>0);assert.equal(events.docs[0].data().targetOwnerUid,'alice');
});
test('GM review requires an actual character link and never unlocks other player actions',async()=>{
 await seedQuest(reviewQuest({status:'Awaiting Review',progress:{villagers:3}}));
 for(const uid of ['alice','bob','eve'])assert.equal((await action(uid,'reviewCharacterQuest',['c','a','rescue','Completed'])).ok,false);
 assert.equal((await action('gm','updateCampaignCharacterResource',['c','a','hp',1])).ok,false);
 await db.doc('campaigns/c').update({'playerCharacterLinks.a':FieldValue.delete(),'characters.a':FieldValue.delete(),'players.alice.characterIds':[]});
 assert.equal((await action('gm','reviewCharacterQuest',['c','a','rescue','Completed'])).ok,false);assert.equal((await liveSheet()).xp,0);
 await db.doc('campaigns/c').update({'playerCharacterLinks.a':'bob','characters.a.ownerUid':'alice'});
 assert.equal((await action('gm','reviewCharacterQuest',['c','a','rescue','Completed'])).ok,false);
});
test('invalid progress, reward injection, closed edits and inactive-session player edits are rejected',async()=>{
 await seedQuest(reviewQuest());
 for(const patch of [{objectiveId:'villagers',current:4},{objectiveId:'villagers',current:1.5},{objectiveId:'villagers',current:3,reward:{xp:99999}},{tracked:true,status:'Completed'}])assert.equal((await action('alice','updateQuestProgress',['c','a','rescue',patch])).ok,false);
 await db.doc('campaigns/c/liveSession/current').update({status:'paused'});
 assert.equal((await action('alice','updateQuestProgress',['c','a','rescue',{tracked:true}])).ok,false);
 const fail=await action('gm','reviewCharacterQuest',['c','a','rescue','Failed','The second dawn has passed']);assert.equal(fail.ok,true,fail.error);assert.equal((await liveSheet()).xp,0);
 const reopen=await action('gm','reviewCharacterQuest',['c','a','rescue','Active','Try a different route']);assert.equal(reopen.ok,true,reopen.error);
});
test('legacy self completion still awards once, and tracking alone cannot claim an old reward',async()=>{
 await seedQuest(reviewQuest({requiresGMApproval:false,status:'Completed',objectives:[]}));
 const tracked=await action('alice','updateQuestProgress',['c','a','rescue',{tracked:true}]);assert.equal(tracked.ok,true,tracked.error);assert.equal((await liveSheet()).xp,0);
 const first=await action('alice','updateCharacterQuest',['c','a','rescue','Completed']);assert.equal(first.ok,true,first.error);assert.equal(first.rewardApplied,true);
 const second=await action('alice','updateCharacterQuest',['c','a','rescue','Completed']);assert.equal(second.ok,true,second.error);assert.equal(second.rewardApplied,false);assertQuestXP(await liveSheet());
});
test('full inventory aborts all quest rewards and approval; retry succeeds after making room',async()=>{
 await seedQuest(reviewQuest({status:'Awaiting Review',progress:{villagers:3}}));
 await db.doc('campaigns/c/characters/a').update({storages:[{id:'bag',name:'Bag',rows:1,cols:1,maxSlots:1}]});
 const failed=await action('gm','reviewCharacterQuest',['c','a','rescue','Completed']);assert.equal(failed.ok,false);assert.match(failed.error,/full|space/i);
 const unchanged=await liveSheet();assert.equal(unchanged.xp,0);assert.equal(unchanged.coins.gold,undefined);assert.equal(unchanged.quests[0].status,'Awaiting Review');assert.equal(unchanged.quests[0].rewardStatus,undefined);
 await db.doc('campaigns/c/characters/a').update({inventory:[]});
 const retry=await action('gm','reviewCharacterQuest',['c','a','rescue','Completed']);assert.equal(retry.ok,true,retry.error);assertQuestXP(await liveSheet());
});
test('GM review rejects a mismatched private owner and does not create deleted private characters',async()=>{
 await seedQuest(reviewQuest({status:'Awaiting Review',progress:{villagers:3}}));
 await db.doc('users/alice/characters/a').update({ownerUid:'bob'});
 assert.equal((await action('gm','reviewCharacterQuest',['c','a','rescue','Completed'])).ok,false);
 await db.doc('users/alice/characters/a').delete();
 const result=await action('gm','reviewCharacterQuest',['c','a','rescue','Completed']);assert.equal(result.ok,true,result.error);
 assert.equal((await db.doc('users/alice/characters/a').get()).exists,false);assert.equal((await db.doc('users/gm/characters/a').get()).exists,false);
});

test('class talent purchases normalize Forge classes, charge once under concurrency, and mirror Mana Well',async()=>{
  await db.doc('campaigns/c/characters/a').update({klass:{title:'Spellblade'},tp:50,mp:[50,100]});
  const args=['c','a',{id:'spellblade:mana-well',expectedRank:0,cost:0,maxRank:100}];
  const results=await Promise.all([action('alice','purchaseTalentRank',args,'talent-once'),action('alice','purchaseTalentRank',args,'talent-once')]);
  results.forEach(r=>assert.equal(r.ok,true,r.error));
  const saved=(await db.doc('campaigns/c/characters/a').get()).data(),mirror=(await db.doc('users/alice/characters/a').get()).data();
  assert.equal(saved.tp,47);assert.equal(saved.talents['Mana Well'].rank,1);assert.deepEqual(saved.mp,[250,300]);assert.deepEqual(mirror.mp,saved.mp);
  assert.equal((await action('alice','purchaseTalentRank',args,'stale-rank')).ok,false);
  await action('alice','refreshCharacterTalents',['c','a']);assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data().mp,[250,300]);
});
test('Talent Firebase persistence: purchase survives reload and owner mirror remains identical',async()=>{
  const campaignRef=db.doc('campaigns/c/characters/a'),privateRef=db.doc('users/alice/characters/a');
  await campaignRef.update({klass:'Spellblade',tp:50,level:50,mp:[50,100]});
  const response=await action('alice','purchaseTalentRank',['c','a',{id:'spellblade:mana-well',expectedRank:0}],'talent-persistence-purchase');
  assert.equal(response.ok,true,response.error);
  const first=(await campaignRef.get()).data();
  const persisted=(await privateRef.get()).data();
  assert.equal(first.talents['Mana Well'].rank,1);
  assert.equal(first.tp,47);
  assert.deepEqual(persisted.talents,first.talents);
  assert.equal(persisted.tp,first.tp);
  assert.equal(persisted.coreRevision,first.coreRevision);
  const refreshed=await action('alice','refreshCharacterTalents',['c','a'],'talent-persistence-refresh');
  assert.equal(refreshed.ok,true,refreshed.error);
  const reopened=(await campaignRef.get()).data(),ownerCopy=(await privateRef.get()).data();
  assert.equal(reopened.talents['Mana Well'].rank,1);
  assert.deepEqual(ownerCopy.talents,reopened.talents);
  assert.deepEqual(ownerCopy.mp,reopened.mp);
  assert.equal(ownerCopy.coreRevision,reopened.coreRevision);
  const retry=await action('alice','purchaseTalentRank',['c','a',{id:'spellblade:mana-well',expectedRank:0}],'talent-persistence-stale');
  assert.equal(retry.ok,false);
  assert.equal((await campaignRef.get()).data().tp,47);
});
test('Talent Firebase persistence: foreign owners, paused sessions and unpublished specialisations cannot mutate records',async()=>{
  const campaignRef=db.doc('campaigns/c/characters/a'),privateRef=db.doc('users/alice/characters/a');
  await campaignRef.update({klass:'Spellblade',level:60,tp:60,primaryClass:'Spellblade'});
  const before=(await campaignRef.get()).data(),mirrorBefore=(await privateRef.get()).data();
  const foreign=await action('bob','purchaseTalentRank',['c','a',{id:'spellblade:mana-well',expectedRank:0}]);
  assert.equal(foreign.ok,false);
  const unpublished=await action('alice','chooseClassSpecialisation',['c','a',{className:'Spellblade',specialisationId:'not-authored'}]);
  assert.equal(unpublished.ok,false);
  const unselected=await action('alice','claimSpecialisationMilestone',['c','a',{className:'Spellblade',milestone:50,talentId:'fake',bonusType:'skill',bonusKey:'Perception'}]);
  assert.equal(unselected.ok,false);
  await db.doc('campaigns/c/liveSession/current').update({status:'paused'});
  const paused=await action('alice','purchaseTalentRank',['c','a',{id:'spellblade:mana-well',expectedRank:0}]);
  assert.equal(paused.ok,false);
  const after=(await campaignRef.get()).data(),mirrorAfter=(await privateRef.get()).data();
  assert.deepEqual(after,before);
  assert.deepEqual(mirrorAfter,mirrorBefore);
});
test('different simultaneous purchase requests cannot buy an unintended second rank',async()=>{
  await db.doc('campaigns/c/characters/a').update({classInfo:{classes:[{slug:'spellblade'}]},tp:50});
  const args=['c','a',{id:'spellblade:arcane-edge',expectedRank:0}];
  const results=await Promise.all([action('alice','purchaseTalentRank',args,'first-click'),action('alice','purchaseTalentRank',args,'second-click')]);
  assert.equal(results.filter(r=>r.ok).length,1);assert.equal((await db.doc('campaigns/c/characters/a').get()).data().tp,47);
});
test('active talents debit trusted rank costs atomically and respect ownership, session and cooldown',async()=>{
  const ref=db.doc('campaigns/c/characters/a');
  await ref.update({klass:'Bloodhunter',talents:{'Blood Shield':{rank:2}},mp:[100,100],hp:[7,100],bp:[0,20]});
  await db.doc('campaigns/c/systems/encounter').set({status:'active',combatId:'fight',round:1});
  const args=['c','a',{id:'bloodhunter:blood-shield',expectedRank:2},{costs:{mp:0,hp:0}}];
  assert.equal((await action('alice','useCharacterTalent',args)).ok,false);assert.deepEqual((await ref.get()).data().mp,[100,100]);
  await ref.update({hp:[100,100]});assert.equal((await action('bob','useCharacterTalent',args)).ok,false);
  const used=await action('alice','useCharacterTalent',args,'shield-once');assert.equal(used.ok,true,used.error);
  assert.equal((await action('alice','useCharacterTalent',args,'shield-once')).ok,true);
  const saved=(await ref.get()).data();assert.deepEqual(saved.mp,[75,100]);assert.deepEqual(saved.hp,[92,100]);assert.deepEqual(saved.bp,[10,20]);assert.equal(saved.acModifiers[0].value,2);
  assert.equal((await action('alice','useCharacterTalent',args)).ok,false);
  await db.doc('campaigns/c/liveSession/current').update({status:'paused'});assert.equal((await action('alice','purchaseTalentRank',['c','a',{id:'bloodhunter:blood-control'}])).ok,false);
});
test('Sacred Aegis affects a linked ally and their private sheet without adding AC to the caster',async()=>{
  await db.doc('campaigns/c/characters/a').update({klass:'Cleric',mp:[100,100],talents:{'Sacred Aegis':{rank:1}}});
  await db.doc('campaigns/c/systems/encounter').set({status:'active',combatId:'fight',round:1});
  const used=await action('alice','useCharacterTalent',['c','a',{id:'cleric:sacred-aegis'},{targetId:'b'}]);assert.equal(used.ok,true,used.error);
  const caster=(await db.doc('campaigns/c/characters/a').get()).data(),target=(await db.doc('campaigns/c/characters/b').get()).data();
  assert.deepEqual(caster.mp,[80,100]);assert.equal(caster.acModifiers.length,0);assert.equal(target.acModifiers[0].value,2);
  assert.equal((await db.doc('users/bob/characters/b').get()).data().acModifiers[0].value,2);
  await db.doc('campaigns/c/systems/encounter').update({round:4});await action('bob','refreshCharacterTalents',['c','b']);assert.equal((await db.doc('campaigns/c/characters/b').get()).data().acModifiers.length,0);
});
test('unwritten and foreign-class talents cannot consume TP, and spell weaving requires a known spell',async()=>{
  const ref=db.doc('campaigns/c/characters/a');await ref.update({klass:'Fighter',tp:50});
  assert.equal((await action('alice','purchaseTalentRank',['c','a',{id:'fighter:guarded-stance'}])).ok,false);
  assert.equal((await action('alice','purchaseTalentRank',['c','a',{id:'cleric:mana-well'}])).ok,false);assert.equal((await ref.get()).data().tp,50);
  await ref.update({klass:'Spellblade',talents:{'Spell Weaving':{rank:1}},mp:[100,100]});
  assert.equal((await action('alice','useCharacterTalent',['c','a',{id:'spellblade:spell-weaving'},{spell:'Unknown'}])).ok,false);
  const result=await action('alice','useCharacterTalent',['c','a',{id:'spellblade:spell-weaving'},{spell:'Spark'}]);assert.equal(result.ok,true,result.error);assert.deepEqual((await ref.get()).data().mp,[87,100]);
});
test('targeted talent effects cannot overwrite a mismatched or deleted private character',async()=>{
  const ref=db.doc('campaigns/c/characters/a');await ref.update({klass:'Cleric',mp:[100,100],talents:{'Sacred Aegis':{rank:1}}});
  await db.doc('users/bob/characters/b').update({ownerUid:'eve'});
  const args=['c','a',{id:'cleric:sacred-aegis'},{targetId:'b'}];
  assert.equal((await action('alice','useCharacterTalent',args)).ok,false);assert.deepEqual((await ref.get()).data().mp,[100,100]);
  await db.doc('users/bob/characters/b').delete();assert.equal((await action('alice','useCharacterTalent',args)).ok,false);assert.equal((await db.doc('users/bob/characters/b').get()).exists,false);
});

test('core fields cannot be forged through direct player Firestore writes',async()=>{
  for(const patch of [{resources:{zeal:[999,999]}},{resourceDefinitions:{hp:{minimum:99}}},{conditions:[]},{restState:{request:{status:'approved'}}},{coreRevision:999}]) await assertFails(updateDoc(doc(user('alice'),'campaigns/c/characters/a'),patch));
});
test('GM conditions apply mechanics to the owner mirror while protecting private profile data',async()=>{
  await db.doc('users/alice/characters/a').update({name:'Private name',journal:['Private journal']});
  const added=await action('gm','manageCharacterCondition',['c','a',{template:'concussion'}]);assert.equal(added.ok,true,added.error);
  const live=await liveSheet(),owner=(await db.doc('users/alice/characters/a').get()).data();
  assert.deepEqual(live.mp,[8,8]);assert.deepEqual(owner.mp,[8,8]);assert.equal(owner.name,'Private name');assert.deepEqual(owner.journal,['Private journal']);
  assert.equal((await db.doc('users/gm/characters/a').get()).exists,false);
  assert.equal((await action('alice','manageCharacterCondition',['c','a',{action:'remove',id:added.id}])).ok,false);
  assert.equal((await action('alice','manageCharacterCondition',['c','a',{name:'Free bonus'}])).ok,false);
  assert.equal((await action('gm','manageCharacterCondition',['c','a',{action:'remove',id:added.id}])).ok,true);
  assert.deepEqual((await liveSheet()).mp,[8,10]);
});
test('allowed player condition removal and refresh are persistent without repeat character writes',async()=>{
  const added=await action('gm','manageCharacterCondition',['c','a',{name:'Blessing',allowPlayerRemoval:true,effects:[{target:'mp.maximum',operation:'ADD',value:10}]}]);assert.equal(added.ok,true,added.error);
  assert.equal((await action('alice','manageCharacterCondition',['c','a',{action:'remove',id:added.id}])).ok,true);
  await action('alice','refreshCharacterSystems',['c','a']);const before=await liveSheet();
  assert.equal((await action('alice','refreshCharacterSystems',['c','a'])).ok,true);const after=await liveSheet();
  assert.equal(after.coreRevision,before.coreRevision);assert.equal(after.updatedAt.toMillis(),before.updatedAt.toMillis());
});
test('custom resources use canonical spell costs and concurrent stale activations spend once',async()=>{
  const configured=await action('gm','configureCharacterResource',['c','a',{id:'focus',name:'Focus',minimum:0,maximum:6,recovery:{long:{mode:'full'}}}]);assert.equal(configured.ok,true,configured.error);
  await action('alice','updateCampaignCharacterResource',['c','a','focus',6]);await db.doc('campaigns/c/characters/a').update({spells:[{name:'Spark',costs:{focus:4}}]});
  const revision=(await liveSheet()).coreRevision,args=['c','a',{name:'Spark',expectedCoreRevision:revision},{focus:0}];
  const result=await Promise.all([action('alice','castCharacterSpell',args),action('alice','castCharacterSpell',args)]);assert.equal(result.filter(row=>row.ok).length,1);
  assert.deepEqual((await liveSheet()).resources.focus,[2,6]);assert.equal((await action('alice','castCharacterSpell',['c','a',{name:'Spark'},{}])).ok,false);
});
test('Long Rest requests recover nothing until one GM approval expires conditions and resets uses',async()=>{
  await db.doc('campaigns/c/characters/a').update({hp:[1,10],mp:[1,10],sp:[1,10],talentUsage:{rest:{reset:'long-rest',count:2},session:{reset:'session',count:1}}});
  await action('gm','manageCharacterCondition',['c','a',{name:'Weakened',duration:{unit:'long-rest'},effects:[{target:'mp.maximum',operation:'MULTIPLY',value:.5}]}]);
  const requested=await action('alice','requestCharacterRest',['c','a','long',{expectedSequence:0}]);assert.equal(requested.ok,true,requested.error);
  assert.deepEqual((await liveSheet()).hp,[1,10]);assert.equal((await action('alice','requestCharacterRest',['c','a','long',{expectedSequence:0}])).request.id,requested.request.id);
  assert.equal((await action('alice','reviewCharacterRest',['c','a',{id:requested.request.id,status:'approved'}])).ok,false);
  const reviews=await Promise.all([action('gm','reviewCharacterRest',['c','a',{id:requested.request.id,status:'approved'}]),action('gm','reviewCharacterRest',['c','a',{id:requested.request.id,status:'approved'}])]);reviews.forEach(row=>assert.equal(row.ok,true,row.error));
  const live=await liveSheet();assert.deepEqual(live.hp,[6,10]);assert.deepEqual(live.mp,[6,10]);assert.deepEqual(live.sp,[10,10]);assert.equal(live.conditions[0].expired,true);assert.equal(live.talentUsage.rest.count,0);assert.equal(live.talentUsage.session.count,1);
  assert.equal((await db.collection('campaigns/c/events').where('type','==','long-rest-review').get()).size,1);
});
test('denied rest cannot later be approved or restore resources',async()=>{
  await db.doc('campaigns/c/characters/a').update({hp:[1,10]});
  const request=(await action('alice','requestCharacterRest',['c','a','long',{expectedSequence:0}])).request;
  assert.equal((await action('gm','reviewCharacterRest',['c','a',{id:request.id,status:'denied',note:'Unsafe camp'}])).ok,true);
  const again=await action('gm','reviewCharacterRest',['c','a',{id:request.id,status:'approved'}]);assert.equal(again.request.status,'denied');assert.deepEqual((await liveSheet()).hp,[1,10]);
});
test('Short Rest sequence rejects rapid duplicate requests and pending Long Rest blocks recovery',async()=>{
  await db.doc('campaigns/c/characters/a').update({klass:'Bloodhunter',sp:[0,100],bp:[20,20]});
  const args=['c','a','short',{expectedSequence:0}],results=await Promise.all([action('alice','requestCharacterRest',args),action('alice','requestCharacterRest',args)]);assert.equal(results.filter(row=>row.ok).length,1);
  assert.deepEqual((await liveSheet()).sp,[35,100]);assert.deepEqual((await liveSheet()).bp,[15,20]);
  await action('alice','requestCharacterRest',['c','a','long',{expectedSequence:1}]);assert.equal((await action('alice','requestCharacterRest',['c','a','short',{expectedSequence:2}])).ok,false);
});
test('core commands reject outsiders, other players and unlinked GM access',async()=>{
  for(const uid of ['eve','bob']) assert.equal((await action(uid,'manageCharacterCondition',['c','a',{name:'Bad'}])).ok,false);
  await db.doc('campaigns/c').update({'playerCharacterLinks.a':FieldValue.delete(),'characters.a':FieldValue.delete(),'players.alice.characterIds':[]});
  assert.equal((await action('gm','configureCharacterResource',['c','a',{id:'focus',maximum:10}])).ok,false);
});
test('resource updates preserve unrelated private fields and reject stale revisions',async()=>{
  await db.doc('users/alice/characters/a').update({name:'Owner private name',appearance:{portrait:'private'},journal:['private']});
  const result=await action('alice','updateCampaignCharacterResource',['c','a','mp',-2,{expectedCoreRevision:0}]);assert.equal(result.ok,true,result.error);
  const privateData=(await db.doc('users/alice/characters/a').get()).data();assert.equal(privateData.name,'Owner private name');assert.deepEqual(privateData.journal,['private']);
  assert.equal((await action('alice','updateCampaignCharacterResource',['c','a','mp',-2,{expectedCoreRevision:0}])).ok,false);assert.deepEqual((await liveSheet()).mp,[8,10]);
});
test('resource rule replacement removes old resets instead of recursively merging them back',async()=>{
  await action('gm','configureCharacterResource',['c','a',{id:'focus',maximum:10,reset:{'combat-start':0}}]);
  const result=await action('gm','configureCharacterResource',['c','a',{id:'focus',maximum:10,reset:{}}]);assert.equal(result.ok,true,result.error);
  assert.deepEqual((await liveSheet()).resourceDefinitions.focus.reset,{});assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().resourceDefinitions.focus.reset,{});
});
test('canonical restoration respects Soul Damage and never trusts injected spell restoration',async()=>{
  await db.doc('campaigns/c/characters/a').update({hp:[1,10],specialDamage:{soul:4},spells:[{name:'Spark',cost:'3 MP',restoreResources:{hp:10}}]});
  const result=await action('alice','castCharacterSpell',['c','a',{name:'Spark',restoreResources:{mp:999}},{}]);assert.equal(result.ok,true,result.error);assert.deepEqual((await liveSheet()).hp,[6,10]);assert.deepEqual((await liveSheet()).mp,[7,10]);
});

test('Phase 2.1: container renames are owner-only, mirror instantly, and reject duplicates',async()=>{
  const created=await action('alice','updateCharacterInventory',['c','a',{type:'create-storage',name:'Pouch',rows:2,cols:2}]);
  assert.equal(created.ok,true,created.error);
  const storages=(await db.doc('campaigns/c/characters/a').get()).data().storages;
  const pouch=storages.find(value=>value.name==='Pouch');
  assert.ok(pouch);
  const args=['c','a',{type:'rename-storage',storageId:'bag',name:'Equipment Bag'}];
  const updated=await action('alice','updateCharacterInventory',args);
  assert.equal(updated.ok,true,updated.error);
  assert.equal(updated.name,'Equipment Bag');
  const shared=(await db.doc('campaigns/c/characters/a').get()).data();
  const owned=(await db.doc('users/alice/characters/a').get()).data();
  assert.equal(shared.storages.find(value=>value.id==='bag').name,'Equipment Bag');
  assert.deepEqual(owned.storages,shared.storages);
  assert.equal((await action('alice','updateCharacterInventory',['c','a',{type:'rename-storage',storageId:pouch.id,name:'equipment bag'}])).ok,false);
  assert.equal((await action('bob','updateCharacterInventory',args)).ok,false);
  assert.equal((await action('gm','updateCharacterInventory',args)).ok,false);
  assert.equal((await action('alice','updateCharacterInventory',['c','a',{type:'rename-storage',storageId:'bag',name:' '}])).ok,false);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().storages[0].name,'Equipment Bag');
});

test('Phase 2.1: splitting stacks preserves every item property and replay cannot duplicate them',async()=>{
  const source=(await db.doc('campaigns/c/characters/a').get()).data();
  source.inventory[0].material='Mithril';
  source.inventory[0].quality='Superior';
  source.inventory[0].enchantments=[{name:'Winterbite',rank:2}];
  source.inventory[0].stackable=true;
  await Promise.all([
    db.doc('campaigns/c/characters/a').update({inventory:source.inventory}),
    db.doc('users/alice/characters/a').update({inventory:source.inventory})
  ]);
  const args=['c','a',{type:'split-stack',itemId:'sword',quantity:1,expectedQuantity:2,storageId:'bag'}];
  const first=await action('alice','updateCharacterInventory',args,'split-once');
  assert.equal(first.ok,true,first.error);
  const again=await action('alice','updateCharacterInventory',args,'split-once');
  assert.deepEqual(again,first);
  const shared=(await db.doc('campaigns/c/characters/a').get()).data();
  const privateCopy=(await db.doc('users/alice/characters/a').get()).data();
  assert.deepEqual(privateCopy.inventory,shared.inventory);
  assert.equal(shared.inventory.length,2);
  assert.equal(shared.inventory.reduce((sum,item)=>sum+item.qty,0),2);
  const split=shared.inventory.find(value=>value.instanceId===first.itemId);
  assert.ok(split);
  assert.notEqual(split.instanceId,'sword');
  assert.equal(split.material,'Mithril');
  assert.equal(split.quality,'Superior');
  assert.deepEqual(split.enchantments,[{name:'Winterbite',rank:2}]);
  assert.notEqual(split.storageSlot,shared.inventory.find(value=>value.instanceId==='sword').storageSlot);
  assert.equal((await action('alice','updateCharacterInventory',args,'stale-split')).ok,false);
  assert.equal((await action('bob','updateCharacterInventory',['c','a',{type:'split-stack',itemId:'sword',quantity:1,storageId:'bag'}])).ok,false);
});

test('Phase 2.1: full storage rejects splits and auto-moves without losing items',async()=>{
  await Promise.all(['campaigns/c/characters/a','users/alice/characters/a'].map(path=>
    db.doc(path).update({storages:[{id:'bag',name:'Bag',rows:1,cols:1,maxSlots:1}]})));
  const rejected=await action('alice','updateCharacterInventory',['c','a',{type:'split-stack',itemId:'sword',quantity:1,storageId:'bag'}]);
  assert.equal(rejected.ok,false);
  assert.match(rejected.error,/full/i);
  const legacy=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(legacy.inventory.length,1);
  assert.equal(legacy.inventory[0].qty,2);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,legacy.inventory);
});

test('Phase 2.1: occupied slots atomically swap items within and across containers',async()=>{
  for(const path of ['campaigns/c/characters/a','users/alice/characters/a']){
    const before=(await db.doc(path).get()).data();
    before.inventory.push({id:'gem',instanceId:'gem',name:'Moon Gem',qty:1,storageId:'bag',storageSlot:1});
    await db.doc(path).update({inventory:before.inventory});
  }
  const swap=await action('alice','updateCharacterInventory',['c','a',{type:'move-storage',itemId:'sword',storageId:'bag',storageSlot:1}]);
  assert.equal(swap.ok,true,swap.error);
  let sheet=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(sheet.inventory.find(value=>value.id==='sword').storageSlot,1);
  assert.equal(sheet.inventory.find(value=>value.id==='gem').storageSlot,0);
  const created=await action('alice','updateCharacterInventory',['c','a',{type:'create-storage',name:'Small Pouch',rows:1,cols:1}]);
  assert.equal(created.ok,true,created.error);
  sheet=(await db.doc('campaigns/c/characters/a').get()).data();
  const small=sheet.storages.find(value=>value.name==='Small Pouch');
  assert.ok(small);
  assert.equal((await action('alice','updateCharacterInventory',['c','a',{type:'move-storage',itemId:'gem',storageId:small.id}])).ok,true);
  const blocked=await action('alice','updateCharacterInventory',['c','a',{type:'move-storage',itemId:'sword',storageId:small.id}]);
  assert.equal(blocked.ok,false);
  assert.match(blocked.error,/full/i);
  const across=await action('alice','updateCharacterInventory',['c','a',{type:'move-storage',itemId:'sword',storageId:small.id,storageSlot:0}]);
  assert.equal(across.ok,true,across.error);
  sheet=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(sheet.inventory.find(value=>value.id==='sword').storageId,small.id);
  assert.equal(sheet.inventory.find(value=>value.id==='gem').storageId,'bag');
  assert.equal(sheet.inventory.find(value=>value.id==='gem').storageSlot,1);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,sheet.inventory);
  const invalid=await action('alice','updateCharacterInventory',['c','a',{type:'move-storage',itemId:'sword',storageId:small.id,storageSlot:99}]);
  assert.equal(invalid.ok,false);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data().inventory,sheet.inventory);
});

test('GM inventory management updates the owner mirror and never grants ownership',async()=>{
  const result=await action('gm','updateCharacterInventory',['c','a',{type:'set-quantity',itemId:'sword',quantity:5,expectedQuantity:2}]);assert.equal(result.ok,true,result.error);
  const shared=(await db.doc('campaigns/c/characters/a').get()).data(),owned=(await db.doc('users/alice/characters/a').get()).data();
  assert.equal(shared.ownerUid,'alice');assert.equal(owned.inventory[0].qty,5);assert.equal(shared.inventory[0].qty,5);
  assert.equal((await db.doc('users/gm/characters/a').get()).exists,false);
  const stale=await action('gm','updateCharacterInventory',['c','a',{type:'set-quantity',itemId:'sword',quantity:6,expectedQuantity:2}]);assert.equal(stale.ok,false);
  const player=await action('alice','updateCharacterInventory',['c','a',{type:'set-quantity',itemId:'sword',quantity:6,expectedQuantity:5}]);assert.equal(player.ok,false);
  const other=await action('bob','updateCharacterInventory',['c','a',{type:'set-quantity',itemId:'sword',quantity:6,expectedQuantity:5}]);assert.equal(other.ok,false);
  await db.doc('campaigns/c').update({playerCharacterLinks:{},characters:{},players:{}});
  assert.equal((await action('gm','updateCharacterInventory',['c','a',{type:'set-quantity',itemId:'sword',quantity:0,expectedQuantity:5}])).ok,false);
});
test('GM notices are private and read state is independent of reward acknowledgement',async()=>{
  const args=['c','a',{title:'A rumour',message:'Ask at the docks'}];
  assert.equal((await action('gm','sendCharacterNotification',args,'notice')).ok,true);
  assert.equal((await action('gm','sendCharacterNotification',args,'notice')).ok,true);
  assert.equal((await db.collection('campaigns/c/events').get()).size,1);
  const event='notice-notice';
  await assertSucceeds(getDoc(doc(user('alice'),`campaigns/c/events/${event}`)));
  await assertFails(getDoc(doc(user('bob'),`campaigns/c/events/${event}`)));
  assert.equal((await action('alice','sendCharacterNotification',args)).ok,false);
  await db.doc('campaigns/c/liveSession/current').update({status:'ended'});
  assert.equal((await action('alice','markNotificationRead',['c','a','event',event,true])).ok,true);
  assert.equal((await db.doc(`campaigns/c/events/${event}`).get()).data().acknowledged,false);
  assert.equal((await db.doc('users/alice/characters/a').get()).data().notificationRead[`event:${event}`],true);
  assert.equal((await action('alice','markNotificationRead',['c','a','event',event,false])).ok,true);
  assert.equal((await action('gm','markNotificationRead',['c','a','event',event,true])).ok,false);
});
test('published information is readable while drafts and publication controls stay GM-only',async()=>{
  await db.doc('campaigns/c/systems/gmWorkspace').set({world:{news:[{id:'draft',title:'Secret'}]}});
  const ref=doc(user('gm'),'campaigns/c/systems/party-workspace');
  await assertSucceeds(setDoc(ref,{information:{news:{id:'published',title:'Public announcement',published:true}},updatedBy:'gm'}));
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/systems/party-workspace')));
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/systems/gmWorkspace')));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/systems/party-workspace'),{information:{forged:{published:true}}}));
  await assertSucceeds(updateDoc(ref,{information:{}}));
  assert.deepEqual((await getDoc(doc(user('alice'),'campaigns/c/systems/party-workspace'))).data().information,{});
});

test('direct player AP spend is transactional, deduplicated, ownership checked and live to the GM',async()=>{
  const command=async(uid,actorId,operation,extra={},requestId=crypto.randomUUID())=>{
    const encounter=(await db.doc('campaigns/c/systems/encounter').get()).data()||{};
    return action(uid,'combatCommand',['c',actorId,{operation,revision:encounter.combat?.revision||0,...extra}],requestId);
  };
  await command('gm','encounter','save',{encounter:{combatants:[{id:'player-a',characterId:'a',initiative:20,initiativeSet:true},{id:'player-b',characterId:'b',initiative:10,initiativeSet:true}]}});
  assert.equal((await command('gm','encounter','start')).ok,true);
  assert.equal((await command('bob','player-a','spend-ap',{ap:1})).ok,false);
  const encounter=(await db.doc('campaigns/c/systems/encounter').get()).data();
  const args=['c','player-a',{operation:'spend-ap',optionId:'basic:dash',revision:encounter.combat.revision}];
  const results=await Promise.all([action('alice','combatCommand',args,'ap-once'),action('alice','combatCommand',args,'ap-once')]);
  for(const result of results)assert.equal(result.ok,true,result.error);
  const publicEncounter=(await assertSucceeds(getDoc(doc(user('gm'),'campaigns/c/systems/encounter')))).data();
  assert.equal(publicEncounter.combat.participants['player-a'].ap,1);assert.equal(publicEncounter.combat.participants['player-a'].apSpends.length,1);assert.equal(publicEncounter.combat.pending,null);
  assert.equal((await command('alice','player-a','spend-ap',{ap:2})).ok,false);
  assert.equal((await command('alice','player-a','end-turn')).ok,true);
});

test('GM encounter recovery persists custom creatures after a character is unlinked without changing either sheet',async()=>{
  const command=async(uid,operation,extra={})=>{
    const encounter=(await db.doc('campaigns/c/systems/encounter').get()).data()||{};
    return action(uid,'combatCommand',['c','encounter',{operation,revision:encounter.combat?.revision||0,...extra}]);
  };
  const players=[{id:'player-a',characterId:'a'},{id:'player-b',characterId:'b'}];
  assert.equal((await command('gm','save',{encounter:{combatants:players}})).ok,true);
  await db.doc('campaigns/c').update({'playerCharacterLinks.b':FieldValue.delete(),'characters.b':FieldValue.delete(),'players.bob.characterIds':[]});
  const beforeShared=(await db.doc('campaigns/c/characters/b').get()).data(),beforePrivate=(await db.doc('users/bob/characters/b').get()).data();
  await db.doc('campaigns/c/systems/encounter').update({'combat.participants.player-b':{ap:2,turns:1}});
  await db.doc('campaigns/c/systems/gmWorkspace').update({combatState:{preparations:{'player-b':{secret:'gone'}},apSpends:{'player-b':[{ap:1}]}}});
  const creature={id:'bandit',name:'Bob',kind:'enemy',type:'Custom NPC',hp:[90,90],sp:[75,75],mp:[30,30],xpReward:1200,ac:14,initiative:8,initiativeSet:true};
  assert.equal((await command('alice','save',{encounter:{combatants:[...players,creature]}})).ok,false);
  const result=await command('gm','save',{encounter:{combatants:[...players,creature]}});assert.equal(result.ok,true,result.error);
  const saved=(await assertSucceeds(getDoc(doc(user('gm'),'campaigns/c/systems/encounter')))).data();
  assert.deepEqual(saved.combatants.map(row=>row.id),['player-a','bandit']);assert.deepEqual(saved.enemies[0].hp,[90,90]);assert.equal(saved.enemies[0].xpReward,1200);
  assert.equal(saved.combat.participants['player-b'],undefined);
  const workspace=(await db.doc('campaigns/c/systems/gmWorkspace').get()).data();
  assert.equal(workspace.privateNotes,'GM only');assert.equal(workspace.combatState.preparations['player-b'],undefined);assert.equal(workspace.combatState.apSpends['player-b'],undefined);
  assert.deepEqual((await db.doc('campaigns/c/characters/b').get()).data(),beforeShared);assert.deepEqual((await db.doc('users/bob/characters/b').get()).data(),beforePrivate);
  assert.equal((await command('gm','save',{encounter:{combatants:[...saved.combatants,{id:'forged',characterId:'foreign'}]}})).ok,false);
  assert.equal((await command('gm','start')).ok,true);
});

test('Mako with a legacy embedded ID is added using its real campaign document ID without changing ownership',async()=>{
  await db.doc('campaigns/c/characters/b').update({id:'legacy-private-id',sourceCharacterId:'b',name:'Mako',hp:[27,200],sp:[190,190],mp:[34,200]});
  const records=await new Promise(resolve=>{
    let stop=()=>{};
    stop=browserCampaignSubscription(user('gm'),'gm')('c',value=>{if(value.b?.name==='Mako'){stop();resolve(value);}});
  });
  assert.equal(records.b.id,'b');assert.equal(records.b.sourceCharacterId,'b');
  const roster=encounterPlayerRoster('c',{...campaign,id:'c'},records,[{id:'player-a',characterId:'a',kind:'player',initiative:17,initiativeSet:true}],globalThis.AsteriaCharacterAccess);
  assert.equal(roster.added.length,1);assert.equal(roster.added[0].name,'Mako');assert.equal(roster.added[0].characterId,'b');
  const result=await action('gm','combatCommand',['c','encounter',{operation:'save',revision:0,encounter:{combatants:roster.combatants}}]);assert.equal(result.ok,true,result.error);
  const saved=(await db.doc('campaigns/c/systems/encounter').get()).data();assert.equal(saved.combatants.filter(row=>row.characterId==='b').length,1);assert.equal(saved.combatants.find(row=>row.characterId==='b').name,'Mako');
  assert.equal(encounterPlayerRoster('c',{...campaign,id:'c'},records,saved.combatants,globalThis.AsteriaCharacterAccess).added.length,0);
  const shared=(await db.doc('campaigns/c/characters/b').get()).data();assert.equal(shared.id,'legacy-private-id');assert.equal(shared.ownerUid,'bob');assert.deepEqual(shared.hp,[27,200]);assert.deepEqual(shared.sp,[190,190]);assert.deepEqual(shared.mp,[34,200]);
  assert.equal((await db.doc('users/bob/characters/b').get()).data().ownerUid,'bob');
});

test('owner repairs conflicting campaign indexes without modifying either character sheet',async()=>{
  const sharedBefore=(await db.doc('campaigns/c/characters/a').get()).data();
  const privateBefore=(await db.doc('users/alice/characters/a').get()).data();
  await db.doc('campaigns/c').update({'playerCharacterLinks.a':'bob','characters.a.ownerUid':'bob','players.alice.characterIds':[],'players.bob.characterIds':['a','b']});
  assert.equal(globalThis.AsteriaCharacterAccess.isLinked({id:'c',...(await db.doc('campaigns/c').get()).data()},sharedBefore),false);
  const args=['c','a'];
  const results=await Promise.all([action('alice','repairCampaignCharacterLink',args,'repair-once'),action('alice','repairCampaignCharacterLink',args,'repair-once')]);
  assert.ok(results.every(result=>result.ok));
  const after=(await db.doc('campaigns/c').get()).data();
  assert.equal(after.playerCharacterLinks.a,'alice');assert.equal(after.characters.a.ownerUid,'alice');
  assert.deepEqual(after.players.alice.characterIds,['a']);assert.deepEqual(after.players.bob.characterIds,['b']);
  assert.deepEqual(after.roles,campaign.roles);assert.deepEqual(after.playerUids,campaign.playerUids);
  assert.equal(globalThis.AsteriaCharacterAccess.isLinked({id:'c',...after},sharedBefore),true);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data(),sharedBefore);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data(),privateBefore);
});

test('link repair rejects other players, GMs, outsiders and forged source ownership',async()=>{
  await db.doc('campaigns/c').update({'playerCharacterLinks.a':'bob'});
  for(const uid of ['bob','gm','eve'])await assert.rejects(action(uid,'repairCampaignCharacterLink',['c','a']));
  await db.doc('users/alice/characters/a').delete();
  await assert.rejects(action('alice','repairCampaignCharacterLink',['c','a']),/saved character/);
  await db.doc('users/alice/characters/a').set({...sheet('a','alice'),ownerUid:'bob'});
  await assert.rejects(action('alice','repairCampaignCharacterLink',['c','a']),/saved character/);
  assert.equal((await db.doc('campaigns/c').get()).data().playerCharacterLinks.a,'bob');
});

test('link repair requires an existing campaign backlink and uses the canonical source ID',async()=>{
  await db.doc('campaigns/c/characters/a').update({sourceCharacterId:'private-a'});
  await db.doc('users/alice/characters/private-a').set({...sheet('a','alice'),id:'private-a',sourceCharacterId:'private-a',sharedCampaignId:'other',linkedCampaignIds:[]});
  await assert.rejects(action('alice','repairCampaignCharacterLink',['c','a']),/confirm this campaign/);
  await db.doc('users/alice/characters/private-a').update({linkedCampaignIds:['other','c']});
  assert.equal((await action('alice','repairCampaignCharacterLink',['c','a'])).sourceCharacterId,'private-a');
  await db.doc('campaigns/c/characters/a').update({sharedCampaignId:'other'});
  await assert.rejects(action('alice','repairCampaignCharacterLink',['c','a']),/another campaign/);
});


test('appearance preferences are private per Firebase user and cannot be read or changed by another account',async()=>{
  const a=doc(user('alice'),'users/alice/settings/appearance');
  const other=doc(user('bob'),'users/alice/settings/appearance');
  const anonymous=doc(env.unauthenticatedContext().firestore(),'users/alice/settings/appearance');
  const theme={value:{theme:'ranger',accent:'#2f9b55'},revision:1,updatedAt:Timestamp.now()};
  await assertSucceeds(setDoc(a,{theme}));
  const saved=await assertSucceeds(getDoc(a));
  assert.equal(saved.data().theme.revision,1);
  await assertFails(getDoc(other));
  await assertFails(setDoc(other,{theme:{value:{theme:'rogue'},revision:2}}));
  await assertFails(getDoc(anonymous));
  await assertFails(setDoc(anonymous,{theme}));
  // Per-section merge leaves the other cosmetic preference untouched.
  await assertSucceeds(setDoc(a,{typography:{value:{heading:'cinzel',reading:'inter',size:105},revision:1}}, {merge:true}));
  const both=(await assertSucceeds(getDoc(a))).data();
  assert.equal(both.theme.value.theme,'ranger');
  assert.equal(both.typography.value.reading,'inter');
});

 
// Phase 1.3: the proposed v2 collections must remain locked down until their
// dedicated Firestore rules and server-only operations are implemented.
test('future campaign connection collections are denied to browser clients by default',async()=>{
  const alice=user('alice'),gm=user('gm'),eve=user('eve');
  const paths=[
    'campaignDirectory/123456789012',
    'campaigns/c/members/alice',
    'campaigns/c/invitations/invite1',
    'campaigns/c/characterLinks/link1',
    'campaigns/c/auditEvents/audit1'
  ];
  for(const path of paths) {
    await db.doc(path).set({campaignId:'c',uid:'alice',status:'active',recipientEmailNormalized:'private@example.test'});
    for(const client of [alice,gm,eve]){
      await assertFails(getDoc(doc(client,path)));
      await assertFails(setDoc(doc(client,path),{status:'active'}));
    }
  }
});

test('legacy owner can still write private account projections; v2 must restrict these',async()=>{
  const path='users/alice/campaignRefs/c';
  await assertSucceeds(setDoc(doc(user('alice'),path),{role:'owner',status:'active'}));
  await assertFails(getDoc(doc(user('bob'),path)));
  // This permissive v1 owner-write rule is a known migration requirement, not v2 authorization.
});

test('legacy campaign invite behavior remains unchanged while v2 is dormant',async()=>{
  const first=await accessInvite(db,'eve','123456789012',false);
  assert.deepEqual(Object.keys(first).sort(),['id','name','ucn']);
  assert.equal((await db.doc('campaigns/c').get()).data().membershipSchemaVersion,undefined);
  await accessInvite(db,'eve','123456789012',true);
  assert.equal((await db.doc('campaigns/c').get()).data().roles.eve,'player');
  await assertSucceeds(getDoc(doc(user('eve'),'campaigns/c')));
});

test('v2 permissions deny revoked members despite stale legacy role arrays',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2});
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'player',status:'active',revision:1});
  await db.doc('campaigns/c/members/bob').set({uid:'bob',campaignId:'c',role:'player',status:'suspended',revision:1});
  await assertSucceeds(getDoc(doc(user('gm'),'campaigns/c')));
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c')));
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/characters/a')));
  await assertFails(getDoc(doc(user('bob'),'campaigns/c')));
  await assertFails(getDoc(doc(user('bob'),'campaigns/c/characters/b')));
  await assertFails(getDoc(doc(user('bob'),'campaigns/c/systems/itemEcosystem')));
  await assertFails(getDoc(doc(user('bob'),'campaigns/c/liveSession/current')));
  await assertFails(setDoc(doc(user('bob'),'campaigns/c/sessions/s/presence/bob'),{state:'online'}));
  await db.doc('campaigns/c/partyChat/old').set({ownerUid:'bob',text:'Old message'});
  await assertFails(deleteDoc(doc(user('bob'),'campaigns/c/partyChat/old')));
  await assertFails(getBytes(ref(env.authenticatedContext('bob').storage(),'campaigns/c/artwork/cover.png')));
  await assertSucceeds(getDoc(doc(user('bob'),'users/bob/characters/b')));
  assert.equal((await db.doc('campaigns/c').get()).data().playerUids.includes('bob'),true);
  assert.equal((await action('bob','updateCampaignCharacterResource',['c','b','hp',-1])).ok,false);
  await assert.rejects(accessInvite(db,'eve','123456789012',true),/join request/);
});

test('v2 Co-GM access requires an active canonical role; legacy gmUids cannot restore access',async()=>{
  await db.doc('campaigns/c').update({
    membershipSchemaVersion:2,
    gmUids:['gm','co'],
    roles:{gm:'gm',co:'gm',alice:'player',bob:'player'}
  });
  await db.doc('campaigns/c/members/co').set({uid:'co',campaignId:'c',role:'co-gm',status:'active',revision:1});
  await assertSucceeds(getDoc(doc(user('co'),'campaigns/c/systems/gmWorkspace')));
  await db.doc('campaigns/c/members/co').update({status:'banned',revision:2});
  await assertFails(getDoc(doc(user('co'),'campaigns/c/systems/gmWorkspace')));
  await assertFails(getDoc(doc(user('co'),'campaigns/c')));
  await assertFails(updateDoc(doc(user('co'),'campaigns/c'),{image:'https://example.org/co.webp',imagePath:'campaigns/c/artwork/co.webp'}));
});

test('v2 member role, status and schema version cannot be forged by browser writes',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2});
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'player',status:'active',revision:1});
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/members/alice'),{role:'co-gm'}));
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c/members/alice'),{status:'banned'}));
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c'),{membershipSchemaVersion:1}));
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c'),{'roles.alice':'gm'}));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c'),{membershipSchemaVersion:1}));
  await assertSucceeds(updateDoc(doc(user('gm'),'campaigns/c'),{name:'Still editable'}));
});

test('v1-to-v2 migration preview and cutover preserve character records and old campaign identity',async()=>{
  const oldCampaign=(await db.doc('campaigns/c').get()).data();
  const oldCharacter=(await db.doc('campaigns/c/characters/a').get()).data();
  const prepare=await stageLegacyMemberships(db,'gm','c',{write:true});
  assert.equal(prepare.staged,3);
  const preview=await prepareCampaignCutover(db,'gm','c');
  assert.equal(preview.ready,true);
  await assert.rejects(prepareCampaignCutover(db,'alice','c',{activate:true}),/owner/);
  const result=await prepareCampaignCutover(db,'gm','c',{activate:true});
  assert.equal(result.activated,true);
  assert.equal((await db.doc('campaigns/c').get()).data().membershipSchemaVersion,2);
  const projection=(await db.doc('campaignMemberProjections/alice/campaigns/c').get()).data();
  assert.equal(projection.status,'active');
  await assertSucceeds(getDoc(doc(user('alice'),'campaignMemberProjections/alice/campaigns/c')));
  await assertFails(getDoc(doc(user('bob'),'campaignMemberProjections/alice/campaigns/c')));
  await assertFails(updateDoc(doc(user('alice'),'campaignMemberProjections/alice/campaigns/c'),{role:'owner'}));
  assert.equal((await db.doc('campaigns/c').get()).data().ucn,oldCampaign.ucn);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data(),oldCharacter);
});

test('cutover refuses missing, mismatched, or extra canonical membership records',async()=>{
  await stageLegacyMemberships(db,'gm','c',{write:true});
  await db.doc('campaigns/c/members/alice').update({status:'banned',revision:3});
  const preview=await prepareCampaignCutover(db,'gm','c');
  assert.equal(preview.ready,false);
  await assert.rejects(prepareCampaignCutover(db,'gm','c',{activate:true}),/unresolved conflicts/);
  assert.equal((await db.doc('campaigns/c').get()).data().membershipSchemaVersion,undefined);
  await db.doc('campaigns/c/members/alice').update({status:'active'});
  await db.doc('campaigns/c/members/eve').set({uid:'eve',campaignId:'c',status:'active',role:'player',revision:1});
  const extra=await prepareCampaignCutover(db,'gm','c');
  assert.equal(extra.ready,false);
  assert.ok(extra.issues.some(row=>row.code==='unmatched-staged-member'));
});

test('v2 applicant can create one pending request without receiving any campaign access',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2});
  const preview=await campaignJoinRequest(db,'eve',{action:'status',campaignId:'c',ucn:'123456789012'});
  assert.equal(preview.status,'none');
  const request=await campaignJoinRequest(db,'eve',{action:'submit',campaignId:'c',ucn:'123456789012'});
  assert.equal(request.status,'pending');
  assert.equal(request.alreadyExists,false);
  const repeated=await campaignJoinRequest(db,'eve',{action:'submit',campaignId:'c',ucn:'123456789012'});
  assert.equal(repeated.alreadyExists,true);
  assert.equal((await db.collection('campaigns/c/joinRequests').get()).size,1);
  assert.equal((await db.doc('campaigns/c').get()).data().roles.eve,undefined);
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  await assertFails(getDoc(doc(user('eve'),'campaigns/c')));
  await assertFails(getDoc(doc(user('eve'),'campaigns/c/characters/a')));
  await assertSucceeds(getDoc(doc(user('eve'),'campaigns/c/joinRequests/eve')));
  await assertSucceeds(getDoc(doc(user('gm'),'campaigns/c/joinRequests/eve')));
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/joinRequests/eve')));
  await assertFails(setDoc(doc(user('eve'),'campaigns/c/joinRequests/eve'),{status:'approved'}));
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c/joinRequests/eve'),{status:'approved'}));
  await assertFails(getDocs(collection(user('eve'),'campaigns/c/joinRequests')));
});

test('v2 request character preferences require real account ownership and never link sheets',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2});
  await assert.rejects(campaignJoinRequest(db,'eve',{
    action:'submit',campaignId:'c',ucn:'123456789012',characterId:'a'
  }),/not owned/);
  await db.doc('users/eve/characters/z').set({id:'z',ownerUid:'eve',xp:3000,inventory:[{id:'spellbook'}]});
  const saved=await campaignJoinRequest(db,'eve',{
    action:'submit',campaignId:'c',ucn:'123456789012',characterId:'z'
  });
  assert.equal(saved.requestedCharacterId,'z');
  assert.equal((await db.doc('users/eve/characters/z').get()).data().xp,3000);
  assert.equal((await db.doc('campaigns/c/characters/z').get()).exists,false);
  await assertFails(getDoc(doc(user('eve'),'campaigns/c')));
});

test('legacy, owner, current member and banned applicants never get new requests',async()=>{
  await assert.rejects(campaignJoinRequest(db,'eve',{
    action:'submit',campaignId:'c',ucn:'123456789012'
  }),/unavailable/);
  await db.doc('campaigns/c').update({membershipSchemaVersion:2});
  assert.equal((await campaignJoinRequest(db,'gm',{action:'submit',campaignId:'c',ucn:'123456789012'})).status,'member');
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'player',status:'active'});
  assert.equal((await campaignJoinRequest(db,'alice',{action:'submit',campaignId:'c',ucn:'123456789012'})).status,'member');
  await db.doc('campaigns/c/members/alice').update({status:'banned'});
  assert.equal((await campaignJoinRequest(db,'alice',{action:'submit',campaignId:'c',ucn:'123456789012'})).status,'blocked');
  assert.equal((await db.collection('campaigns/c/joinRequests').get()).size,0);
});

test('staged member requests cannot leak through unapproved browsers or alter legacy campaign rules',async()=>{
  await db.doc('campaigns/c/joinRequests/eve').set({
    uid:'eve',campaignId:'c',status:'pending',requestedAt:new Date(),requestedCharacterId:null
  });
  // No v1 clients can read unactivated join requests.
  await assertFails(getDoc(doc(user('eve'),'campaigns/c/joinRequests/eve')));
  await assertFails(getDoc(doc(user('gm'),'campaigns/c/joinRequests/eve')));
  await assertFails(setDoc(doc(user('alice'),'campaigns/c/joinRequests/alice'),{uid:'alice',status:'pending'}));
});

test('GM closed campaign rejects new join requests while retaining pending records',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,joinPolicy:{joinRequestsOpen:false}});
  const args={action:'submit',campaignId:'c',ucn:'123456789012'};
  assert.equal((await campaignJoinRequest(db,'eve',{...args,action:'status'})).status,'closed');
  await assert.rejects(campaignJoinRequest(db,'eve',args),/not accepting/);
  assert.equal((await db.doc('campaigns/c/joinRequests/eve').get()).exists,false);
  await db.doc('campaigns/c/joinRequests/alice').set({uid:'alice',campaignId:'c',status:'pending'});
  assert.equal((await campaignJoinRequest(db,'alice',{...args,action:'status'})).status,'pending');
});

test('GM approval grants active v2 membership while protecting character data and capacity',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,playerLimit:1});
  const before=(await db.doc('campaigns/c/characters/a').get()).data();
  await campaignJoinRequest(db,'eve',{action:'submit',campaignId:'c',ucn:'123456789012'});
  await assert.rejects(listPendingCampaignJoinRequests(db,'bob','c'),/authorised GM/);
  const queue=await listPendingCampaignJoinRequests(db,'gm','c');
  assert.equal(queue.requests.length,1);
  assert.equal(queue.requests[0].uid,'eve');
  await assertFails(getDoc(doc(user('eve'),'campaigns/c')));
  const approved=await reviewCampaignJoinRequest(db,'gm',{campaignId:'c',requestUid:'eve',decision:'approve',expectedRevision:1});
  assert.equal(approved.status,'approved');
  await assertSucceeds(getDoc(doc(user('eve'),'campaigns/c')));
  await assertSucceeds(getDoc(doc(user('eve'),'campaignMemberProjections/eve/campaigns/c')));
  assert.equal((await db.doc('campaigns/c/joinRequests/eve').get()).data().status,'approved');
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data(),before);
  assert.equal((await reviewCampaignJoinRequest(db,'gm',{campaignId:'c',requestUid:'eve',decision:'approve',expectedRevision:1})).alreadyReviewed,true);
});

test('GM decline and full campaign capacity never grant membership',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,playerLimit:1});
  await campaignJoinRequest(db,'eve',{action:'submit',campaignId:'c',ucn:'123456789012'});
  const rejected=await reviewCampaignJoinRequest(db,'gm',{campaignId:'c',requestUid:'eve',decision:'decline',expectedRevision:1});
  assert.equal(rejected.status,'declined');
  await assertFails(getDoc(doc(user('eve'),'campaigns/c')));
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  await campaignJoinRequest(db,'other',{action:'submit',campaignId:'c',ucn:'123456789012'});
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'player',status:'active'});
  await assert.rejects(reviewCampaignJoinRequest(db,'gm',{campaignId:'c',requestUid:'other',decision:'approve',expectedRevision:1}),/capacity/);
  assert.equal((await db.doc('campaigns/c/joinRequests/other').get()).data().status,'pending');
  assert.equal((await db.doc('campaigns/c/members/other').get()).exists,false);
});

test('auto approval requires owner opt-in and server enablement',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,playerLimit:2});
  await assert.rejects(setCampaignJoinApprovalMode(db,'alice','c','manual'),/owner/);
  await assert.rejects(setCampaignJoinApprovalMode(db,'gm','c','automatic'),/not enabled/);
  await setCampaignJoinApprovalMode(db,'gm','c','automatic',{autoAvailable:true});
  const pending=await campaignJoinRequest(db,'eve',{action:'submit',campaignId:'c',ucn:'123456789012'});
  assert.equal(pending.status,'pending');
  const approved=await campaignJoinRequest(db,'other',{action:'submit',campaignId:'c',ucn:'123456789012'}, {autoApproveEnabled:true});
  assert.equal(approved.status,'approved');
  await assertSucceeds(getDoc(doc(user('other'),'campaigns/c')));
  assert.equal((await db.doc('campaigns/c/joinReviewHistory/other').get()).data().mode,'automatic');
});

test('v2 GM roster lists canonical active, inactive and pending without granting access',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2});
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'player',status:'active',revision:1});
  await db.doc('campaigns/c/members/bob').set({uid:'bob',campaignId:'c',role:'player',status:'suspended',revision:2});
  await db.doc('campaigns/c/joinRequests/eve').set({uid:'eve',campaignId:'c',status:'pending',revision:1,requestedCharacterId:null,requestedAt:new Date()});
  const before=(await db.doc('campaigns/c/characters/a').get()).data();
  const roster=await listCampaignPlayerRoster(db,'gm','c');
  assert.equal(roster.source,'canonical');
  assert.equal(roster.summary.activePlayers,1);
  assert.equal(roster.inactive.find(x=>x.uid==='bob').status,'suspended');
  assert.equal(roster.pending.find(x=>x.uid==='eve').status,'pending');
  assert.equal(roster.active.find(x=>x.uid==='alice').characters[0].id,'a');
  await assert.rejects(listCampaignPlayerRoster(db,'bob','c'),/active campaign GM/);
  await assert.rejects(listCampaignPlayerRoster(db,'eve','c'),/active campaign GM/);
  await assertFails(getDoc(doc(user('eve'),'campaigns/c')));
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data(),before);
});

test('v1 GM roster preserves legacy access and shows no v2 request data',async()=>{
  const roster=await listCampaignPlayerRoster(db,'gm','c');
  assert.equal(roster.source,'legacy');
  assert.equal(roster.summary.activePlayers,2);
  assert.equal(roster.pending.length,0);
  await assert.rejects(listCampaignPlayerRoster(db,'eve','c'),/campaign GM/);
});

test('v2 GM suspend revokes Firestore access, actions and account projection while retaining owned sheets',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,membershipRevision:1});
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'player',status:'active',revision:1});
  await db.doc('campaignMemberProjections/alice/campaigns/c').set({campaignId:'c',role:'player',status:'active'});
  const sheetBefore=(await db.doc('users/alice/characters/a').get()).data();
  const campaignSheetBefore=(await db.doc('campaigns/c/characters/a').get()).data();
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c')));
  const response=await moderateCampaignMember(db,'gm',{
    campaignId:'c',memberUid:'alice',action:'suspend',expectedRevision:1,expectedStatus:'active'
  });
  assert.equal(response.status,'suspended');
  await assertFails(getDoc(doc(user('alice'),'campaigns/c')));
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/characters/a')));
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/liveSession/current')));
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/systems/itemEcosystem')));
  await assertFails(setDoc(doc(user('alice'),'campaigns/c/sessions/s/presence/alice'),{state:'online'}));
  assert.equal((await action('alice','updateCampaignCharacterResource',['c','a','hp',-1])).ok,false);
  assert.equal((await db.doc('campaignMemberProjections/alice/campaigns/c').get()).data().status,'suspended');
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data(),sheetBefore);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data(),campaignSheetBefore);
  await assertSucceeds(getDoc(doc(user('alice'),'users/alice/characters/a')));
  assert.equal((await moderateCampaignMember(db,'gm',{
    campaignId:'c',memberUid:'alice',action:'suspend',expectedRevision:1,expectedStatus:'active'
  })).alreadyApplied,true);
});

test('v2 GM remove and ban do not delete character data and owner can restore',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,membershipRevision:1});
  await db.doc('campaigns/c/members/bob').set({uid:'bob',campaignId:'c',role:'player',status:'active',revision:1});
  await db.doc('campaignMemberProjections/bob/campaigns/c').set({campaignId:'c',role:'player',status:'active'});
  const before=(await db.doc('users/bob/characters/b').get()).data();
  await moderateCampaignMember(db,'gm',{campaignId:'c',memberUid:'bob',action:'remove',expectedRevision:1,expectedStatus:'active',reason:'Left the campaign'});
  await assertFails(getDoc(doc(user('bob'),'campaigns/c')));
  await moderateCampaignMember(db,'gm',{campaignId:'c',memberUid:'bob',action:'ban',expectedRevision:2,expectedStatus:'removed',reason:'Severe rule breach'});
  assert.equal((await db.doc('campaigns/c/members/bob').get()).data().status,'banned');
  assert.equal((await db.doc('campaigns/c/memberModerationEvents/bob-3').get()).data().action,'ban');
  await moderateCampaignMember(db,'gm',{campaignId:'c',memberUid:'bob',action:'restore',expectedRevision:3,expectedStatus:'banned'});
  assert.equal((await db.doc('campaigns/c/members/bob').get()).data().status,'active');
  await assertSucceeds(getDoc(doc(user('bob'),'campaigns/c')));
  assert.deepEqual((await db.doc('users/bob/characters/b').get()).data(),before);
});

test('moderation protects owner, stale roles and capacity, and cannot be forged through client writes',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,playerLimit:1});
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'player',status:'active',revision:1});
  await db.doc('campaigns/c/members/bob').set({uid:'bob',campaignId:'c',role:'player',status:'suspended',revision:1});
  await db.doc('campaignMemberProjections/alice/campaigns/c').set({campaignId:'c',role:'player',status:'active'});
  await db.doc('campaignMemberProjections/bob/campaigns/c').set({campaignId:'c',role:'player',status:'suspended'});
  await assert.rejects(moderateCampaignMember(db,'bob',{campaignId:'c',memberUid:'alice',action:'suspend',expectedRevision:1,expectedStatus:'active'}),/authorised GM/);
  await assert.rejects(moderateCampaignMember(db,'gm',{campaignId:'c',memberUid:'gm',action:'suspend',expectedRevision:1,expectedStatus:'active'}),/protected/);
  await assert.rejects(moderateCampaignMember(db,'gm',{campaignId:'c',memberUid:'bob',action:'restore',expectedRevision:1,expectedStatus:'suspended'}),/capacity/);
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c/members/bob'),{status:'active'}));
  await assertFails(updateDoc(doc(user('bob'),'campaignMemberProjections/bob/campaigns/c'),{status:'active'}));
});

test('owner promotes and demotes Co-GM with immediate Firestore role and projection changes',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,membershipRevision:1,playerLimit:3});
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'player',status:'active',revision:1});
  await db.doc('campaignMemberProjections/alice/campaigns/c').set({campaignId:'c',role:'player',status:'active'});
  const before=(await db.doc('campaigns/c/characters/a').get()).data();
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/systems/gmWorkspace')));
  const promoted=await changeCampaignMemberRole(db,'gm',{
    campaignId:'c',memberUid:'alice',newRole:'co-gm',expectedRole:'player',expectedRevision:1,expectedStatus:'active'
  });
  assert.equal(promoted.role,'co-gm');
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/systems/gmWorkspace')));
  assert.equal((await db.doc('campaignMemberProjections/alice/campaigns/c').get()).data().role,'co-gm');
  await assert.rejects(changeCampaignMemberRole(db,'bob',{
    campaignId:'c',memberUid:'alice',newRole:'player',expectedRole:'co-gm',expectedRevision:2,expectedStatus:'active'
  }),/campaign owner/);
  const demoted=await changeCampaignMemberRole(db,'gm',{
    campaignId:'c',memberUid:'alice',newRole:'player',expectedRole:'co-gm',expectedRevision:2,expectedStatus:'active'
  });
  assert.equal(demoted.role,'player');
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/systems/gmWorkspace')));
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data(),before);
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/members/alice'),{role:'co-gm'}));
  await assertFails(updateDoc(doc(user('alice'),'campaignMemberProjections/alice/campaigns/c'),{role:'co-gm'}));
});

test('delegated Co-GM capabilities remain owner-only and changes appear in activity history',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,membershipRevision:1});
  await db.doc('campaigns/c/members/bob').set({
    uid:'bob',campaignId:'c',role:'co-gm',status:'active',revision:1,capabilityOverrides:{}
  });
  await db.doc('campaignMemberProjections/bob/campaigns/c').set({campaignId:'c',role:'co-gm',status:'active'});
  await assert.rejects(setCampaignCoGmPermission(db,'alice',{
    campaignId:'c',memberUid:'bob',capability:'review-join-requests',
    enabled:true,expectedRevision:1,expectedRole:'co-gm',expectedStatus:'active'
  }),/campaign owner/);
  const enabled=await setCampaignCoGmPermission(db,'gm',{
    campaignId:'c',memberUid:'bob',capability:'review-join-requests',
    enabled:true,expectedRevision:1,expectedRole:'co-gm',expectedStatus:'active'
  });
  assert.equal(enabled.enabled,true);
  assert.equal((await db.doc('campaigns/c/members/bob').get()).data().capabilityOverrides['review-join-requests'],true);
  await assert.rejects(setCampaignCoGmPermission(db,'gm',{
    campaignId:'c',memberUid:'bob',capability:'moderate-members',
    enabled:true,expectedRevision:1,expectedRole:'co-gm',expectedStatus:'active'
  }),/Refresh/);
  const history=await listCampaignMembershipActivity(db,'bob','c');
  assert.equal(history.events.some(e=>e.type==='permission'&&e.uid==='bob'),true);
  await assert.rejects(listCampaignMembershipActivity(db,'alice','c'),/active campaign GM/);
});

test('demoting Co-GM fails when campaign Player capacity has been reached',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,playerLimit:1});
  await db.doc('campaigns/c/members/alice').set({uid:'alice',campaignId:'c',role:'co-gm',status:'active',revision:1});
  await db.doc('campaigns/c/members/bob').set({uid:'bob',campaignId:'c',role:'player',status:'active',revision:1});
  await db.doc('campaignMemberProjections/alice/campaigns/c').set({campaignId:'c',role:'co-gm',status:'active'});
  await assert.rejects(changeCampaignMemberRole(db,'gm',{
    campaignId:'c',memberUid:'alice',newRole:'player',
    expectedRole:'co-gm',expectedRevision:1,expectedStatus:'active'
  }),/capacity/);
  assert.equal((await db.doc('campaigns/c/members/alice').get()).data().role,'co-gm');
});

test('Phase 5.2: canonical GM review imports a verified sheet without client link writes or private leaks',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,
    capacity:{maxActiveCharacters:5,maxCharactersPerPlayer:2}});
  await db.doc('campaigns/c/members/alice').set({
    uid:'alice',campaignId:'c',role:'player',status:'active',revision:1
  });
  await db.doc('campaignMemberProjections/alice/campaigns/c').set({
    campaignId:'c',role:'player',status:'active'
  });
  await db.doc('users/alice/characters/forge').set({
    id:'forge',sourceCharacterId:'forge',ownerUid:'alice',
    name:'Private Forge',xp:450,inventory:[{name:'Wand'}],
    secretNotes:'must remain private'
  });
  const queued=await campaignCharacterLink(db,'alice',{
    action:'request',campaignId:'c',sourceCharacterId:'forge'
  });
  assert.equal(queued.status,'pending');
  const result=await listPendingCampaignCharacterLinks(db,'gm','c');
  assert.equal(result.requests.length,1);
  assert.equal(JSON.stringify(result).includes('secretNotes'),false);
  const link=result.requests[0];
  const path='campaigns/c/characterLinks/'+link.linkId;
  await assertFails(getDoc(doc(user('alice'),path)));
  await assertFails(getDoc(doc(user('gm'),path)));
  await assertFails(setDoc(doc(user('alice'),path),{status:'approved'}));
  await assertFails(updateDoc(doc(user('gm'),path),{status:'approved'}));
  await assert.rejects(reviewCampaignCharacterLink(db,'bob',{
    campaignId:'c',linkId:link.linkId,decision:'approve',expectedRevision:link.revision
  }),/authorised GM/);
  const approved=await reviewCampaignCharacterLink(db,'gm',{
    campaignId:'c',linkId:link.linkId,decision:'approve',expectedRevision:link.revision
  });
  assert.equal(approved.status,'approved');
  assert.equal(approved.campaignCharacterId,queued.campaignCharacterId);
  const shared=(await db.doc('campaigns/c/characters/'+approved.campaignCharacterId).get()).data();
  assert.equal(shared.ownerUid,'alice');
  assert.equal(shared.sourceCharacterId,'forge');
  assert.equal(shared.xp,450);
  assert.deepEqual(shared.inventory,[{name:'Wand'}]);
  assert.equal(shared.secretNotes,undefined);
  assert.equal((await db.doc('users/alice/characters/forge').get()).data().secretNotes,'must remain private');
  assert.equal((await db.doc('users/alice/characters/forge').get()).data().campaignCharacterIds.c,
    approved.campaignCharacterId);
  await assertSucceeds(getDoc(doc(user('alice'),
    'campaigns/c/characters/'+approved.campaignCharacterId)));
  assert.equal((await db.doc('campaigns/c').get()).data().playerCharacterLinks[approved.campaignCharacterId],'alice');
  assert.equal((await listPendingCampaignCharacterLinks(db,'gm','c')).requests.length,0);
});

test('Phase 5.2: decline is reversible through fresh player request, not a stale GM replay',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,
    capacity:{maxActiveCharacters:5,maxCharactersPerPlayer:2}});
  await db.doc('campaigns/c/members/alice').set({
    uid:'alice',campaignId:'c',role:'player',status:'active',revision:1
  });
  await db.doc('campaignMemberProjections/alice/campaigns/c').set({
    campaignId:'c',role:'player',status:'active'
  });
  await db.doc('users/alice/characters/forge').set({id:'forge',ownerUid:'alice',xp:99});
  await campaignCharacterLink(db,'alice',{
    action:'request',campaignId:'c',sourceCharacterId:'forge'
  });
  const old=(await listPendingCampaignCharacterLinks(db,'gm','c')).requests[0];
  await reviewCampaignCharacterLink(db,'gm',{
    campaignId:'c',linkId:old.linkId,decision:'decline',expectedRevision:old.revision
  });
  assert.equal((await db.doc('campaigns/c/characters/'+old.campaignCharacterId).get()).exists,false);
  assert.equal((await db.doc('users/alice/characters/forge').get()).data().xp,99);
  await campaignCharacterLink(db,'alice',{
    action:'request',campaignId:'c',sourceCharacterId:'forge'
  });
  await assert.rejects(reviewCampaignCharacterLink(db,'gm',{
    campaignId:'c',linkId:old.linkId,decision:'approve',expectedRevision:old.revision
  }),/changed/);
  const next=(await listPendingCampaignCharacterLinks(db,'gm','c')).requests[0];
  assert.equal(next.revision,3);
});

test('Phase 5.3: archive and restore preserve owned gameplay and forbid browser recreation',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,
    capacity:{maxActiveCharacters:5,maxCharactersPerPlayer:2}});
  await db.doc('campaigns/c/members/alice').set({
    uid:'alice',campaignId:'c',role:'player',status:'active',revision:1
  });
  await db.doc('campaignMemberProjections/alice/campaigns/c').set({
    campaignId:'c',role:'player',status:'active'
  });
  await db.doc('users/alice/characters/lifecycle').set({
    id:'lifecycle',sourceCharacterId:'lifecycle',ownerUid:'alice',
    name:'Archived Forge',level:6,xp:440,coins:{copper:40},
    inventory:[{name:'Shield'}],privateNotes:'secret'
  });
  await campaignCharacterLink(db,'alice',{
    action:'request',campaignId:'c',sourceCharacterId:'lifecycle'
  });
  const row=(await listPendingCampaignCharacterLinks(db,'gm','c')).requests[0];
  const approval=await reviewCampaignCharacterLink(db,'gm',{
    campaignId:'c',linkId:row.linkId,decision:'approve',expectedRevision:row.revision
  });
  const id=approval.campaignCharacterId,path='campaigns/c/characters/'+id;
  await db.doc(path).update({xp:880,coins:{copper:90}});
  const live=(await db.doc(path).get()).data();
  const lifecycle=await changeCampaignCharacterLifecycle(db,'gm',{
    campaignId:'c',linkId:row.linkId,action:'deactivate',expectedRevision:2
  });
  assert.equal(lifecycle.status,'inactive');
  assert.equal((await db.doc(path).get()).exists,false);
  assert.equal((await db.doc('campaigns/c/archivedCharacters/'+id).get()).data().xp,880);
  const source=(await db.doc('users/alice/characters/lifecycle').get()).data();
  assert.equal(source.xp,880);
  assert.equal(source.privateNotes,'secret');
  assert.deepEqual(source.campaignCharacterIds,{});
  assert.equal((await db.doc('campaigns/c').get()).data().playerCharacterLinks[id],undefined);
  for(const client of [user('alice'),user('gm'),user('eve')]){
    await assertFails(getDoc(doc(client,'campaigns/c/archivedCharacters/'+id)));
    await assertFails(setDoc(doc(client,path),{id,ownerUid:'alice',sourceCharacterId:'lifecycle'}));
  }
  await assertFails(setDoc(doc(user('gm'),'campaigns/c/characters/forged'),{
    id:'forged',ownerUid:'gm',sourceCharacterId:'forged'
  }));
  await assertFails(deleteDoc(doc(user('gm'),'campaigns/c/characters/a')));
  const listed=await listCampaignCharacterLifecycle(db,'gm','c');
  assert.equal(listed.links.find(link=>link.linkId===row.linkId).status,'inactive');
  assert.equal(JSON.stringify(listed).includes('secret'),false);
  const restored=await changeCampaignCharacterLifecycle(db,'gm',{
    campaignId:'c',linkId:row.linkId,action:'restore',expectedRevision:3
  });
  assert.equal(restored.status,'approved');
  assert.equal((await db.doc(path).get()).data().xp,880);
  assert.equal((await db.doc('campaigns/c/archivedCharacters/'+id).get()).exists,false);
  assert.equal((await db.doc('campaigns/c').get()).data().playerCharacterLinks[id],'alice');
});

test('Phase 5.3: lifecycle unlink has no browser access shortcut or private sheet deletion',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,
    capacity:{maxActiveCharacters:5,maxCharactersPerPlayer:2}});
  await db.doc('campaigns/c/members/alice').set({
    uid:'alice',campaignId:'c',role:'player',status:'active',revision:1
  });
  await db.doc('campaignMemberProjections/alice/campaigns/c').set({
    campaignId:'c',role:'player',status:'active'
  });
  await db.doc('users/alice/characters/lifecycle').set({
    id:'lifecycle',ownerUid:'alice',name:'Forge',xp:900,inventory:[{name:'Ring'}]
  });
  await campaignCharacterLink(db,'alice',{
    action:'request',campaignId:'c',sourceCharacterId:'lifecycle'
  });
  const row=(await listPendingCampaignCharacterLinks(db,'gm','c')).requests[0];
  await reviewCampaignCharacterLink(db,'gm',{
    campaignId:'c',linkId:row.linkId,decision:'approve',expectedRevision:1
  });
  const removed=await changeCampaignCharacterLifecycle(db,'alice',{
    campaignId:'c',sourceCharacterId:'lifecycle',action:'unlink',expectedRevision:2
  });
  assert.equal(removed.status,'unlinked');
  const original=(await db.doc('users/alice/characters/lifecycle').get()).data();
  assert.equal(original.ownerUid,'alice');
  assert.equal(original.xp,900);
  assert.equal(original.sharedCampaignId,'');
  assert.equal((await db.doc('campaigns/c/archivedCharacters/'+row.campaignCharacterId).get()).data().status,'unlinked');
  assert.equal((await db.doc('campaigns/c/characters/'+row.campaignCharacterId).get()).exists,false);
  await assert.rejects(campaignCharacterLink(db,'alice',{
    action:'request',campaignId:'c',sourceCharacterId:'lifecycle'
  }),/inactive/);
  await assert.rejects(changeCampaignCharacterLifecycle(db,'alice',{
    campaignId:'c',sourceCharacterId:'lifecycle',action:'restore',expectedRevision:3
  }),/authorised GM/);
});


test('Phase 6.1: server-issued invitation is private and cannot grant campaign access',async()=>{
  await db.doc('campaigns/c').update({
    membershipSchemaVersion:2,joinPolicy:{joinRequestsOpen:true}
  });
  const signingKey='private-test-key-'.repeat(4);
  const issued=await issueSecureCampaignInvitation(db,'gm',{
    campaignId:'c',requestId:'secure-issue-00000001',type:'share-link',
    roleOffered:'player',expiresInHours:24,maxUses:1
  },{signingKey,now:new Date('2026-11-09T04:00:00.000Z')});
  assert.equal(issued.alreadyIssued,false);
  assert.equal(issued.token.length,43);
  const path='campaigns/c/invitations/'+issued.inviteId;
  const privateRecord=(await db.doc(path).get()).data();
  assert.equal(privateRecord.token,undefined);
  assert.equal(privateRecord.tokenDigest.length,64);
  assert.equal((await db.doc('campaigns/c').get()).data().invitations,undefined);
  assert.equal((await db.doc('campaigns/c/joinRequests/eve').get()).exists,false);
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  assert.equal((await db.doc('campaigns/c').get()).data().party.length,2);
  for(const identity of ['gm','alice','eve']){
    const client=user(identity);
    await assertFails(getDoc(doc(client,path)));
    await assertFails(getDocs(collection(client,'campaigns/c/invitations')));
    await assertFails(setDoc(doc(client,path),{token:'stolen',status:'active'}));
    await assertFails(updateDoc(doc(client,path),{usedCount:1}));
    await assertFails(deleteDoc(doc(client,path)));
    await assertFails(getDoc(doc(client,'campaignInvitationTokenIndex/'+privateRecord.tokenDigest)));
    await assertFails(setDoc(doc(client,'campaignInvitationTokenIndex/'+privateRecord.tokenDigest),{
      campaignId:'c',inviteId:issued.inviteId
    }));
    await assertFails(getDoc(doc(client,'campaignInvitationIssueThrottle/gm')));
  }
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),path)));
  const check=assertSecureInvitationEligible(privateRecord,{
    campaignId:'c',inviteId:issued.inviteId,token:issued.token,
    claimantUid:'eve',now:new Date('2026-11-09T04:05:00.000Z'),signingKey
  });
  assert.equal(check.requiresGMApproval,true);
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  const replay=await issueSecureCampaignInvitation(db,'gm',{
    campaignId:'c',requestId:'secure-issue-00000001',type:'share-link',
    roleOffered:'player',expiresInHours:24,maxUses:1
  },{signingKey,now:new Date('2026-11-09T04:00:00.000Z')});
  assert.equal(replay.alreadyIssued,true);
  assert.equal(replay.token,null);
});

test('Phase 6.1: only owner of upgraded campaign issues; verified email required',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2});
  const signingKey='private-test-key-'.repeat(4);
  const request={
    campaignId:'c',requestId:'secure-issue-00000002',type:'email',
    recipientEmail:'Player@Example.COM',roleOffered:'player',
    expiresInHours:1,maxUses:1
  };
  await assert.rejects(issueSecureCampaignInvitation(db,'bob',request,{
    signingKey
  }),/Only the owner/);
  const issued=await issueSecureCampaignInvitation(db,'gm',request,{
    signingKey,now:new Date('2026-11-09T04:00:00.000Z')
  });
  const row=(await db.doc('campaigns/c/invitations/'+issued.inviteId).get()).data();
  assert.equal(row.recipientEmailNormalized,'player@example.com');
  assert.throws(()=>assertSecureInvitationEligible(row,{
    campaignId:'c',inviteId:issued.inviteId,token:issued.token,
    claimantUid:'eve',claimantEmail:'player@example.com',
    emailVerified:false,signingKey,
    now:new Date('2026-11-09T04:20:00.000Z')
  }),/unavailable/);
  assert.throws(()=>assertSecureInvitationEligible(row,{
    campaignId:'c',inviteId:issued.inviteId,token:issued.token,
    claimantUid:'eve',claimantEmail:'player@example.com',
    emailVerified:true,signingKey,
    now:new Date('2026-11-09T05:00:00.000Z')
  }),/unavailable/);
});


test('Phase 6.2: only owner sees safe metadata, revocation prevents token reuse without joining',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2,
    joinPolicy:{joinRequestsOpen:true}});
  const signingKey='firebase-test-key-'.repeat(3);
  const issued=await issueSecureCampaignInvitation(db,'gm',{
    campaignId:'c',requestId:'phase-6-2-invite-00000001',
    type:'email',recipientEmail:' Player@example.COM ',
    roleOffered:'player',expiresInHours:48,maxUses:1
  },{signingKey,now:new Date('2026-11-09T04:00:00.000Z')});
  const token=issued.token;
  const path='campaigns/c/invitations/'+issued.inviteId;
  const before=(await db.doc('campaigns/c').get()).data();
  const list=await listSecureCampaignInvitations(db,'gm',{campaignId:'c'},
    {now:new Date('2026-11-09T05:00:00.000Z')});
  assert.equal(list.invitations.length,1);
  assert.equal(list.invitations[0].recipientEmail,'player@example.com');
  assert.equal(list.invitations[0].revision,1);
  assert.equal(list.nextCursor,null);
  assert.equal(JSON.stringify(list).includes(token),false);
  assert.equal(JSON.stringify(list).includes(
    (await db.doc(path).get()).data().tokenDigest),false);
  await assert.rejects(listSecureCampaignInvitations(db,'alice',{campaignId:'c'}),/Only the owner/);
  await assert.rejects(listSecureCampaignInvitations(db,'bob',{campaignId:'c'}),/Only the owner/);
  await assert.rejects(changeSecureCampaignInvitation(db,'alice',{
    campaignId:'c',inviteId:issued.inviteId,action:'revoke',expectedRevision:1
  }),/Only the owner/);
  const revoked=await changeSecureCampaignInvitation(db,'gm',{
    campaignId:'c',inviteId:issued.inviteId,action:'revoke',expectedRevision:1
  },{now:new Date('2026-11-09T05:00:00.000Z')});
  assert.equal(revoked.status,'revoked');
  assert.equal(revoked.revision,2);
  assert.equal((await db.doc('campaigns/c/auditEvents/invite-management-'+issued.inviteId+'-r1').get()).data().action,'revoke');
  await assert.rejects(changeSecureCampaignInvitation(db,'gm',{
    campaignId:'c',inviteId:issued.inviteId,action:'expire',expectedRevision:1
  }),/no longer active/);
  const revokedRecord=(await db.doc(path).get()).data();
  assert.throws(()=>assertSecureInvitationEligible(
    revokedRecord,{
      campaignId:'c',inviteId:issued.inviteId,token,
      claimantUid:'eve',claimantEmail:'player@example.com',
      emailVerified:true,now:new Date('2026-11-09T05:00:00.000Z'),signingKey
    }),/unavailable/);
  const after=(await db.doc('campaigns/c').get()).data();
  assert.deepEqual(after,before);
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  for(const uid of ['gm','alice','eve']){
    await assertFails(getDoc(doc(user(uid),path)));
    await assertFails(getDocs(collection(user(uid),'campaigns/c/invitations')));
    await assertFails(updateDoc(doc(user(uid),path),{status:'active'}));
  }
});

test('Phase 6.2: expired listing is metadata-only and no source or character changes',async()=>{
  await db.doc('campaigns/c').update({membershipSchemaVersion:2});
  const issued=await issueSecureCampaignInvitation(db,'gm',{
    campaignId:'c',requestId:'phase-6-2-invite-00000002',
    type:'share-link',roleOffered:'co-gm',expiresInHours:1,maxUses:1
  },{signingKey:'firebase-test-key-'.repeat(3),
    now:new Date('2026-11-09T04:00:00.000Z')});
  const listing=await listSecureCampaignInvitations(db,'gm',{campaignId:'c'},
    {now:new Date('2026-11-09T06:00:00.000Z')});
  assert.equal(listing.invitations[0].status,'expired');
  assert.equal(listing.invitations[0].roleOffered,'co-gm');
  assert.equal((await db.doc('campaigns/c/invitations/'+issued.inviteId).get()).data().status,'active');
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().ownerUid,'alice');
  assert.equal((await db.doc('campaigns/c/members/bob').get()).exists,false);
});

test('Phase 6.3: verified email invite creates pending request, never grants membership before review',async()=>{
  await db.doc('campaigns/c').update({
    membershipSchemaVersion:2,partySize:5,
    joinPolicy:{joinRequestsOpen:true,autoApprove:true}
  });
  const signingKey='firebase-acceptance-secret-'.repeat(2);
  const issued=await issueSecureCampaignInvitation(db,'gm',{
    campaignId:'c',requestId:'phase-6-3-invite-00000001',
    type:'email',recipientEmail:'Eve@example.COM',
    roleOffered:'co-gm',expiresInHours:48,maxUses:1
  },{signingKey,now:new Date('2026-11-09T04:00:00.000Z')});
  const source='campaigns/c/invitations/'+issued.inviteId;
  const data={campaignId:'c',inviteId:issued.inviteId,token:issued.token};
  const identity={uid:'eve',email:'eve@example.com',emailVerified:true};
  const preview=await previewSecureCampaignInvitation(db,identity,data,{
    signingKey,now:new Date('2026-11-09T05:00:00.000Z')
  });
  assert.equal(preview.roleOffered,'co-gm');
  assert.equal(preview.requiresGMApproval,true);
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  await assert.rejects(acceptSecureCampaignInvitation(db,{
    ...identity,emailVerified:false
  },data,{signingKey,now:new Date('2026-11-09T05:00:00.000Z')}),/unavailable/);
  const request=await acceptSecureCampaignInvitation(db,identity,data,{
    signingKey,now:new Date('2026-11-09T05:00:00.000Z')
  });
  assert.equal(request.status,'pending');
  assert.equal(request.offeredRole,'co-gm');
  assert.equal((await db.doc('campaigns/c/joinRequests/eve').get()).data().source,'secure-invite');
  assert.equal((await db.doc(source).get()).data().status,'exhausted');
  assert.equal((await db.doc(source).get()).data().usedCount,1);
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  assert.equal((await db.doc('campaignMemberProjections/eve/campaigns/c').get()).exists,false);
  assert.equal((await db.doc('campaigns/c').get()).data().roles.eve,undefined);
  const replay=await acceptSecureCampaignInvitation(db,identity,data,{
    signingKey,now:new Date('2026-11-11T05:00:00.000Z')
  });
  assert.equal(replay.alreadyExists,true);
  assert.equal((await db.doc(source).get()).data().usedCount,1);
  for(const uid of ['gm','alice','eve']){
    await assertFails(getDoc(doc(user(uid),source+'/claims/eve')));
    await assertFails(setDoc(doc(user(uid),source+'/claims/eve'),{status:'approved'}));
    await assertFails(updateDoc(doc(user(uid),'campaigns/c/joinRequests/eve'),{status:'approved'}));
  }
  const reviewed=await reviewCampaignJoinRequest(db,'gm',{
    campaignId:'c',requestUid:'eve',decision:'approve',expectedRevision:1
  });
  assert.equal(reviewed.status,'approved');
  assert.equal((await db.doc('campaigns/c/members/eve').get()).data().role,'player');
  assert.equal((await db.doc('campaignMemberProjections/eve/campaigns/c').get()).data().role,'player');
});

test('Phase 6.3: revocation and exhausted sharing block new claims and preserve campaign roster',async()=>{
  await db.doc('campaigns/c').update({
    membershipSchemaVersion:2,joinPolicy:{joinRequestsOpen:true}
  });
  const signingKey='firebase-acceptance-secret-'.repeat(2);
  const issued=await issueSecureCampaignInvitation(db,'gm',{
    campaignId:'c',requestId:'phase-6-3-invite-00000002',
    type:'share-link',roleOffered:'player',expiresInHours:24,maxUses:1
  },{signingKey,now:new Date('2026-11-09T04:00:00.000Z')});
  const data={campaignId:'c',inviteId:issued.inviteId,token:issued.token};
  const before=(await db.doc('campaigns/c').get()).data();
  await changeSecureCampaignInvitation(db,'gm',{
    campaignId:'c',inviteId:issued.inviteId,
    action:'revoke',expectedRevision:1
  },{now:new Date('2026-11-09T04:10:00.000Z')});
  await assert.rejects(acceptSecureCampaignInvitation(db,{uid:'eve'},data,{
    signingKey,now:new Date('2026-11-09T04:15:00.000Z')
  }),/unavailable/);
  assert.equal((await db.doc('campaigns/c/joinRequests/eve').get()).exists,false);
  assert.deepEqual((await db.doc('campaigns/c').get()).data(),before);
  assert.equal((await db.doc('campaigns/c/invitations/'+issued.inviteId).get()).data().usedCount,0);
});


test('Phase 7.2: GM-only bulk sending stores provider status privately and rotates tokens on resend',async()=>{
  await db.doc('campaigns/c').update({
    membershipSchemaVersion:2,joinPolicy:{joinRequestsOpen:true}
  });
  const opts={
    now:new Date('2026-11-09T09:00:00.000Z'),
    signingKey:'phase72-secure-signing-key-'.repeat(2),
    apiKey:'re_'+'x'.repeat(40),
    env:{
      ASTERIA_EMAIL_DELIVERY_ENABLED:'1',
      ASTERIA_EMAIL_SENDING_DOMAIN:'mail.asteriattrpg.com',
      ASTERIA_EMAIL_FROM:'invites@mail.asteriattrpg.com',
      ASTERIA_EMAIL_DOMAIN_VERIFIED:'1'
    }
  };
  let sends=0,lastLink=null;
  const mock=async data=>{
    sends++;lastLink=data.invitationUrl;
    return {status:'accepted',providerMessageId:'test_'+sends};
  };
  const input={
    campaignId:'c',requestId:'phase72-bulk-0000001',
    recipients:['eve@example.com','mallory@example.com'],
    roleOffered:'player',expiresInHours:24
  };
  await assert.rejects(sendCampaignEmailInvitations(db,'alice',input,{
    ...opts,deliver:mock
  }),/Only the owner/);
  const first=await sendCampaignEmailInvitations(db,'gm',input,{...opts,deliver:mock});
  assert.equal(first.results.length,2);
  assert.equal(first.results.every(row=>row.status==='accepted'),true);
  assert.equal(sends,2);
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  assert.equal((await db.doc('campaigns/c/joinRequests/eve').get()).exists,false);
  const before=(await db.doc('campaigns/c').get()).data();
  const inviteId=first.results[0].inviteId;
  const path='campaigns/c/invitations/'+inviteId;
  const privateInvite=(await db.doc(path).get()).data();
  assert.equal(privateInvite.deliveryStatus,'accepted');
  assert.equal(privateInvite.deliveryAttemptCount,1);
  assert.equal(privateInvite.token,undefined);
  assert.equal(JSON.stringify(privateInvite).includes(lastLink),false);
  for(const uid of ['gm','alice','eve']){
    await assertFails(getDoc(doc(user(uid),path)));
    await assertFails(updateDoc(doc(user(uid),path),{deliveryStatus:'delivered'}));
  }
  const replay=await sendCampaignEmailInvitations(db,'gm',input,{...opts,deliver:mock});
  assert.equal(replay.results.every(row=>row.alreadyExists),true);
  assert.equal(sends,2);
  const source=first.results[0];
  const rotated=await resendCampaignEmailInvitation(db,'gm',{
    campaignId:'c',requestId:'phase72-replace-00001',
    sourceInviteId:source.inviteId,expectedRevision:1
  },{...opts,deliver:mock});
  assert.equal(rotated.result.status,'accepted');
  assert.notEqual(rotated.result.inviteId,source.inviteId);
  assert.equal((await db.doc(path).get()).data().status,'revoked');
  assert.equal((await db.doc('campaigns/c/invitations/'+rotated.result.inviteId).get()).data().resendOfInviteId,inviteId);
  assert.equal(sends,3);
  assert.deepEqual((await db.doc('campaigns/c').get()).data(),before);
});


test('Phase 7.3: GM join alerts and player decisions remain recipient-private and gameplay-safe',async()=>{
  await db.doc('campaigns/c').update({
    membershipSchemaVersion:2,joinPolicy:{joinRequestsOpen:true},partySize:8
  });
  const before=(await db.doc('campaigns/c/characters/a').get()).data();
  const submitted=await campaignJoinRequest(db,'eve',{
    action:'submit',campaignId:'c',ucn:'123456789012'
  },{notificationsEnabled:true});
  assert.equal(submitted.status,'pending');
  const gm=await listCampaignNotifications(db,'gm');
  assert.equal(gm.notifications.length,1);
  assert.equal(gm.notifications[0].kind,'join-request');
  assert.equal(gm.unreadShown,1);
  assert.equal((await listCampaignNotifications(db,'eve')).notifications.length,0);
  const gmDoc='campaignNotificationInbox/gm/items/'+gm.notifications[0].notificationId;
  for(const uid of ['gm','alice','eve']){
    const client=user(uid);
    await assertFails(getDoc(doc(client,gmDoc)));
    await assertFails(getDocs(collection(client,'campaignNotificationInbox/gm/items')));
    await assertFails(setDoc(doc(client,gmDoc),{title:'Forged notice'}));
    await assertFails(updateDoc(doc(client,gmDoc),{readAt:new Date()}));
    await assertFails(deleteDoc(doc(client,gmDoc)));
  }
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),gmDoc)));
  const review=await reviewCampaignJoinRequest(db,'gm',{
    campaignId:'c',requestUid:'eve',decision:'approve',expectedRevision:1
  },{notificationsEnabled:true});
  assert.equal(review.status,'approved');
  const player=await listCampaignNotifications(db,'eve');
  assert.equal(player.notifications.length,1);
  assert.equal(player.notifications[0].kind,'join-approved');
  assert.equal(player.unreadShown,1);
  await assertFails(getDoc(doc(user('eve'),'campaignNotificationInbox/eve/items/'+
    player.notifications[0].notificationId)));
  const read=await markCampaignNotificationRead(db,'eve',
    player.notifications[0].notificationId);
  assert.equal(read.alreadyRead,false);
  assert.equal((await listCampaignNotifications(db,'eve')).unreadShown,0);
  assert.equal((await markCampaignNotificationRead(db,'eve',
    player.notifications[0].notificationId)).alreadyRead,true);
  assert.deepEqual((await db.doc('campaigns/c/characters/a').get()).data(),before);
  assert.equal((await db.doc('campaigns/c/members/eve').get()).data().role,'player');
  const replay=await reviewCampaignJoinRequest(db,'gm',{
    campaignId:'c',requestUid:'eve',decision:'approve',expectedRevision:1
  },{notificationsEnabled:true});
  assert.equal(replay.alreadyReviewed,true);
  assert.equal((await listCampaignNotifications(db,'eve')).notifications.length,1);
});

test('Phase 7.3: verified-account invitation notice is opaque and cannot grant access',async()=>{
  await db.doc('campaigns/c').update({
    membershipSchemaVersion:2,joinPolicy:{joinRequestsOpen:true}
  });
  const id='a'.repeat(64);
  const once=await notifyVerifiedEmailRecipient(db,'eve',{
    campaignId:'c',campaignName:'The Frost Throne',inviteId:id
  });
  assert.equal(once.alreadyExists,false);
  const again=await notifyVerifiedEmailRecipient(db,'eve',{
    campaignId:'c',campaignName:'The Frost Throne',inviteId:id
  });
  assert.equal(again.alreadyExists,true);
  const list=await listCampaignNotifications(db,'eve');
  assert.equal(list.notifications.length,1);
  assert.equal(list.notifications[0].kind,'email-invitation');
  assert.equal(JSON.stringify(list).includes(id),false);
  assert.equal((await db.doc('campaigns/c/members/eve').get()).exists,false);
  assert.equal((await db.doc('campaigns/c/joinRequests/eve').get()).exists,false);
  const privatePath='campaignNotificationInbox/eve/items/'+once.notificationId;
  await assertFails(getDoc(doc(user('gm'),privatePath)));
  await assertFails(getDoc(doc(user('eve'),privatePath)));
  await assertFails(setDoc(doc(user('eve'),privatePath),{readAt:new Date()}));
});

test('Phase 3.1: a reward equips directly, syncs both mirrors and cannot be claimed twice',async()=>{
  const item={id:'gm-sword',name:'Steel Sword',type:'Weapon',qty:1,marketPrice:50};
  await db.doc('campaigns/c/events/gm-reward-31').set({
    id:'gm-reward-31',type:'loot-reward',status:'delivered',targetCharacterId:'a',
    targetOwnerUid:'alice',payload:{item}
  });
  const claimed=await action('alice','resolveLootReward',['c','a','gm-reward-31','equip','Main Hand']);
  assert.equal(claimed.ok,true,claimed.error);
  const live=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(live.equipment['Main Hand'].name,'Steel Sword');
  assert.equal(live.inventory.filter(row=>row.equipped&&row.equippedSlot==='Main Hand').length,1);
  assert.equal((await db.doc('users/alice/characters/a').get()).data().equipment['Main Hand'].id,live.equipment['Main Hand'].id);
  const again=await action('alice','resolveLootReward',['c','a','gm-reward-31','equip','Main Hand']);
  assert.equal(again.applied,false);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory.length,live.inventory.length);
});

test('Phase 3.1: failed reward equipment validation keeps item and event pending',async()=>{
  const item={id:'gm-shield',name:'High Steel Kite Shield',type:'Armour',armourPieceType:'kiteShield',materialBaseAC:3,quality:'Average',qty:1};
  await db.doc('campaigns/c/events/gm-shield-31').set({
    id:'gm-shield-31',type:'loot-reward',status:'delivered',targetCharacterId:'a',
    targetOwnerUid:'alice',payload:{item}
  });
  const invalid=await action('alice','resolveLootReward',['c','a','gm-shield-31','equip','Head']);
  assert.equal(invalid.ok,false);
  assert.equal((await db.doc('campaigns/c/events/gm-shield-31').get()).data().resolvedAt,undefined);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().equipment?.Head,undefined);
  const accepted=await action('alice','resolveLootReward',['c','a','gm-shield-31','inventory','bag']);
  assert.equal(accepted.ok,true,accepted.error);
  assert.equal((await db.doc('campaigns/c/events/gm-shield-31').get()).data().status,'accepted');
});

test('Phase 3.1: rewards reject invalid quantities, actions and destinations without losing entitlement',async()=>{
  await db.doc('campaigns/c/events/gm-bad-31').set({
    id:'gm-bad-31',type:'loot-reward',status:'delivered',targetCharacterId:'a',
    targetOwnerUid:'alice',payload:{item:{name:'Potions',type:'Potion',qty:0}}
  });
  for(const [mode,destination] of [['inventory','bag'],['equip','Main Hand'],['unknown','bag']]){
    const result=await action('alice','resolveLootReward',['c','a','gm-bad-31',mode,destination]);
    assert.equal(result.ok,false);
  }
  assert.equal((await db.doc('campaigns/c/events/gm-bad-31').get()).data().resolvedAt,undefined);
  assert.equal((await action('bob','resolveLootReward',['c','a','gm-bad-31','declined',''])).ok,false);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory.length,1);
});

test('Phase 3.2: GM grants currency and pending items atomically to live and private character records',async()=>{
  const bundle={
    bundleName:'Bandit cache',message:'Recovered from the road',
    currency:{key:'silver',amount:5},
    items:[
      {id:'steel-knife',name:'Steel Knife',qty:2,material:'High Steel',quality:'Exceptional'},
      {id:'healing-vial',name:'Healing Vial',qty:1}
    ]
  };
  const result=await action('gm','grantGMRewardBundle',['c','a',bundle],'phase32-bundle-once');
  assert.equal(result.ok,true,result.error);
  assert.equal(result.itemEvents.length,2);
  const live=(await db.doc('campaigns/c/characters/a').get()).data();
  const owner=(await db.doc('users/alice/characters/a').get()).data();
  assert.equal(live.coins.silver,5);
  assert.deepEqual(owner.coins,live.coins);
  assert.equal(live.pendingItemRewards.length,2);
  assert.deepEqual(owner.pendingItemRewards,live.pendingItemRewards);
  assert.equal(live.inventory.length,1,'Offered items are not silently inserted');
  const event=(await db.doc('campaigns/c/events/'+result.itemEvents[0]).get()).data();
  assert.equal(event.status,'pending');
  assert.equal(event.payload.item.material,'High Steel');
  assert.equal(event.payload.item.quality,'Exceptional');
  assert.equal(event.payload.item.ownerUid,undefined);
  assert.equal((await db.doc('campaigns/c/events/'+result.currencyEvent).get()).data().payload.amount,5);
  const repeated=await action('gm','grantGMRewardBundle',['c','a',bundle],'phase32-bundle-once');
  assert.deepEqual(repeated,result);
  const after=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(after.pendingItemRewards.length,2);
  assert.equal(after.coins.silver,5);
  const claimed=await action('alice','resolveLootReward',['c','a',result.itemEvents[0],'inventory','bag']);
  assert.equal(claimed.ok,true,claimed.error);
  assert.equal((await db.doc('campaigns/c/events/'+result.itemEvents[0]).get()).data().status,'accepted');
});

test('Phase 3.2: award cannot be forged by players or outsiders and does not alter balances',async()=>{
  const award={currency:{key:'copper',amount:10}};
  assert.equal((await action('alice','grantGMRewardBundle',['c','a',award])).ok,false);
  assert.equal((await action('bob','grantGMRewardBundle',['c','a',award])).ok,false);
  assert.equal((await action('eve','grantGMRewardBundle',['c','a',award])).ok,false);
  const sheet=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(sheet.coins.copper,100);
  assert.equal((await db.collection('campaigns/c/events').get()).size,0);
});

test('Phase 3.2: rejected bundle leaves no item offers or currency credit',async()=>{
  for(const award of [
    {items:[{name:'Sword',qty:0}]},
    {currency:{key:'gold',amount:-2}},
    {currency:{key:'invalid',amount:5}},
    {items:[{name:'Vial',qty:2.5}]}
  ])assert.equal((await action('gm','grantGMRewardBundle',['c','a',award])).ok,false);
  const sheet=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(sheet.pendingItemRewards,undefined);
  assert.deepEqual(sheet.coins,{copper:100});
  assert.equal((await db.collection('campaigns/c/events').get()).size,0);
});

test('Phase 3.2: GM reward refuses unlinked character and missing private owner record',async()=>{
  await db.doc('users/alice/characters/a').delete();
  const first=await action('gm','grantGMRewardBundle',['c','a',{currency:{key:'copper',amount:1}}]);
  assert.equal(first.ok,false);
  await db.doc('users/alice/characters/a').set({
    id:'a',ownerUid:'alice',name:'a',inventory:[],coins:{copper:100}
  });
  await db.doc('campaigns/c').update({'playerCharacterLinks.a':FieldValue.delete(),'characters.a':FieldValue.delete(),'players.alice.characterIds':[]});
  const second=await action('gm','grantGMRewardBundle',['c','a',{currency:{key:'copper',amount:1}}]);
  assert.equal(second.ok,false);
  assert.equal((await db.collection('campaigns/c/events').get()).size,0);
});

test('Phase 3.3: GM consolidates legacy shops into isolated docs without losing stock',async()=>{
  const old={id:'market',name:'Market',status:'open',buyModifier:1,sellModifier:1,currencyCopper:1000,
    stock:[{qty:3,item:{name:'Gem',marketValue:0.05,marketPrice:0.1}}]};
  await db.doc('campaigns/c/systems/itemEcosystem').set({shops:[old],playerItemRequests:[]});
  await db.doc('campaigns/c/systems/itemPublic').set({
    version:'asteria-item-public-v1',shops:[old],partyLoot:[],sharedStorages:[]
  });
  const denied=await action('alice','syncCampaignShopStores',['c','a']);
  assert.equal(denied.ok,false);
  const first=await action('gm','syncCampaignShopStores',['c','a']);
  assert.equal(first.ok,true,first.error);
  assert.equal(first.migrated,1);
  assert.equal(first.remaining,0);
  const canonical=(await db.doc('campaigns/c/shops/market').get()).data();
  assert.equal(canonical.stock[0].qty,3);
  assert.deepEqual((await db.doc('campaigns/c/systems/itemEcosystem').get()).data().shops,[]);
  assert.deepEqual((await db.doc('campaigns/c/systems/itemPublic').get()).data().shops,[]);
  assert.equal((await action('gm','syncCampaignShopStores',['c','a'])).migrated,0);
  assert.equal((await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/shops/market')))).data().stock[0].qty,3);
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/shops/market'),{currencyCopper:999999}));
  await assertFails(updateDoc(doc(user('gm'),'campaigns/c/shops/market'),{currencyCopper:999999}));
});

test('Phase 3.3: concurrent canonical shop checkout has one authoritative stock record',async()=>{
  await db.doc('campaigns/c/shops/village').set({
    id:'village',name:'Village Shop',status:'open',buyModifier:1,sellModifier:1,currencyCopper:1000,
    stock:[{qty:1,item:{name:'Gem',marketValue:0.05,marketPrice:0.1}}]
  });
  const results=await Promise.all([
    action('alice','buyLiveShopItem',['c','a','village',0,1]),
    action('alice','buyLiveShopItem',['c','a','village',0,1])
  ]);
  assert.equal(results.filter(row=>row.ok).length,1);
  assert.equal((await db.doc('campaigns/c/shops/village').get()).data().stock[0].qty,0);
  const live=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(live.coins.copper,90);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,live.inventory);
});

test('Phase 3.3: GM shop controls do not alter unrelated campaign economy data',async()=>{
  const denied=await action('alice','manageCampaignShop',['c','a',{type:'save',shop:{id:'forge',name:'Forged'}}]);
  assert.equal(denied.ok,false);
  const created=await action('gm','manageCampaignShop',['c','a',{type:'save',shop:{
    id:'forge',name:'Village Forge',type:'Blacksmith',status:'closed',
    buyModifier:1,sellModifier:1,visitorCharacterIds:[],stock:[],currencyCopper:1000
  }}]);
  assert.equal(created.ok,true,created.error);
  assert.equal((await db.doc('campaigns/c/shops/forge').get()).data().name,'Village Forge');
  const stocked=await action('gm','manageCampaignShop',['c','a',{type:'stock',shopId:'forge',
    item:{name:'Steel Dagger',material:'Steel',marketValue:0.1,marketPrice:0.2},quantity:2}]);
  assert.equal(stocked.ok,true,stocked.error);
  assert.equal((await db.doc('campaigns/c/shops/forge').get()).data().stock[0].qty,2);
  assert.deepEqual((await db.doc('campaigns/c/systems/itemEcosystem').get()).data().shops,[]);
  const removed=await action('gm','manageCampaignShop',['c','a',{type:'delete',shopId:'forge'}]);
  assert.equal(removed.ok,true,removed.error);
  assert.equal((await db.doc('campaigns/c/shops/forge').get()).data().status,'deleted');
});

test('Phase 3.3: GM migrates private saved bundles without losing their item details',async()=>{
  const old={id:'gm-bundle-cache',name:'Cache',createdAt:'2026-01-01',
    currency:{key:'gold',amount:3},
    items:[{name:'Iron Sword',qty:2,material:'Iron',quality:'Average'}],message:'Found in a chest'};
  await db.doc('campaigns/c/systems/gmWorkspace').set({gameplay:{rewardBundles:[old],lootTables:[{id:'old-loot'}]},privateNotes:'Private GM'});
  assert.equal((await action('alice','syncGMRewardBundles',['c','a'])).ok,false);
  const done=await action('gm','syncGMRewardBundles',['c','a']);
  assert.equal(done.ok,true,done.error);
  assert.equal(done.migrated,1);
  const canonical=(await db.doc('campaigns/c/rewardBundles/gm-bundle-cache').get()).data();
  assert.equal(canonical.items[0].material,'Iron');
  const workspace=(await db.doc('campaigns/c/systems/gmWorkspace').get()).data();
  assert.deepEqual(workspace.gameplay.rewardBundles,[]);
  assert.deepEqual(workspace.gameplay.lootTables,[{id:'old-loot'}]);
  assert.equal(workspace.privateNotes,'Private GM');
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/rewardBundles/gm-bundle-cache')));
  await assertFails(setDoc(doc(user('alice'),'campaigns/c/rewardBundles/fake'),old));
  const read=await assertSucceeds(getDoc(doc(user('gm'),'campaigns/c/rewardBundles/gm-bundle-cache')));
  assert.equal(read.data().name,'Cache');
  const updated=await action('gm','manageGMRewardBundle',['c','a',{type:'save',id:'gm-bundle-cache',
    bundle:{...canonical,name:'Updated Cache'}}]);
  assert.equal(updated.ok,true,updated.error);
  assert.equal((await db.doc('campaigns/c/rewardBundles/gm-bundle-cache').get()).data().name,'Updated Cache');
  const deleted=await action('gm','manageGMRewardBundle',['c','a',{type:'delete',id:'gm-bundle-cache'}]);
  assert.equal(deleted.ok,true,deleted.error);
  assert.equal((await db.doc('campaigns/c/rewardBundles/gm-bundle-cache').get()).data().deleted,true);
});


test('Phase 5.1: shared party stashes enforce permissions and move items with both owner mirrors atomically',async()=>{
  const created=await action('gm','managePartyStash',['c','a',{type:'create',stashId:'party-chest',stash:{name:'Party Chest',kind:'chest'}}]);
  assert.equal(created.ok,true,created.error);
  const stashPath='campaigns/c/partyStashes/party-chest';
  await assertSucceeds(getDoc(doc(user('alice'),stashPath)));
  await assertFails(getDoc(doc(user('eve'),stashPath)));
  await assertFails(setDoc(doc(user('alice'),stashPath),{id:'party-chest',items:[]}));
  const denied=await action('alice','managePartyStash',['c','a',{type:'create',stashId:'forged',stash:{name:'Free Items'}}]);
  assert.equal(denied.ok,false);
  assert.equal((await db.doc('campaigns/c/partyStashes/forged').get()).exists,false);
  const deposited=await action('alice','movePartyStashItem',['c','a',{
    type:'deposit',stashId:'party-chest',itemId:'sword',quantity:1
  }]);
  assert.equal(deposited.ok,true,deposited.error);
  const stash=(await db.doc(stashPath).get()).data();
  assert.equal(stash.items.length,1);
  assert.equal(stash.items[0].qty,1);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory.find(x=>x.id==='sword').qty,1);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,
    (await db.doc('campaigns/c/characters/a').get()).data().inventory);
  const returned=await action('bob','movePartyStashItem',['c','b',{
    type:'withdraw',stashId:'party-chest',itemId:stash.items[0].id,
    quantity:1,storageId:'bag'
  }]);
  assert.equal(returned.ok,true,returned.error);
  assert.equal((await db.doc(stashPath).get()).data().items.length,0);
  const bob=(await db.doc('campaigns/c/characters/b').get()).data();
  assert.equal(bob.inventory.reduce((n,item)=>n+(item.name==='Sword'?Number(item.qty):0),0),3);
  assert.deepEqual((await db.doc('users/bob/characters/b').get()).data().inventory,bob.inventory);
  const repeat=await action('bob','movePartyStashItem',['c','b',{
    type:'withdraw',stashId:'party-chest',itemId:stash.items[0].id,quantity:1,storageId:'bag'
  }]);
  assert.equal(repeat.ok,false);
  const removed=await action('gm','managePartyStash',['c','a',{type:'delete',stashId:'party-chest'}]);
  assert.equal(removed.ok,true,removed.error);
  assert.equal((await db.doc(stashPath).get()).exists,false);
});

test('Phase 5.1: unrevealed treasure is GM-only and single-claim atomically transfers hidden item metadata',async()=>{
  const created=await action('gm','managePartyLootDrop',['c','a',{
    type:'create',lootId:'hidden-sword',drop:{
      title:'Sealed Coffer',source:'Ruins',kind:'item',
      item:{id:'secret-sword',name:'Sunblade',trueName:'Sunblade',basicName:'Unidentified Blade',
        identified:false,rarity:'Legendary',description:'Secret',qty:1}
    }
  }]);
  assert.equal(created.ok,true,created.error);
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/partyLootDrafts/hidden-sword')));
  await assertSucceeds(getDoc(doc(user('gm'),'campaigns/c/partyLootDrafts/hidden-sword')));
  assert.equal((await db.doc('campaigns/c/partyLoot/hidden-sword').get()).exists,false);
  const early=await action('alice','claimPartyLoot',['c','a',{lootId:'hidden-sword',storageId:'bag'}]);
  assert.equal(early.ok,false);
  const revealed=await action('gm','managePartyLootDrop',['c','a',{type:'reveal',lootId:'hidden-sword'}]);
  assert.equal(revealed.ok,true,revealed.error);
  const publicDrop=(await db.doc('campaigns/c/partyLoot/hidden-sword').get()).data();
  assert.equal(publicDrop.item.name,'Unidentified Blade');
  assert.equal(publicDrop.item.trueName,undefined);
  assert.equal(publicDrop.secretItem,undefined);
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/partyLoot/hidden-sword')));
  const claim=await action('alice','claimPartyLoot',['c','a',{lootId:'hidden-sword',storageId:'bag'}]);
  assert.equal(claim.ok,true,claim.error);
  const owner=(await db.doc('users/alice/characters/a').get()).data();
  const claimed=owner.inventory.find(row=>row.trueName==='Sunblade');
  assert.ok(claimed,'owner receives the original item, not the masked public preview');
  assert.equal((await db.doc('campaigns/c/partyLoot/hidden-sword').get()).data().status,'claimed');
  const another=await action('bob','claimPartyLoot',['c','b',{lootId:'hidden-sword',storageId:'bag'}]);
  assert.equal(another.ok,false);
  assert.equal((await db.doc('campaigns/c/characters/b').get()).data().inventory.some(row=>row.trueName==='Sunblade'),false);
});

test('Phase 5.1: GM currency distribution pays exact shares with owner mirrors, blocks duplicate splitting',async()=>{
  const created=await action('gm','managePartyLootDrop',['c','a',{
    type:'create',lootId:'treasure-copper',revealNow:true,
    drop:{kind:'currency',title:'Coin Cache',source:'Ruins',currencyCopper:5}
  }]);
  assert.equal(created.ok,true,created.error);
  const ids=['b','a'];
  const sent=await action('gm','splitPartyLootCurrency',['c','a',{lootId:'treasure-copper',recipientIds:ids}],'split-1');
  assert.equal(sent.ok,true,sent.error);
  assert.deepEqual(sent.shares,[{characterId:'a',copper:3},{characterId:'b',copper:2}]);
  for(const [id,uid,extra] of [['a','alice',3],['b','bob',2]]){
    const current=(await db.doc('campaigns/c/characters/'+id).get()).data();
    const privateOwner=(await db.doc('users/'+uid+'/characters/'+id).get()).data();
    assert.equal((current.coins.copper||0)+(current.coins.silver||0)*100+(current.coins.gold||0)*10000,100+extra);
    assert.deepEqual(privateOwner.coins,current.coins);
  }
  const replay=await action('gm','splitPartyLootCurrency',['c','a',{lootId:'treasure-copper',recipientIds:ids}],'split-1');
  assert.equal(replay.ok,true);
  const different=await action('gm','splitPartyLootCurrency',['c','a',{lootId:'treasure-copper',recipientIds:ids}],'split-2');
  assert.equal(different.ok,false);
  const denied=await action('alice','splitPartyLootCurrency',['c','a',{lootId:'treasure-copper',recipientIds:ids}]);
  assert.equal(denied.ok,false);
  assert.equal((await db.doc('campaigns/c/partyLoot/treasure-copper').get()).data().status,'split');
});

test('Phase 5.1: chest cannot be deleted with outstanding contents and players cannot bypass a closed stash',async()=>{
  assert.equal((await action('gm','managePartyStash',['c','a',{
    type:'create',stashId:'locked-chest',stash:{name:'Locked Chest'}
  }])).ok,true);
  assert.equal((await action('gm','managePartyStash',['c','a',{
    type:'add-item',stashId:'locked-chest',item:{name:'Treasure Key',qty:1,identified:true},quantity:1
  }])).ok,true);
  const deleteWithContents=await action('gm','managePartyStash',['c','a',{type:'delete',stashId:'locked-chest'}]);
  assert.equal(deleteWithContents.ok,false);
  assert.equal((await action('gm','managePartyStash',['c','a',{
    type:'update',stashId:'locked-chest',stash:{status:'closed'}
  }])).ok,true);
  const withdrawal=await action('alice','movePartyStashItem',['c','a',{
    type:'withdraw',stashId:'locked-chest',itemId:'stash-item-not-real',
    quantity:1,storageId:'bag'
  }]);
  assert.equal(withdrawal.ok,false);
  assert.match(withdrawal.error,/closed/);
});


test('Phase 5.2: merchant proposals remain private and require GM-approved atomic settlement',async()=>{
  await db.doc('campaigns/c/shops/smith').set({
    id:'smith',name:'Village Smith',status:'open',currencyCopper:1000,buyModifier:1,sellModifier:1,
    stock:[{qty:2,item:{name:'Iron Sword',definitionId:'base:sword',marketPrice:1,marketValue:.5}}]
  });
  const offered=await action('alice','createMerchantDeal',['c','a','smith',0,{quantity:1,offeredCopper:30,note:'A fair price?'}]);
  assert.equal(offered.ok,true,offered.error);
  const deal=offered.deal;
  assert.equal(deal.status,'pending');
  const ref=db.doc('campaigns/c/merchantDeals/'+deal.id);
  await assertSucceeds(getDoc(doc(user('alice'),ref.path)));
  await assertFails(getDoc(doc(user('bob'),ref.path)));
  await assertFails(updateDoc(doc(user('alice'),ref.path),{status:'approved'}));
  const before=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(before.coins.copper,100);
  assert.equal((await action('bob','respondMerchantDeal',['c','gm-scope',deal.id,'approve'])).ok,false);
  const settled=await action('gm','respondMerchantDeal',['c','gm-scope',deal.id,'approve']);
  assert.equal(settled.ok,true,settled.error);
  const character=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(character.coins.copper,70);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,character.inventory);
  assert.equal((await db.doc('campaigns/c/shops/smith').get()).data().stock[0].qty,1);
  assert.equal((await ref.get()).data().status,'approved');
  assert.equal((await action('gm','respondMerchantDeal',['c','gm-scope',deal.id,'approve'])).ok,false);
});

test('Phase 5.2: cancelled and stale merchant offers cannot charge or move inventory',async()=>{
  await db.doc('campaigns/c/shops/market').set({
    id:'market',name:'Market',status:'open',currencyCopper:200,buyModifier:1,sellModifier:1,
    stock:[{qty:1,item:{name:'Potion',definitionId:'base:potion',marketPrice:1,marketValue:.5}}]
  });
  const offer=await action('alice','createMerchantDeal',['c','a','market',0,{quantity:1,offeredCopper:25}]);
  assert.equal(offer.ok,true,offer.error);
  const cancelled=await action('alice','cancelMerchantDeal',['c','a',offer.deal.id]);
  assert.equal(cancelled.ok,true,cancelled.error);
  assert.equal((await action('gm','respondMerchantDeal',['c','gm-scope',offer.deal.id,'approve'])).ok,false);
  const pending=await action('alice','createMerchantDeal',['c','a','market',0,{quantity:1,offeredCopper:25}]);
  assert.equal(pending.ok,true,pending.error);
  const changedShop=(await db.doc('campaigns/c/shops/market').get()).data();
  changedShop.stock[0].qty=0;
  await db.doc('campaigns/c/shops/market').set(changedShop);
  const blocked=await action('gm','respondMerchantDeal',['c','gm-scope',pending.deal.id,'approve']);
  assert.equal(blocked.ok,false);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().coins.copper,100);
});


test('Phase 5.3: GMs alone store secret item notes and players see only revealed lore',async()=>{
  const denied=await action('alice','manageItemLore',['c','a',{type:'save',characterId:'a',itemId:'sword',
    lore:{curse:'Moonlit curse',hiddenProperties:'Forbidden magic'}}]);
  assert.equal(denied.ok,false);
  const saved=await action('gm','manageItemLore',['c','gm-scope',{type:'save',characterId:'a',itemId:'sword',
    lore:{curse:'Moonlit curse',hiddenProperties:'Forbidden magic',gmNotes:'GM secret',originalOwner:'Old king'}}]);
  assert.equal(saved.ok,true,saved.error);
  const secretPath='campaigns/c/itemLore/a__sword';
  const publicPath='campaigns/c/itemDiscoveries/a__sword';
  await assertFails(getDoc(doc(user('alice'),secretPath)));
  await assertFails(getDoc(doc(user('bob'),secretPath)));
  await assertSucceeds(getDoc(doc(user('gm'),secretPath)));
  await assertFails(setDoc(doc(user('alice'),publicPath),{ownerUid:'alice',revealedLore:['forged']}));
  const found=await action('gm','manageItemLore',['c','gm-scope',{type:'reveal',characterId:'a',itemId:'sword',
    description:'The maker mark belongs to an ancient forge.'}]);
  assert.equal(found.ok,true,found.error);
  const publicRecord=(await assertSucceeds(getDoc(doc(user('alice'),publicPath)))).data();
  const ownerList=await assertSucceeds(getDocs(query(collection(user('alice'),'campaigns/c/itemDiscoveries'),where('ownerUid','==','alice'))));
  assert.equal(ownerList.size,1);
  assert.deepEqual(publicRecord.revealedLore,['The maker mark belongs to an ancient forge.']);
  assert.equal(publicRecord.curse,undefined);
  assert.equal(publicRecord.gmNotes,undefined);
  assert.deepEqual(publicRecord.ownershipHistory,[]);
  await assertFails(getDoc(doc(user('bob'),publicPath)));
  const updated=await action('gm','manageItemLore',['c','gm-scope',{type:'save',characterId:'a',itemId:'sword',
    lore:{ownershipPublic:true}}]);
  assert.equal(updated.ok,true,updated.error);
  const provenance=(await db.doc(publicPath).get()).data();
  assert.equal(provenance.ownershipHistory[0].owner,'a');
});
test('Phase 5.3: lore cannot be attached to missing inventory items or forged characters',async()=>{
  const missing=await action('gm','manageItemLore',['c','gm-scope',{
    type:'save',characterId:'a',itemId:'not-owned',lore:{gmNotes:'none'}
  }]);
  assert.equal(missing.ok,false);
  const unauthorized=await action('bob','manageItemLore',['c','b',{
    type:'reveal',characterId:'a',itemId:'sword',description:'forged lore'
  }]);
  assert.equal(unauthorized.ok,false);
  assert.equal((await db.collection('campaigns/c/itemLore').get()).size,0);
});


test('Phase 6.1: only authenticated GMs may save or inspect private loot tables',async()=>{
  const table={name:'Bandit Cache',description:'GM-only treasure',location:'Bridge',threatTier:3,status:'active',
    entries:[{id:'empty',kind:'nothing',weight:1,note:''},
      {id:'coins',kind:'currency',weight:2,minCopper:10,maxCopper:15,note:''},
      {id:'blade',kind:'item',weight:3,name:'Iron Sword',definitionId:'base:sword',minQuantity:1,maxQuantity:2,note:''}]};
  const denied=await action('alice','manageLootTable',['c','gm-scope',{
    type:'save',tableId:'bandits',expectedRevision:0,table
  }]);
  assert.equal(denied.ok,false);
  const saved=await action('gm','manageLootTable',['c','gm-scope',{
    type:'save',tableId:'bandits',expectedRevision:0,table
  }]);
  assert.equal(saved.ok,true,saved.error);
  assert.equal(saved.revision,1);
  const path='campaigns/c/lootTables/bandits';
  assert.equal((await db.doc(path).get()).data().entries.length,3);
  await assertSucceeds(getDoc(doc(user('gm'),path)));
  await assertFails(getDoc(doc(user('alice'),path)));
  await assertFails(getDocs(collection(user('bob'),'campaigns/c/lootTables')));
  await assertFails(setDoc(doc(user('gm'),path),{name:'Forged'}));
  const duplicate=await action('gm','manageLootTable',['c','gm-scope',{
    type:'save',tableId:'bandits',expectedRevision:0,table
  }]);
  assert.equal(duplicate.ok,false);
  const stale=await action('gm','manageLootTable',['c','gm-scope',{
    type:'save',tableId:'bandits',expectedRevision:5,table
  }]);
  assert.equal(stale.ok,false);
});

test('Phase 6.1: preview is receipt-safe and never mints items, currency or public loot',async()=>{
  const table={name:'Coin Chest',threatTier:1,status:'active',entries:[
    {id:'coins',kind:'currency',weight:1,minCopper:2,maxCopper:5,note:''}
  ]};
  assert.equal((await action('gm','manageLootTable',['c','gm-scope',{
    type:'save',tableId:'chest',expectedRevision:0,table
  }])).ok,true);
  const before=(await db.doc('campaigns/c/characters/a').get()).data();
  const first=await action('gm','manageLootTable',['c','gm-scope',{
    type:'preview',tableId:'chest'
  }],'loot-preview-1');
  assert.equal(first.ok,true,first.error);
  assert.equal(first.preview,true);
  assert.equal(first.roll.kind,'currency');
  assert.ok(first.roll.currencyCopper>=2&&first.roll.currencyCopper<=5);
  const replay=await action('gm','manageLootTable',['c','gm-scope',{
    type:'preview',tableId:'chest'
  }],'loot-preview-1');
  assert.deepEqual(replay,first);
  const after=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.deepEqual(after.inventory,before.inventory);
  assert.deepEqual(after.coins,before.coins);
  assert.equal((await db.collection('campaigns/c/partyLoot').get()).size,0);
  assert.equal((await action('gm','manageLootTable',['c','gm-scope',{
    type:'archive',tableId:'chest',expectedRevision:1
  }])).ok,true);
  const archived=await action('gm','manageLootTable',['c','gm-scope',{
    type:'preview',tableId:'chest'
  }]);
  assert.equal(archived.ok,false);
});


test('Phase 6.2: GM generates hidden table treasure and reveals it through existing party loot',async()=>{
  const table={name:'Forest Chest',location:'Old Forest',threatTier:2,status:'active',
    entries:[{id:'sword',kind:'item',weight:1,name:'Iron Sword',
      definitionId:'base:sword',minQuantity:2,maxQuantity:2,note:'Secret relic'}]};
  const saved=await action('gm','manageLootTable',['c','gm-scope',{
    type:'save',tableId:'forest',expectedRevision:0,table
  }]);
  assert.equal(saved.ok,true,saved.error);
  const forbidden=await action('alice','manageLootTable',['c','a',{
    type:'generate',tableId:'forest',expectedRevision:1
  }]);
  assert.equal(forbidden.ok,false);
  const generated=await action('gm','manageLootTable',['c','gm-scope',{
    type:'generate',tableId:'forest',expectedRevision:1
  }],'phase62-generate-1');
  assert.equal(generated.ok,true,generated.error);
  assert.equal(generated.generated,true);
  assert.equal(generated.roll.item.quantity,2);
  const lootId=generated.lootId;
  const draftPath='campaigns/c/partyLootDrafts/'+lootId;
  const publicPath='campaigns/c/partyLoot/'+lootId;
  assert.equal((await db.doc(publicPath).get()).exists,false);
  const draft=(await db.doc(draftPath).get()).data();
  assert.equal(draft.visibility,'hidden');
  assert.equal(draft.secretItem.qty,2);
  assert.equal(draft.generatedFrom.tableId,'forest');
  await assertFails(getDoc(doc(user('alice'),draftPath)));
  await assertSucceeds(getDoc(doc(user('gm'),draftPath)));
  const replay=await action('gm','manageLootTable',['c','gm-scope',{
    type:'generate',tableId:'forest',expectedRevision:1
  }],'phase62-generate-1');
  assert.deepEqual(replay,generated);
  assert.equal((await db.collection('campaigns/c/partyLootDrafts').get()).size,1);
  const revealed=await action('gm','managePartyLootDrop',['c','gm-scope',{type:'reveal',lootId}]);
  assert.equal(revealed.ok,true,revealed.error);
  const publicDrop=(await assertSucceeds(getDoc(doc(user('alice'),publicPath)))).data();
  assert.equal(publicDrop.generatedFrom,undefined);
  assert.equal(publicDrop.secretItem,undefined);
  assert.equal(publicDrop.item.qty,2);
  assert.equal(publicDrop.status,'available');
});

test('Phase 6.2: generated zero-copper and empty results create no party loot',async()=>{
  for(const [id,entry] of [
    ['empty',{id:'empty',kind:'nothing',weight:1,note:'nothing'}],
    ['zero',{id:'zero',kind:'currency',weight:1,minCopper:0,maxCopper:0,note:''}]
  ]){
    const saved=await action('gm','manageLootTable',['c','gm-scope',{
      type:'save',tableId:id,expectedRevision:0,table:{
        name:id,threatTier:1,status:'active',entries:[entry]
      }
    }]);
    assert.equal(saved.ok,true,saved.error);
    const result=await action('gm','manageLootTable',['c','gm-scope',{
      type:'generate',tableId:id,expectedRevision:1
    }]);
    assert.equal(result.ok,true,result.error);
    assert.equal(result.generated,false);
    assert.equal(result.lootId,null);
  }
  assert.equal((await db.collection('campaigns/c/partyLoot').get()).size,0);
  assert.equal((await db.collection('campaigns/c/partyLootDrafts').get()).size,0);
});

test('Phase 6.2: generation refuses archived and stale table revisions',async()=>{
  const table={name:'Coin Cache',threatTier:1,status:'active',
    entries:[{id:'coin',kind:'currency',weight:1,minCopper:10,maxCopper:10,note:''}]};
  assert.equal((await action('gm','manageLootTable',['c','gm-scope',{
    type:'save',tableId:'coins',expectedRevision:0,table
  }])).ok,true);
  const stale=await action('gm','manageLootTable',['c','gm-scope',{
    type:'generate',tableId:'coins',expectedRevision:0
  }]);
  assert.equal(stale.ok,false);
  assert.equal((await action('gm','manageLootTable',['c','gm-scope',{
    type:'archive',tableId:'coins',expectedRevision:1
  }])).ok,true);
  const archived=await action('gm','manageLootTable',['c','gm-scope',{
    type:'generate',tableId:'coins',expectedRevision:2
  }]);
  assert.equal(archived.ok,false);
  assert.equal((await db.collection('campaigns/c/partyLootDrafts').get()).size,0);
});


test('Phase 6.3: multi-roll batches stay GM-only until individual treasure reveal',async()=>{
  const saved=await action('gm','manageLootTable',['c','gm-scope',{
    type:'save',tableId:'batch-coins',expectedRevision:0,table:{
      name:'Vault Treasury',location:'Buried Vault',threatTier:4,status:'active',
      entries:[{id:'coins',kind:'currency',weight:1,minCopper:25,maxCopper:25,note:'GM clue'}]
    }
  }]);
  assert.equal(saved.ok,true,saved.error);
  const player=await action('alice','manageLootTable',['c','a',{
    type:'batch',tableId:'batch-coins',expectedRevision:1,batch:{count:3}
  }]);
  assert.equal(player.ok,false);
  const result=await action('gm','manageLootTable',['c','gm-scope',{
    type:'batch',tableId:'batch-coins',expectedRevision:1,
    batch:{count:3,source:'Locked Vault'}
  }],'phase63-batch-1');
  assert.equal(result.ok,true,result.error);
  assert.equal(result.totalRolls,3);
  assert.equal(result.generatedCount,3);
  assert.equal(result.emptyCount,0);
  const ids=result.results.map(row=>row.lootId);
  assert.equal(new Set(ids).size,3);
  for(const [index,id] of ids.entries()){
    const path='campaigns/c/partyLootDrafts/'+id;
    const draft=(await db.doc(path).get()).data();
    assert.equal(draft.visibility,'hidden');
    assert.equal(draft.currencyCopper,25);
    assert.equal(draft.source,'Locked Vault');
    assert.equal(draft.generatedFrom.batchId,result.batchId);
    assert.equal(draft.generatedFrom.rollNumber,index+1);
    await assertFails(getDoc(doc(user('alice'),path)));
    assert.equal((await db.doc('campaigns/c/partyLoot/'+id).get()).exists,false);
  }
  const replay=await action('gm','manageLootTable',['c','gm-scope',{
    type:'batch',tableId:'batch-coins',expectedRevision:1,
    batch:{count:3,source:'Locked Vault'}
  }],'phase63-batch-1');
  assert.deepEqual(replay,result);
  assert.equal((await db.collection('campaigns/c/partyLootDrafts').get()).size,3);
  const reveal=await action('gm','managePartyLootDrop',['c','gm-scope',
    {type:'reveal',lootId:ids[1]}]);
  assert.equal(reveal.ok,true,reveal.error);
  const shown=(await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/partyLoot/'+ids[1])))).data();
  assert.equal(shown.generatedFrom,undefined);
  assert.equal(shown.currencyCopper,25);
  assert.equal((await db.collection('campaigns/c/partyLoot').get()).size,1);
  assert.equal((await db.doc('campaigns/c/partyLootDrafts/'+ids[0]).get()).data().visibility,'hidden');
});
test('Phase 6.3: empty and stale batches create no party drops',async()=>{
  assert.equal((await action('gm','manageLootTable',['c','gm-scope',{
    type:'save',tableId:'no-loot',expectedRevision:0,table:{
      name:'Empty Cave',threatTier:1,status:'active',
      entries:[{id:'none',kind:'nothing',weight:1,note:'Nothing'}]
    }
  }])).ok,true);
  const result=await action('gm','manageLootTable',['c','gm-scope',{
    type:'batch',tableId:'no-loot',expectedRevision:1,batch:{count:10}
  }]);
  assert.equal(result.ok,true,result.error);
  assert.equal(result.generatedCount,0);
  assert.equal(result.emptyCount,10);
  assert.equal((await db.collection('campaigns/c/partyLootDrafts').get()).size,0);
  for(const batch of [{count:11},{count:1.5},{count:'3'}]){
    const wrong=await action('gm','manageLootTable',['c','gm-scope',{
      type:'batch',tableId:'no-loot',expectedRevision:1,batch
    }]);
    assert.equal(wrong.ok,false);
  }
  const stale=await action('gm','manageLootTable',['c','gm-scope',{
    type:'batch',tableId:'no-loot',expectedRevision:2,batch:{count:2}
  }]);
  assert.equal(stale.ok,false);
  assert.equal((await db.collection('campaigns/c/partyLootDrafts').get()).size,0);
});


test('Phase 9.2: Need/Greed/Pass choices are GM-private, owner-authenticated, and visible only as counts to other players',async()=>{
  const created=await action('gm','managePartyLootDrop',['c','a',{
    type:'create',revealNow:true,drop:{title:'Battle Cache',source:'Crypt',kind:'item',
      item:{name:'Silver Dagger',type:'Weapon',qty:1,marketPrice:70,marketValue:30}}
  }]);
  assert.equal(created.ok,true,created.error);
  const lootId=created.lootId;
  const started=await action('gm','managePartyLootDrop',['c','a',{type:'start-distribution',lootId}]);
  assert.equal(started.ok,true,started.error);
  const publicRef=db.doc('campaigns/c/partyLoot/'+lootId);
  const privateRef=db.doc('campaigns/c/partyLootDrafts/'+lootId);
  const publicDrop=(await publicRef.get()).data();
  assert.equal(publicDrop.distribution.status,'open');
  assert.deepEqual(publicDrop.distribution.tally,{need:0,greed:0,pass:0});
  assert.equal(publicDrop.distribution.choices,undefined);
  assert.equal((await privateRef.get()).data().distribution.status,'open');
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/partyLootDrafts/'+lootId)));
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/partyLoot/'+lootId)));
  const forged=await action('bob','votePartyLoot',['c','a',{lootId,choice:'need'}]);
  assert.equal(forged.ok,false,'Cannot vote using another player character');
  const wrong=await action('alice','votePartyLoot',['c','a',{lootId,choice:'steal'}]);
  assert.equal(wrong.ok,false);
  assert.equal((await publicRef.get()).data().distribution.tally.need,0);
  const alice=await action('alice','votePartyLoot',['c','a',{lootId,choice:'need'}]);
  const bob=await action('bob','votePartyLoot',['c','b',{lootId,choice:'greed'}]);
  assert.equal(alice.ok,true,alice.error);
  assert.equal(bob.ok,true,bob.error);
  assert.deepEqual((await publicRef.get()).data().distribution.tally,{need:1,greed:1,pass:0});
  assert.equal((await publicRef.get()).data().distribution.choices,undefined);
  assert.deepEqual((await privateRef.get()).data().distribution.choices,{a:'need',b:'greed'});
  const deniedClaim=await action('bob','claimPartyLoot',['c','b',{lootId,storageId:'bag'}]);
  assert.equal(deniedClaim.ok,false);
  assert.equal((await publicRef.get()).data().status,'available');
  const winner=await action('gm','managePartyLootDrop',['c','a',{
    type:'award-distribution',lootId,winnerCharacterId:'a',storageId:'bag'
  }]);
  assert.equal(winner.ok,true,winner.error);
  assert.equal(winner.winnerCharacterId,'a');
  const resolved=(await publicRef.get()).data();
  assert.equal(resolved.status,'claimed');
  assert.equal(resolved.claimedByCharacterId,'a');
  assert.equal(resolved.distribution.status,'awarded');
  assert.equal(resolved.distribution.choices,undefined);
  const awarded=(await db.doc('campaigns/c/characters/a').get()).data();
  const owned=(await db.doc('users/alice/characters/a').get()).data();
  assert.ok(awarded.inventory.some(row=>row.name==='Silver Dagger'));
  assert.deepEqual(owned.inventory,awarded.inventory);
  assert.ok(owned.actionLog.some(row=>row.type==='party-loot-vote'&&row.choice==='need'));
  assert.ok(owned.actionLog.some(row=>row.type==='party-loot-awarded'));
  assert.ok((await db.collection('campaigns/c/events').get()).docs.some(doc=>
    doc.data().type==='party-loot-awarded'&&doc.data().targetOwnerUid==='alice'));
  const repeat=await action('gm','managePartyLootDrop',['c','a',{
    type:'award-distribution',lootId,winnerCharacterId:'b',storageId:'bag'
  }]);
  assert.equal(repeat.ok,false);
  assert.equal((await db.doc('campaigns/c/characters/b').get()).data().inventory.some(row=>row.name==='Silver Dagger'),false);
});

test('Phase 9.2: cancelled distributions restore direct claims; rejected awards cannot transfer items',async()=>{
  const created=await action('gm','managePartyLootDrop',['c','a',{
    type:'create',revealNow:true,drop:{title:'Lost Necklace',source:'Ruins',kind:'item',
      item:{name:'Copper Charm',type:'Jewellery',qty:1,marketPrice:15,marketValue:7}}
  }]);
  assert.equal(created.ok,true,created.error);
  const lootId=created.lootId;
  const playerStart=await action('alice','managePartyLootDrop',['c','a',{
    type:'start-distribution',lootId
  }]);
  assert.equal(playerStart.ok,false,'Player cannot start GM review');
  assert.equal((await action('gm','managePartyLootDrop',['c','a',{
    type:'start-distribution',lootId
  }])).ok,true);
  const pass=await action('alice','votePartyLoot',['c','a',{lootId,choice:'pass'}]);
  assert.equal(pass.ok,true,pass.error);
  const invalid=await action('gm','managePartyLootDrop',['c','a',{
    type:'award-distribution',lootId,winnerCharacterId:'a',storageId:'bag'
  }]);
  assert.equal(invalid.ok,false,'Pass is not an eligible winner');
  const noVote=await action('gm','managePartyLootDrop',['c','a',{
    type:'award-distribution',lootId,winnerCharacterId:'b',storageId:'bag'
  }]);
  assert.equal(noVote.ok,false,'A non-participant is not eligible');
  const cancelled=await action('gm','managePartyLootDrop',['c','a',{
    type:'cancel-distribution',lootId
  }]);
  assert.equal(cancelled.ok,true,cancelled.error);
  const afterwards=await action('alice','votePartyLoot',['c','a',{lootId,choice:'need'}]);
  assert.equal(afterwards.ok,false);
  const claimed=await action('alice','claimPartyLoot',['c','a',{lootId,storageId:'bag'}]);
  assert.equal(claimed.ok,true,claimed.error);
  assert.equal((await db.doc('campaigns/c/partyLoot/'+lootId).get()).data().status,'claimed');
});


test('Phase 10.1: only GM may configure and replenish merchant stock in trusted transactions',async()=>{
  const shopId='phase10-smith';
  const create=await action('gm','manageCampaignShop',['c','a',{
    type:'save',shop:{id:shopId,name:'Phase 10 Smith',status:'open',
      buyModifier:1,sellModifier:1,currencyCopper:1000,stock:[],visitorCharacterIds:[]}
  }]);
  assert.equal(create.ok,true,create.error);
  const stock=await action('gm','manageCampaignShop',['c','a',{
    type:'stock',shopId,item:{id:'phase10-dagger',name:'Iron Dagger',definitionId:'base:dagger',
      material:'Iron',quality:'Common',marketPrice:0.2,marketValue:0.1},
    quantity:1
  }]);
  assert.equal(stock.ok,true,stock.error);
  const current=(await db.doc('campaigns/c/shops/'+shopId).get()).data();
  const identity=merchantStockIdentity(current.stock[0].item);
  const forged=await action('alice','manageCampaignShop',['c','a',{
    type:'configure-restock',shopId,stockIndex:0,stockIdentity:identity,restockTarget:10,lowStockAt:2
  }]);
  assert.equal(forged.ok,false);
  const policy=await action('gm','manageCampaignShop',['c','a',{
    type:'configure-restock',shopId,stockIndex:0,stockIdentity:identity,restockTarget:10,lowStockAt:2
  }]);
  assert.equal(policy.ok,true,policy.error);
  const stale=await action('gm','manageCampaignShop',['c','a',{
    type:'set-stock',shopId,stockIndex:0,stockIdentity:'wrong-variant',quantity:55
  }]);
  assert.equal(stale.ok,false);
  const restocked=await action('gm','manageCampaignShop',['c','a',{
    type:'restock-all',shopId
  }]);
  assert.equal(restocked.ok,true,restocked.error);
  assert.equal(restocked.shop.stock[0].qty,10);
  assert.equal(restocked.shop.currencyCopper,1000);
  assert.equal(restocked.shop.restockHistory[0].units,9);
  const repeated=await action('gm','manageCampaignShop',['c','a',{
    type:'restock-all',shopId
  }]);
  assert.equal(repeated.ok,false,'A second restock must not add duplicate stock');
  assert.equal((await db.doc('campaigns/c/shops/'+shopId).get()).data().stock[0].qty,10);
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/shops/'+shopId),{stock:[]}));
});


test('Phase 10.2: only GM moves merchants on saved trade routes; travelling shops block purchases and merchant bargaining',async()=>{
  const route={id:'coastal-road',name:'Coastal Road',from:'Palladium',to:'Vaelgard',status:'Open'};
  await db.doc('campaigns/c/systems/gmWorkspace').set({economy:{routes:[route]}},{merge:true});
  const shopId='phase10-trader';
  const created=await action('gm','manageCampaignShop',['c','a',{type:'save',shop:{
    id:shopId,name:'Caravan Trader',region:'Palladium',status:'open',
    buyModifier:1,sellModifier:1,currencyCopper:1000,visitorCharacterIds:[],stock:[]
  }}]);
  assert.equal(created.ok,true,created.error);
  const stocked=await action('gm','manageCampaignShop',['c','a',{type:'stock',shopId,
    item:{id:'caravan-gem',name:'Gem',marketValue:0.05,marketPrice:0.1},quantity:3}]);
  assert.equal(stocked.ok,true,stocked.error);
  const assignArgs=['c','a',{type:'assign-route',shopId,routeId:route.id,startRegion:'Palladium'}];
  assert.equal((await action('alice','manageCampaignShop',assignArgs)).ok,false);
  const assigned=await action('gm','manageCampaignShop',assignArgs);
  assert.equal(assigned.ok,true,assigned.error);
  assert.equal(assigned.shop.region,'Palladium');
  assert.equal(assigned.shop.travel.routeId,route.id);
  const departed=await action('gm','manageCampaignShop',['c','a',{type:'depart-route',shopId}]);
  assert.equal(departed.ok,true,departed.error);
  assert.equal(departed.shop.travel.destinationRegion,'Vaelgard');
  assert.equal(departed.shop.status,'closed');
  assert.equal((await action('alice','buyLiveShopItem',['c','a',shopId,0,1])).ok,false);
  assert.equal((await action('alice','createMerchantDeal',['c','a',shopId,0,
    {quantity:1,offeredCopper:3}])).ok,false);
  const reopen=await action('gm','manageCampaignShop',['c','a',{type:'save',
    shop:{id:shopId,status:'open'}}]);
  assert.equal(reopen.ok,false);
  const arrival=await action('gm','manageCampaignShop',['c','a',{type:'arrive-route',shopId}]);
  assert.equal(arrival.ok,true,arrival.error);
  assert.equal(arrival.shop.region,'Vaelgard');
  assert.equal(arrival.shop.status,'open');
  assert.equal(arrival.shop.currencyCopper,1000);
  assert.equal(arrival.shop.stock[0].qty,3);
  assert.equal(arrival.shop.travelHistory[0].event,'arrived');
  assert.equal((await action('alice','buyLiveShopItem',['c','a',shopId,0,1])).ok,true);
  const next=(await db.doc('campaigns/c/shops/'+shopId).get()).data();
  assert.equal(next.stock[0].qty,2);
  assert.equal(next.travel.status,'at-stop');
  assert.equal((await action('alice','manageCampaignShop',['c','a',{type:'unassign-route',shopId}])).ok,false);
});
test('Phase 10.2: closed or blockaded campaign routes cannot depart, but in-flight merchants may arrive after route deletion',async()=>{
  const shopId='phase10-closure';
  const route={id:'blocked-road',name:'Mountain Road',from:'A',to:'B',status:'Blockaded'};
  await db.doc('campaigns/c/systems/gmWorkspace').set({economy:{routes:[route]}},{merge:true});
  const created=await action('gm','manageCampaignShop',['c','a',{type:'save',shop:{
    id:shopId,name:'Caravan',region:'A',status:'open',currencyCopper:100
  }}]);
  assert.equal(created.ok,true,created.error);
  assert.equal((await action('gm','manageCampaignShop',['c','a',{
    type:'assign-route',shopId,routeId:route.id,startRegion:'A'
  }])).ok,true);
  assert.equal((await action('gm','manageCampaignShop',['c','a',{type:'depart-route',shopId}])).ok,false);
  await db.doc('campaigns/c/systems/gmWorkspace').set({economy:{routes:[{...route,status:'Open'}]}},{merge:true});
  assert.equal((await action('gm','manageCampaignShop',['c','a',{type:'depart-route',shopId}])).ok,true);
  await db.doc('campaigns/c/systems/gmWorkspace').set({economy:{routes:[]}},{merge:true});
  const arrival=await action('gm','manageCampaignShop',['c','a',{type:'arrive-route',shopId}]);
  assert.equal(arrival.ok,true,arrival.error);
  assert.equal(arrival.shop.region,'B');
});


test('Phase 10.3: GM controls merchant standing; owners alone can read it; privileged stock access is enforced for purchase and bargaining',async()=>{
  const shopId='phase10-relations';
  const created=await action('gm','manageCampaignShop',['c','a',{
    type:'save',shop:{id:shopId,name:'Guild Merchant',status:'open',region:'Palladium',
      buyModifier:1,sellModifier:1,currencyCopper:1000,visitorCharacterIds:[],stock:[]}
  }]);
  assert.equal(created.ok,true,created.error);
  const stocked=await action('gm','manageCampaignShop',['c','a',{
    type:'stock',shopId,item:{id:'guild-blade',name:'Guild Blade',
      marketPrice:0.1,marketValue:0.05},quantity:3
  }]);
  assert.equal(stocked.ok,true,stocked.error);
  const itemIdentity=merchantStockIdentity(stocked.shop.stock[0].item);
  const configured=await action('gm','manageCampaignShop',['c','a',{
    type:'configure-opportunity',shopId,stockIndex:0,stockIdentity:itemIdentity,
    minStanding:50,opportunityLabel:'Guild Exclusive'
  }]);
  assert.equal(configured.ok,true,configured.error);
  const relationPath='campaigns/c/merchantRelationships/'+String(shopId.length)+'_'+shopId+'_a';
  assert.equal((await action('alice','manageMerchantRelationship',['c','a',{
    shopId,characterId:'a',score:100,message:'Self granted'
  }])).ok,false);
  assert.equal((await action('gm','manageMerchantRelationship',['c','a',{
    shopId,characterId:'missing',score:90,message:'Not linked'
  }])).ok,false);
  assert.equal((await action('gm','manageMerchantRelationship',['c','a',{
    shopId,characterId:'a',score:101,message:'Invalid'
  }])).ok,false);
  const denied=await action('alice','buyLiveShopItem',['c','a',shopId,0,1]);
  assert.equal(denied.ok,false,'Default reputation must not unlock exclusive stock');
  assert.match(denied.error,/higher merchant standing/);
  const deniedOffer=await action('alice','createMerchantDeal',['c','a',shopId,0,
    {quantity:1,offeredCopper:5}]);
  assert.equal(deniedOffer.ok,false);
  assert.equal((await db.doc('campaigns/c/shops/'+shopId).get()).data().stock[0].qty,3);
  const raised=await action('gm','manageMerchantRelationship',['c','a',{
    shopId,characterId:'a',score:75,message:'The guild trusts you.'
  }]);
  assert.equal(raised.ok,true,raised.error);
  assert.equal(raised.relationship.tier,'Trusted');
  const ownerRow=await assertSucceeds(getDoc(doc(user('alice'),relationPath)));
  assert.equal(ownerRow.data().score,75);
  await assertFails(getDoc(doc(user('bob'),relationPath)));
  const outsider=await assertSucceeds(getDoc(doc(user('gm'),relationPath)));
  assert.equal(outsider.data().ownerUid,'alice');
  await assertFails(updateDoc(doc(user('alice'),relationPath),{score:100}));
  const purchased=await action('alice','buyLiveShopItem',['c','a',shopId,0,1]);
  assert.equal(purchased.ok,true,purchased.error);
  const postPurchase=(await db.doc('campaigns/c/shops/'+shopId).get()).data();
  assert.equal(postPurchase.stock[0].qty,2);
  assert.equal(postPurchase.stock[0].minStanding,50);
  const lowered=await action('gm','manageMerchantRelationship',['c','a',{
    shopId,characterId:'a',score:-30,message:'Trust lost.'
  }]);
  assert.equal(lowered.ok,true,lowered.error);
  assert.equal(lowered.relationship.history.length,2);
  const revoked=await action('alice','buyLiveShopItem',['c','a',shopId,0,1]);
  assert.equal(revoked.ok,false);
  assert.equal((await db.doc('campaigns/c/shops/'+shopId).get()).data().stock[0].qty,2);
  const bobDenied=await action('bob','buyLiveShopItem',['c','b',shopId,0,1]);
  assert.equal(bobDenied.ok,false);
  const unrestrict=await action('gm','manageCampaignShop',['c','a',{
    type:'configure-opportunity',shopId,stockIndex:0,stockIdentity:itemIdentity,
    minStanding:0,opportunityLabel:''
  }]);
  assert.equal(unrestrict.ok,true,unrestrict.error);
  const restored=await action('bob','buyLiveShopItem',['c','b',shopId,0,1]);
  assert.equal(restored.ok,true,restored.error);
});
test('Phase 10.3: merchant standing owner-scoped query returns only own records',async()=>{
  const shopId='phase10-owned-query';
  const created=await action('gm','manageCampaignShop',['c','a',{
    type:'save',shop:{id:shopId,name:'Fletcher',status:'open',currencyCopper:500}
  }]);
  assert.equal(created.ok,true,created.error);
  for(const [characterId,score] of [['a',65],['b',-20]]){
    const result=await action('gm','manageMerchantRelationship',['c','gm-scope',{
      shopId,characterId,score,message:'Relationship set by GM'
    }]);
    assert.equal(result.ok,true,result.error);
  }
  const aliceRows=await assertSucceeds(getDocs(query(
    collection(user('alice'),'campaigns/c/merchantRelationships'),where('ownerUid','==','alice'))));
  assert.equal(aliceRows.size,1);
  assert.equal(aliceRows.docs[0].data().characterId,'a');
  const bobRows=await assertSucceeds(getDocs(query(
    collection(user('bob'),'campaigns/c/merchantRelationships'),where('ownerUid','==','bob'))));
  assert.equal(bobRows.size,1);
  await assertFails(getDocs(collection(user('alice'),'campaigns/c/merchantRelationships')));
});


test('Phase 11.1: GM recipe publication and owner-scoped player request are server-only',async()=>{
  const recipeId='ore-blade';
  const payload={
    name:'Iron Blade',description:'Forge one iron blade',status:'draft',
    materials:[{name:'Iron Ore',itemCode:'07-03-001-001',quantity:2}],
    output:{name:'Iron Blade',itemCode:'07-09-001-002',type:'Weapon',quantity:1}
  };
  const unauthorized=await action('alice','manageCampaignCraftingRecipe',['c','a',{
    type:'save',recipeId,recipe:{...payload,status:'published'}
  }]);
  assert.equal(unauthorized.ok,false);
  const saved=await action('gm','manageCampaignCraftingRecipe',['c','gm-scope',{
    type:'save',recipeId,recipe:payload
  }]);
  assert.equal(saved.ok,true,saved.error);
  const recipeRef='campaigns/c/craftingRecipes/'+recipeId;
  await assertFails(getDoc(doc(user('alice'),recipeRef)));
  const missing=await action('alice','requestCraftingRecipe',['c','a',recipeId]);
  assert.equal(missing.ok,false);
  const published=await action('gm','manageCampaignCraftingRecipe',['c','gm-scope',{
    type:'save',recipeId,recipe:{...payload,status:'published'}
  }]);
  assert.equal(published.ok,true,published.error);
  await assertSucceeds(getDoc(doc(user('alice'),recipeRef)));
  await assertFails(updateDoc(doc(user('alice'),recipeRef),{status:'draft'}));
  const poor=await action('alice','requestCraftingRecipe',['c','a',recipeId]);
  assert.equal(poor.ok,false);
  const ore={id:'ore',instanceId:'ore',name:'Iron Ore',definitionId:'07-03-001-001',
    qty:3,storageId:'bag',storageSlot:1,identified:true,equipped:false};
  for(const uid of ['alice']){
    await db.doc('campaigns/c/characters/a').update({inventory:[...sheet('a',uid).inventory,ore]});
    await db.doc('users/alice/characters/a').update({inventory:[...sheet('a',uid).inventory,ore]});
  }
  const proposed=await action('alice','requestCraftingRecipe',['c','a',recipeId]);
  assert.equal(proposed.ok,true,proposed.error);
  const requestId=proposed.request.id;
  const requestRef='campaigns/c/craftingRequests/'+requestId;
  await assertSucceeds(getDoc(doc(user('alice'),requestRef)));
  await assertFails(getDoc(doc(user('bob'),requestRef)));
  const before=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(before.inventory.find(row=>row.id==='ore').qty,3,
    'Craft request must not reserve or consume ingredients');
  assert.equal((await action('alice','reviewCraftingRequest',['c','a',requestId,'approve'])).ok,false);
  const approve=await action('gm','reviewCraftingRequest',['c','gm-scope',requestId,'approve']);
  assert.equal(approve.ok,true,approve.error);
  const after=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(after.inventory.find(row=>row.id==='ore').qty,1);
  assert.ok(after.inventory.some(row=>row.name==='Iron Blade'));
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,after.inventory);
  assert.equal((await db.doc(requestRef).get()).data().status,'approved');
  assert.equal((await action('gm','reviewCraftingRequest',['c','gm-scope',requestId,'approve'])).ok,false);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory
    .find(row=>row.id==='ore').qty,1);
});
test('Phase 11.1: GM rejection does not consume materials and changed recipe cannot settle',async()=>{
  const recipeId='iron-plate',payload={name:'Iron Plate',description:'',
    status:'published',materials:[{name:'Sword',itemCode:'',quantity:1}],
    output:{name:'Iron Plate',type:'Item',quantity:1}};
  assert.equal((await action('gm','manageCampaignCraftingRecipe',['c','gm-scope',{
    type:'save',recipeId,recipe:payload
  }])).ok,true);
  const first=await action('alice','requestCraftingRecipe',['c','a',recipeId]);
  assert.equal(first.ok,true,first.error);
  const reject=await action('gm','reviewCraftingRequest',['c','gm-scope',first.request.id,'reject']);
  assert.equal(reject.ok,true,reject.error);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory[0].qty,2);
  const second=await action('alice','requestCraftingRecipe',['c','a',recipeId]);
  assert.equal(second.ok,true,second.error);
  const updated=await action('gm','manageCampaignCraftingRecipe',['c','gm-scope',{
    type:'save',recipeId,recipe:{...payload,materials:[{name:'Sword',quantity:2}]}
  }]);
  assert.equal(updated.ok,true,updated.error);
  const stale=await action('gm','reviewCraftingRequest',['c','gm-scope',second.request.id,'approve']);
  assert.equal(stale.ok,false);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().inventory[0].qty,2);
  assert.equal((await db.doc('campaigns/c/craftingRequests/'+second.request.id).get()).data().status,'pending');
});
test('Phase 11.1: published recipe and crafting request queries enforce GM and owner visibility',async()=>{
  const recipeId='wood-plank',recipe={name:'Wood Plank',description:'',
    status:'published',materials:[{name:'Sword',quantity:1}],
    output:{name:'Wood Plank',quantity:1}};
  assert.equal((await action('gm','manageCampaignCraftingRecipe',['c','gm-scope',{
    type:'save',recipeId,recipe
  }])).ok,true);
  const queryRecipes=query(collection(user('alice'),'campaigns/c/craftingRecipes'),
    where('status','==','published'));
  const records=await assertSucceeds(getDocs(queryRecipes));
  assert.equal(records.size,1);
  await assertFails(getDocs(collection(user('alice'),'campaigns/c/craftingRecipes')));
  const req=await action('alice','requestCraftingRecipe',['c','a',recipeId]);
  assert.equal(req.ok,true,req.error);
  const own=await assertSucceeds(getDocs(query(
    collection(user('alice'),'campaigns/c/craftingRequests'),where('ownerUid','==','alice'))));
  assert.equal(own.size,1);
  await assertFails(getDocs(collection(user('bob'),'campaigns/c/craftingRequests')));
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/craftingRequests/'+req.request.id),
    {status:'approved'}));
});


test('Phase 11.2: private GM enhancement plans and owner-only pending enchantment requests',async()=>{
  const planId='phase112-flame';
  const payload={name:'Flame Sword',description:'Applies one spell binding',
    mode:'enchantment',status:'draft',
    targetType:'Weapon',effectName:'Flame Edge',
    effectDescription:'GM determines actual damage effects.',
    spellRank:'Weak',spellName:'Flame',spellMana:3,
    allowStoneSubstitution:false,materials:[]};
  const unauthorised=await action('alice','manageEnhancementPlan',['c','a',{
    type:'save',planId,plan:{...payload,status:'published'}
  }]);
  assert.equal(unauthorised.ok,false);
  const draft=await action('gm','manageEnhancementPlan',['c','gm-scope',{
    type:'save',planId,plan:payload
  }]);
  assert.equal(draft.ok,true,draft.error);
  await assertFails(getDoc(doc(user('alice'),'campaigns/c/enhancementPlans/'+planId)));
  assert.equal((await action('alice','requestEnhancement',['c','a',{
    planId,itemId:'sword',stoneMode:'standard'
  }])).ok,false);
  const published=await action('gm','manageEnhancementPlan',['c','gm-scope',{
    type:'save',planId,plan:{...payload,status:'published'}
  }]);
  assert.equal(published.ok,true,published.error);
  await assertSucceeds(getDoc(doc(user('alice'),'campaigns/c/enhancementPlans/'+planId)));
  await assertFails(getDocs(collection(user('alice'),'campaigns/c/enhancementPlans')));
  const onlyPublished=await assertSucceeds(getDocs(query(
    collection(user('alice'),'campaigns/c/enhancementPlans'),where('status','==','published'))));
  assert.equal(onlyPublished.size,1);
  const starter=sheet('a','alice');
  const enhancedTarget={id:'dagger',instanceId:'dagger',name:'Iron Dagger',type:'Weapon',
    identified:true,enchantmentAffinity:'Extreme',qty:1,storageId:'bag',storageSlot:1};
  const crystal={id:'crystal',instanceId:'crystal',name:'Powdered Crystal',
    qty:1,identified:true,storageId:'bag',storageSlot:2};
  const stone={id:'stone',instanceId:'stone',name:'Poor Soul Stone',
    qty:1,identified:true,storageId:'bag',storageSlot:3};
  const inventory=[...starter.inventory,enhancedTarget,crystal,stone];
  await db.doc('campaigns/c/characters/a').update({inventory,mp:[15,20]});
  await db.doc('users/alice/characters/a').update({inventory,mp:[15,20]});
  const before=await action('alice','requestEnhancement',['c','a',{
    planId,itemId:'dagger',stoneMode:'standard'
  }]);
  assert.equal(before.ok,true,before.error);
  const id=before.request.id,path='campaigns/c/enhancementRequests/'+id;
  await assertSucceeds(getDoc(doc(user('alice'),path)));
  await assertFails(getDoc(doc(user('bob'),path)));
  await assertFails(updateDoc(doc(user('alice'),path),{status:'approved'}));
  const pending=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(pending.mp[0],15);
  assert.equal(pending.inventory.some(x=>x.id==='crystal'),true);
  assert.equal((await action('alice','reviewEnhancement',['c','a',id,'approve'])).ok,false);
  const approved=await action('gm','reviewEnhancement',['c','gm-scope',id,'approve']);
  assert.equal(approved.ok,true,approved.error);
  const updated=(await db.doc('campaigns/c/characters/a').get()).data();
  assert.equal(updated.mp[0],9,'Enchanting must cost twice the base spell MP');
  assert.equal(updated.inventory.some(x=>x.id==='crystal'),false);
  assert.equal(updated.inventory.some(x=>x.id==='stone'),false);
  const upgraded=updated.inventory.find(x=>x.id==='dagger');
  assert.equal(upgraded.enchantments.length,1);
  assert.equal(upgraded.enchantments[0].name,'Flame Edge');
  assert.equal(upgraded.instanceId,'dagger','Enhancement must preserve original item instance');
  assert.equal(upgraded.qty,1);
  assert.deepEqual((await db.doc('users/alice/characters/a').get()).data().inventory,
    updated.inventory);
  assert.equal((await db.doc(path).get()).data().status,'approved');
  assert.equal((await action('gm','reviewEnhancement',['c','gm-scope',id,'approve'])).ok,false);
  assert.equal((await db.doc('campaigns/c/characters/a').get()).data().mp[0],9);
  await assertFails(updateDoc(doc(user('alice'),'campaigns/c/enhancementPlans/'+planId),
    {effectName:'Free damage'}));
});
test('Phase 11.2: GM reject, changed target and insufficient Mana never consume ingredients',async()=>{
  const planId='phase112-forge-upgrade',base={
    name:'Polish Iron',description:'Upgrade a weapon',mode:'upgrade',status:'published',
    effectName:'Polished Edge',effectDescription:'GM narrative upgrade',
    targetType:'',manaCost:2,
    materials:[{name:'Sword',itemCode:'',quantity:1}]
  };
  assert.equal((await action('gm','manageEnhancementPlan',['c','gm-scope',{
    type:'save',planId,plan:base
  }])).ok,true);
  const charRef=db.doc('campaigns/c/characters/a');
  const ownerRef=db.doc('users/alice/characters/a');
  const start={...sheet('a','alice'),
    inventory:[
      {id:'blade',instanceId:'blade',name:'Blade',qty:1,storageId:'bag',
        storageSlot:1,identified:true,equipped:false},
      {id:'iron',instanceId:'iron',name:'Sword',qty:2,storageId:'bag',
        storageSlot:2,identified:true,equipped:false}
    ],mp:[10,10]
  };
  await charRef.set(start,{merge:true});
  await ownerRef.set(start,{merge:true});
  const first=await action('alice','requestEnhancement',['c','a',{
    planId,itemId:'blade'
  }]);
  assert.equal(first.ok,true,first.error);
  const rejected=await action('gm','reviewEnhancement',['c','gm-scope',
    first.request.id,'reject']);
  assert.equal(rejected.ok,true,rejected.error);
  assert.equal((await charRef.get()).data().inventory.find(x=>x.id==='iron').qty,2);
  assert.equal((await charRef.get()).data().mp[0],10);
  const second=await action('alice','requestEnhancement',['c','a',{
    planId,itemId:'blade'
  }]);
  assert.equal(second.ok,true,second.error);
  await charRef.update({inventory:[
    {...start.inventory[0],quality:'Superior'},start.inventory[1]
  ]});
  await ownerRef.update({inventory:[
    {...start.inventory[0],quality:'Superior'},start.inventory[1]
  ]});
  const stale=await action('gm','reviewEnhancement',['c','gm-scope',
    second.request.id,'approve']);
  assert.equal(stale.ok,false,'Changing the target after requesting must be detected');
  assert.equal((await charRef.get()).data().inventory.find(x=>x.id==='iron').qty,2);
  const third=await action('alice','requestEnhancement',['c','a',{planId,itemId:'blade'}]);
  assert.equal(third.ok,true,third.error);
  await charRef.update({mp:[0,10]});
  await ownerRef.update({mp:[0,10]});
  const low=await action('gm','reviewEnhancement',['c','gm-scope',
    third.request.id,'approve']);
  assert.equal(low.ok,false);
  assert.equal((await charRef.get()).data().inventory.find(x=>x.id==='iron').qty,2);
  const ownerQuery=await assertSucceeds(getDocs(query(
    collection(user('alice'),'campaigns/c/enhancementRequests'),where('ownerUid','==','alice'))));
  assert.equal(ownerQuery.size,3);
  await assertFails(getDocs(collection(user('bob'),'campaigns/c/enhancementRequests')));
});

test('replaying a Skill Book read consumes one copy and mirrors the same rank and affinity',async()=>{
  const skillId='skill:content-skills-non-combat-skills-physical-and-movement-athletics-index';
  const book={id:'athletics-copy',instanceId:'athletics-copy',catalogId:'skill-book:athletics:expert',
    name:'Athletics — Expert Skill Book',type:'Skill Book',isSkillBook:true,
    skillBookOrigin:'catalogue',skillId,skillName:'Athletics',skillRank:'Expert',identified:true,qty:2};
  const affinityRolls={skills:{athletics:{value:85,rank:'Master',locked:true}}};
  const refs=[db.doc('campaigns/c/characters/a'),db.doc('users/alice/characters/a')];
  await Promise.all(refs.map(ref=>ref.update({inventory:[book],affinityRolls})));
  const args=['c','a',{type:'read-skillbook',itemId:book.id,expectedCoreRevision:0}];
  assert.equal((await action('bob','updateCharacterInventory',args)).ok,false);
  // Check an older projection with only the private historical cap before exercising the normal read.
  await refs[0].update({affinityRolls:FieldValue.delete(),skills:{Athletics:1}});
  await refs[1].update({affinityRolls:{skills:{athletics:{value:2,rank:'Novice',locked:true}}},skills:{Athletics:1}});
  const blocked=await action('alice','updateCharacterInventory',args);
  assert.equal(blocked.ok,false);assert.match(blocked.error,/Affinity/);
  assert.equal((await refs[0].get()).data().inventory[0].qty,2);
  await Promise.all(refs.map(ref=>ref.update({affinityRolls,skills:[]})));
  const read=()=>action('alice','updateCharacterInventory',args,'same-book-read');
  for(const result of await Promise.all([read(),read()]))assert.equal(result.ok,true,result.error);
  for(const ref of refs){
    const character=(await ref.get()).data();
    assert.equal(character.inventory.find(row=>row.id===book.id).qty,1);
    assert.equal(character.skillProgress.athletics.rankName,'Novice');
    assert.deepEqual(character.affinityRolls,affinityRolls);
    assert.equal(character.coreRevision,1);
  }
});

test('GM legacy rank review is read-only and corrections are atomic, authorised and replay-safe',async()=>{
  const shared=db.doc('campaigns/c/characters/a'), personal=db.doc('users/alice/characters/a');
  const refs=[shared,personal];
  const affinityRolls={skills:{alchemy:{value:70,rank:'Journeyman',locked:true}}};
  const progress={name:'Alchemy',rank:4,rankName:'Journeyman',successes:0,target:20,updatedAt:''};
  const fields={character:{skills:['Alchemy']},skills:{Alchemy:1},affinityRolls,skillProgress:{alchemy:progress}};
  await Promise.all(refs.map(ref=>ref.update(fields)));
  const audit=()=>action('gm','auditLegacySkillRanks',['c','a']);
  const result=await audit();assert.equal(result.ok,true,result.error);
  const [finding]=result.findings;
  assert.equal(finding.legacyShape,true);
  assert.equal((await db.collection('campaigns/c/actionReceipts').get()).size,0);
  const args=['c','a',{skillName:'Alchemy',expectedRank:finding.currentRank,expectedCoreRevision:finding.expectedCoreRevision,
    reason:'GM verified the original sheet and session records.'}];
  for(const uid of ['alice','bob','outsider']){
    assert.equal((await action(uid,'auditLegacySkillRanks',['c','a'])).ok,false);
    assert.equal((await action(uid,'correctLegacySkillRank',args)).ok,false);
  }
  // Original v2 links could omit both the Forge selection and the historical affinity.
  await shared.update({character:FieldValue.delete(),affinityRolls:FieldValue.delete()});
  assert.equal((await audit()).findings[0].status,'investigate');
  assert.equal((await action('gm','correctLegacySkillRank',args)).ok,false);
  for(const mode of ['self','teacher']){
    const training=await action('alice','rollSkillTraining',['c','a','Alchemy',mode,'b']);
    assert.equal(training.ok,false);assert.match(training.error,/Affinity/);
  }
  await shared.update(fields);
  await personal.update({'skillProgress.alchemy.successes':1});
  assert.equal((await action('gm','correctLegacySkillRank',args)).ok,false);
  assert.deepEqual((await shared.get()).data().skillProgress,{alchemy:progress});
  await personal.update({skillProgress:{alchemy:progress}});
  const requestId=crypto.randomUUID();
  const results=await Promise.all([requestId,requestId].map(id=>action('gm','correctLegacySkillRank',args,id)));
  for(const row of results)assert.equal(row.ok,true,row.error);
  assert.deepEqual(results[0],results[1]);
  assert.equal((await action('gm','correctLegacySkillRank',args)).ok,false);
  for(const ref of refs){
    const saved=(await ref.get()).data();
    assert.equal(saved.skillProgress.alchemy.rankName,'Novice');
    assert.deepEqual(saved.affinityRolls,affinityRolls);
    assert.equal(saved.coreRevision,1);
    assert.deepEqual(saved.skillAffinityCorrections,[results[0].correction]);
    assert.equal(saved.skillAffinityCorrections[0].reviewedBy,'gm');
  }
  assert.deepEqual((await audit()).findings,[]);
});

test('skill affinity transaction serializes personal and campaign rolls without granting rank',async()=>{
  const shared=db.doc('campaigns/c/characters/a'),privateRef=db.doc('users/alice/characters/a');
  const progress={rank:1,rankName:'Novice',successes:0,training:null,techniquesByRank:{}};
  for(const ref of [shared,privateRef])await ref.update({skills:{Athletics:1},skillProgress:{athletics:progress}});
  await privateRef.update({campaignCharacterIds:{c:'a'},linkedCampaignIds:['c']});
  for(const mode of ['self','teacher']){
    const result=await action('alice','rollSkillTraining',['c','a','Athletics',mode,'b']);
    assert.equal(result.ok,false);assert.match(result.error,/Affinity/);
  }
  const attempt=(cid,id,personal)=>action('alice','rollSkillAffinity',[cid,id,'Athletics',personal]);
  const [first,second]=await Promise.all([attempt('personal','a',true),attempt('c','a',false)]);
  assert.deepEqual(first.affinity,second.affinity);
  assert.ok(first.affinity.value>=1 && first.affinity.value<=100);
  await assert.rejects(action('bob','rollSkillAffinity',['c','a','Athletics',false]),/owner/);
  const replay=await attempt('c','a',false);assert.deepEqual(replay.affinity,first.affinity);
  const ownerDB=env.authenticatedContext('alice').firestore();
  // Firestore sees no changed field when the real D100 already rolled 100.
  const changedRoll=first.affinity.value===100 ? 99 : 100;
  await assertFails(updateDoc(doc(ownerDB,'users/alice/characters/a'),{'skillAffinityResults.athletics.value':changedRoll}));
  await assertFails(updateDoc(doc(ownerDB,'users/alice/characters/a'),{'skillAffinities.athletics':{value:100,rank:'Grandmaster',locked:true}}));
  for(const ref of [shared,privateRef]){
    const c=(await ref.get()).data();assert.deepEqual(c.skillProgress.athletics,progress);
    assert.deepEqual(c.skillAffinityResults.athletics,first.affinity);
  }
});

test('automatic skill repair restores independently recorded training, then a repeat is a no-op',async()=>{
  const shared=db.doc('campaigns/c/characters/a'),personal=db.doc('users/alice/characters/a');
  const common={skills:{Alchemy:1},character:{skills:['Alchemy']},affinityRolls:{skills:{alchemy:{value:99,rank:'Grandmaster',locked:true}}}};
  const stale={name:'Alchemy',rank:7,rankName:'Grandmaster',target:0,successes:0,updatedAt:''};
  const intact={rank:1,rankName:'Novice',successes:0,target:3,training:{mode:'self',currentRank:'Novice',attempts:2,successes:1},techniquesByRank:{},pendingTechnique:null};
  await shared.update({...common,skillProgress:{alchemy:stale}});
  await personal.update({...common,skillProgress:{alchemy:intact}});
  const repair=()=>action('alice','reconcileLegacySkillRanks',['c','a']);
  assert.equal((await repair()).correction.rankName,'Novice');
  assert.equal((await repair()).correction,null);
  for(const ref of [shared,personal]){
    const saved=(await ref.get()).data();
    assert.deepEqual(saved.skillProgress.alchemy,intact);
    assert.deepEqual(saved.affinityRolls,common.affinityRolls);
    assert.equal(saved.skillAffinityCorrections.length,1);
  }
});

test('Grandmaster affinity follows seven verified training advances on both character sheets',async t=>{
  const {rollCharacterAffinity}=await import('../functions/skillAffinityRoll.mjs');
  const {catalog}=await import('../functions/handler.mjs');
  const {earnedSkillRank,ownedRankTechniques}=await import('../src/state/skillProgressionModel.mjs');
  const {SKILL_RANKS}=await import('../src/state/liveWorkspaceModel.mjs');
  const shared=db.doc('campaigns/c/characters/a'),personal=db.doc('users/alice/characters/a');
  const grant=await action('gm','grantNewSkill',['c','a','Archery']);
  assert.equal(grant.ok,true,grant.error);
  const rolled=await rollCharacterAffinity(db,'alice',['c','a','Archery',false],crypto.randomUUID(),
    catalog,()=>FieldValue.serverTimestamp(),sides=>{assert.equal(sides,100);return 100;});
  assert.equal(rolled.affinity.rank,'Grandmaster');
  await assertFails(updateDoc(doc(user('alice'),'users/alice/characters/a'),{'skillAffinityResults.archery.value':99}));
  assert.equal((await personal.get()).data().skillAffinityResults.archery.value,100);
  assert.equal(earnedSkillRank((await shared.get()).data(),'Archery').modifier,-2);
  await db.doc('campaigns/c/characters/b').update({skills:[{name:'Archery',rankName:'Grandmaster'}]});
  t.mock.method(Math,'random',()=>0.96);
  for(let index=1;index<SKILL_RANKS.length;index++){
    const mode=index%2?'self':'teacher';
    for(let count=1;count<=3;count++){
      const attempt=await action('alice','rollSkillTraining',['c','a','Archery',mode,mode==='teacher'?'b':'']);
      assert.equal(attempt.ok,true,attempt.error);
      assert.equal(attempt.training.completed,count===3);
      assert.equal(attempt.progress.rankName,SKILL_RANKS[count===3?index:index-1]);
    }
    const [campaign,owner]=await Promise.all([shared.get(),personal.get()]);
    const current=earnedSkillRank(campaign.data(),'Archery');
    assert.equal(current.modifier,index-2);
    assert.deepEqual(current,earnedSkillRank(owner.data(),'Archery'));
    const offer=current.progress.pendingTechnique;
    if(offer){
      assert.equal(offer.rank,SKILL_RANKS[index]);
      const choice=await action('alice','chooseSkillTechnique',['c','a','Archery',offer.options[0].id]);
      assert.equal(choice.ok,true,choice.error);
      for(const ref of [shared,personal]){
        assert.ok(ownedRankTechniques((await ref.get()).data(),'Archery').some(row=>row.rank===offer.rank && row.id===choice.technique.id));
      }
    }
  }
  for(const mode of ['self','teacher']){
    const blocked=await action('alice','rollSkillTraining',['c','a','Archery',mode,'b']);
    assert.equal(blocked.ok,false);
  }
});

test('both classes use character level and Tier 1 cannot be purchased until Level 1',async()=>{
  const ref=db.doc('campaigns/c/characters/a');
  await ref.update({klass:'Fighter / Spellblade',classSlugs:['fighter','spellblade'],level:0,tp:50,mp:[50,100],talents:{}});
  const args=['c','a',{id:'spellblade:mana-well',expectedRank:0}];
  const locked=await action('alice','purchaseTalentRank',args,'forge-tier-zero');
  assert.equal(locked.ok,false);
  assert.match(locked.error,/locked at this level/i);
  assert.equal((await ref.get()).data().tp,50);
  await ref.update({level:1});
  const purchased=await action('alice','purchaseTalentRank',args,'forge-tier-one');
  assert.equal(purchased.ok,true,purchased.error);
  assert.equal((await ref.get()).data().talents['Mana Well'].rank,1);
});
