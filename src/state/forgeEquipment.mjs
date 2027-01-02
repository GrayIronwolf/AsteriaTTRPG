// The browser and the trusted finalisation action quote the same public entries.
// Only the latter creates the inventory snapshot accepted by Firestore.
import {initialWallet,offerFor} from './forgeOrigin.mjs';
import {characterCurrencyCopper,merchantPriceCopper,shopStockCompatible} from './shopTransactionModel.mjs';
import {normalizeLiveItem,slug} from './liveWorkspaceModel.mjs';
import {ASTERIA_CURRENCIES} from '../systems/currency/currencyConfig.mjs';

const units=ASTERIA_CURRENCIES.map(({storageKey:key})=>[key,characterCurrencyCopper({coins:{[key]:1}})]).reverse();
export function change(copper){
  if(!Number.isSafeInteger(copper) || copper<0)throw Error('Invalid balance.');
  const coins={};
  for(const [key,value] of units){
    if(copper>=value)coins[key]=Math.floor(copper/value);
    copper%=value;
  }
  return coins;
}

const automatic=[
  ['Basic clothing','basic-clothing'],['Backpack','backpack'],['Coin pouch','coin-pouch'],
  ['Waterskin','waterskin'],['Footwear','footwear']
];
// A variant is one choice. An individual catalogue unit is never multiplied
// into a bundle unless the starting grant specifies a quantity.
const choices=[
  ['standard-bedroll'],['blanket'],['hemp-rope-15m','hemp-rope-30-m'],['flint-and-steel'],
  ['torch'],['small-cooking-pot','medium-cooking-pot','large-cooking-pot','extra-large-xl-cooking-pot'],
  ['utility-knife'],['travel-cloak'],['writing-supplies'],['fishing-supplies'],['small-pouch']
];
const positive=n=>Number.isSafeInteger(n) && n>0;
const sizeKey=value=>slug(value).replace(/^extra-large(-xl)?$|^xl$/,'extra-large');
const list=v=>Array.isArray(v)?v:v?[v]:[];
const invalid=(data,keys)=>!data || typeof data!=='object' || Array.isArray(data) ||
  Object.keys(data).some(key=>!keys.includes(key));

export function kilos(value){
  if(typeof value==='number')return Number.isFinite(value) && value>=0 ? value : null;
  // The catalogue specifies an empty Waterskin first. No contents are granted.
  const match=/^(\d+(?:\.\d+)?)\s*(kg|g)?(?:\s*\(Empty\).*)?$/i.exec(String(value||'').trim());
  return match?Number(match[1])/(match[2]?.toLowerCase()==='g'?1000:1):null;
}

function blocked(entry){
  return entry.gmOnly || entry.custom || entry.restricted || entry.questItem ||
    entry.tradeable===false || entry.enabled===false || entry.available===false ||
    /gm|hidden|restricted|private|unavailable|archived|disabled|draft/i.test([entry.visibility,entry.status,entry.availability].join(' '));
}
function restriction(entry,race,classes,size){
  const m=entry.metadata || {}, req=m.requirements || entry.requirements || {};
  const matches=(rule,keys)=>list(rule).map(slug).some(key=>keys.includes(key));
  const only=m.allowedRaces || req.race;
  if((only && !matches(only,[race.slug])) || matches(m.excludedRaces,[race.slug]))return 'Race restriction';
  if(req.class && !matches(req.class,classes))return 'Class restriction';
  if(req.level>0)return 'Requires a higher level';
  const sizes=list(m.allowedSizes || req.size).map(sizeKey);
  if(sizes.length && !sizes.includes(size))return 'Size restriction';
  if(req.anatomy && !matches(req.anatomy,list(race.metadata?.anatomy).map(slug)))return 'Anatomy restriction';
  return '';
}

function classPack(entry,index,bySlug){
  const m=entry.metadata || {};
  const spec=m.equipmentPack || {};
  const contents=spec.items ?? m.startingEquipment;
  const unavailable=reason=>({entry,reason});
  if(!Array.isArray(contents) || !contents.length || blocked(spec))return unavailable('No class pack published.');
  const lines=[];
  for(const part of contents){
    const key=typeof part==='string'?part:part?.id || part?.slug;
    const item=index.get(key) || bySlug.get(slug(key));
    const qty=part?.qty ?? part?.quantity ?? 1;
    if(!item || item.reason || !positive(item.price) || !positive(qty))
      return unavailable('Incomplete item list or pricing.');
    lines.push({item,qty});
  }
  const normal=lines.reduce((n,line)=>n+line.item.price*line.qty,0);
  if(!positive(normal))return unavailable('Invalid pack price.');
  // Copper is the smallest denomination. Round once, as in marksToCopper.
  const price=Math.round(normal*3/4);
  return {entry,id:entry.slug,name:spec.title || entry.title+' Pack',image:spec.image,lines,normal,price,discount:normal-price,weight:weightOf(lines)};
}
export function weightOf(lines){
  if(lines.some(({item})=>item.weight==null))return null;
  return Math.round(lines.reduce((n,{item,qty})=>n+item.weight*qty,0)*1000)/1000;
}

export function equipmentCatalogue(entries,raceId,classes){
  const race=entries.find(e=>e.domain==='race' && e.slug===raceId);
  if(!race)throw Error('Select a race to review equipment.');
  const size=sizeKey(race.metadata?.size || race.filters?.size || '');
  const index=new Map(),bySlug=new Map();
  for(const e of entries){
    if(e.domain!=='item' || !e.id || !e.slug || !e.title)continue;
    const meta=e.metadata || {};
    const rarity=meta.itemClass || e.rarity || e.filters?.rarity;
    if(!['Common','Uncommon'].includes(rarity) || (e.rarity && e.rarity!==rarity) || blocked(e) || blocked(meta))continue;
    const price=merchantPriceCopper({},e);
    const item={id:e.id,slug:e.slug,name:e.title,category:e.category || meta.itemType || 'Item',
      rarity,price,weight:kilos(meta.weight ?? e.weight),image:e.imagePath || meta.image || '',
      reason:restriction(e,race,classes,size),entry:e};
    index.set(e.id,item);
    bySlug.set(e.slug,item);
  }
  const shop=[...index.values()].filter(row=>positive(row.price)).sort((a,b)=>a.name.localeCompare(b.name,'en'));
  const available=item=>item && !item.reason;
  const grants=[],missing=[];
  for(const [name,key] of automatic){
    const item=bySlug.get(key);
    if(available(item))grants.push({item,qty:1});
    else missing.push(name);
  }
  const rations=[...index.values()].filter(i=>available(i) && i.entry.metadata?.rationSize && i.slug.endsWith('-food-ration'))
    .sort((a,b)=>a.weight-b.weight);
  const fixed=rations.find(i=>size && sizeKey(i.entry.metadata.rationSize)===size);
  const options=choices.map(group=>group.map(key=>bySlug.get(key)).filter(available)).filter(group=>group.length);
  const packs=classes.map(key=>entries.find(e=>e.domain==='class' && e.slug===key))
    .filter(Boolean).map(entry=>classPack(entry,index,bySlug));
  return {index,shop,grants,missing,rations,fixed,size,options,packs};
}

export const emptyPlan=()=>({ration:'',free:[],pack:'',cart:[]});
// Recompute every amount. Price, rarity, wallet and inventory data never come from a draft.
export function quote(catalogue,tier,plan){
  const offer=offerFor(tier);
  if(!offer)throw Error('Choose a social class in Origin & Background.');
  const available=characterCurrencyCopper({coins:initialWallet(tier)});
  const locked=offer.granted?0:characterCurrencyCopper({coins:{[offer.key]:offer.amount}});
  const {index,shop,grants,rations,size,fixed,options,packs}=catalogue;
  const errors=[];
  if(invalid(plan,['ration','free','pack','cart']) || !Array.isArray(plan.free) || !Array.isArray(plan.cart) ||
    typeof plan.pack!=='string' || typeof plan.ration!=='string' || plan.free.some(k=>typeof k!=='string') ||
    plan.cart.some(row=>invalid(row,['id','qty']) || typeof row.id!=='string' || !positive(row.qty)))
    throw Error('Invalid equipment selection. Reset the equipment plan.');
  const ration=fixed || (!size && rations.find(i=>i.id===plan.ration));
  if(fixed && plan.ration && fixed.id!==plan.ration)errors.push('Use the racial ration size.');
  if(!ration)errors.push(size?'No matching ration size is published.':'Choose a size for the three free meals.');
  const universal=grants.slice();
  if(ration)universal.push({item:ration,qty:3});
  const groups=ration?[...options,[ration]]:options;
  const picked=plan.free.map(id=>groups.findIndex(group=>group.some(item=>item.id===id)));
  if(plan.free.length>3 || picked.includes(-1) || new Set(picked).size!==picked.length)
    errors.push('Choose up to three different free options. Check the selected variants.');
  const free=plan.free.filter(id=>groups.some(group=>group.some(i=>i.id===id))).map(id=>({item:index.get(id),qty:1}));
  const pack=packs.find(p=>p.id && p.id===plan.pack);
  if(plan.pack && !pack)errors.push('Remove the unavailable pack or select one for your current class.');
  const cart=[];
  let spent=pack?.price || 0;
  const seen=new Set();
  for(const {id,qty} of plan.cart){
    const item=index.get(id);
    if(!item || item.reason || !shop.includes(item) || seen.has(id)){
      errors.push('Remove duplicate, unavailable or restricted items from your cart.');
      continue;
    }
    seen.add(id);
    const subtotal=item.price*qty;
    spent+=subtotal;
    if(!Number.isSafeInteger(spent))throw Error('Invalid purchase quantity. Reset the equipment plan.');
    cart.push({item,qty,subtotal});
  }
  if(spent>available)errors.push(locked?'Starting wealth is locked. Remove paid purchases.':'Reduce your purchases to fit the revised budget.');
  const lines=[...universal,...free,...(pack?.lines || []),...cart];
  const counts=new Map();
  for(const {item,qty} of lines){
    counts.set(item,(counts.get(item)||0)+qty);
    if(item.entry.metadata?.unique && counts.get(item)>1)errors.push('Only one '+item.name+' is permitted.');
  }
  const inventory=[...counts].map(([item,qty])=>({item,qty}));
  return {offer,available,locked,spent,balance:available-spent,groups,universal,free,pack,cart,
    inventory,weight:weightOf(inventory),count:lines.reduce((n,l)=>n+l.qty,0),issue:errors.join(' ')};
}


const record=({item,qty})=>({id:item.id,qty});
export function receipt(q){
  if(q.issue)throw Error(q.issue);
  const pack=q.pack;
  return {version:1,socialClass:q.offer.socialClass,universal:q.universal.map(record),free:q.free.map(record),
    pack:pack?{slug:pack.id,title:pack.name,items:pack.lines.map(record),normal:pack.normal,discount:pack.discount,price:pack.price}:null,
    cart:q.cart.map(line=>({...record(line),unit:line.item.price,subtotal:line.subtotal})),
    spent:q.spent,remaining:q.balance,locked:q.locked};
}

export function settle(entries,build,tier,plan,characterId){
  const q=quote(equipmentCatalogue(entries,build.race,build.classes),tier,plan);
  const startingEquipment=receipt(q);
  const inventory=[];
  for(const {item,qty} of q.inventory){
    const e=item.entry,meta=e.metadata || {};
    // Match live item snapshots, including durability and restrictions. Canonical
    // IDs survive later splits. Keep the acquisition history on the receipt.
    const definition={...meta,name:item.name,title:item.name,type:meta.itemType || e.category,
      category:item.category,rarity:item.rarity,definitionId:e.id,catalogId:e.slug,slug:e.slug,
      image:item.image,marketValue:e.marketValue ?? meta.marketValue ?? null,marketPrice:e.marketPrice ?? meta.marketPrice ?? null,
      equipped:false,equippedSlot:'',compendiumPath:e.route || '',weight:item.weight};
    const limit=shopStockCompatible(definition,definition)?Number(meta.maxStack)||qty:1;
    if(!positive(limit))throw Error('Invalid stack limit on '+item.name);
    for(let left=qty,n=0;left>0;left-=limit,n++){
      const id='forge-'+characterId+'-'+e.slug+'-'+n;
      inventory.push(normalizeLiveItem({...definition,id,instanceId:id,qty:Math.min(left,limit)},inventory.length));
    }
  }
  return {startingEquipment,coins:change(q.balance),inventory};
}
