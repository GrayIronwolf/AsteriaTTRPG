import * as model from '../src/state/forgeCharacteristics.mjs';

const signed=value=>value>0?'+'+value:String(value);
export function resourceBars(values,derived=false){
  return `<div class="forge-live-resources">${model.resources.map(([id,key,name,icon])=>{
    const [current,max]=(values[id] || []).map(Number);
    const width=max>0 ? Math.max(0,Math.min(100,current*100/max)) : 0;
    const label=id.toUpperCase();
    return `<div class="forge-resource-${id}" title="${name} · ${key}">
      <b><i aria-hidden="true">${icon}</i> ${label}</b>
      <span class="forge-resource-track"><i style="width:${width}%"></i></span>
      <span>${current==null?'—':current+' / '+max}${derived?' ('+key.slice(0,3).toUpperCase()+')':''}</span>
    </div>`;
  }).join('')}</div>`;
}

function racePanel({rules,esc}){
  const groups=new Map();
  const missing=new Set();
  for(const {key,short} of model.CHARACTERISTICS){
    const {basis,modifierKnown}=rules.limits[key];
    const cap=rules.tierCaps[key];
    const formula=rules.statRolls[key];
    const text=[formula==='Manual'?'No formula':formula,basis.endsWith('size')?basis:'',
      modifierKnown ? signed(rules.modifiers[key]) : '',cap.known?cap.label+' ('+cap.maxScore+')':''].filter(Boolean).join(' · ');
    if(!modifierKnown)missing.add('modifiers');
    if(!cap.known)missing.add('tier limits');
    if(!groups.has(text))groups.set(text,[]);
    groups.get(text).push(short);
  }
  return `<section class="stat-frame"><div class="stat-frame-body"><h3>Racial Modifiers &amp; Limits</h3>
    <strong>${esc(rules.race)}</strong>
    <dl class="stat-rule-groups">${[...groups].map(([text,labels])=>`<div><dt>${labels.join(', ')}</dt><dd>${esc(text)}</dd></div>`).join('')}</dl>
    ${missing.size?`<p>Racial ${[...missing].join(' and ')} unavailable where omitted. Only documented modifiers apply.</p>`:''}
  </div></section>`;
}

function milestones(stats){
  const reached=model.milestones.map(score=>model.CHARACTERISTICS.filter(c=>stats[c.key]>=score).map(c=>c.short));
  return `<section class="stat-frame"><div class="stat-frame-body"><h3>Characteristic Feat Milestones</h3>
    <p>Each characteristic has five feat milestones. Check your eligibility during progression.</p>
    <ol class="stat-milestones">${model.milestones.map((score,i)=>`<li class="${reached[i].length?'reached':''}" title="${reached[i].join(', ') || 'Future milestone'}">
      <b>${score}</b><span>${reached[i].length?'✓ '+reached[i].length:'Feat'}</span></li>`).join('')}</ol>
    ${reached.map((names,i)=>names.length?`<p>${model.milestones[i]} reached by ${names.join(', ')}</p>`:'').join('')}
    </div></section>`;
}

export function renderStats(ctx){
  return `<div class="forge-stats">
    <div class="stat-cards">${model.CHARACTERISTICS.map((row,index)=>ctx.card(row,index,ctx)).join('')}</div>
    <div class="stat-info">${racePanel(ctx)}${milestones(ctx.stats)}
      <section class="stat-frame"><div class="stat-frame-body"><h3>Derived Resources</h3>
      ${resourceBars(ctx.resources,true)}
      <p>${ctx.existing?'Current and maximum values from your saved sheet.':'Maximums update with Constitution, Endurance and Wisdom.'}</p>
    </div></section></div>
  </div>`;
}

export const forgeStats={...model,renderStats,resourceBars};
if(typeof window!=='undefined')window.AsteriaForgeStats=forgeStats;
