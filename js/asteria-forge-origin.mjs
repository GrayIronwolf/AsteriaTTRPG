import * as reviewStage from './asteria-forge-review.mjs';
import * as equipment from './asteria-forge-equipment.mjs';
import * as languages from './asteria-forge-languages.mjs';
import * as model from '../src/state/forgeOrigin.mjs';
import {worldCatalogue,choices,setBirthplace,TIERS,LABELS} from '../src/state/forgeBirthplace.mjs';
const symbols=[
  'M3 10h18c-1 5-4 8-9 8s-8-3-9-8ZM8 21h8M9 4l2 3m4-4-1 3',
  'M12 22V6m0 4C7 9 6 7 6 4c4 1 6 3 6 6Zm0 6C7 15 5 13 5 10c4 1 7 3 7 6Zm0-3c5-1 7-3 7-7-4 1-7 4-7 7Zm0 6c4-1 7-3 7-6-4 1-7 3-7 6Z',
  'M2 12 12 3l10 9m-17-2v11h14V10M10 21v-7h4v7',
  'M6 6l4-4 11 11-4 4-3-3L5 23l-3-3 9-9Z',
  'M9 7 6 3l6 1 6-1-3 4c12 11 5 14-3 14S-3 18 9 7Zm-1 1h8M12 12a2 2 0 1 0 .1 0',
  'M3 6l5 5 4-8 4 8 5-5-2 11H5Zm3 14h12'
];
const established=d=>d.editCharacterId && !d.pendingCreation;
const coin=group=>`<img width="24" height="24" alt="" src="assets/currency/${model.coinArt[group.key]}.png">`;
function summary(d,entries,saved){
  const record=established(d)?saved?.startingWealth:model.offerFor(d.socialClass);
  return {wealth:model.displayWealth(record),
    title:established(d)?saved?.originTitle||saved?.character?.origin?.title||d.originSlug:model.selectedBackground(d,entries)?.title};
}
function wealthBox(d,wealth,esc){
  if(!wealth)return `<p>${established(d)?'Existing balance retained. No new starting grant.':'Choose a social class to preview your starting funds.'}</p>`;
  const {group,value,status,locked}=wealth;
  const message=locked?(status===model.STATUS.declined?'The GM declined this request. You can continue playing.':
    status===model.STATUS['pending-gm']?'Awaiting the campaign GM’s decision.':'Forge now and request approval in the Character tab once linked to a campaign.'):
    established(d)?'Already issued. See your inventory for the current balance.':'These coins are issued once when you forge your character.';
  return `<div class="origin-funds">${coin(group)}<strong>${esc(value)}</strong></div>
    <div class="origin-status">${esc(status)}</div>
    <div>${established(d)?'Issued':'Available at forging'} <b>${locked?'None':esc(value)}</b></div>
    <div>Locked <b>${locked?esc(value):'None'}</b></div><small>${message}</small>`;
}
function field(d,key,title,esc,single=false){
  const value=esc(d.origin[key]||'');
  return `<label>${title}${single?`<input data-phase3-origin-field="${key}" value="${value}" required maxlength="100">`:
    `<textarea rows="3" data-phase3-origin-field="${key}" maxlength="12000">${value}</textarea>`}</label>`;
}
function birthplace(data,nodes,esc){
  const path=data.birthplacePath||{mode:data.birthplace?'custom':''};
  const select=(id,label,values,disabled=false)=>`<label>${label}
    <select data-birth="${id}" ${disabled?'disabled':''}>${values.map(([key,name])=>
      `<option value="${esc(key)}" ${path[id]===key?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`;
  const modes=select('mode','Origin',[['','Unspecified Origin'],['catalogue','Worlds & Lore'],['custom','Custom Birthplace'],['unknown','Unknown Birthplace']]);
  if(path.mode==='custom')return `${modes}<label>Place name<input data-birth="custom" value="${esc(data.birthplace||'')}" maxlength="240"></label>`;
  if(path.mode!=='catalogue')return modes;
  return modes+TIERS.map((key,i)=>{
    const available=choices(nodes,path,i);
    const saved=path[key] && !available.some(node=>node.id===path[key]);
    const options=[['',available.length?'Unspecified':'No entries here'],...available.map(node=>[node.id,node.title])];
    if(saved)options.push([path[key],'Saved location unavailable']);
    const lore=available.find(node=>node.id===path[key])?.description;
    return select(key,LABELS[i],options,!available.length&&!saved)+(lore?`<small>${esc(lore)}</small>`:'');
  }).join('')+`<small>${esc(data.birthplace||'You can leave any undocumented locations blank.')}</small>`;
}
function family(d,esc){
  const tree=d.family_tree;
  return `<label>Family status<input data-phase3-family="status" value="${esc(tree.status||'')}" placeholder="Unknown or unspecified" maxlength="300"></label>
    <div class="origin-pairs">${Object.entries(model.FAMILY).map(([key,label])=>{
      const rows=model.familyMembers(tree[key]);
      return `<section class="origin-family"><h4>${label}</h4>
        ${rows.map((person,i)=>`<fieldset><legend>${label} ${i+1}</legend>
        ${['name','relationship','description'].map((prop,index)=>`<label>${['Name','Relationship','Description'][index]}
          <input data-kin="${key}" data-index="${i}" data-prop="${prop}" value="${esc(person[prop]||'')}" maxlength="600"></label>`).join('')}
          <button type="button" class="forge-secondary" data-kin-remove="${key}" data-index="${i}" aria-label="Remove ${label} ${i+1}">Remove</button></fieldset>`).join('')}
        <button type="button" class="forge-secondary" data-kin-add="${key}">+ Add ${label.toLowerCase()}</button></section>`;
    }).join('')}</div>`;
}
function render(d,{entries,nodes,esc,saved}){
  const {title,wealth}=summary(d,entries,saved);
  const bg=model.selectedBackground(d,entries);
  const edit=established(d);
  const cards=model.SOCIAL_CLASSES.map(group=>{
    const {id,name,art,approval,description}=group;
    const selected=d.socialClass===id;
    return `<button type="button" class="origin-card" data-forge-social="${id}" aria-pressed="${selected}">
      <span class="origin-landscape" style="--art-x:${art%3*50}%;--art-y:${Math.floor(art/3)*100}%">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${symbols[art]}"/></svg>
        ${selected?'<i aria-hidden="true">✓</i>':''}</span>
      <strong>${name}</strong><span class="origin-description">${description}</span>
      <span class="origin-funds">${coin(group)}${model.wealthLabel(group)}</span>
      <span class="origin-approval ${approval?'requires-gm':''}">${approval?'GM approval required':'No approval needed'}</span></button>`;
  }).join('');
  return `<div class="forge-origin">
    <section class="identity-box origin-wide"><h3>Social Class</h3>
      ${edit?`<strong>${esc(wealth?.group.name||'No recorded social class')}</strong><small>Your original starting funds are preserved.</small>`:
        `<small>Choose your starting wealth. Your story gives no extra skills, equipment or abilities.</small>
        <div class="origin-cards">${cards}</div>`}</section>
    <section class="identity-box origin-background"><h3>Background</h3>
      ${edit?`<strong>${esc(title||'Unspecified')}</strong>`:!d.socialClass?'<p>Choose your social class first.</p>':
        `<div class="origin-choices">${model.backgrounds(d.socialClass,entries).map(row=>
          `<button type="button" data-phase3-origin="${esc(row.slug)}" aria-pressed="${row.slug===d.originSlug}">${esc(row.title)}</button>`).join('')}</div>`}
      ${d.originSlug==='custom'?`${edit?'':field(d,'customName','Background name',esc,true)}
        ${field(d,'customDescription','Background description',esc)}${field(d,'customNotes','Additional narrative',esc)}`:
        `<small>${esc(bg?.description||d.origin.backgroundDescription||'')}</small>`}
    </section>
    <div class="origin-column">
      <section class="identity-box"><h3>Birthplace</h3>${birthplace(d.origin,nodes,esc)}</section>
      <section class="identity-box"><h3>Starting Wealth</h3>${wealthBox(d,wealth,esc)}</section>
    </div>
    <section class="identity-box origin-wide"><h3>Family Information</h3>
      <small>Optional. Add as many relatives as you like or leave them unknown.</small>${family(d,esc)}</section>
    <section class="identity-box origin-wide"><h3>Personal History</h3>
      <small>Optional. You can expand your backstory during review.</small>
      <div class="origin-pairs">${Object.entries(model.HISTORY).map(([key,label])=>field(d,key,label,esc)).join('')}</div>
    </section></div>`;
}
function review(d,{entries,esc,saved,inline=false}){
  const {wealth,title}=summary(d,entries,saved);
  const fields=[
    ['Social class',wealth?.group.name],['Background',title],['Birthplace',d.origin.birthplace],
    ['Description',d.originSlug==='custom'?d.origin.customDescription:d.origin.backgroundDescription],['Additional narrative',d.originSlug==='custom'?d.origin.customNotes:''],
    ['Family status',d.family_tree.status],...Object.entries(model.FAMILY).map(([k,v])=>[v,model.familySummary(d.family_tree[k])]),
    ...Object.entries(model.HISTORY).filter(([key])=>key!=='backstory').map(([k,v])=>[v,d.origin[k]])
  ];
  return `${inline?'<div class="origin-review ">':'<details class="identity-box origin-review"><summary>Origin &amp; Background</summary>'}
    ${wealthBox(d,wealth,esc)}<dl>${fields.filter(([,v])=>v).map(([k,v])=>`<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    ${inline?'</div>':'</details>'}`;
}
function action(d,target,entries){
  const {forgeSocial,phase3Origin,kinAdd,kinRemove,index}=target.dataset;
  if(forgeSocial && model.chooseSocialClass(d,forgeSocial,entries)){
    d.originCreationId ||= globalThis.crypto?.randomUUID?.();
    return `[data-forge-social="${forgeSocial}"]`;
  }
  if(phase3Origin && model.chooseBackground(d,phase3Origin,entries))return '[data-phase3-origin][aria-pressed="true"]';
  const key=kinAdd||kinRemove;
  if(!Object.hasOwn(model.FAMILY,key))return '';
  const rows=model.familyMembers(d.family_tree[key]);
  if(kinAdd)rows.push({name:''});
  else rows.splice(Number(index),1);
  d.family_tree[key]=rows;
  d.storyDirty=true;
  return kinAdd?`[data-kin="${key}"][data-index="${rows.length-1}"]`:`[data-kin-add="${key}"]`;
}
function input(d,target,nodes){
  const {birth,kin,index,prop,phase3OriginField,phase3Family}=target.dataset;
  if(birth){
    if(!setBirthplace(d.origin,nodes,birth,target.value))return '';
  }else if(Object.hasOwn(model.FAMILY,kin) && ['name','relationship','description'].includes(prop)){
    const rows=model.familyMembers(d.family_tree[kin]);
    if(!rows[index])return '';
    rows[index][prop]=target.value;
    d.family_tree[kin]=rows;
  }else if(phase3Family==='status')d.family_tree.status=target.value;
  else if(Object.hasOwn(model.HISTORY,phase3OriginField)||['customDescription','customNotes','customName'].includes(phase3OriginField))d.origin[phase3OriginField]=target.value;
  else return '';
  d.storyDirty=true;
  return birth && birth!=='custom'?`[data-birth="${birth}"]`:'';
}

export const forgeOrigin={...model,languages,equipment,reviewStage,worldCatalogue,summary,render,review,action,input,
  storyFrom:sheet=>({...languages.legacyBeliefs(sheet),...model.storyFrom(sheet)})
};
if(typeof window!=='undefined')window.AsteriaForgeOrigin=forgeOrigin;
