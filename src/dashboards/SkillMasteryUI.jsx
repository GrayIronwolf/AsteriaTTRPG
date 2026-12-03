import React, { useEffect, useState } from 'react';
import { Modal } from '../components/WorkspaceUI.jsx';
import { AsteriaIcon } from '../components/AsteriaIcons.jsx';
import { trainingRequirements } from '../state/skillTrainingModel.mjs';

export const MASTERY_RANKS=[
  ['Novice','#8C8175',-2],['Initiate','#B48A72',-1],
  ['Apprentice','#79A9A5',0],['Journeyman','#538FBA',1],
  ['Adept','#64B7A6',2],['Expert','#B08AD5',3],
  ['Master','#E2C18A',4],['Grandmaster','#D1EDFA',5]
];
const symbolForSkill=name=>{
  const s=String(name||'').toLowerCase();
  if(/arcana|magic|mana|spell|rune|enchant|ritual/.test(s)) return 'spells';
  if(/sword|weapon|archery|bow|dagger|combat|parry|grappl|brawl/.test(s)) return 'weapon';
  if(/armor|shield|defen|dodge/.test(s)) return 'armour';
  if(/craft|smith|forge|mine|hammer|engineer/.test(s)) return 'equipment';
  if(/history|lore|research|knowledge|language|memory/.test(s)) return 'journal';
  if(/navigation|travel|sail|track|survival|hunt|climb|swim/.test(s)) return 'location';
  if(/stealth|decep|disguise|sneak|lock|sleight/.test(s)) return 'search';
  return 'skills';
};
const rankIndex=rank=>Math.max(0,MASTERY_RANKS.findIndex(r=>r[0].toLowerCase()===String(rank||'').toLowerCase()));
function SkillEmblem({name}) {
  return <div className="asteria-skill-emblem" aria-hidden="true">
    <span className="asteria-skill-rune-ring">ᚨ · ᚱ · ᛟ · ᚾ · ᛉ · ᚷ</span>
    <AsteriaIcon name={symbolForSkill(name)} size={52}/>
  </div>;
}
export function MasterySkillCard({skill,onSelect,onOpen,checkPreview,selected=false}) {
  const index=rankIndex(skill.rankName),rank=MASTERY_RANKS[index];
  const checkText=checkPreview?.available?`GM check total: ${checkPreview.total>=0?'+':''}${checkPreview.total}`:checkPreview?.reason||'GM check unavailable';
  return <article title={checkText} className={'asteria-mastery-card'+(selected?' is-selected':'')}
    style={{'--skill-rank-color':rank[1]}} tabIndex={0} role="button"
    aria-label={skill.name+', '+rank[0]+'. Double click to view skill details.'}
    onClick={onSelect} onDoubleClick={onOpen} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();onOpen();}else if(e.key===' '){e.preventDefault();onSelect();}}}>
    <span className="asteria-mastery-name">{skill.name}</span>
    <SkillEmblem name={skill.name}/>
    <span className="asteria-mastery-footer"><span>{rank[0]}</span><strong>{rank[2]>0?'+':''}{rank[2]}</strong></span>
  </article>;
}
function resourceValue(record,key) {
  const source=record?.costs||record?.resourceCosts||record?.resources||{};
  const value=source[key]??source[key.toUpperCase()]??record?.[key+'Cost'];
  return Number.isFinite(Number(value))?Number(value):0;
}
function selectedTechnique(skill,index) {
  const key=MASTERY_RANKS[index][0];
  const source=skill.techniquesByRank||skill.selectedTechniques||skill.techniques||{};
  return (Array.isArray(source)?source[index-1]:source[key]||source[key.toLowerCase()]||source[index+1])||null;
}
export function MasterySkillWindow({skill,onClose,onTrain,onChooseTechnique,canTrain=false,canTeacher=false}) {
  const currentIndex=rankIndex(skill.rankName);
  const [active,setActive]=useState(currentIndex);
  useEffect(()=>setActive(currentIndex),[currentIndex]);
  const locked=active>currentIndex;
  const restricted=skill.maximumRank!=null&&active>=skill.maximumRank;
  const rank=MASTERY_RANKS[active];
  const atCurrentRank=active===currentIndex;
  const atAffinityLimit=skill.maximumRank!=null&&currentIndex+1>=skill.maximumRank;
  const canAdvance=currentIndex<MASTERY_RANKS.length-1&&!atAffinityLimit;
  const trainingNotice=!atCurrentRank?'Select your current rank to train.':currentIndex===MASTERY_RANKS.length-1?'Grandmaster is the highest skill rank.':atAffinityLimit?`Your D100 Skill Affinity limits this skill to ${MASTERY_RANKS[skill.maximumRank-1]?.[0]||skill.rankName}.`:!canTrain?'Training is unavailable while the dashboard is read-only, offline, or processing an action.':'';
  const technique=!locked&&active>0?selectedTechnique(skill,active):null;
  const techniqueName=typeof technique==='string'?technique:technique?.name||technique?.title;
  const techniqueText=typeof technique==='object'?technique?.description||technique?.effects||technique?.summary:'';
  return <Modal title={skill.name} eyebrow="Skill mastery" onClose={onClose}>
    <div className="asteria-mastery-window" style={{'--skill-rank-color':rank[1]}}>
      <div className="asteria-mastery-ranks" role="tablist" aria-label="Skill ranks">
        {MASTERY_RANKS.map(([name,color],index)=><button key={name} type="button" role="tab" aria-selected={active===index} className={active===index?'active':''} data-current-rank={index===currentIndex?'true':undefined} style={{'--tab-color':color}} onClick={()=>setActive(index)}>
          <span>{name}</span>{index>currentIndex?<AsteriaIcon name="lock" size={15}/>:null}
        </button>)}
      </div>
      <div className={'asteria-mastery-rank-body'+(locked?' is-locked':'')}>
        {!locked?<div className="asteria-mastery-content">
          <h3>Resource Costs</h3>
          <div className="asteria-mastery-resources">{['hp','sp','mp'].map(key=><span key={key} className={'resource-'+key}><b>{key.toUpperCase()}</b> {resourceValue(skill,key)}</span>)}</div>
          <h3>Skill Description</h3>
          <div className="asteria-mastery-description">{skill.description||skill.body||skill.summary||'Skill information has not yet been published.'}</div>
          <h3>Skill Technique</h3>
          <div className="asteria-mastery-technique">{active===0?'No skill technique is awarded at Novice rank.':techniqueName?<><b>{techniqueName}</b><p>{typeof techniqueText==='string'?techniqueText:''}</p></> :skill.techniqueSelectionUnavailable===rank[0]?'No techniques have been defined for this rank in the canonical skill catalog.':'No selected technique is recorded for this rank.'}</div>
        </div>:<div className="asteria-mastery-content asteria-mastery-concealed" aria-hidden="true"><div/><div/><div/><div/></div>}
        {locked?<div className="asteria-mastery-lock" role="status"><AsteriaIcon name="lock" size={54}/><b>Rank locked</b><span>{restricted?'This rank exceeds the character\'s recorded D100 Skill Affinity limit.':'Rank information becomes available when this rank is achieved.'}</span></div>:null}
      </div>
      {active===currentIndex&&skill.pendingTechnique?.rank===skill.rankName&&skill.pendingTechnique.options?.length?
        <section className="asteria-skill-offers" aria-label="Choose unlocked skill technique">
          <h3>Choose one {skill.rankName} Skill Technique</h3>
          <p>Choose one of the randomly offered techniques. The selection is saved permanently for this rank.</p>
          <div className="asteria-skill-offer-list">{skill.pendingTechnique.options.map(option=>
            <button key={option.id} type="button" onClick={()=>onChooseTechnique?.(option.id)}>
              <strong>{option.name}</strong><span>{option.description}</span>
            </button>
          )}</div>
        </section>:null}
      {active===currentIndex&&skill.training?<p role="status" className="asteria-skill-training-progress">
        Training: {skill.training.successes||0}/3 successes in {skill.training.attempts||0} attempts.
        {skill.training.exhausted?' Start a new training cycle.':''}
      </p>:null}
      {atCurrentRank?<div className="asteria-mastery-actions">
        <button type="button" disabled={!canAdvance||!canTrain||!trainingRequirements(skill.rankName,'self')} onClick={()=>onTrain?.('self')}>Self Training</button>
        <button type="button" disabled={!canAdvance||!canTrain||!canTeacher||!trainingRequirements(skill.rankName,'teacher')} onClick={()=>onTrain?.('teacher')}>Teacher Training</button>
      </div>:null}
      {trainingNotice?<p className="asteria-mastery-training-notice" role="status">{trainingNotice}</p>:null}
    </div>
  </Modal>;
}
