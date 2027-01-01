import {equipmentCatalogue,emptyPlan,quote,change,receipt,kilos} from '../src/state/forgeEquipment.mjs';
import {ASTERIA_CURRENCIES} from '../src/systems/currency/currencyConfig.mjs';
import {displayWealth} from '../src/state/forgeOrigin.mjs';
import {characterCurrencyCopper} from '../src/state/shopTransactionModel.mjs';

const codes={copper:'CP',silver:'SM',gold:'GC'};
const coins=ASTERIA_CURRENCIES.slice().reverse();
const esc=value=>String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const weight=n=>n==null?'Weight unavailable':n+' kg';
export function money(value){
  if(!Number.isSafeInteger(value))return 'Unavailable';
  const parts=change(Math.abs(value));
  const text=coins.filter(c=>parts[c.storageKey]).map(c=>parts[c.storageKey]+' '+(codes[c.storageKey] || c.name)).join(' ');
  return (value<0?'−':'')+(text || '0 CP');
}
// Variants with no dedicated art share the published family illustration.
const illustration=(item,family)=>item.image || family?.find(i=>i.image)?.image || '';
const img=(item,family)=>illustration(item,family)?`<img src="${esc(illustration(item,family))}" alt="" loading="lazy">`:'';
const variant=item=>item.name.replace(/^Hemp Rope - /,'').replace(/ Cooking Pot$/,'').replace('Extra Large (XL)','XL');
const inspect=item=>`<button class="eq-info" type="button" data-forge-codex="${esc(item.id)}" aria-label="About ${esc(item.name)}">i</button>`;
const line=({item,qty})=>`${esc(item.name)} ×${qty}`;
const quantity=lines=>lines.reduce((n,l)=>n+l.qty,0);
const button=(key,text,label,disabled=false,extra='')=>`<button type="button" data-forge-gear="${esc(key)}" ${disabled?'disabled':''} aria-label="${esc(label)}" ${extra}>${text}</button>`;
const section=(title,body,cls='',counter='')=>`<section class="lb-frame eq-${cls}"><h3>${title}${counter?`<output aria-live="polite">${counter}</output>`:''}</h3>${body}</section>`;
const pairs=rows=>`<dl class="eq-totals">${rows.map(([key,value])=>`<div><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
const select=(name,label,rows,value)=>`<select aria-label="${esc(label)}" data-forge-gear-field="${esc(name)}">${rows.map(([id,title])=>
  `<option value="${esc(id)}" ${id===value?'selected':''}>${esc(title)}</option>`).join('')}</select>`;
const planOf=d=>d.equipmentPlan ?? {...emptyPlan(),pack:d.equipmentPackSlug || ''};
const pageSize=5;

export function view(d,entries,classes){
  const plan=planOf(d);
  try{
    const catalog=equipmentCatalogue(entries,d.raceSlug,classes);
    const q=quote(catalog,d.socialClass,plan);
    return {catalog,plan,q,issue:q.issue};
  }catch(error){return {plan,issue:error.message};}
}
export function verified(state,purchase){
  // Compare values by field. The callable may return map keys in any order.
  const same=(a,b)=>a===b || !!a && !!b && typeof a==='object' && typeof b==='object' &&
    Array.isArray(a)===Array.isArray(b) && Object.keys(a).length===Object.keys(b).length &&
    Object.keys(a).every(k=>Object.hasOwn(b,k) && same(a[k],b[k]));
  return !state.issue && same(receipt(state.q),purchase?.startingEquipment);
}

export function interact(d,state,field,value){
  const [op,id]=field.split('|');
  const {catalog,q}=state;
  if(op==='reset'){
    d.equipmentPlan=emptyPlan();
    d.equipmentPackSlug='';d.equipment=[];
    return;
  }
  if(!q)return;
  const next=structuredClone(state.plan);
  const filters=d.equipmentFilters ||= {};
  const cart=next.cart.find(row=>row.id===id);
  const item=catalog.index.get(id);
  const free=next.free.indexOf(id);
  switch(op){
    case 'ration':{
      if(catalog.size || !catalog.rations.some(row=>row.id===value))return;
      next.free=next.free.map(key=>catalog.rations.some(i=>i.id===key)?value:key);
      next.ration=value;
      break;
    }
    case 'variant':{
      const group=q.groups.find(list=>list[0].id===id);
      if(!group?.some(i=>i.id===value))return;
      (d.equipmentVariants ||= {})[id]=value;
      next.free=next.free.map(key=>group.some(i=>i.id===key)?value:key);
      break;
    }
    case 'free':
      if(free!==-1)next.free.splice(free,1);
      else if(next.free.length<3 && q.groups.some(group=>group.some(i=>i.id===id)))next.free.push(id);
      else return;
      break;
    case 'pack':
      if(id && !catalog.packs.some(p=>p.id===id))return;
      next.pack=id || '';
      break;
    case 'clear':next.pack='';next.cart=[];break;
    case 'remove':next.cart=next.cart.filter(row=>row.id!==id);break;
    case 'less':
      if(!cart)return;
      if(--cart.qty===0)next.cart=next.cart.filter(row=>row.id!==id);
      break;
    case 'more':
    case 'add':{
      if(!item || item.reason || !catalog.shop.includes(item))return;
      const qty=op==='more'?1:d.equipmentAmounts?.[id] ?? 1;
      if(!Number.isSafeInteger(qty)||qty<1)return;
      if(cart)cart.qty+=qty;
      else next.cart.push({id,qty});
      break;
    }
    case 'up':
    case 'down':{
      if(!item)return;
      const counts=d.equipmentAmounts ||= {};
      const n=(counts[id]||1)+(op==='up'?1:-1);
      if(n>=1 && n*item.price<=q.balance)counts[id]=n;
      else if(op==='down')counts[id]=1;
      return;
    }
    case 'page':filters.page=Math.max(0,(filters.page||0)+Number(id));return;
    case 'filters':d.equipmentFilters={};return;
    case 'sort':case 'search':case 'category':case 'rarity':
      filters[op]=value;filters.page=0;return;
    default:return;
  }
  const revised=quote(catalog,d.socialClass,next);
  if(revised.balance<0 && revised.spent>q.spent)return;
  if(op==='add' && d.equipmentAmounts)delete d.equipmentAmounts[id];
  d.equipmentPlan=next;
  // Retire only the obsolete draft selection, never an existing sheet.
  d.equipmentPackSlug='';d.equipment=[];
}

function treasury(q){
  const wealth=displayWealth(q.offer);
  const funds=`<div class="eq-coins">${coins.filter(c=>codes[c.storageKey]).map(c=>`<div><img alt="${esc(c.label)}" src="${esc(c.image)}"><b>${q.offer.key===c.storageKey?q.offer.amount:0} ${codes[c.storageKey]}</b></div>`).join('')}</div>`;
  return section('Starting Treasury',`<strong>${esc(wealth.group.name)}</strong> · ${esc(wealth.value)}
    <p class="${q.locked?'eq-warn':''}">GM approval · ${esc(wealth.status)}</p>${funds}
    ${pairs(budget(q))}`,'treasury');
}
const budget=q=>[['Available',money(q.available)],['Locked',money(q.locked)],['Planned purchases',money(q.spent)],
  [q.balance<0?'Over budget':'Remaining',money(Math.abs(q.balance))]];

function universal({catalog,plan,q}){
  const choices=catalog.size?'':`<label>Size for three free meals ${select('ration','Ration size',[
    ['','Choose a ration size'],...catalog.rations.map(item=>[item.id,item.entry.metadata.rationSize])
  ],plan.ration)}</label>`;
  return section('Universal Starting Equipment',`<div class="eq-grid">
    ${q.universal.map(({item,qty})=>`<div class="eq-grant">${img(item)}<b>${esc(item.name)} ×${qty}</b><small>Free · Automatic</small>${inspect(item)}</div>`).join('')}
    </div>${choices}${catalog.missing.length?`<p class="eq-note">Missing catalogue entries · ${esc(catalog.missing.join(', '))}. No substitute granted.</p>`:''}`,'universal');
}

function freeOptions(d,{q,plan}){
  const cards=q.groups.map(group=>{
    const chosen=group.find(row=>plan.free.includes(row.id));
    const item=chosen || group.find(i=>i.id===d.equipmentVariants?.[group[0].id]) || group[0];
    const name=esc(item.name),selected=!!chosen;
    return `<div class="eq-choice">
      ${button('free|'+item.id,`${img(item,group)}<b>${name}</b><small>×1 · Free</small>`,item.name+' free choice',!selected && plan.free.length>=3,`aria-pressed="${selected}"`)}
      ${inspect(item)}
      ${group.length>1?select('variant|'+group[0].id,'Choose variant of '+group[0].name,group.map(i=>[i.id,variant(i)]),item.id):''}
    </div>`;
  });
  const invalid=plan.free.filter(id=>!q.free.some(l=>l.item.id===id));
  return section('Free Equipment Choices',`<div class="eq-grid">${cards.join('')}</div>
    ${invalid.map(id=>button('free|'+id,'Remove unavailable choice','Remove unavailable choice')).join('')}
    <p>${plan.free.length===3?'All three choices used. Deselect an item to replace it.':'Choose up to three items at no cost.'}</p>`,'free',plan.free.length+' / 3');
}

function packs({catalog,plan,q},{illustration,emblem}){
  const cards=catalog.packs.map(p=>{
    const chosen=q.pack===p;
    const art=p.image?`<img alt="" src="${esc(p.image)}">`:illustration(p.entry,'class');
    const disabled=p.reason || p.price>q.balance+(q.pack?.price||0);
    const title=esc(p.name || p.entry.title);
    return `<div class="eq-pack">
      ${button('pack|'+p.entry.slug,`${art}${emblem(p.entry)}<b>${title}</b>${p.reason?`<small>${esc(p.reason)}</small>`:
        `<small>${esc(p.entry.title)} · ${weight(p.weight)}</small><s>${money(p.normal)}</s> <strong>${money(p.price)}</strong>
        <small>25% off · Save ${money(p.discount)}${disabled?' · Insufficient funds':''}</small>`}`,
      p.name || p.entry.title+' pack unavailable',!!disabled,`aria-pressed="${chosen}"`)}
      ${p.lines?`<ul>${p.lines.map(l=>`<li>${line(l)} ${inspect(l.item)}</li>`).join('')}</ul>`:''}
    </div>`;
  });
  return section('Class Equipment Packs',`<p>Choose one optional pack at 25% off.</p><div class="eq-packs">${cards.join('')}</div>${button('pack|','No Class Equipment Pack','No Class Equipment Pack',false,`aria-pressed="${!plan.pack}"`)}`,'classes');
}

export function filterItems(shop,filters){
  const {search='',category='',rarity='',sort=''}=filters;
  const rows=shop.filter(item=>(!category || category===item.category) &&
    (!rarity || rarity===item.rarity) && item.name.toLowerCase().includes(search.trim().toLowerCase()));
  const [key,dir]=sort.split('-');
  if(key==='price' || key==='weight')rows.sort((a,b)=>a[key]==null?1:b[key]==null?-1:(a[key]-b[key])*(dir==='desc'?-1:1));
  return rows;
}
function store(d,{catalog,q},ctx){
  const f=d.equipmentFilters || {};
  const rows=filterItems(catalog.shop,f);
  const categories=[...new Set(catalog.shop.map(item=>item.category))].sort();
  const pages=Math.max(Math.ceil(rows.length/pageSize),1);
  const page=Math.max(0,Math.min(f.page||0,pages-1));
  const controls=`<div class="eq-filters">
    <input type="search" data-forge-gear-field="search" placeholder="Find equipment" aria-label="Find equipment" value="${esc(f.search)}">
    ${select('category','Item category',[['','All items'],...categories.map(c=>[c,c])],f.category)}
    ${select('rarity','Item rarity',[['','Both rarities'],['Common','Common'],['Uncommon','Uncommon']],f.rarity)}
    ${select('sort','Sort items',[['','Name'],['price','Price ↑'],['price-desc','Price ↓'],['weight','Weight ↑'],['weight-desc','Weight ↓']],f.sort)}
    ${button('filters','Clear filters','Clear filters')}</div>`;
  const cards=rows.slice(page*pageSize,(page+1)*pageSize).map(item=>{
    const qty=d.equipmentAmounts?.[item.id] || 1;
    const paid=q.cart.find(l=>l.item===item)?.qty;
    const coverage=[...q.universal,...q.free].some(l=>l.item===item)?'Included free':q.pack?.lines.some(l=>l.item===item)?'In class pack':'';
    const warning=item.reason || (qty*item.price>q.balance?(q.locked?'Funds locked':'Unaffordable'):'');
    const actions=`<div class="eq-buy">
      <small>${[coverage,paid?'In cart ×'+paid:'',warning].filter(Boolean).join(' · ')}</small>
      <div class="eq-step">
        ${button('down|'+item.id,'−','Decrease '+item.name,qty===1)}
        <output>${qty}</output>
        ${button('up|'+item.id,'+','Increase '+item.name,!!item.reason || (qty+1)*item.price>q.balance)}
      </div>
      ${button('add|'+item.id,'Add to Cart','Add '+item.name+' to cart',!!warning)}
    </div>`;
    const family=q.groups.find(group=>group.includes(item));
    return ctx.itemCard?.({...item,image:illustration(item,family),type:item.category,qty:1},{forge:true,actions,price:money(item.price),weight:weight(item.weight)}) || '';
  });
  return section('Starting Equipment Shop',`${controls}<div class="eq-shop-grid">${cards.join('') || '<p>No matching items.</p>'}</div>
    <div class="eq-pages">${button('page|-1','‹','Previous items',page===0)}
    <span aria-live="polite">${page+1} / ${pages} · ${rows.length} items</span>${button('page|1','›','Next items',page+1>=pages)}</div>`,'shop','Common &amp; Uncommon');
}

function cart({q,plan,catalog}){
  const products=plan.cart.map(({id,qty})=>{
    const row=q.cart.find(l=>l.item.id===id);
    if(!row)return button('remove|'+id,'Remove '+esc(catalog.index.get(id)?.name || 'unavailable item'),'Remove unavailable item');
    const {item,subtotal}=row;
    return `<div class="eq-cart-line"><div>${img(item)}<b>${esc(item.name)}</b>
      <small>${money(item.price)} each · ${money(subtotal)}</small></div>
      <div class="eq-step">${button('less|'+id,'−','Remove one '+item.name)}<output>${qty}</output>
      ${button('more|'+id,'+','Add one '+item.name,item.price>q.balance)}
      ${button('remove|'+id,'Remove','Remove '+item.name+' from cart')}</div></div>`;
  });
  if(plan.pack)products.unshift(`<div class="eq-cart-line"><div>${q.pack?`<b>${esc(q.pack.name)} ×1</b>
    <small>${money(q.pack.normal)} − ${money(q.pack.discount)} (25%) · ${money(q.pack.price)}</small>`:'Unavailable pack'}</div>${button('pack','Remove','Remove class pack')}</div>`);
  return section('Shopping Cart',`${products.join('') || '<p>No purchases planned.</p>'}${pairs(budget(q))}
    ${button('clear','Clear purchases','Clear purchases',!products.length)}`,'cart');
}

function stats(q,ctx){
  const ac=ctx.armour;
  const rows=[['Total items',q.count],['Weight',weight(q.weight)]];
  if(ctx.capacity)rows.push(['Capacity',weight(ctx.capacity)],['Load',ctx.load || 'Unknown']);
  return [...rows,['Natural AC',ac.naturalAC],['Equipment AC',ac.armourAC],['Armour Class',ac.finalAC]];
}
const sources=q=>[['Universal',quantity(q.universal)],['Free choices',q.free.length+' / 3'],
  ['Class pack',q.pack?.name || 'None'],['Purchased items',quantity(q.cart)]];
export function preview({q},ctx){
  if(!q)return '';
  return `<div class="eq-preview"><h3 class="forge-divider">Currency</h3>${pairs(budget(q))}
    <h3 class="forge-divider">Starting Inventory</h3>${pairs([...sources(q),...stats(q,ctx)])}</div>`;
}
export function review({q},inline=false){
  if(!q)return '';
  const items=lines=>lines.map(line).join(', ') || 'None';
  return `${inline?'<div class="origin-review eq-review">':'<details class="identity-box origin-review eq-review"><summary>Equipment &amp; Currency</summary>'}
    <p>Universal · ${items(q.universal)}</p><p>Free choices · ${items(q.free)}</p>
    <p>Class pack · ${q.pack?esc(q.pack.name)+' · '+items(q.pack.lines)+' · '+money(q.pack.price)+' (25% off)':'None'}</p>
    <p>Shop · ${items(q.cart)}</p><p>${q.count} items · ${weight(q.weight)}</p>${pairs(budget(q))}${inline?'</div>':'</details>'}`;
}
export function owned(sheet,ctx){
  const items=sheet.inventory || sheet.character?.equipment?.items || [];
  const rows=Array.isArray(items)?items:Object.values(items);
  const name=i=>typeof i==='string'?i:i?.name || i?.title || i?.id || 'Item';
  const equipped=Object.entries(sheet.equipment||{}).map(([slot,i])=>slot+' · '+name(i));
  const values=rows.map(i=>kilos(i?.weight));
  const amount=i=>Number(i?.qty ?? i?.quantity ?? 1);
  const total=values.includes(null)?null:values.reduce((n,w,i)=>n+w*amount(rows[i]),0);
  const load=ctx.capacity && total!=null ? ctx.assessLoad(total,ctx.capacity).state : '';
  return `<div class="forge-equipment">${section('Owned Equipment',`<p>Manage gear on the character sheet. Starting grants are closed.</p>
    ${pairs([['Currency',money(characterCurrencyCopper(sheet))],['Equipped',equipped.join(', ') || 'None'],
      ['Class pack',sheet.startingEquipment?.pack?.title || sheet.character?.equipment?.pack?.title || 'None'],
      ...stats({weight:total==null?null:Math.round(total*1000)/1000,count:rows.reduce((n,i)=>n+amount(i),0)},{...ctx,load})])}
    <ul>${rows.map(i=>`<li>${esc(name(i))} ×${esc(i?.qty ?? i?.quantity ?? 1)}</li>`).join('')}</ul>`,'owned')}</div>`;
}
function summaryRow(l,q,ctx){
  const {item}=l;
  const slots=ctx.inferSlots?.({...item.entry.metadata,name:item.name,category:item.category}) || [];
  return `<li>${img(item,q.groups.find(g=>g.includes(item)))}<span>${line(l)}${slots.length?`<small> · ${esc(slots.join(' / '))}</small>`:''}</span>${inspect(item)}</li>`;
}
export function render(d,state,ctx){
  const {q,issue}=state;
  return `<div class="forge-equipment">
    ${issue?`<div class="eq-error" role="alert">${esc(issue)} ${button('reset','Reset plan','Reset equipment plan')}</div>`:''}
    ${q?treasury(q)+universal(state)+freeOptions(d,state)+packs(state,ctx)+store(d,state,ctx)+cart(state)+
      section('Equipment Summary',`<ul class="eq-items">${q.inventory.map(l=>summaryRow(l,q,ctx)).join('')}</ul>
        ${pairs(stats(q,ctx))}<p>Items go into inventory. Equip compatible gear on the character sheet.</p>`,'summary'):''}
  </div>`;
}
