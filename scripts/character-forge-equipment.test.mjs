import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import canonical from '../data/compendium.js';
import {characterCurrencyCopper} from '../src/state/shopTransactionModel.mjs';
import {equipmentCatalogue,emptyPlan,quote,receipt,settle,change,kilos} from '../src/state/forgeEquipment.mjs';
import {view,interact,verified,money,filterItems,render} from '../js/asteria-forge-equipment.mjs';
import {runtime,fillCharacteristics,fillSkills} from './character-forge-runtime.mjs';

const {entries}=canonical;
const build={race:'flowborn-undien',classes:['fighter','cleric']};
const make=(rows=entries,race=build.race,classes=build.classes)=>equipmentCatalogue(rows,race,classes);
const catalog=make();
const id=slug=>entries.find(e=>e.domain==='item' && e.slug===slug).id;
const medium=id('medium-food-ration'), water=id('waterskin'), rope=id('hemp-rope-15m');
const bed=id('standard-bedroll'),pot=id('small-cooking-pot'),flint=id('flint-and-steel');
const plan=patch=>({...emptyPlan(),ration:medium,...patch});
const buy=(id,qty=1)=>({id,qty});
const copy=data=>JSON.parse(JSON.stringify(data));
const fork=(rows,key,fields)=>rows.map(e=>e.id===key?{...e,metadata:{...e.metadata,...fields}}:e);
const fixture=(rows,slug,items)=>fork(rows,rows.find(e=>e.domain==='class' && e.slug===slug).id,
  {equipmentPack:{title:'Test pack '+slug,items}});

test('all six social classes settle with exact change, including the two pending GM grants',()=>{
  for(const [tier,amount,locked] of [['impoverished',20,0],['working',100,0],['common',1000,0],
    ['skilled',3000,0],['wealthy',0,10000],['upper',0,200000]]){
    const p=plan({free:[bed,pot,flint]});
    const q=quote(catalog,tier,p);
    assert.equal(q.issue,'');
    assert.deepEqual([q.available,q.balance,q.spent,q.locked],[amount,amount,0,locked]);
    const sheet=settle(entries,build,tier,p,'one');
    assert.equal(characterCurrencyCopper(sheet),amount);
    assert.equal(sheet.startingEquipment.locked,locked);
    if(locked){
      assert.deepEqual(sheet.coins,{});
      assert.throws(()=>settle(entries,build,tier,{...p,cart:[buy(medium)]},'one'),/locked/);
    }
  }
  assert.deepEqual(change(10101010101),{royal_platinum:1,royal_crown:1,platinum_crown:1,gold:1,silver:1,copper:1});
  for(const n of [0,1,99,100,199,9999,10000,1e6,1e8,1e10,123456789012])
    assert.equal(characterCurrencyCopper({coins:change(n)}),n);
  assert.equal(money(10032),'1 GC 32 CP');
  for(const n of [-1,1.1,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>change(n));
});

test('race sizes resolve exactly three meals or require one of the published player choices',()=>{
  const races=entries.filter(e=>e.domain==='race');
  const records=entries.filter(e=>e.domain==='item');
  for(const race of races){
    const c=make([race,...records],race.slug,[]);
    const q=quote(c,'working',emptyPlan());
    if(!c.size){
      assert.match(q.issue,/Choose a size/);
      continue;
    }
    assert.equal(q.issue,'',race.slug);
    assert.equal(c.fixed.entry.metadata.rationSize.toLowerCase(),c.size);
    assert.ok(q.universal.some(l=>l.item.id===c.fixed.id && l.qty===3));
    const wrong=c.rations.find(i=>i!==c.fixed);
    assert.throws(()=>receipt(quote(c,'working',plan({ration:wrong.id}))),/racial ration/);
  }
  assert.equal(catalog.rations.length,5);
  for(const item of catalog.rations){
    const q=quote(catalog,'skilled',plan({ration:item.id}));
    const s=receipt(q);
    assert.ok(s.universal.some(l=>l.id===water && l.qty===1));
    assert.ok(s.universal.some(l=>l.id===item.id && l.qty===3));
    assert.equal(s.spent,0);
  }
  assert.throws(()=>settle(entries,build,'working',plan({ration:water}),'one'),/Choose a size/);
  assert.throws(()=>make(entries,'unpublished-race'));
});

test('free options are separate from quantities purchased and ration variants follow the selection',()=>{
  const d={raceSlug:build.race,socialClass:'skilled',equipmentPlan:plan()};
  const state=()=>view(d,entries,build.classes);
  const click=(op,value)=>interact(d,state(),op,value);
  for(const key of [medium,rope,bed,pot])click('free|'+key);
  assert.deepEqual(d.equipmentPlan.free,[medium,rope,bed]);
  click('variant|'+rope,id('hemp-rope-30-m'));
  click('ration',id('large-food-ration'));
  assert.deepEqual(d.equipmentPlan.free,[id('large-food-ration'),id('hemp-rope-30-m'),bed]);
  assert.equal(state().q.spent,0);
  assert.equal(state().q.inventory.find(i=>i.item.id===id('large-food-ration')).qty,4);
  click('free|'+bed);click('free|'+flint);click('add|'+flint);
  assert.equal(state().q.spent,100);
  assert.equal(state().q.inventory.find(i=>i.item.id===flint).qty,2);
  click('clear');
  assert.equal(state().q.spent,0);
  assert.equal(state().q.free.length,3);
  for(const free of [[bed,bed],[rope,id('hemp-rope-30-m')],[bed,pot,rope,flint],[water],['bogus'],[buy(rope,2)]])
    assert.throws(()=>settle(entries,build,'working',plan({free}),'two'));
});

test('an unpriced or incomplete pack stays unavailable, even if a client names it directly',()=>{
  const invalid=[['not-published'],[buy(water,-1)],[buy(water,1.1)],[],[buy('unlisted-id')]];
  for(const items of invalid){
    const rows=fixture(entries,'fighter',items);
    assert.ok(make(rows).packs[0].reason);
    assert.throws(()=>settle(rows,build,'skilled',plan({pack:'fighter'}),'two'),/unavailable pack/);
  }
  const noPrice=entries.find(e=>e.domain==='item' && catalog.index.has(e.id) && !catalog.shop.some(i=>i.id===e.id));
  assert.ok(noPrice);
  assert.throws(()=>settle(fixture(entries,'fighter',[noPrice.id]),build,'working',plan({pack:'fighter'}),'two'));
  assert.throws(()=>settle(entries,build,'working',plan({cart:[buy(noPrice.id)]}),'two'));
});

test('multiclass pack switches replace the previous cost and apply 25% once to the combined price',()=>{
  // These class associations exist only in memory for exercising the discount.
  const rows=fixture(fixture(entries,'fighter',[buy(water),buy(medium,2)]),'cleric',[buy(bed),buy(pot)]);
  const d={raceSlug:build.race,socialClass:'common',equipmentPlan:plan({cart:[buy(water)]})};
  const state=()=>view(d,rows,build.classes);
  const choose=key=>interact(d,state(),'pack|'+key);
  choose('fighter');choose('fighter');
  const first=state();
  assert.deepEqual([first.q.pack.normal,first.q.pack.price,first.q.pack.discount,first.q.spent],[37,28,9,53]);
  const html=render(d,first,{emblem:()=>'',illustration:()=>'',armour:{naturalAC:0,armourAC:0,finalAC:0}});
  assert.match(html,/25% off · Save 9 CP/);
  assert.match(html,/Medium Food Ration ×2/);
  const sheet=settle(rows,build,'common',d.equipmentPlan,'multi');
  assert.ok(verified(first,sheet));
  assert.equal(sheet.startingEquipment.pack.slug,'fighter');
  assert.equal(sheet.inventory.find(i=>i.definitionId===water).qty,3);
  assert.equal(sheet.inventory.find(i=>i.definitionId===medium).qty,5);
  assert.equal(sheet.inventory.length,first.q.inventory.length);
  assert.equal(characterCurrencyCopper(sheet),947);
  choose('cleric');
  assert.equal(state().q.spent,53+25);
  assert.equal(state().q.pack.id,'cleric');
  assert.equal(verified(state(),sheet),false);
  assert.throws(()=>settle(rows,{...build,classes:['fighter']},'skilled',d.equipmentPlan,'multi'),/unavailable/);
  for(const tier of ['wealthy','upper','impoverished'])assert.throws(()=>settle(rows,build,tier,d.equipmentPlan,'multi'));
  choose('');
  assert.equal(state().q.spent,25);
  assert.equal(state().q.pack,undefined);
  assert.throws(()=>settle(rows,build,'skilled',plan({pack:['fighter','cleric']}),'multi'));
});

test('shop filtering, affordability and revised budgets leave selections and grants intact',()=>{
  const d={raceSlug:build.race,socialClass:'common',equipmentPlan:plan({free:[bed]})};
  const state=()=>view(d,entries,build.classes);
  const click=(op,value)=>interact(d,state(),op,value);
  click('up|'+water);click('add|'+water);
  click('add|'+id('silver-cup'));
  const before=copy(d.equipmentPlan);
  assert.deepEqual(before.cart,[buy(water,2)]);
  for(const [key,value] of [['category','Adventuring Gear'],['search',' wAtEr '],['rarity','Common']])click(key,value);
  assert.deepEqual(filterItems(catalog.shop,d.equipmentFilters).map(i=>i.id),[water]);
  assert.deepEqual(filterItems(catalog.shop,{search:'invalid match'}),[]);
  for(const sort of ['weight','price-desc']){
    const items=filterItems(catalog.shop,{sort,rarity:'Uncommon'});
    assert.ok(items.length>1 && items.every(i=>i.rarity==='Uncommon'));
    assert.ok(items.slice(1).every((i,n)=>sort==='weight'?i.weight>=items[n].weight:i.price<=items[n].price));
  }
  click('filters');
  d.socialClass='impoverished';
  assert.match(state().issue,/revised budget/);
  assert.throws(()=>receipt(state().q));
  d.socialClass='upper';
  assert.match(state().issue,/locked/);
  click('more|'+water);click('add|'+medium);
  assert.deepEqual(d.equipmentPlan,before);
  click('less|'+water);click('remove|'+water);
  assert.equal(state().issue,'');
  assert.deepEqual(state().q.free.map(l=>l.item.id),[bed]);
  assert.equal(state().q.balance,0);
});

test('authoritative checkout rejects manipulated prices, quantities, visibility, eligibility and rarity',()=>{
  const checkout=(p,rows=entries)=>settle(rows,build,'common',p,'valid');
  for(const row of [buy(water,0),buy(water,-1),buy(water,1.5),buy(water,'2'),buy(water,Infinity),buy(water,Number.MAX_SAFE_INTEGER),
    buy(id('alpha-rat-beast-core')),buy('unknown'),{...buy(water),price:0},null])
    assert.throws(()=>checkout(plan({cart:[row]})));
  for(const patch of [{pack:null},{coins:{gold:1}},{discount:25},{cart:[buy(water),buy(water)]},{cart:[buy(water,41)]}])
    assert.throws(()=>checkout(plan(patch)));
  for(const fields of [{itemClass:'Rare'},{gmOnly:true},{enabled:false},{allowedRaces:['air-pixie']},
    {excludedRaces:[build.race]},{requirements:{level:1}},{requirements:{class:'paladin'}},
    {requirements:{anatomy:'other'}},{allowedSizes:['Small']},{unique:true}]){
    const broken=fork(entries,bed,fields);
    assert.throws(()=>checkout(plan({cart:[buy(bed,2)]}),broken),JSON.stringify(fields));
  }
  assert.throws(()=>settle(entries,build,'fake',plan(),'id'));
  assert.deepEqual(checkout(plan({cart:[buy(water,40)]})).coins,{});
});

test('inventory stacks respect instance limits, preserve acquisition sources and do not auto-equip',()=>{
  const rows=fork(fork(entries,water,{stackable:false}),medium,{maxStack:3});
  const p=plan({free:[medium],cart:[buy(water,2),buy(medium,3)]});
  const result=settle(rows,build,'common',p,'same');
  assert.deepEqual(result,settle(rows,build,'common',copy(p),'same'));
  const {inventory,startingEquipment:s}=result;
  const stack=key=>inventory.filter(i=>i.definitionId===key).map(i=>i.qty);
  assert.deepEqual(stack(water),[1,1,1]);
  assert.deepEqual(stack(medium),[3,3,1]);
  assert.equal(new Set(inventory.map(i=>i.instanceId)).size,inventory.length);
  assert.ok(inventory.every(i=>!i.equipped && !i.equippedSlot));
  assert.deepEqual(s.free,[buy(medium)]);
  assert.equal(s.universal.find(l=>l.id===medium).qty,3);
  assert.deepEqual(s.cart[1],{...buy(medium,3),unit:6,subtotal:18});
  assert.equal(quote(make(rows),'common',p).weight,4.1);
  assert.equal(kilos('125 g'),.125);
  assert.equal(kilos('unpublished'),null);
  assert.equal(kilos('0.2 kg (Empty) / 1 kg (Full)'),.2);
});

async function ready(){
  const h=runtime();
  const {api,click}=h;
  click({forgeRaceFamily:'Undien Races'});click({phase3Race:build.race});
  api.navigateForge('Class');click({phase3Class:'fighter'});api.goForgeTab(1);
  const d=api.draft();
  d.details.name='Vela';
  Object.assign(d,{socialClass:'common',originSlug:'farmer',magicTypes:['Air Magic'],
    skills:['Archery','Shield Use','Stealth','Alchemy','Survival','Athletics']});
  fillCharacteristics(d);
  await fillSkills(api,d);
  for(const i of api.selectedAffinityItems(d).filter(i=>i.kind==='magic' && i.fixed==null)){
    await api.affinityAction(d,{op:'confirm',kind:'magic',key:i.key,method:'manual',faces:[54]});
  }
  delete d.equipmentPlan;
  api.navigateForge('Equipment');
  assert.equal(api.stage(),'Equipment',h.messages.join(' '));
  return {...h,d};
}

test('real Forge review independently validates drafts and closes the shop permanently for an edited character',async()=>{
  const {api,d,click,storage,writes,window,messages}=await ready();
  assert.equal(api.forgeTabComplete('Equipment',d),false);
  assert.equal(await api.saveCharacterFromDraft(),false);
  assert.equal(writes.length,0);
  api.handleInput({target:{dataset:{forgeGearField:'ration'},value:medium}});
  click({forgeGear:'free|'+bed});
  click({forgeGear:'add|'+water});
  assert.equal(api.forgeTabComplete('Equipment',d),true);
  assert.ok([...storage.values()].some(v=>v.includes(water)));
  assert.equal(writes.length,0);
  api.navigateForge('Review');
  assert.match(api.renderCharacterReview(),/9 SM 75 CP/);
  d.equipmentPlan.cart[0].qty=100;
  assert.equal(await api.saveCharacterFromDraft(),false);
  d.equipmentPlan.cart[0].qty=1;
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,1,messages.join(' '));
  const [key,s]=writes[0];
  assert.deepEqual(copy(s.coins),{silver:9,copper:75});
  assert.equal(s.startingEquipment.spent,25);
  assert.equal(s.inventory.find(i=>i.definitionId===water).qty,2);
  Object.assign(window.chars[key],{coins:{gold:7},inventory:[{id:'earned',qty:2,durability:5}],equipment:{Back:'earned'}});
  const before=copy(window.chars[key]);
  api.editForgedCharacter(key);api.navigateForge('Equipment');
  assert.match(api.renderCharacterCreator(),/Starting grants are closed/);
  click({forgeGear:'free|'+flint});click({forgeGear:'add|'+medium});
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,2,messages.join(' '));
  for(const field of ['inventory','equipment','coins','startingWealth','startingEquipment','affinityRolls','languages','skills','classSlugs'])
    assert.deepEqual(copy(writes[1][1][field]),before[field],field);
});

test('a failed save exposes no issued inventory or coins and retries the same character ID',async()=>{
  const {api,d,window,writes,messages}=await ready();
  d.equipmentPlan=plan({cart:[buy(water)]});
  const firstSave=window.AsteriaFirebase.saveCharacter;
  window.AsteriaFirebase.saveCharacter=async()=>false;
  assert.equal(await api.saveCharacterFromDraft(),false);
  const id=d.originCreationId;
  assert.ok(id,messages.join(' '));
  assert.equal(d.editCharacterId,'');
  assert.equal(window.chars[id],undefined);
  assert.equal(window.accountUsers?.owner?.characters?.includes(id) ?? false,false);
  for(const key of ['coins','inventory','startingEquipment'])assert.equal(d[key],undefined);
  api.openCharacterForgeHub();
  api.startNewCharacterForge();
  assert.equal(api.draft().originCreationId,id);
  assert.deepEqual(copy(api.draft().equipmentPlan),copy(d.equipmentPlan));
  window.AsteriaFirebase.saveCharacter=firstSave;
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,1,messages.join(' '));
  assert.equal(writes[0][0],id);
  assert.equal(writes[0][1].startingEquipment.spent,25);
});

test('opening the original inventory cannot give a pending or emptied Forge character any demo items or containers',()=>{
  const code=readFileSync(new URL('../js/app.js',import.meta.url),'utf8');
  const init=code.slice(code.indexOf('function ensureInventory()'),code.indexOf('function renderInventory()'));
  const web=code.slice(code.indexOf('function ensureWebInventory('),code.indexOf('function equippedBySlot('));
  const chars={
    pending:{forgeClassVersion:2,inventory:[],bags:[],coins:{}},
    spent:{forgeClassVersion:2,startingEquipment:{version:1},startingWealth:{version:1},coins:{silver:3}},
    live:{forgeClassVersion:2,startingEquipment:{version:1},inventory:[{id:'from-gm',qty:2,condition:41}],
      bags:[{id:'unique',slots:[]}],coins:{copper:15}}
  };
  const original=copy(chars.live);
  const context=vm.createContext({chars});
  vm.runInContext(init+web+';ensureInventory();Object.keys(chars).forEach(id=>ensureWebInventory(id));',context);
  for(const name of ['pending','spent']){
    assert.deepEqual(copy(chars[name].inventory),[]);
    assert.deepEqual(copy(chars[name].bags),[]);
  }
  assert.deepEqual(copy(chars.live),original);
  assert.deepEqual(copy(chars.spent.coins),{silver:3});
});
