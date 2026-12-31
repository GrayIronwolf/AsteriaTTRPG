import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MasterySkillCard, MasterySkillWindow, SkillEmblem, MASTERY_RANKS} from '../dashboards/SkillMasteryUI.jsx';
import {AsteriaIcon} from '../components/AsteriaIcons.jsx';
import {filter, limit} from '../state/forgeSkills.mjs';
import {rankTechniqueOptions} from '../state/skillTechniqueModel.mjs';
import {trainingRequirements} from '../state/skillTrainingModel.mjs';
import '../styles/skill-mastery.css';
import './forgeSkills.css';

function SkillDetails({row, active, rank, overview, skillText}) {
  const {entry:record} = row;
  const entry=record || {};
  const stats=[entry.metadata?.primaryStat, entry.metadata?.secondaryStat].filter(Boolean);
  const options=rankTechniqueOptions(entry.body || entry.sections?.Ranks, rank[0]);
  const training=trainingRequirements(MASTERY_RANKS[active-1]?.[0], 'self');
  const teacher=trainingRequirements(MASTERY_RANKS[active-1]?.[0], 'teacher');
  return <div className="asteria-mastery-content forge-skill-details">
    <div className="forge-skill-overview">
      <SkillEmblem skill={row}/>
      <div><small>{row.path.join(' / ') || 'Category unavailable'}</small>
        <h3>{rank[0]} · {rank[2]>0?'+':''}{rank[2]}</h3>
        <p>{stats.join(' · ') || 'Characteristics unavailable'}</p>
        <p>Preview only. Viewing a rank grants no skills or techniques.</p>
      </div>
    </div>
    <h3>Skill Description</h3>
    <div className="asteria-mastery-description">{skillText(overview || entry.sections?.Overview || entry.summary || entry.description) || 'Description unavailable.'}</div>
    {entry.sections?.Checks && <><h3>Skill checks</h3><p>{skillText(entry.sections.Checks)}</p></>}
    <h3>Training</h3>
    {training ? <p>Self training requires {training.required} consecutive successes at DC {training.dc} in {training.attempts} attempts.
      Teacher training requires {teacher.required} successes in {teacher.attempts} attempts, with a maximum gap of {teacher.gap}.</p> :
      <p>New skills begin at Novice. Affinity limits advancement through training.</p>}
    <h3>{rank[0]} techniques</h3>
    {options.length ? options.map(option=><details key={option.id}>
      <summary>{skillText(option.name)}</summary><p>{skillText(option.description)}</p>
    </details>) : <p>{active?'No techniques published for this rank.':'No technique is awarded at Novice.'}</p>}
  </div>;
}

// Leave the dashboard's touch gestures and rank transitions untouched. A
// double-click inspects without ever committing the first click as a pick.
function Choice({row, selected, racial, locked, choose, inspect}) {
  const pending=useRef(null);
  const cancel=()=>{clearTimeout(pending.current);pending.current=null;};
  useEffect(()=>cancel,[]);
  const open=()=>{cancel();inspect(row);};
  const readOnly=racial || locked;
  const action=readOnly ? open : ()=>choose(row.id);
  const label=readOnly ? (racial?'Automatic racial skill':'Learned skill') : selected?'Remove':'Select';
  const controls={
    'data-phase3-skill':row.id,
    'aria-label':label+' '+row.name+', '+(row.rankName || 'Requires review')+'. '+(readOnly?'Enter for details.':'Space to toggle. Enter for details.'),
    'aria-pressed':readOnly ? undefined : selected,
    'aria-keyshortcuts':'Space Enter',
    title:readOnly?'View skill information':'Click to select or remove. Double-click for details.',
    onPointerDown:undefined,onPointerUp:undefined,onPointerCancel:undefined,
    onClick:event=>{
      if(readOnly || event.detail===0)return action();
      if(pending.current || event.detail===2)return open();
      pending.current=setTimeout(()=>{pending.current=null;action();},330);
    },
    onDoubleClick:open,
    onKeyDown:event=>{
      if(event.repeat || ![' ','Enter'].includes(event.key))return;
      event.preventDefault();
      cancel();
      if(event.key==='Enter')open();
      else action();
    }
  };
  return <div className="forge-skill-choice" data-picked={selected || undefined} data-racial={racial || undefined}>
    <div className="forge-skill-rim">
      <MasterySkillCard skill={row} forgeControls={controls}/>
      {selected && <span className="forge-skill-check" aria-hidden="true">✓</span>}
    </div>
    <button type="button" className="skill-tool skill-inspect" aria-label={'View skill information for '+row.name}
      data-skill-info={row.id} onClick={open}>
      {racial ? <><AsteriaIcon name="lock" size={14}/> Racial Skill</> : <>ⓘ Details</>}
    </button>
  </div>;
}

function Skills({catalogue,snapshot,initial,choose,updateFilters}) {
  const [view,setView]=useState(snapshot);
  const [params,setParams]=useState(initial);
  const [info,setInfo]=useState(null);
  const [notice,setNotice]=useState('');
  const [cols,setCols]=useState(4);
  const element=useRef(null);
  const {selected,racial,locked}=view;
  const available=locked ? view.learned : catalogue.rows.filter(row=>!racial.rows.includes(row));
  const categories=[...new Set(catalogue.rows.flatMap(row=>row.path.map((_,i)=>row.path.slice(0,i+1).join(' / '))))].sort();
  const category=categories.includes(params.category) ? params.category : '';
  const matches=filter(available,category,params.search);
  const size=cols<4?cols*2:cols;
  const pages=Math.max(1,Math.ceil(matches.length/size));
  const page=Math.min(Math.max(0,Number(params.page)||0),pages-1);
  const visible=matches.slice(page*size,(page+1)*size);
  const change=patch=>{
    const next={...params,category,page:0,...patch};
    setParams(next);
    updateFilters(next);
  };
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(([entry])=>{
      setCols(Math.max(1,Math.min(8,Math.floor((entry.contentRect.width+10)/139))));
    });
    observer.observe(element.current);
    return ()=>observer.disconnect();
  },[]);
  const toggle=id=>{
    const next=choose(id);
    if(!next)return;
    setView(next);
    setNotice(next.selected.length===limit?'Six selected. Remove a skill to choose another.':'');
  };
  const count=selected.length+' / '+limit;
  const inspect=row=>setInfo(row);
  return <div className="forge-skill-picker" ref={element} style={{'--skill-columns':cols}}>
    {!locked && <section className="forge-skill-box skill-inheritance">
      <div><h3>Automatic Racial Skills</h3>
        <p>{racial.rows.length?'Your race grants these skills in addition to your six choices.':
          racial.missing.length?'Some racial grants could not be resolved.':
          racial.published?'This race grants no automatic skills.':'The Compendium does not specify automatic skills for this race.'}</p>
        {racial.missing.length>0 && <p role="alert">{view.issue}</p>}
      </div>
      {racial.rows.length>0 && <div className="racial-card-list">
        {racial.rows.map(row=><Choice key={row.id} row={row} racial inspect={inspect}/>)}
      </div>}
    </section>}
    <div className="skill-filters">
      <label>Skill category
        <select data-phase3-skill-category="" value={category} onChange={e=>change({category:e.target.value})}>
          <option value="">All Categories</option>
          {categories.map(path=><option key={path} value={path}>{path.includes(' / ')?'↳ '+path.split(' / ').at(-1):path}</option>)}
        </select>
      </label>
      <label>Search skills
        <input type="search" placeholder="Name or description" value={params.search}
          onChange={e=>change({search:e.target.value})}/>
      </label>
      <button type="button" className="skill-tool" disabled={!params.search && !category} onClick={()=>change({search:'',category:''})}>Clear</button>
      <strong className="skill-count" role="status">{locked ? 'Learned · '+available.length:'Selected · '+count}</strong>
    </div>
    <div className="forge-skill-grid" aria-label={locked?'Learned skills':'Available skills'}>
      {visible.map(row=><Choice key={row.id} row={row} selected={selected.includes(row)} locked={locked}
        racial={locked && racial.rows.includes(row)} choose={toggle} inspect={inspect}/>)}
      {!visible.length && <p role="status">{!available.length && locked?'No learned skills recorded.':'No skills match these filters.'}</p>}
    </div>
    <nav className="skill-pages" aria-label="Skill catalogue pages">
      <button type="button" className="skill-tool" disabled={!page} onClick={()=>change({page:page-1})} aria-label="Previous skills">‹</button>
      <span aria-live="polite">{matches.length?page*size+1+'–'+(page*size+visible.length):'0'} of {matches.length} skills</span>
      <button type="button" className="skill-tool" disabled={page+1>=pages} onClick={()=>change({page:page+1})} aria-label="Next skills">›</button>
    </nav>
    {!locked && <>
      <section className="forge-skill-box skill-summary">
        <h3>Selected Starting Skills <span>({count})</span></h3>
        <ol>{Array.from({length:limit},(_,i)=>{
          const row=selected[i];
          return <li key={i} data-filled={!!row}><b>{i+1}</b>
            {row?<button type="button" className="skill-tool skill-remove" aria-label={'Remove '+row.name}
              onClick={()=>toggle(row.id)}><SkillEmblem skill={row}/><span>{row.name}</span><span aria-hidden="true">×</span></button>:
              <span>Empty slot</span>}</li>;
        })}</ol>
        {view.invalid && <button className="skill-tool" type="button" onClick={()=>toggle('repair')}>Clear invalid choices</button>}
        {notice && <p role="status">{notice}</p>}
      </section>
      <p className="skill-rules">All starting skills begin at Novice (−2). Affinity sets the rank limit. Training raises the earned rank.</p>
    </>}
    {info && <MasterySkillWindow key={info.id} skill={info} onClose={()=>setInfo(null)}
      preview={props=><SkillDetails row={info} {...props}/>}/>}
  </div>;
}

export function mountForgeSkills(host,props) {
  const root=createRoot(host);
  root.render(<Skills {...props}/>);
  return ()=>root.unmount();
}
