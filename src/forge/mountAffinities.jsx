import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MasterySkillCard,SkillEmblem,MASTERY_RANKS} from '../dashboards/SkillMasteryUI.jsx';
import {AsteriaIcon} from '../components/AsteriaIcons.jsx';
import {charts,d100,project} from '../state/forgeAffinity.mjs';
import '../styles/skill-mastery.css';
import './forgeSkills.css';
import './forgeAffinity.css';

const titles={skills:'Skill Affinity',magic:'Magical Affinity'};
const source={selected:'Starting skill',racial:'Racial skill',learned:'Learned skill'};
const stateLabel={requested:'Reroll requested',approved:'Reroll approved',declined:'Reroll declined'};
const keyFor=i=>i.kind+':'+i.key;
const signed=n=>n>0?'+'+n:n<0?'−'+Math.abs(n):'0';

function Seal({magic}){
  const tile=magic.tile;
  const position=magic.slug==='abyssal'?{backgroundImage:'url('+magic.image+')',backgroundSize:'cover'}:
    {backgroundPosition:(tile%6)*20+'% '+Math.floor(tile/6)*50+'%'};
  return <i className="element-seal" aria-hidden="true" data-seal={magic.slug}
    style={{'--magic-color':magic.color,...position}}/>;
}

function Rank({name}){
  const colour=MASTERY_RANKS.find(r=>r[0]===name)?.[1]||'#bbb';
  return <span className="af-rank" style={{'--af-metal':colour}}>{name}</span>;
}

function Chart({kind}){
  return <section className="forge-skill-box af-chart">
    <h3>D100 {titles[kind]} Chart</h3>
    <table aria-label={titles[kind]+' chart'}>
      <thead><tr><th>Roll</th><th>{kind==='skills'?'Maximum rank':'Classification'}</th>
        <th title={kind==='skills'?'Modifier when earned through training':'Magic affinity modifier'}>Mod.</th></tr></thead>
      <tbody>{charts[kind].map(row=><tr key={row.min}>
        <td>{row.range.replace('-','–')}</td><td><Rank name={row.label}/></td><td>{signed(row.modifier)}</td>
      </tr>)}</tbody>
    </table>
    {kind==='skills' && <small>Modifiers apply when the rank is earned through training.</small>}
  </section>;
}

function Progress({items}){
  const fixed=items.filter(i=>i.record.fixed).length;
  const done=items.filter(i=>i.complete).length;
  return <section className="forge-skill-box af-progress" aria-label="Affinity progress">
    <h3>Affinity Progress</h3>
    {['skills','magic','all'].map(kind=>{
      const list=items.filter(i=>kind==='all'||i.kind===kind);
      const n=list.filter(i=>i.complete).length;
      const name=titles[kind]||'Overall';
      return <div key={kind} data-progress={kind}><div><b>{name}</b><span>{n} / {list.length}</span></div>
        <progress aria-label={name} value={n} max={list.length||1}/>
        {kind!=='all' && <small>{list.length-n} outstanding</small>}
      </div>;
    })}
    <small>{done-fixed} confirmed rolls · {fixed} fixed racial affinities</small>
  </section>;
}

function MagicSource({item,race}){
  return <span className="af-sources">
    {item.source==='class' && <span>{item.required.length?'Required · '+item.required.join(' & '):'Class choice'}</span>}
    {item.racial && <span>Racial · {race}</span>}
    {item.patrons.map(p=><span key={p.classSlug}>{p.className} · {p.patronName}</span>)}
    {item.mode && item.fixed==null && <span>Mancer {item.mode} · keep {item.mode==='advantage'?'higher':'lower'}</span>}
  </span>;
}

function Summary({kind,items,switchTo,race}){
  return <section className="forge-skill-box af-side">
    <h3>{titles[kind]}</h3>
    {items.map(i=><button type="button" className="af-brief" key={i.key} onClick={()=>switchTo(kind,i.key)}>
      {i.magic?<Seal magic={i.magic}/>:<SkillEmblem skill={i.row}/>}
      <span><strong>{i.title}</strong>
        {i.magic?<MagicSource item={i} race={race}/>:<small>{source[i.source]}</small>}
      </span>
      <span>{i.record.fixed?'Fixed '+i.record.value+'%':i.complete?'D100 · '+i.record.value:i.record.rollId?'Confirm':'Roll D100'}
        {i.complete && <Rank name={i.record.rank}/>}</span>
    </button>)}
  </section>;
}

function RollCard({item,screen,entry,change,run,busy}){
  const {kind,key,record,row,magic,complete,request}=item;
  const reroll=request?.status==='approved' && request.campaignId===screen.campaign;
  const legacy=!screen.existing && record.locked && !complete && !record.rollId;
  const recover=legacy && record.affinityVersion===2 && kind==='skills' &&
    charts.skills.some(r=>r.label===record.rank && record.value>=r.min && record.value<=r.max);
  const locked=(complete || legacy) && !reroll;
  const draft=reroll?request.replacement||{}:record;
  const skill=kind==='skills';
  const count=item.mode?2:1;
  const reserved=draft.rollId?draft.dice || []:[];
  const pending=!locked && reserved.length>=count;
  const missing=Math.max(0,count-reserved.length);
  const entered=Array.from({length:missing},(_,i)=>entry.values?.[i]??'');
  const values=entered.map(d100);
  const valid=!values.includes('');
  const disabled=busy || (screen.existing && !reroll);
  const raw=reserved.concat(values);
  const result=locked?record:project(item,{dice:raw});
  const hasValue=result.value!=null && result.value!=='';
  const status=record.fixed?'Fixed racial affinity':legacy?'Saved result':locked?'Confirmed and locked':
    hasValue?'Awaiting confirmation':'Not rolled';
  const command=(op,extra={})=>run({op,kind,key,...(reroll?{approval:request.id}:{}),...extra});
  const showHistory=record.history?.length>0;
  const reason=entry.reason||'';
  const label=kind==='skills'?'Maximum rank':'Magic affinity';
  const faces=locked?record.dice||[record.value]:raw;
  const helper=entry.ask && !reroll;
  const focusFirst=()=>document.getElementById('af-'+kind+'-'+key)?.querySelector('input,button,summary')?.focus();
  return <section className={'af-card '+(skill?'af-skill':'af-magic')} data-phase3-affinity-card={keyFor(item)}
    data-skill-id={item.catalogId} data-source={item.source} tabIndex={-1}
    id={'af-'+kind+'-'+key} aria-label={item.title+' affinity'} data-locked={locked} data-fixed={!!record.fixed}>
    {skill?<div className="af-art">
      <div className="forge-skill-rim"><MasterySkillCard skill={row} forgeControls={{
        title:row.name+' · '+(row.rankName||'Review earned rank'),onClick:focusFirst,
        onPointerDown:undefined,onPointerUp:undefined,onPointerCancel:undefined,onDoubleClick:undefined,
        onKeyDown:e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();focusFirst();}},
        'aria-label':row.name+', earned rank '+(row.rankName||'under review')+'. Go to affinity controls.',
        'aria-pressed':undefined}}/></div><small>{source[item.source]}</small>
    </div>:<div className="af-element" style={{'--element':magic.color}}>
      <Seal magic={magic}/><div><strong>{item.title}</strong><small>{magic.group || magic.type}</small>
      <MagicSource item={item} race={screen.race}/></div></div>}
    <div className="af-control">
      {reroll && <small>Current · {record.value} · {record.rank}</small>}
      {hasValue && <div className="af-outcome">
        <span>{record.fixed?'Fixed':'D100'} <b>{result.value}{record.fixed?'%':''}</b></span>
        {!record.fixed && faces.length>1 && <small>Dice · {faces.slice(0,count).join(' & ')}</small>}
        <small>{label}</small><Rank name={result.rank}/>
        <small>{result.affinityRange?.replace('-','–')}{!skill && result.value>0 && result.rankModifier!=null?' · '+signed(result.rankModifier):''}</small>
      </div>}
      <small className="af-status">{locked && <AsteriaIcon name="lock" size={13}/>} {status}</small>
      {locked && !record.fixed && <small>{record.rollSource==='server-digital'?'Digital dice':record.rollSource==='manual'?'Manual':record.rollSource==='mixed'?'Digital & manual':'Historical roll'}</small>}
      {draft.roll && <button type="button" className="af-replay" onClick={()=>window.AsteriaShowForgeRoll?.(draft.roll,
        (item.mode?item.mode+' · ':'D100 · ')+(result.value||'First die '+reserved[0]))}>View dice</button>}
      {!locked && (!screen.existing || reroll) && <>
        {!pending && <>
          <button type="button" className="af-draw" disabled={disabled} aria-label={'Roll D100 for '+item.title}
            onClick={()=>command('draw',{method:'digital'})}>
            <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M12 2 22 9 19 17 12 22 5 17 2 9Z M12 2 6 11 12 22 18 11Z M2 9 6 11 12 8 18 11 22 9"/>
            </svg> Roll {missing===2?'2D100':'D100'}</button>
          {reserved.length>0 && <small>First die · {reserved[0]}</small>}
          <label className="af-inputs">Manual D100
            <span>{entered.map((value,i)=><input key={i} inputMode="numeric" type="text" placeholder="1–100"
              disabled={disabled} data-phase3-affinity-value={i} aria-label={item.title+' D100 '+(i+1+reserved.length)}
              value={value} aria-invalid={!!value && values[i]===''}
              onChange={event=>change({values:entered.map((v,j)=>i===j?event.target.value:v)})}/>)}</span>
          </label>
          {entered.some((v,i)=>v && values[i]==='') && <small role="alert">Enter 1–100, whole numbers only.</small>}
        </>}
        <button className="af-confirm" type="button" disabled={disabled || !valid} data-phase3-affinity-lock={key}
          aria-label={'Confirm roll for '+item.title}
          onClick={()=>command('confirm',pending?{method:'digital',rollId:draft.rollId}:{method:'manual',faces:values})}>Confirm Roll</button>
      </>}
      {recover && <button type="button" className="af-confirm" disabled={busy}
        onClick={()=>command('confirm',{method:'manual',faces:[Number(record.value)]})}>Confirm saved result</button>}
      {legacy && !recover && <small>Historical chart · requires GM review</small>}
      {screen.existing && !complete && <small>Review this historical record on the character sheet.</small>}
      {stateLabel[request?.status] && <small className="af-request">{stateLabel[request.status]}</small>}
      {skill && complete && screen.campaign && !['approved','requested'].includes(request?.status) &&
        (helper?<div className="af-reason">
          <input aria-label={'Optional reason for '+item.title} maxLength={500} value={reason} placeholder="Reason (optional)"
            onChange={e=>change({reason:e.target.value})}/>
          <button type="button" disabled={busy} onClick={()=>command('request',{reason})}>Send to GM</button>
          <button type="button" onClick={()=>change({ask:false})}>Cancel</button>
        </div>:<button type="button" disabled={busy} onClick={()=>change({ask:true})}>Request Reroll</button>)}
      {showHistory && <details><summary>Roll history</summary>
        {record.history.map(r=><small key={r.requestId}>{r.value} · {r.rank} · GM approved</small>)}</details>}
    </div>
  </section>;
}

function Affinities({initial,remember,act}){
  const [screen,setScreen]=useState(initial);
  const [prefs,setPrefs]=useState(initial.initial);
  const [inputs,setInputs]=useState(initial.inputs);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const pending=useRef(false);
  const active=prefs.tab==='magic'?'magic':'skills',other=active==='skills'?'magic':'skills';
  const skills=screen.items.filter(i=>i.kind==='skills');
  const list=screen.items.filter(i=>i.kind===active);
  const filter=prefs.filter || 'all';
  const visible=list.filter(i=>active==='magic' || filter==='all' || i.source===filter ||
    (filter==='done'&&i.complete) || (filter==='todo'&&!i.complete));
  if(prefs.sort==='name')visible.sort((a,b)=>a.title.localeCompare(b.title));
  const update=patch=>{const next={...prefs,...patch};setPrefs(next);remember(next,inputs);};
  const change=(id,patch)=>{
    const next={...inputs,[id]:{...inputs[id],...patch}};
    setInputs(next);remember(prefs,next);
  };
  const run=async action=>{
    if(pending.current)return;
    pending.current=true;
    setBusy(true);setError('');setNotice('');
    try{
      const next=await act(action);
      setScreen(next);
      if(action.op!=='read'){
        const id=action.kind+':'+action.key;
        setInputs(prev=>({...prev,[id]:{}}));
        setNotice(action.op==='request'?'Sent to the campaign GM.':action.op==='draw'?'Digital roll recorded. Confirm the result.':'Result confirmed and locked.');
        requestAnimationFrame(()=>document.getElementById('af-'+action.kind+'-'+action.key)?.focus({preventScroll:true}));
      }
    }catch(e){setError(e.message);}
    finally{setBusy(false);pending.current=false;}
  };
  useEffect(()=>{run({op:'read'});},[]);
  const switchTo=(kind,key)=>{
    update({tab:kind,...(key?{filter:'all'}:{})});
    requestAnimationFrame(()=>{
      const node=document.getElementById(key?'af-'+kind+'-'+key:'af-tab-'+kind);
      node?.focus({preventScroll:true});node?.scrollIntoView({block:'nearest'});
    });
  };
  return <div className="af-root" aria-busy={busy}>
    <div className="af-tabs" role="tablist" aria-label="Affinity category">
      {Object.entries(titles).map(([kind,title])=><button type="button" role="tab" data-forge-affinity-tab={kind} key={kind} id={'af-tab-'+kind}
        aria-controls="af-panel" aria-selected={active===kind} tabIndex={active===kind?0:-1} onClick={()=>switchTo(kind)}
        onKeyDown={e=>{
          if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
            e.preventDefault();switchTo(e.key==='Home'?'skills':e.key==='End'?'magic':other);
          }
        }}>
        <AsteriaIcon name={kind==='skills'?'weapon':'skills'} size={22}/>{title}
      </button>)}
    </div>
    {error && <p className="af-error" role="alert">{error} <button type="button" onClick={()=>run({op:'read'})}>Refresh results</button></p>}
    <div className="af-layout">
      <div className="af-column">
        <section className="forge-skill-box af-work" role="tabpanel" id="af-panel" aria-labelledby={'af-tab-'+active}>
          <h3>{titles[active]}</h3>
          <p>{active==='skills'?'A D100 sets your training cap. The card shows your earned rank.':
            'Fixed racial values need no roll. Mancers keep the higher or lower die as shown.'}</p>
          {active==='skills' && <div className="af-tools">
            <select aria-label="Filter skills" value={filter} onChange={e=>update({filter:e.target.value})}>
              <option value="all">All skills ({skills.length})</option>
              <option value="selected">Selected starting skills</option>
              <option value="racial">Automatic racial skills</option>
              <option value="todo">Outstanding rolls</option>
              <option value="done">Completed rolls</option>
            </select>
            <select aria-label="Sort skills" value={prefs.sort || 'order'} onChange={e=>update({sort:e.target.value})}>
              <option value="order">Acquisition order</option><option value="name">Name A–Z</option>
            </select>
          </div>}
          <div className={'af-list '+(active==='skills'?'forge-affinity-handoff':'af-elements')}>
            {visible.map(i=><RollCard item={i} key={keyFor(i)} screen={screen} entry={inputs[keyFor(i)]||{}}
              change={patch=>change(keyFor(i),patch)} run={run} busy={busy}/>)}
            {!visible.length && <p>No {active==='skills'?'skills':'elements'} in this view.</p>}
          </div>
          {active==='skills' && (screen.campaign?<div className="af-refresh">
            <span>Only your campaign GM can approve a skill reroll.</span>
            <button type="button" disabled={busy} onClick={()=>run({op:'read'})}>Check requests</button>
          </div>:<small>Skill rerolls require a campaign and another GM’s approval.</small>)}
        </section>
        <div className="af-bottom"><Chart kind={active}/><Progress items={screen.items}/></div>
      </div>
      <div className="af-column">
        <Summary kind={other} items={screen.items.filter(i=>i.kind===other)} switchTo={switchTo} race={screen.race}/>
        <Chart kind={other}/>
      </div>
    </div>
    <div className="af-feedback" role="status">{busy?'Checking records…':notice}</div>
  </div>;
}
export function mountAffinities(host,props){
  const root=createRoot(host);
  root.render(<Affinities {...props}/>);
  return ()=>root.unmount();
}
