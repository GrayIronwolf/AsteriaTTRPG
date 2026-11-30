import { TalentGraph } from './TalentGraph.jsx';
import { characterClasses } from '../state/characterClasses.mjs';
import { chosenSpecialisation, classSpecialisationChoices, specialisationTalentAllowed } from '../state/classSpecialisations.mjs';
import { unclaimedSpecialisationMilestones, specialisationRewardTier } from '../state/specialisationRewards.mjs';
import { CHARACTERISTICS, SKILL_RANKS, skillRankNumber } from '../state/liveWorkspaceModel.mjs';
import { useAsyncAction as useAction } from '../components/useAsyncAction.js';
import React, { useEffect, useState } from 'react';
import { EmptyState, Modal, Panel, SearchField, StatusPill } from '../components/WorkspaceUI.jsx';
import { firebaseService } from '../firebase/asteriaFirebaseService.js';
import { TALENT_TIER_LEVELS, talentRankCost, talentTierUnlocked } from '../state/liveWorkspaceModel.mjs';
import { prerequisiteProblem, rankDefined, talentEffectActive } from '../state/talentModel.mjs';
import { activeReactionWindow, combatRestriction, optionProblem } from '../state/combatRules.mjs';
import { talentRules, talentActivationProblem } from '../state/talentMechanics.mjs';
import { knownSpells, talentCatalog, talentRank } from './characterWorkspaceData.js';

function Inline({text}) {return String(text).split(/(\*\*[^*]+\*\*)/g).map((part,i)=>part.startsWith('**')?<strong key={i}>{part.slice(2,-2)}</strong>:part.replace(/(?<!\*)\*(?!\*)/g,''));}
export function TalentText({text=''}) {
  return <div className="react-talent-prose">{text.split(/\n\s*\n/).filter(Boolean).map((block,i)=>{
    if(/^#{1,6}\s/.test(block)) return <h3 key={i}>{block.replace(/^#{1,6}\s+/,'')}</h3>;
    if(/^[-*]\s/.test(block.trim())) return <ul key={i}>{block.split('\n').filter(line=>line.trim()).map((line,j)=><li key={j}><Inline text={line.replace(/^\s*[-*]\s+/,'')}/></li>)}</ul>;
    if(/^>/.test(block)) return <blockquote key={i}><Inline text={block.replace(/^>\s*/gm,'')}/></blockquote>;
    if(/^[-#\s]+$/.test(block)) return null;
    return <p key={i}><Inline text={block}/></p>;
  })}</div>;
}
const priceText=costs=>Object.entries(costs || {}).filter(([,n])=>n>0).map(([key,n])=>`${n} ${key.toUpperCase()}`).join(' · ') || 'No resource cost';
const reference=(talent,rank)=>({id:talent.id,name:talent.name,className:talent.className,expectedRank:rank});

export function TalentDetails({campaignId,character,talent,initialRank,editable,characters={},combat,clock={},onClose}) {
  const learned=talentRank(character,talent),[rank,setRank]=useState(initialRank || Math.max(1,learned));
  const [choice,setChoice]=useState(''),[spell,setSpell]=useState(''),[targetId,setTargetId]=useState(character.id),[trigger,setTrigger]=useState(false);
  const action=useAction(),rules=talentRules(talent,rank),learnedRules=talentRules(talent,Math.max(1,learned));
  useEffect(()=>{setChoice('');setSpell('');setTargetId(character.id);setTrigger(false);},[character.id,talent.id,learned,combat?.active]);
  const nextCost=talentRankCost(learned+1,talent.tier),maximum=talent.maxRank || 5;
  const prerequisite=prerequisiteProblem(character,talent,talentCatalog(character));
  const buyReason=talent.tier>5 && learned===0?'Claim this talent through its specialisation milestone reward.':!specialisationTalentAllowed(character,talent)?'Choose the matching class specialisation before purchasing this talent.':!editable?'Gameplay actions require an active session and the character owner.':!talentTierUnlocked(character.level,talent.tier)?`Tier ${talent.tier} unlocks at Level ${TALENT_TIER_LEVELS[talent.tier]}.`:prerequisite || (!rankDefined(talent,learned+1)?'The next rank has not been written yet.':Number(character.tp || 0)<nextCost?`You need ${nextCost} TP for the next rank.`:'');
  const chosen=learnedRules.choices.find(row=>row.id===choice),usage=character.talentUsage?.[talent.id];
  const woven=learnedRules.needsSpell?knownSpells(character).find(row=>row.key===spell):null;
  const problem=combatRestriction(character,{encounter:clock.encounter})||(woven?.costProblem||'')||talentActivationProblem(character,talent,{choice,triggerConfirmed:trigger},{...clock,catalog:talentCatalog(character),spellCosts:woven?.costs});
  const canUse=editable&&learned>0&&!problem&&!combat?.active;
  const combatOptions=(combat?.options||[]).filter(row=>row.kind==='talent'&&row.sourceId===talent.id);
  return <Modal title={talent.name} eyebrow={`${talent.className || 'Class'} · Tier ${talent.tier || 1} · ${talent.type || 'Talent'}`} onClose={onClose} busy={action.busy} footer={<><span role="status" className="react-action-message">{action.message}</span><button type="button" disabled={action.busy} onClick={onClose}>Close</button></>}>
    <div className="react-talent-detail-summary"><StatusPill tone={learned?'success':'info'}>{learned?`Learned Rank ${learned} / ${maximum}`:'Not learned'}</StatusPill><strong>{Number(character.tp || 0)} TP available</strong></div>
    <nav className="react-talent-rank-tabs" aria-label={`${talent.name} ranks`}>{Array.from({length:maximum},(_,i)=>i+1).map(value=><button type="button" key={value} aria-pressed={rank===value} onClick={()=>setRank(value)}>Rank {value}{value<=learned?' ✓':''}</button>)}</nav>
    <div className="react-talent-rank-heading"><h2>Rank {rank}</h2><span>{talentRankCost(rank,talent.tier)} TP · {rank<=learned?'Learned':rank===learned+1?'Next rank':'Learn earlier ranks first'}</span></div>
    <div className="react-talent-detail-columns"><div className="react-talent-controls">
    <dl className="react-talent-facts"><div><dt>Resource cost</dt><dd>{rules.choices.length?'Choose an option below':priceText(rules.costs)}{rules.bpGain?` · Gain ${rules.bpGain} BP`:''}{rules.needsSpell?' + the woven spell’s cost':''}</dd></div><div><dt>Cooldown</dt><dd>{rules.cooldown}</dd></div><div><dt>Duration</dt><dd>{rules.duration}</dd></div><div><dt>Prerequisites</dt><dd>{talent.prerequisite || 'None'}</dd></div></dl>
    {learned<maximum?<div className="react-talent-purchase"><button className="primary" type="button" disabled={action.busy || Boolean(buyReason)} onClick={()=>action.run(()=>firebaseService.purchaseTalent(campaignId,character.id,{...reference(talent,learned),expectedCoreRevision:Number(character.coreRevision || 0)}),`Purchased ${talent.name} Rank ${learned+1}.`)}>Buy Rank {learned+1} · {nextCost} TP</button>{buyReason?<p>{buyReason}</p>:null}</div>:<p>All ranks learned.</p>}
    {learned>0?<section className="react-talent-use"><h3>{learnedRules.activation?`Use learned Rank ${learned}`:'Passive benefits'}</h3>{!learnedRules.activation?<p>Sheet bonuses appear in Talent Effects. Apply the remaining passive benefits below when relevant.</p>:<>
      {combat?.active?<div><p>Use the combat action workflow to review AP, costs and targets.</p>{combatOptions.map(option=>{const reaction=Boolean(activeReactionWindow(combat.encounter,combat.actorId)),reason=optionProblem(option,character,combat.encounter,combat.actorId,{reaction,sessionId:combat.sessionId});return <button type="button" className="primary" key={option.id} disabled={!combat.editable||combat.busy||Boolean(reason)||Boolean(combat.encounter.combat?.pending&&!reaction)} title={reason||undefined} onClick={()=>{combat.select(option);onClose();}}>{option.name} · {option.ap} AP · {priceText(option.costs)}{reason?` — ${reason}`:''}</button>;})}{!combatOptions.length?<p>No available combat action.</p>:null}</div>:<>
      {learnedRules.blocked?<p>{learnedRules.blocked}</p>:null}
      {learnedRules.choices.length?<label>Talent option<select value={choice} onChange={e=>setChoice(e.target.value)}><option value="">Choose an option</option>{learnedRules.choices.map(option=><option key={option.id} value={option.id}>{option.label}</option>)}</select></label>:null}
      {learnedRules.needsSpell?<label>Spell to weave<select value={spell} onChange={e=>setSpell(e.target.value)}><option value="">Choose a known spell</option>{knownSpells(character).map(row=><option key={row.key} value={row.key} disabled={Boolean(row.costProblem)}>{row.name}{row.rank?` · ${row.rank}`:''} · {row.costProblem||priceText(row.costs)}</option>)}</select></label>:null}
      {learnedRules.targetChoice?<label>Aegis target<select value={targetId} onChange={e=>setTargetId(e.target.value)}><option value={character.id}>Self · {character.name}</option>{Object.values(characters).filter(row=>row.id!==character.id && row.ownerUid).map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>:null}
      {learnedRules.requiresTrigger?<label><input type="checkbox" checked={trigger} onChange={e=>setTrigger(e.target.checked)}/> The GM confirmed an eligible trigger.</label>:null}
      <p>{priceText(chosen?.costs || learnedRules.costs)}{(chosen?.bpGain ?? learnedRules.bpGain)?` · Gain ${chosen?.bpGain ?? learnedRules.bpGain} BP`:''}{learnedRules.needsSpell?' + spell cost':''}{learnedRules.uses?` · ${usage?.count || 0}/${learnedRules.uses} uses recorded`:''}</p>
      <button className="primary" type="button" disabled={action.busy || !canUse} onClick={()=>action.run(()=>firebaseService.useTalent(campaignId,character.id,{...reference(talent,learned),expectedCoreRevision:Number(character.coreRevision || 0)},{choice,spellKey:spell,targetId,triggerConfirmed:trigger}),`Used ${talent.name}. Resources and effects saved.`)}>Use {talent.name}</button>
      {problem?<p role="status">{problem}</p>:null}
      <p className="react-help">Resource costs and tracked effects are applied on use. Resolve attacks, saves, range and conditional effects with the GM.</p></>}
    </>}</section>:null}
    </div>
    <TalentText text={rules.body || talent.summary || 'This rank has not been written yet.'}/>
    </div>
  </Modal>;
}
export function TalentEffects({campaignId,character,editable,encounter}) {
  const action=useAction(),effects=(character.talentEffects || []).filter(effect=>talentEffectActive(effect,{encounter})),bonuses=character.talentResourceState || {};
  return <Panel title="Talent Effects" className="react-talent-effects"><div className="react-talent-bonus-list">
    {bonuses.mp?.multiplier>1?<p><b>Mana Well</b> Base {bonuses.mp.baseMaximum} × {bonuses.mp.multiplier} = {bonuses.mp.maximum} maximum MP</p>:null}
    {bonuses.bp?.addition>0?<p><b>Blood Control</b> +{bonuses.bp.addition} maximum BP</p>:null}
    {(character.talentSavingThrows || []).map(bonus=><p key={bonus.source}><b>{bonus.source}</b> +{bonus.value} to saves against {bonus.against.join(', ')}</p>)}
    {character.talentRestBonus>0?<p><b>Mystic Recovery</b> +{Math.round(character.talentRestBonus*100)}% natural recovery while resting</p>:null}
    </div>{effects.length?effects.map(effect=><article key={effect.id}><div><b>{effect.name}</b><small>{effect.ac?`+${effect.ac} AC · `:''}{effect.untilRound?`Until round ${effect.untilRound}`:effect.expiresAt?`Ends ${new Date(effect.expiresAt).toLocaleTimeString()}`:'Active until dismissed'}</small></div><details><summary>Effect details</summary><TalentText text={effect.description}/></details><button type="button" disabled={!editable || action.busy} onClick={()=>action.run(()=>firebaseService.endTalentEffect(campaignId,character.id,effect.id),`Ended ${effect.name}.`)}>End effect</button></article>):<p className="react-help">No temporary talent effects are active.</p>}<p role="status">{action.message}</p></Panel>;
}
function SpecialisationChoices({campaignId,character,editable}) {
  const action=useAction(),[selected,setSelected]=useState({});
  if(Number(character.level||0)<50)return null;
  const classes=characterClasses(character);
  const entries=globalThis.window?.ASTERIA_UNIVERSAL_COMPENDIUM_INDEX?.entries || [];
  return <Panel title="Class Specialisations">{classes.map(className=>{
    const existing=chosenSpecialisation(character,className),choices=classSpecialisationChoices(className,entries);
    return <div key={className} className="react-specialisation-choice"><strong>{className}</strong>
      {existing?<p>Chosen: {existing.name}</p>:choices.length?
        <div><label htmlFor={`specialisation-${className}`}>Choose one specialisation</label>
          <select id={`specialisation-${className}`} value={selected[className]||''} onChange={event=>setSelected(old=>({...old,[className]:event.target.value}))}>
            <option value="">Select a specialisation</option>
            {choices.map(choice=><option key={choice.id} value={choice.id}>{choice.name}</option>)}
          </select>
          <button type="button" disabled={!editable||action.busy||!selected[className]} onClick={()=>action.run(()=>firebaseService.chooseClassSpecialisation(campaignId,character.id,{className,specialisationId:selected[className],expectedCoreRevision:Number(character.coreRevision||0)}),'Class specialisation saved.')}>Confirm specialisation</button>
        </div>:<p>Specialisation choices have not been published for this class yet.</p>}
    </div>;
  })}<p role="status">{action.message}</p></Panel>;
}
function SpecialisationMilestoneRewards({campaignId,character,editable,catalog}) {
  const action=useAction(),[choices,setChoices]=useState({});
  const skillSource=character.skills || character.selectedSkills || [];
  const skillRows=Array.isArray(skillSource)?skillSource:Object.entries(skillSource).map(([name,value])=>typeof value==='object'?{name,...value}:{name,rank:value});
  const skills=skillRows.filter(row=>skillRankNumber(character.skillProgress?.[String(typeof row==='string'?row:row.name||row.title).toLowerCase().replace(/[^a-z0-9]+/g,'-')]?.rank || (typeof row==='string'?1:row.rank||row.rankName))<SKILL_RANKS.length).map(row=>typeof row==='string'?row:row.name||row.title);
  const set=(id,field,value)=>setChoices(old=>({...old,[id]:{...old[id],[field]:value}}));
  return <Panel title="Specialisation Milestone Rewards">
    {characterClasses(character).map(className=>{
      const chosen=chosenSpecialisation(character,className);
      if(!chosen)return null;
      const milestones=unclaimedSpecialisationMilestones(character,className);
      return <section key={className}><h3>{className} · {chosen.name}</h3>
        {milestones.length?milestones.map(level=>{
          const id=`${className}:${level}`,value=choices[id]||{},tier=specialisationRewardTier(level);
          const talents=catalog.filter(talent=>talent.className===className && talent.tier===tier && specialisationTalentAllowed(character,talent) && !talentRank(character,talent));
          const bonuses=[...CHARACTERISTICS.map(row=>({value:`characteristic:${row.key}`,label:`Characteristic: ${row.label}`})),...skills.map(name=>({value:`skill:${name}`,label:`Skill: ${name}`}))];
          return <div className="react-specialisation-milestone" key={id}>
            <strong>Level {level} · Tier {tier}</strong>
            {talents.length?<><label>Specialisation talent
              <select value={value.talentId||''} onChange={event=>set(id,'talentId',event.target.value)}>
                <option value="">Choose a talent</option>{talents.map(talent=><option key={talent.id} value={talent.id}>{talent.name}</option>)}
              </select></label>
              <label>Skill or characteristic bonus
              <select value={value.bonus||''} onChange={event=>set(id,'bonus',event.target.value)}>
                <option value="">Choose a bonus</option>{bonuses.map(bonus=><option key={bonus.value} value={bonus.value}>{bonus.label}</option>)}
              </select></label>
              <button type="button" disabled={!editable||action.busy||!value.talentId||!value.bonus} onClick={()=>{const [bonusType,...parts]=value.bonus.split(':');action.run(()=>firebaseService.claimSpecialisationMilestone(campaignId,character.id,{className,milestone:level,talentId:value.talentId,bonusType,bonusKey:parts.join(':'),expectedCoreRevision:Number(character.coreRevision||0)}),'Milestone reward saved.');}}>Claim Level {level} Reward</button>
            </>:<p>No authored Tier {tier} talents are available for this specialisation.</p>}
          </div>;
        }):<p>All currently unlocked milestone rewards have been claimed.</p>}
      </section>;
    })}<p role="status">{action.message}</p>
  </Panel>;
}
export function TalentsTab({campaignId,character,editable,characters={},encounter,combat,clock={}}) {
  const catalog=talentCatalog(character);
  const [query,setQuery]=useState(''),[selected,setSelected]=useState(null);
  useEffect(()=>{setSelected(null);setQuery('');},[character.id]);
  return <div className="react-talent-workspaces"><Panel title="Character Talent Tree" action={<StatusPill>{Number(character.tp || 0)} TP available</StatusPill>}>
    <SearchField value={query} onChange={setQuery} placeholder="Find a talent in unlocked tiers…"/>
    <div className="react-talent-legend"><span>● ✓ Purchased</span><span>◉ Available</span><span>○ Locked rank</span><span>◎ Selected</span><span>Fog · Locked tier</span></div>
    {catalog.length?<TalentGraph key={character.id} catalog={catalog} character={character} query={query} onSelect={setSelected}/>:<EmptyState title="No class talents found">Check the character’s selected classes.</EmptyState>}
    </Panel><SpecialisationChoices campaignId={campaignId} character={character} editable={editable}/>{Number(character.level||0)>=50?<SpecialisationMilestoneRewards campaignId={campaignId} character={character} editable={editable} catalog={catalog}/>:null}<TalentEffects campaignId={campaignId} character={character} editable={editable} encounter={encounter}/>
    {selected && catalog.some(t=>t.id===selected.talent.id) && talentTierUnlocked(character.level,selected.talent.tier)?<TalentDetails key={`${selected.talent.id}-${selected.rank}`} campaignId={campaignId} character={character} characters={characters} talent={selected.talent} initialRank={selected.rank} editable={editable} combat={combat} clock={clock} onClose={()=>setSelected(null)}/>:null}
  </div>;
}
