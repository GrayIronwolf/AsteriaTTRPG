import {beliefs,relationships,catalogue,starting,recorded,racialIds,worshipIssue} from '../src/state/forgeLanguages.mjs';
export {racialIds};
export {legacyBeliefs} from '../src/state/forgeLanguages.mjs';

function oldAffiliation(saved){
  const value=saved?.religion || saved?.character?.religion || saved?.religiousAffiliation || saved?.backstory?.religion;
  return typeof value==='string'?value:[value?.relationship,value?.deityName || value?.deity,value?.pantheon].filter(x=>typeof x==='string').join(' · ');
}
export function view(d,{race,races,saved,groups,classes,patrons}){
  const index=catalogue(races);
  const name=id=>index.get(id)?.title || id;
  const start=saved?.startingLanguages || saved?.character?.startingLanguages;
  const racial=saved ? start?.racial || [] : racialIds(race);
  const additional=(saved?start?.additional:d.additionalLanguage) ?? '';
  let issue='',grants;
  if(!saved){
    try{grants=starting(race,additional,index);}
    catch(error){issue=error.message;}
  }
  const known=saved?recorded(saved):new Map((grants?.languages || racial).map(id=>[id,name(id)]));
  const other=[...known].filter(([key])=>!racial.includes(key) && key!==additional).map(([key,label])=>index.get(key)?.title || label);
  const current=d.origin.worship;
  const group=groups.find(g=>g.name===(current?.pantheon || d.worshipPantheon));
  const deity=group?.deities.find(e=>e.id===current?.deityId);
  const all=groups.flatMap(g=>g.deities);
  const formal=patrons.map(p=>({...p,entry:all.find(e=>e.slug===p.patronSlug)}));
  const problem=worship=>worshipIssue(worship,groups,classes.map(c=>c.entry).filter(Boolean),formal.map(p=>p.entry));
  const previous=saved?.backstory?.worship || saved?.character?.backstory?.worship || saved?.character?.origin?.data?.worship;
  // Previously recorded worship can outlive a catalogue entry or a restriction.
  const historical=!!previous && JSON.stringify(previous)===JSON.stringify(current);
  if(!historical)issue ||= problem(current);
  const affiliation=current ? [relationships[current.relationship],deity?.title || current.deityName,current.pantheon].filter(Boolean).join(' · ') : oldAffiliation(saved);
  const rows=[
    ['Languages ('+known.size+')',[
      racial.length?racial.map(name).join(' - ')+' (racial)':!saved?'No racial grant recorded':'',
      additional?name(additional)+' (additional)':'',other.join(', ')
    ].filter(Boolean).join(' · ') || 'None recorded'],
    ['Ordinary worship',affiliation || 'None']
  ];
  return {index,grants,issue,rows,known,racial,additional,group,deity,formal,problem,current,affiliation,other};
}

export function detail(row){
  const pairs=[['Native name',row.nativeName],['Associated races',row.races.join(', ')],
    ['Cultures',row.cultures],['Distribution',row.geography],['Writing system',row.writingSystem],
    ['History',row.history],['Learning requirements',row.requirements]];
  return {id:'language:'+row.id,title:row.title,domain:'language',category:'Languages',
    body:[row.description,...pairs.filter(([,v])=>v).map(([label,v])=>'**'+label+'** — '+v),
      'After creation, additional languages are learned through gameplay and training.'].filter(Boolean).join('\n\n')};
}

export function input(d,ctx,{dataset,value}){
  const {forgeBelief,forgeLanguageSearch,forgeLanguageCategory,forgeWorshipDeity}=dataset;
  if(Object.hasOwn(beliefs,forgeBelief)){
    d.origin[forgeBelief]=value;
    d.storyDirty=true;
    return 'text';
  }
  if(forgeLanguageSearch!==undefined)d.languageSearch=value;
  else if(forgeLanguageCategory!==undefined)d.languageCategory=value;
  else if(forgeWorshipDeity!==undefined){
    const {group,current,problem}=view(d,ctx);
    const deity=group?.deities.find(e=>e.id===value);
    if(value && !deity)return '';
    const relationship=current?.relationship==='devotee'?'devotee':'worshipper';
    const worship=deity?{relationship,pantheon:group.name,deityId:deity.id,deityName:deity.title}:none();
    if(problem(worship))return '';
    d.origin.worship=worship;
    d.storyDirty=true;
  }else return '';
  return 'render';
}

const none=()=>({relationship:'none',pantheon:'',deityId:'',deityName:''});
export function action(d,ctx,data){
  const {forgeLanguage,forgeWorshipGroup,forgeRelationship}=data;
  if(forgeLanguage!==undefined){
    const {race,saved}=ctx;
    const {index,additional}=view(d,ctx);
    if(saved)return false;
    const next=additional===forgeLanguage?'':forgeLanguage;
    try{starting(race,next,index);}
    catch{return false;}
    d.additionalLanguage=next;
  }else if(data.forgeAllPantheons!==undefined){
    d.showAllPantheons=!d.showAllPantheons;
  }else if(forgeWorshipGroup!==undefined){
    const group=ctx.groups.find(g=>g.name===forgeWorshipGroup);
    if(!group)return false;
    if(d.origin.worship?.deityId && d.origin.worship.pantheon!==group.name){
      d.origin.worship=none();
      d.storyDirty=true;
    }
    d.worshipPantheon=group.name;
  }else if(forgeRelationship==='none'){
    d.worshipPantheon='';
    d.origin.worship=none();
    d.storyDirty=true;
  }else if(['worshipper','devotee'].includes(forgeRelationship)){
    const {current,deity,problem}=view(d,ctx);
    const next={...current,relationship:forgeRelationship};
    if(!deity || problem(next))return false;
    d.origin.worship=next;
    d.storyDirty=true;
  }else return false;
  return true;
}

// Decorative line art for languages without a published crest. These are UI
// symbols, never samples of a language's alphabet.
const paths={
  common:'M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20M5 8l4 1m-4 2 4 1m-4 2 4 1m6-6 4-1m-4 4 4-1m-4 4 4-1',
  aquatic:'M2 17C9 17 5 3 15 4C22 4 23 12 18 13Q20 7 15 9C10 13 17 19 22 16Q16 23 2 17ZM9 18Q13 18 12 14',
  sprite:'M12 12C2 0 0 5 4 12L10 14C1 17 7 25 12 14C17 25 23 17 14 14L20 12C24 5 22 0 12 12ZM12 10L10 5M12 10L14 5',
  'fae-tongue':'M3 22L17 8M7 18Q0 8 21 3Q20 24 7 18ZM11 14V9M11 14L16 14',
  ursan:'M6 16Q12 5 18 16T12 20Q2 23 6 16ZM3 9a1.7 2.6 0 1 0 .1 0M9 3a1.8 3 0 1 0 .1 0M15 3a1.8 3 0 1 0 .1 0M21 9a1.7 2.6 0 1 0 .1 0',
  dragmirian:'M3 21V8L6 3L9 8V12H15V8L18 3L21 8V21H3ZM9 21V17Q12 11 15 17V21M3 8H9M15 8H21M12 3V9M10 6H14',
  temple:'M2 9L12 3L22 9H2ZM4 11V18M9 11V18M15 11V18M20 11V18M3 19H21M1 22H23',
  none:'M12 2a10 10 0 1 0 .1 0M5 5L19 19',
  worshipper:'M2 19L6 15L8 8L11 3L12 13L8 18L4 22M22 19L18 15L16 8L13 3L12 13L16 18L20 22M6 15L10 11M18 15L14 11',
  devotee:'M12 20Q1 18 5 5M12 20Q23 18 19 5M4 12L1 9M6 16L2 15M9 19L5 20M5 12L8 9M7 16L9 13M20 12L23 9M18 16L22 15M15 19L19 20M19 12L16 9M17 16L15 13M12 3L13 6L16 7L13 8L12 11L11 8L8 7L11 6Z',
  star:'M12 1L14 9L21 4L16 11L23 12L16 14L20 21L14 16L12 23L10 16L4 21L8 14L1 12L8 11L3 4L10 9Z',
  lock:'M5 10H19V21H5ZM8 10V7a4 4 0 0 1 8 0V10M12 14V17',
  ideals:'M12 3V21M6 21H18M2 7H22M5 7L1 15Q5 19 9 15ZM19 7L15 15Q19 19 23 15Z',
  moralCode:'M12 2L21 6Q21 18 12 22Q3 18 3 6ZM9 12L11 14L16 9',
  oaths:'M2 22L9 15M4 12L12 20M7 14L19 2L22 2L22 5L10 17Z',
  traditions:'M12 2L22 19H2ZM12 8a7 7 0 1 0 .1 0',
  superstitions:'M1 12Q12-1 23 12Q12 25 1 12ZM12 8a4 4 0 1 0 .1 0M12 1V4M4 3L6 6M20 3L18 6'
};
function icon(key){
  return `<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key] || paths.star}"/></svg>`;
}
function languagePanel(d,ctx,v){
  const {race,saved,esc}=ctx;
  const {index,racial,additional,known}=v;
  const info=row=>row?`<button type="button" class="lb-info" aria-label="About ${esc(row.title)}" data-forge-codex="language:${esc(row.id)}">i</button>`:'';
  const fixed=(id,source)=>`<div class="lb-locked">${icon(id)}<span><b>${esc(index.get(id)?.title || known.get(id) || id)}</b><small>${esc(source)}</small></span>${info(index.get(id))}${icon('lock')}</div>`;
  const query=String(d.languageSearch || '').trim().toLowerCase();
  const options=[...index.values()].filter(row=>!racial.includes(row.id) &&
    (d.languageCategory!=='racial' || row.races.length) && (d.languageCategory!=='pack' || !row.races.length) &&
    [row.title,row.nativeName,...row.races].some(value=>value?.toLowerCase().includes(query)))
    .sort((a,b)=>a.title.localeCompare(b.title));
  const selected=additional && index.get(additional);
  return `<section class="lb-frame lb-languages">
    <h3>${icon('common')} Languages</h3>
    <h4>Racial Languages</h4>
    ${racial.length?racial.map(id=>fixed(id,'Automatic · '+(race?.title || saved?.race))).join(''):
      `<p class="lb-alert">${saved?'No separate racial grant recorded. Existing languages are preserved.':'No racial languages are recorded for '+esc(race?.title || 'this race')+'. None granted.'}</p>`}
    ${saved?`<h4>Other known languages</h4>
      ${[...known.keys()].filter(key=>!racial.includes(key)).map(key=>fixed(key,key===additional?'Additional at creation':'Recorded on character')).join('') || '<p>None recorded.</p>'}
      <p>Learn additional languages through gameplay and training.</p>`:
    `<h4>Additional Language <output aria-live="polite">${selected?'1/1':'0/1'}</output></h4>
    <p>Choose one or leave the slot empty. Learn more through training.</p>
    <div class="lb-filter">
      <input type="search" data-forge-language-search aria-label="Search languages or races" placeholder="Search languages" value="${esc(d.languageSearch || '')}">
      <select aria-label="Language category" data-forge-language-category>
        ${[['','All languages'],['racial','By race'],['pack','Language packs']].map(([id,title])=>`<option value="${id}" ${d.languageCategory===id?'selected':''}>${title}</option>`).join('')}
      </select>
    </div>
    <div class="lb-options">${options.map(row=>`<div><button type="button" class="lb-card" aria-pressed="${row.id===additional}" data-forge-language="${esc(row.id)}">
      ${icon(row.id)}<span>${esc(row.title)}</span></button>${info(row)}</div>`).join('') || '<p>No matching languages.</p>'}</div>
    ${selected?`<p role="status">${esc(selected.title)} · ${esc(selected.description || selected.races.join(', '))}</p>`:''}
    <button type="button" class="lb-clear" aria-pressed="${!additional}" data-forge-language="">No Additional Language</button>`}
  </section>`;
}

function worshipPanel(d,ctx,v){
  const {esc,groups,illustration,emblem,domains,info,title}=ctx;
  const {group,deity,formal,problem,current,affiliation}=v;
  const valid=(g,e)=>!problem({relationship:'worshipper',pantheon:g.name,deityId:e.id});
  const portrait=(entry,extra='')=>{
    const details=[...new Set([title(entry),domains(entry)].filter(Boolean))];
    return `<div class="lb-deity"><span class="lb-portrait">${illustration(entry,'deity')}${emblem(entry,'deity')}</span>
      <div>${extra}<b>${esc(entry.title)}</b> ${details.map(line=>`<small>${esc(line)}</small>`).join('')}</div>
      ${info(entry,'View '+entry.title)}</div>`;
  };
  const relationship=current?.relationship || 'none';
  const featured=groups.slice(0,3);
  if(group && !featured.includes(group))featured[2]=group;
  const visible=d.showAllPantheons?groups:featured;
  return `<section class="lb-frame lb-worship">
    <h3>${icon('temple')} Religion &amp; Worship</h3>
    <div class="lb-heading">Choose a pantheon
      ${groups.length>3?`<button type="button" data-forge-all-pantheons aria-controls="lb-pantheons" aria-expanded="${!!d.showAllPantheons}">${d.showAllPantheons?'Show fewer':'View all '+groups.length} <span aria-hidden="true">${d.showAllPantheons?'⌃':'⌄'}</span></button>`:''}
    </div>
    <div class="lb-gods" id="lb-pantheons" role="group" aria-label="Pantheons">
      ${visible.map(g=>{
        const record=g.page || {title:g.name};
        const enabled=g.deities.some(e=>valid(g,e));
        return `<button type="button" class="lb-card" title="${esc(g.page?.summary || g.name)}" data-forge-worship-group="${esc(g.name)}" aria-pressed="${group===g}" ${enabled?'':'disabled'}>
          ${illustration(record,'pantheon')}${emblem(record,'pantheon')}<span>${esc(g.name)}${enabled?'':' · Restricted'}</span></button>`;
      }).join('') || '<p>No public pantheons available.</p>'}
    </div>
    ${group?.page?info(group.page,'About '+group.name):''}
    <label>Deity (optional worship)
      <select data-forge-worship-deity ${group?'':'disabled'}>
        <option value="">${group?'Choose a deity':'Choose a pantheon first'}</option>
        ${(group?.deities || []).map(entry=>`<option value="${esc(entry.id)}" ${deity===entry?'selected':''} ${valid(group,entry)?'':'disabled'}>
          ${esc([entry.title,title(entry)].filter(Boolean).join(' — '))}${valid(group,entry)?'':' · Restricted'}</option>`).join('')}
      </select>
    </label>
    ${deity?portrait(deity):affiliation && affiliation!=='None'?`<p>Recorded affiliation · ${esc(affiliation)}</p>`:''}
    <h4>Religious Relationship</h4>
    <div class="lb-relationships" role="group" aria-label="Religious relationship">
      ${Object.entries(relationships).map(([key,label])=>`<button class="lb-card" type="button" data-forge-relationship="${key}" aria-pressed="${relationship===key && (key!=='none' || !affiliation || affiliation==='None')}" ${key!=='none' && !deity?'disabled':''}>
        ${icon(key)}<span>${label}</span></button>`).join('')}
      <div class="lb-class" title="Assigned during Stage 2">${icon('star')}Divine Patron<br>(Class)</div>
    </div>
    <button type="button" class="lb-clear" data-forge-relationship="none" aria-pressed="${!affiliation || affiliation==='None'}">No Religious Affiliation</button>
    <p>${relationship==='devotee'?'Devotees actively serve through religious practice. ':relationship==='worshipper'?'Worshippers follow their chosen deity. ':''}Ordinary worship grants no powers. Class patrons are assigned in Stage 2.</p>
    ${formal.length?`<h4>Divine Patronage · Read only</h4>${formal.map(p=>p.entry?
      portrait(p.entry,`<small>${esc(p.className)} · Confirmed · ${esc(groups.find(g=>g.deities.includes(p.entry))?.name)}</small>`):
      `<p>${esc(p.className)} · ${esc(p.patronName)} · Recorded</p>`).join('')}`:''}
  </section>`;
}
export function render(d,ctx){
  const v=view(d,ctx);
  const {esc}=ctx;
  return `<div class="forge-language-stage">
    ${languagePanel(d,ctx,v)}${worshipPanel(d,ctx,v)}
    <section class="lb-frame lb-story">
      <h3>${icon('oaths')} Personal Beliefs &amp; Philosophy <small>Optional</small></h3>
      <div>${Object.entries(beliefs).map(([key,label])=>`<label>${icon(key)}<span>${label}</span>
        <textarea rows="2" data-forge-belief="${key}">${esc(d.origin[key] || '')}</textarea></label>`).join('')}</div>
    </section>
    ${v.issue?`<p class="lb-alert" role="alert">${esc(v.issue)}</p>`:''}
  </div>`;
}
export function review(d,ctx,inline=false){
  const {esc}=ctx;
  const {rows}=view(d,ctx);
  const entries=[...rows,...Object.entries(beliefs).filter(([key])=>d.origin[key]).map(([k,label])=>[label,d.origin[k]])];
  return `${inline?'<div class="origin-review ">':'<details class="identity-box origin-review lb-review"><summary>Languages &amp; Beliefs</summary>'}
    <dl>${entries.map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>${inline?'</div>':'</details>'}`;
}
