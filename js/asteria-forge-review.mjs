import {skillEmblemArtwork} from '../src/art/skillEmblems.mjs';
import {HISTORY,FAMILY,familySummary} from '../src/state/forgeOrigin.mjs';
import {beliefs} from '../src/state/forgeLanguages.mjs';
import {money} from './asteria-forge-equipment.mjs';

// One icon per creation stage, in navigation order.
const insignia=[
  'M12 6a5 5 0 1 0 .01 0M3 27v-4a9 7 0 0 1 18 0v4M22 6a4 4 0 1 1 0 8m2 3q6 1 5 9',
  'M3 3l6 2 17 18-3 3L5 9zM19 26l7-7m-1 6 4 4M4 28l9-9M19 12l5-7 5-2-2 6-6 5M5 19l8 8',
  'M16 3a6 6 0 1 0 .01 0M5 28v-4c0-10 22-10 22 0v4z',
  'M3 8l9-4 8 4 9-4v20l-9 4-8-4-9 4zM12 4v20m8-16v20',
  'M16 2l13 8v13l-13 7-13-7V10zM16 2v13L3 23m13-8 13 8M3 10l13 20 13-20z',
  'M16 1l3 11 11 4-11 3-3 12-3-12-11-3 11-4zM6 4v5M4 6h5M24 23v6m-3-3h6',
  'M16 28V9Q11 4 2 6v18q9-2 14 4 6-6 14-4V6q-8-2-14 3M6 12l6 1m-6 4 6 1m8-5 6-1m-6 6 6-1',
  'M16 2 3 23h26zM16 30 3 9h26zM16 12a4 4 0 1 0 .01 0',
  'M16 2a14 14 0 1 0 .01 0M2 16h28M16 2q-13 14 0 28 13-14 0-28M6 7q10 6 20 0M6 25q10-6 20 0',
  'M5 29V13Q5 6 12 6h8q7 0 7 7v16zM12 6V3h8v3M5 12l11 6 11-6M10 28v-7h12v7M15 16h2v4h-2z'
];
const svg=(path)=>`<svg aria-hidden="true" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.6"><path d="${path}"/></svg>`;
const icon=i=>svg(insignia[i]);
const anvil=svg('M2 8h12V5h16v7h-6q-6 5-1 11h4v4H7v-4h4q5-7-2-9Q4 13 2 8zM10 14h12');
export const wordCount=value=>value.trim().match(/\S+/gu)?.length || 0;
const permanent=[
  'Begin at Level 0. Both classes advance with your level.',
  'Up to two classes. Your class choices become permanent.',
  'Tier 1 talents unlock at Level 1. No starting spells or professions.',
  'Six chosen skills plus racial skills, all at Novice (−2).',
  'Skill affinity sets the rank cap. Rerolls require GM approval.',
  'Racial languages are automatic. One extra language is optional.',
  'Starting equipment and wealth are issued once. Unspent coins stay yours.',
  'Wealthy and Upper Class funds stay locked until GM approval.'
];

function references(d,esc){
  const labels={...HISTORY,...beliefs};
  delete labels.backstory;
  const rows=[['Family status',d.family_tree.status],
    ...Object.entries(FAMILY).map(([key,title])=>[title,familySummary(d.family_tree[key])]),
    ...Object.entries(labels).map(([key,title])=>[title,d.origin[key]])].filter(([,text])=>text);
  return rows.length?`<details class="rf-refs"><summary>Family, history &amp; beliefs (${rows.length})</summary>
    <dl>${rows.map(([label,value])=>`<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl></details>`:'';
}

function status(row){
  if(!row.issue)return 'Complete';
  return row.visited?'Requires Correction':'Incomplete';
}

export function render(d,ctx){
  const {esc,stages,sheet,portrait,race,level,crests,patrons,wealth,stats,resources,skills,affinities,
    language,magic,gear,summary,origin,rows}=ctx;
  const {name,nickname}=d.details;
  const locked=wealth?.locked;
  const story=d.origin.backstory || '';
  const ready=stages.every(row=>!row.issue);
  const join=values=>values.filter(Boolean).join(' · ');
  const lines=items=>`<dl>${items.filter(([,value])=>value!==undefined && value!=='').map(([label,value])=>
    `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`;
  const icons=skills.map(row=>`<span><svg aria-hidden="true" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${skillEmblemArtwork(row)}</svg>${esc(row.name)}</span>`).join('');
  const skillCount=affinities.skills.length, magicCount=affinities.magic.length;
  const rollText=list=>list.filter(([,value])=>value!=='Outstanding').length+'/'+list.length;
  const contents=[
    [join([race,d.forgeRaceFamily]),lines(rows.race)],
    [join([summary.classes,...patrons]),crests+summary.classesHtml],
    [join([name,nickname,d.details.gender,d.details.age && 'Age '+d.details.age]),portrait+lines(rows.identity)],
    [join([wealth?.group.name,origin.title,d.origin.birthplace]),summary.originHtml],
    [stats.map(x=>x[0]).join(' · '),lines(stats)+resources],
    [join([magic.selected,magic.racial && 'Racial '+magic.racial]),lines(rows.magic)],
    [join([summary.skillNames,!sheet && 'Novice −2']),`<div class="rf-skills">${icons}</div>`+lines(rows.skills)],
    [join([skillCount && 'Skills '+rollText(affinities.skills),magicCount && 'Magic '+rollText(affinities.magic)]),
      `<h4>Skill Affinity · Maximum ranks</h4>${lines(affinities.skills)}<h4>Magical Affinity</h4>${lines(affinities.magic) || 'No magical elements'}`],
    [join(language.rows.map(([,value])=>value)),summary.languageHtml+lines([['Divine Patronage',patrons.join(', ')]])],
    [gear?join([gear.count+' items',gear.balance<0?'Over budget':money(gear.balance)+' remaining',gear.locked && money(gear.locked)+' locked']):sheet?'Current inventory retained':'Check starting gear',
      summary.equipmentHtml+lines(rows.gear)]
  ];
  const edit=(row,label)=>`<button type="button" data-forge-review-edit="${row.index}" aria-label="${label} ${esc(row.label)}">${label}</button>`;
  return `<div class="rf-stage">
    <section class="rf-hero rf-frame" aria-label="Character profile">
      <div class="rf-face">${portrait || esc(name?.[0] || '✦')}</div>
      <div><h2>${esc(name || 'Unnamed Character')}</h2>${nickname?`<em>${esc(nickname)}</em>`:''}
        <div class="rf-line"><div class="forge-character-level" aria-label="Level ${level}"><span>${level}</span></div>
        ${crests}</div>${patrons.length?`<small>${esc(patrons.join(' · '))}</small>`:''}</div>
      <span class="rf-pennant" aria-hidden="true">${anvil}</span>
    </section>
    <section class="rf-frame"><h3>Creation Summary</h3><div class="rf-cards">
      ${stages.map((row,i)=>`<article class="rf-card${row.issue?' rf-error':''}">
        <details><summary>${icon(i)}<span><b>${i+1}. ${esc(row.label)}</b>
          <span>${esc(contents[i][0] || 'Review selection')}</span></span></summary>
          <div class="rf-body">${contents[i][1]}</div></details>
        <div class="rf-corner"><span role="img" aria-label="${status(row)}" title="${status(row)}">${row.issue?'!':'✓'}</span>${edit(row,'Edit')}</div>
      </article>`).join('')}</div></section>
    <div class="rf-pair">
      <section class="rf-frame"><h3><label for="forgeBiography">Character Backstory</label></h3>
        <textarea id="forgeBiography" data-forge-biography maxlength="12000" rows="5" placeholder="Write your character’s story…" aria-describedby="forgeWords">${esc(story)}</textarea>
        <div class="rf-count"><span>Optional Information</span><output id="forgeWords">${wordCount(story)} words</output></div>
        ${references(d,esc)}
      </section>
      <section class="rf-frame rf-checks"><h3>Creation Validation</h3>
        <ul>${stages.map(row=>`<li class="${row.issue?'rf-error':''}"><b>${row.issue?'!':'✓'}</b> ${esc(row.label)}
          ${row.issue?`<div>${status(row)} · ${esc(row.issue)} ${edit(row,'Fix')}</div>`:''}</li>`).join('')}</ul>
        ${locked?`<p class="rf-warn">Pending GM Approval · ${esc(wealth.value)} locked. You may continue.</p>`:''}
        <strong class="${ready?'':'rf-error'}">${ready?'✓ All required checks complete':'Resolve the marked stages before saving.'}</strong>
      </section>
    </div>
    <section class="rf-frame rf-final"><div><h3>Final Confirmation</h3>
      ${sheet?'<p>Save identity and story changes. Your classes, progression, current resources, purchases and grants stay intact.</p>':
        `<ul>${permanent.map(rule=>`<li>${esc(rule)}</li>`).join('')}</ul>`}</div>
      <button type="button" class="rf-forge" data-phase3-save-character ${!ready || ctx.busy?'disabled':''}>${anvil}${sheet?'Save Character':'Forge Character'}</button>
    </section>
    <p role="alert" data-forge-save-error></p>
  </div>`;
}

// The native modal keeps keyboard focus inside the active decision. Escape
// cancels confirmation, or leaves the player in the gallery after a save.
export function dialog({success,name,portrait,race,classes,locked,campaign,esc},action){
  const modal=document.createElement('dialog');
  modal.className='rf-dialog';
  modal.setAttribute('aria-labelledby','forgeDecision');
  modal.innerHTML=`<div class="rf-frame">${portrait}
    <h2 id="forgeDecision">${success?'Character forged':'Confirm creation'}</h2>
    <strong>${esc(name)} · Level 0</strong><p>${esc(race)} · ${esc(classes)}</p>
    ${locked?'<p class="rf-warn">Starting wealth is locked until GM approval.</p>':''}
    ${success?`<p>Your character is saved in My Characters. ${esc(campaign || '')}</p>
      <button data-decision="dashboard" autofocus>Open Character Dashboard</button>
      <button data-decision="gallery">Return to My Characters</button>
      <button data-decision="join">Join a Campaign</button>`:
      `<p>Your selected classes become permanent. Starting equipment and wealth are issued once.</p>
      <button autofocus data-decision="cancel">Keep reviewing</button>
      <button data-decision="confirm" class="rf-forge">${anvil} Confirm &amp; Forge</button>`}
    </div>`;
  modal.addEventListener('click',event=>{
    const key=event.target.closest('[data-decision]')?.dataset.decision;
    if(!key || !modal.open)return;
    modal.close();
    action(key);
  });
  modal.addEventListener('close',()=>modal.remove(),{once:true});
  document.body.append(modal);
  modal.showModal();
}
