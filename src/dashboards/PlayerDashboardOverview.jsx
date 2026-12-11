import {PlayerBattleMapView} from './BattleMapWorkspace.jsx';
import { CombatActionButton } from './CombatPanel.jsx';
import { talentIdentity } from '../state/talentModel.mjs';
import { talentRules } from '../state/talentMechanics.mjs';
import { useAsyncAction } from '../components/useAsyncAction.js';
import { ConditionsPanel, EffectsSummary, RestRules } from './CharacterSystemsPanels.jsx';
import { TalentDetails } from './ClassTalentTree.jsx';
import { ManualNumberInput } from '../components/ManualNumberInput.jsx';
import { isManualNumber, manualNumber } from '../state/manualNumber.mjs';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DashboardPanel, Modal, ResourceBar, StatusPill, Tooltip } from '../components/WorkspaceUI.jsx';
import { AsteriaIcon } from '../components/AsteriaIcons.jsx';
import { CurrencyPanel } from '../components/DashboardInformation.jsx';
import {CanvasWorkspace,CombatCommandPanel} from './combat/CombatCommandCentre.jsx';
import {
  PLAYER_DASHBOARD_CANVAS_CONFIG,normalizePlayerCanvasLayout
} from '../state/dashboardLayoutModel.mjs';
import {ActivityLog} from './CharacterWorkspaceTabs.jsx';
import { PlayerCombatOverview, PlayerExplorationOverview, PlayerQuestTracker, PlayerInventoryOverview } from './DashboardFocusPanels.jsx';
import { firebaseService } from '../firebase/asteriaFirebaseService.js';
import {CalendarWeatherQuickPanel} from './CalendarWeatherQuickPanel.jsx';
import { spellPaymentProblem } from '../state/combatRules.mjs';
import { normalizeDashboardPreferences } from '../state/liveWorkspaceModel.mjs';
import { resourcePair, soulDamageValue, soulHealingCap } from '../state/specialDamageModel.mjs';
import { useArmourClass } from '../systems/armour/useArmourClass.js';
import { equipmentSlotIdentity, liveQuickSlots, inventoryRecoveryProblem } from '../state/inventoryQuickActions.mjs';
import { characterClasses, inventoryItems, knownSpells, selectedSkills, quests as selectQuests, unlockedClassTalents } from './characterWorkspaceData.js';
import { MasterySkillCard, MasterySkillWindow } from './SkillMasteryUI.jsx';
import { universalSkillPreview } from '../state/universalCheckModel.mjs';
import '../styles/skill-mastery.css';
import { openDashboardQuests } from '../state/gameplayIntegrationView.mjs';

function values(value) {
  return Array.isArray(value) ? value : [];
}

function record(value, fallback = 'Unknown') {
  return typeof value === 'string' ? { name:value } : value || { name:fallback };
}

function itemName(item) {
  return item?.name || item?.title || 'Empty';
}

function itemImage(item) {
  return item?.image || item?.icon || item?.artwork || '';
}

function itemRarity(item) {
  return String(item?.itemClass || item?.rarity || '').trim();
}

function rarityClass(item) {
  return itemRarity(item).toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function equipmentItem(equipment = {}, slot, items=[]) {
  const key=equipmentSlotIdentity(slot);
  const live=items.find(item=>item.equipped&&equipmentSlotIdentity(item.equippedSlot)===key&&Number(item.qty)>0);
  if(live)return live;
  const entry=Object.entries(equipment).find(([label])=>equipmentSlotIdentity(label)===key)?.[1];
  if(!entry)return null;
  const id=entry.instanceId||entry.id;
  const owned=items.find(item=>item.id===id);
  return owned?(owned.equipped&&Number(owned.qty)>0&&equipmentSlotIdentity(owned.equippedSlot)===key?owned:null):entry;
}

function costText(value) {
  if(!value) return '';
  if(typeof value === 'object') {
    return Object.entries(value)
      .filter(([, amount]) => Number(amount) > 0)
      .map(([resource, amount]) => `${Number(amount)} ${String(resource).toUpperCase()}`)
      .join(' | ');
  }
  return String(value);
}

function LoadoutSlot({ label, item, icon = 'equipment', shortcut = '', onOpen, onUse, disabled = false }) {
  const name = itemName(item);
  const image = itemImage(item);
  const rarity = itemRarity(item);
  const activate = () => {
    if(disabled) return;
    if(item && onUse) onUse(item);
    else onOpen?.();
  };
  const tooltip = item ? `${label}: ${name}${rarity ? ` (${rarity})` : ''}` : `${label}: Empty`;
  return <Tooltip label={tooltip}>
    <button
      className={`react-loadout-slot ${item ? 'is-filled' : 'is-empty'} ${rarity ? `rarity-${rarityClass(item)}` : ''}`}
      disabled={disabled}
      onClick={activate}
      type="button"
      aria-label={tooltip}
    >
      <span className="react-loadout-slot-art">{image ? <img src={image} alt="" loading="lazy" decoding="async" /> : <AsteriaIcon name={icon} />}{shortcut ? <i>{shortcut}</i> : null}</span>
      <span className="react-loadout-slot-copy"><small>{label}</small><b>{name}</b>{rarity ? <em>{rarity}</em> : null}</span>
    </button>
  </Tooltip>;
}

function DashboardEmpty({ title, description, actionLabel, onAction }) {
  return <div className="react-empty react-dashboard-empty" role="status"><AsteriaIcon name="info" size={24} /><h3>{title}</h3>{description ? <p>{description}</p> : null}{onAction ? <button className="react-empty-action" type="button" onClick={onAction}>{actionLabel}</button> : null}</div>;
}

function ArmourPanel({ character, onNavigate, style }) {
  const equipment = character.equipment || {};
  const items=inventoryItems(character);
  const left = ['Head', 'Torso', 'Hands', 'Feet'];
  const right = ['Back', 'Neck', 'Waist / Hips', 'Shoulders'];
  const armour = useArmourClass(character);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [changed, setChanged] = useState(false);
  const previousAC = useRef(armour.finalAC);
  useEffect(() => {
    if(previousAC.current === armour.finalAC) return;
    previousAC.current = armour.finalAC;
    setChanged(true);
    const timer = window.setTimeout(() => setChanged(false), 1200);
    return () => window.clearTimeout(timer);
  }, [armour.finalAC]);
  const signed = value => `${Number(value) >= 0 ? '+' : ''}${Number(value)}`;
  const decimal = value => Number(value).toFixed(2).replace(/\.00$/,'');
  return <DashboardPanel icon="armour" title="Equipment, Armour & Weapons" variant="equipment" className={`react-overview-armour ${changed ? 'ac-updated' : ''}`} style={style}>
    <div className="react-armour-layout">
      <div className="react-armour-slots">{left.map(slot => <LoadoutSlot key={slot} label={slot} item={equipmentItem(equipment, slot, items)} icon="armour" onOpen={() => onNavigate('inventory')} />)}</div>
      <button className="react-armour-core" type="button" onClick={() => setShowBreakdown(true)} aria-label={`Open Armour Class breakdown. Armour Class ${armour.finalAC}`}>
        <AsteriaIcon name="armour" size={46} />
        <small>Armour Class</small>
        <strong>{armour.finalAC}</strong>
        <span>View Breakdown</span>
      </button>
      <div className="react-armour-slots">{right.map(slot => <LoadoutSlot key={slot} label={slot} item={equipmentItem(equipment, slot, items)} icon="armour" onOpen={() => onNavigate('inventory')} />)}</div>
    </div>
    <section className="react-overview-combined-weapons" aria-label="Equipped Weapons">
      <h3>Equipped Weapons</h3>
      <div className="react-weapon-slot-grid">
        {['Main Weapon','Secondary Weapon','Off-Hand','Quiver'].map(slot=>
          <LoadoutSlot key={slot} label={slot}
            item={equipmentItem(equipment,slot,items)} icon="weapon"
            onOpen={()=>onNavigate('inventory')}/>)}
      </div>
    </section>
    {showBreakdown ? <Modal title={`Armour Class ${armour.finalAC}`} eyebrow="Live Defence Calculation" onClose={() => setShowBreakdown(false)} footer={<><button type="button" onClick={() => setShowBreakdown(false)}>Close</button><button className="primary" type="button" onClick={() => { setShowBreakdown(false); onNavigate('inventory'); }}>Open Equipment</button></>}>
      <div className="react-ac-summary">
        <div><span>Natural AC</span><strong>{armour.naturalAC}</strong><small>{armour.naturalACSource.replace(/-/g,' ')}</small></div>
        <div><span>Armour Pieces</span><strong>{signed(decimal(armour.armourAC))}</strong><small>{armour.armourPieces.filter(piece => piece.valid).length} contributing</small></div>
        <div><span>Type Set</span><strong>{signed(armour.armourTypeSetBonus)}</strong><small>{armour.armourType || 'No armour type'}</small></div>
        <div><span>Modifiers</span><strong>{signed(armour.modifierTotal)}</strong><small>{armour.modifiers.filter(entry => entry.active && !entry.conditional).length} active</small></div>
      </div>
      <div className="react-ac-equation"><span>{decimal(armour.naturalAC)} + {decimal(armour.armourAC)} + {decimal(armour.armourTypeSetBonus)} + {decimal(armour.modifierTotal)}</span><b>Raw {decimal(armour.rawAC)}</b><strong>Final AC {armour.finalAC}</strong></div>
      <p className="react-help">Minimum AC: {armour.naturalAC} (racial NAC).</p>
      {armour.armourPieces.length ? <div className="react-ac-piece-list">{armour.armourPieces.map(piece => <article className={piece.valid ? '' : 'is-invalid'} key={piece.itemId}>
        <div><b>{piece.name}</b><small>{piece.piece?.name || 'Unknown piece'} | {piece.materialName} | {piece.quality.name}</small></div>
        <span>{decimal(piece.modifiedBaseAC)} x {Math.round(piece.percentile * 100)}%</span>
        <strong>{signed(decimal(piece.contribution))} AC</strong>
        {piece.errors.map(error => <em key={error}>{error}</em>)}
      </article>)}</div> : <p className="react-quiet-state">No equipped armour pieces contribute to AC.</p>}
      <div className="react-ac-secondary"><span>Mobility {signed(armour.mobilityModifier)}</span><span>Stealth {signed(armour.stealthModifier)}</span></div>
      {[...armour.validation.errors, ...armour.validation.warnings].length ? <div className="react-ac-warnings" role="status">{[...armour.validation.errors, ...armour.validation.warnings].map(message => <p key={message}>{message}</p>)}</div> : null}
      {armour.conditionalModifiers.length ? <div className="react-ac-conditionals"><h3>Conditional AC</h3>{armour.conditionalModifiers.map(modifier => <p key={modifier.id}><b>{modifier.name} {signed(modifier.value)}</b><span>{modifier.condition || 'Applies when its condition is met.'}</span></p>)}</div> : null}
    </Modal> : null}
  </DashboardPanel>;
}

function QuickItemsPanel({ campaignId, character, editable, busy, onNavigate, run, style, combat }) {
  const quickSlots=liveQuickSlots(character,inventoryItems(character));
  const [pendingItem, setPendingItem] = useState(null);
  const currentItem=quickSlots.find(slot=>slot?.id===pendingItem?.id);
  const itemStillEquipped=Boolean(currentItem&&!inventoryRecoveryProblem(currentItem));
  useEffect(()=>setPendingItem(null),[character.id,combat?.active]);
  const review=item=>{
    if(combat?.active){const option=combat.options.find(row=>row.itemId===item.id);if(option&&combat.editable&&!combat.busy)combat.select(option);else onNavigate('inventory');return;}
    if(editable&&!inventoryRecoveryProblem(item))setPendingItem(item);else onNavigate('inventory');
  };
  const useItem = item => run(() => firebaseService.updateInventory(campaignId, character.id, { type:'use', itemId:item.id, expectedCoreRevision:Number(character.coreRevision || 0) }));
  const confirmUse = async () => {
    if(!editable || busy || !itemStillEquipped || combat?.active) return;
    const result = await useItem(pendingItem);
    if(result?.ok) setPendingItem(null);
  };
  return <DashboardPanel icon="quick" title="Quick Items" variant="equipment" className="react-overview-quick" style={style} action={<button type="button" onClick={() => onNavigate('inventory')}>Open Inventory</button>}>
    <div className="react-quick-slot-grid">{[0, 1, 2, 3].map(index => <LoadoutSlot key={index} label={`Quick ${index + 1}`} shortcut={String(index + 1)} item={quickSlots[index]} icon="quick" disabled={busy || Boolean(combat?.active&&combat.busy)} onOpen={() => onNavigate('inventory')} onUse={quickSlots[index]?.id ? review : undefined} />)}</div>
    {pendingItem&&!combat?.active ? <Modal title={`Use ${itemName(currentItem||pendingItem)}?`} eyebrow="Quick Item" busy={busy} onClose={() => setPendingItem(null)} footer={<><button type="button" disabled={busy} onClick={() => setPendingItem(null)}>Cancel</button><button type="button" className="primary" disabled={busy || !editable || !itemStillEquipped} onClick={confirmUse}>Use Item</button></>}>
      <p>Review your selection before using this item. It may be consumed or change your character's resources.</p>
      {!editable ? <p role="status">Start an editable campaign session to use this item. You can still open Inventory to inspect it.</p> : null}
      {!itemStillEquipped ? <p role="alert">This item is no longer available or has no usable recovery effect. Close this panel and select an available item.</p> : null}
    </Modal> : null}
  </DashboardPanel>;
}

function AbilityCard({ ability, type, disabled = false, onActivate }) {
  const entry = record(ability);
  const title = entry.name || entry.title || 'Unknown';
  const image = entry.image || entry.icon || '';
  const talentMeta = `${entry.className || 'Class'} | Tier ${Number(entry.tier || 1)} | Rank ${Number(entry.rank || 1)}`;
  const spellMeta = entry.element || entry.magicType || entry.school || '';
  const meta = type === 'talent' ? talentMeta : spellMeta;
  const rules=type==='talent'?talentRules(entry,entry.rank):null;
  const cost = rules ? (rules.choices.length?'Choose resource option':costText(rules.costs)) : costText(entry.costs || entry.cost);
  const activate = () => { if(!disabled) onActivate?.(entry); };
  return <Tooltip label={`${title}${meta ? ` - ${meta}` : ''}${cost ? ` - ${cost}` : ''}`}>
    <button className={`react-ability-card ${type} ${disabled ? 'is-disabled' : ''}`} disabled={disabled} onClick={activate} aria-label={type === 'spell' ? `Review spell ${title}` : `View talent ${title}`} type="button">
      <span className="react-ability-art">{image ? <img src={image} alt="" loading="lazy" decoding="async" /> : <AsteriaIcon name={type === 'talent' ? 'talents' : 'spells'} size={25} />}</span>
      <b>{title}</b>
      {meta ? <small>{meta}</small> : null}
      {cost ? <em>{cost}</em> : null}
    </button>
  </Tooltip>;
}

export function TalentSummary({ talents, onNavigate, style, campaignId, character, editable, combat, characters, clock }) {
  const classes = characterClasses(character).slice(0, 2);
  const [chosenClass, setChosenClass] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const activeClass = classes.includes(chosenClass) ? chosenClass : classes[0];
  const visible = talents.filter(talent => talentIdentity(talent.className) === talentIdentity(activeClass));
  const selected = visible.find(talent => talent.id === selectedId);
  const selectingAction = combat?.active && combat.selector === 'talent';
  const options = selectingAction ? combat.options.filter(option =>
    option.kind === 'talent' && visible.some(talent => talent.id === option.sourceId)) : [];
  useEffect(() => setSelectedId(null), [combat?.active, selectingAction]);
  return <DashboardPanel icon="talents" title="Class Talents" action={<button type="button" onClick={() => onNavigate('talents')}>Open Talent Tree</button>} className={`react-overview-talents ${selectingAction?'combat-selector-open':''}`} style={style}>
    <nav className="react-talent-class-tabs" aria-label="Talent classes">
      {classes.map(name => <button type="button" key={name} aria-pressed={name === activeClass}
        onClick={() => {setChosenClass(name); setSelectedId(null);}}>{name}</button>)}
    </nav>
    {selectingAction ? <>
      <SelectorHeading combat={combat}/>
      <div className="react-ability-grid">{options.map(option =>
        <CombatActionButton className="combat-selection-card" key={option.id} combat={combat} option={option}>
          <b>{option.name}</b><small>{option.ap} AP · {costText(option.costs)}</small>
        </CombatActionButton>)}</div>
      {!options.length && <p>No unlocked active talents for this class.</p>}
    </> : visible.length ? <div className="react-ability-grid">{visible.map(talent =>
      <AbilityCard key={talent.id} ability={talent} type="talent" onActivate={() => setSelectedId(talent.id)}/>
    )}</div> : <DashboardEmpty title="No Talents Unlocked" description="Spend Talent Points in the Class/Talent Tree to unlock talents." actionLabel="Open Talent Tree" onAction={() => onNavigate('talents')} />}
    {selected && !selectingAction && <TalentDetails campaignId={campaignId} character={character} talent={selected} editable={editable} characters={characters} clock={clock} combat={combat} onClose={() => setSelectedId(null)}/>}
  </DashboardPanel>;
}

function SpellSummary({ campaignId, character, spells, editable, busy, onNavigate, run, style, combat }) {
  const elements = useMemo(() => [...new Set(spells.map(spell => record(spell).element || record(spell).magicType).filter(Boolean))], [spells]);
  const [filter, setFilter] = useState('All');
  const [pendingKey, setPendingSpell] = useState(null);
  useEffect(()=>setPendingSpell(null),[character.id,combat?.active]);
  const pendingSpell=spells.find(row=>row.key===pendingKey),problem=pendingSpell?spellPaymentProblem(character,pendingSpell):'';
  const visible = filter === 'All' ? spells : spells.filter(spell => (record(spell).element || record(spell).magicType) === filter);
  const cast = spell => run(() => firebaseService.castSpell(campaignId, character.id, {name:spell.name,key:spell.key,rank:spell.rank,expectedCoreRevision:Number(character.coreRevision||0)}, spell.costs));
  const confirmCast = async () => {
    if(!pendingSpell || !editable || busy || combat?.active || problem) return;
    const result = await cast(pendingSpell);
    if(result?.ok) setPendingSpell(null);
  };
  return <DashboardPanel icon="spells" title="Active Spells" action={<button type="button" onClick={() => onNavigate('spells')}>Open Spell Menu</button>} className={`react-overview-spells ${combat?.selector==='spell'?'combat-selector-open':''}`} style={style}>
    {combat?.selector==='spell'?<SelectorHeading combat={combat}/>:null}
    {elements.length ? <div className="react-ability-filters" aria-label="Spell element filters">{['All', ...elements].map(element => <button className={filter === element ? 'active' : ''} aria-pressed={filter === element} key={element} onClick={() => setFilter(element)} type="button">{element}</button>)}</div> : null}
    {combat?.active?<div className="react-ability-grid">{combat.options.filter(row=>row.kind==='spell'&&(filter==='All'||row.element===filter)).map(option=><CombatActionButton className="combat-selection-card" key={option.id} combat={combat} option={option} disabled={!editable||busy}><b>{option.name}</b><small>{option.rank} · {option.ap} AP · {costText(option.costs)}</small></CombatActionButton>)}</div>:visible.length ? <div className="react-ability-grid">{visible.slice(0, 8).map((spell, index) => <AbilityCard key={spell.id || spell.name || index} ability={spell} type="spell" disabled={!editable || busy} onActivate={spell => setPendingSpell(spell.key)} />)}</div> : <DashboardEmpty title="No Active Spells" description="Known spells will appear here after they are added to this character." actionLabel="Open Spell Menu" onAction={() => onNavigate('spells')} />}
    {pendingSpell && !combat?.active ? <Modal title={`Cast ${pendingSpell.name || pendingSpell.title || 'spell'}?`} eyebrow="Spell Confirmation" busy={busy} onClose={() => setPendingSpell(null)} footer={<><button type="button" disabled={busy} onClick={() => setPendingSpell(null)}>Cancel</button><button type="button" className="primary" disabled={!editable || busy || Boolean(problem)} onClick={confirmCast}>Cast Spell</button></>}>
      <p>Confirm this spell before spending its resources.</p>
      <p><strong>Cost:</strong> {pendingSpell.costProblem||costText(pendingSpell.costs)||'No resource cost'}</p>
      {problem?<p role="status">{problem}</p>:null}
      {!editable ? <p role="status">Spell casting is unavailable until your campaign session permits edits.</p> : null}
    </Modal> : null}
  </DashboardPanel>;
}

function SelectorHeading({combat}) {return <div className="combat-selector-close"><p>Select an action to review, or double-click to spend its AP.</p><button autoFocus onClick={()=>combat.setSelector('')}>Close · Esc</button></div>;}
export function SkillsSummary({ skills, character, campaignId, clock, onNavigate, style, combat, readOnly=false, rankReveal=null, activationEditable=false }) {
  const [selected,setSelected]=useState(null);
  const [opened,setOpened]=useState(null);
  const [query,setQuery]=useState('');
  const [category,setCategory]=useState('All');
  useEffect(()=>{setSelected(null);setOpened(null);setQuery('');setCategory('All');},[campaignId,character.id]);
  const categories=['All',...new Set(skills.map(skill=>skill.category).filter(Boolean))];
  const visible=skills.filter(skill=>(category==='All'||skill.category===category)&&[skill.name,skill.rankName,skill.category].join(' ').toLowerCase().includes(query.toLowerCase()));
  const openedSkill=skills.find(skill=>skill.id===opened);
  const galleryRef=useRef(null);
  const reveal=rankReveal?.scope===JSON.stringify([campaignId,character.id])&&!readOnly?rankReveal:null;
  useEffect(()=>{if(!reveal)return;setQuery('');setCategory('All');setSelected(reveal.id);setOpened(null);},[reveal?.token]);
  useEffect(()=>{if(!reveal)return;const card=Array.from(galleryRef.current?.querySelectorAll('[data-skill-card-id]')||[]).find(node=>node.dataset.skillCardId===String(reveal.id));card?.scrollIntoView({block:'nearest',behavior:'instant'});},[reveal?.token,query,category]);
  const expanded=['skill','technique'].includes(combat?.selector);
  return <DashboardPanel icon="skills" title={combat?.selector==='technique'?'Skill Techniques':'Skills'} compact className={`react-overview-skills ${expanded?'combat-selector-open':''}`} style={style}>
    {expanded?<><SelectorHeading combat={combat}/><div className="react-dashboard-skill-grid">{combat.options.filter(option=>option.kind===combat.selector).map(option=><CombatActionButton className="combat-selection-card" key={option.id} combat={combat} option={option}><b>{option.name}</b><small>{option.ap} AP · {costText(option.costs)}</small></CombatActionButton>)}{!combat.options.some(option=>option.kind===combat.selector)?<p>No learned techniques with defined rules are recorded.</p>:null}</div></>:null}
    {!expanded&&skills.length?<><div className="asteria-dashboard-skill-filters"><input type="search" aria-label="Search skills" placeholder="Search skills" value={query} onChange={event=>setQuery(event.target.value)}/><select aria-label="Filter skills by category" value={category} onChange={event=>setCategory(event.target.value)}>{categories.map(value=><option key={value}>{value}</option>)}</select>{!readOnly?<button type="button" onClick={()=>onNavigate('skills')}>Open Skills</button>:null}</div><div ref={galleryRef} className="asteria-mastery-gallery asteria-dashboard-mastery-gallery">{visible.map(skill=>{const active=reveal?.id===skill.id?reveal:null;const displaySkill=active?{...skill,rankName:active.revealed?active.nextRank:active.previousRank}:skill;return <MasterySkillCard key={skill.id} skill={displaySkill} rankAnimating={Boolean(active)} selected={selected===skill.id} checkPreview={universalSkillPreview(character,skill,clock)} onSelect={()=>{if(!reveal)setSelected(skill.id);}} onOpen={()=>{if(!reveal){setSelected(skill.id);setOpened(skill.id);}}}/>;})}</div>{!visible.length?<p role="status">No matching skills.</p>:null}</>:!expanded?<DashboardEmpty title="No Selected Skills" description="Starting skills selected in the Character Forge will appear here." actionLabel={readOnly?undefined:"Open Skills"} onAction={readOnly?undefined:()=>onNavigate('skills')}/>:null}
    {openedSkill&&!expanded?<MasterySkillWindow key={openedSkill.id} skill={openedSkill} affinityContext={{campaignId,characterId:character.id,owner:!readOnly && firebaseService.currentUser()?.uid===character.ownerUid}} onClose={()=>setOpened(null)} onActivate={!readOnly&&combat?.active?()=>{const option=combat.options.find(row=>row.kind==='skill'&&row.name===openedSkill.name);if(option&&combat.editable&&!combat.busy){setOpened(null);combat.select(option);}}:undefined} techniqueCombat={readOnly?null:{active:combat?.active,options:combat?.options||[],unavailable:!activationEditable||!campaignId?'Technique activation requires a connected owner session.':combat?.active&&(!combat.editable||combat.busy)?'Combat activation unavailable.':'',review:option=>{if(combat?.active&&combat.editable&&!combat.busy&&!option.blocked){setOpened(null);combat.select(option);}}}} requestContext={!readOnly&&!combat?.active?{campaignId,characterId:character.id,editable:activationEditable&&Boolean(campaignId)}:null} activationUnavailable={!activationEditable||!campaignId?'Skill activation requires an active connected owner session.':combat?.active?(!combat.editable?'Combat activation unavailable.':combat.busy?'A combat action is in progress.':!combat.options.some(row=>row.kind==='skill'&&row.name===openedSkill.name)?'No combat action is defined for this skill.':''):''} trainingUnavailable={readOnly?"GM inspection is read-only. The character owner manages training and technique selection.":"Open the Skills tab to train or choose techniques."}/>:null}
  </DashboardPanel>;
}

function SpecialDamagePanel({ character, style }) {
  const soulDamage = soulDamageValue(character);
  const [hpCurrent, hpMaximum] = resourcePair(character.hp);
  return <DashboardPanel icon="soul" title="Special Damage" compact className="react-overview-special-damage" style={style}>
    <div className="react-special-damage-summary">
      <div className="react-special-damage-type"><span aria-hidden="true">S</span><div><b>Soul Damage</b><small>{soulDamage ? `${soulDamage} HP sealed` : 'No Soul Damage'}</small></div><strong>{soulDamage}</strong></div>
      <ResourceBar label="HP after Soul Damage" kind="hp" value={hpCurrent} maximum={hpMaximum} reserved={soulDamage} />
      <p className="react-special-damage-copy">Soul Damage cannot be restored by spells, enchantments, potions, or ordinary HP healing. It recovers only through time during a long rest.</p>
      {soulDamage ? <StatusPill tone="pending">Healing cap {soulHealingCap(character)} HP</StatusPill> : <StatusPill tone="success">Soul intact</StatusPill>}
    </div>
  </DashboardPanel>;
}

function RestRecoveryPanel({ campaignId, character, editable, busy, run, style }) {
  const soulDamage = soulDamageValue(character);
  const [showRecovery, setShowRecovery] = useState(false);
  const [recovery, setRecovery] = useState('');
  const takeRest = async (type, soulRecovery = 0) => run(() => firebaseService.takeRest(campaignId, character.id, type, { soulRecovery, source:'Character Dashboard',expectedSequence:Number(character.restState?.sequence || 0) }));
  const requestLongRest = () => {
    if(!soulDamage) return takeRest('long');
    setRecovery('');
    setShowRecovery(true);
  };
  const applyLongRest = async () => {
    if(!isManualNumber(recovery,{min:0,max:soulDamage,optional:true}))return;
    const result = await takeRest('long', manualNumber(recovery));
    if(result?.ok) setShowRecovery(false);
  };
  return <DashboardPanel icon="rest" title="Rest & Recovery" compact className="react-overview-rest" style={style}>
    <div className="react-rest-actions"><button disabled={!editable || busy || character.restState?.request?.status==='pending'} type="button" onClick={() => takeRest('short')}>Short Rest</button><button className="primary" disabled={!editable || busy || character.restState?.request?.status==='pending'} type="button" onClick={requestLongRest}>Request Long Rest</button></div>
    <p className="react-special-damage-copy">Long Rest requires GM approval. Remaining Soul Damage continues to cap HP.</p><RestRules character={character}/>{character.restState?.request?<p role="status">Long Rest: {character.restState.request.status}{character.restState.request.note?` — ${character.restState.request.note}`:''}</p>:null}
    {soulDamage ? <StatusPill tone="pending">{soulDamage} Soul Damage requires time</StatusPill> : <StatusPill tone="success">No Soul recovery required</StatusPill>}
    {showRecovery ? <Modal title="Long Rest Soul Recovery" eyebrow="Natural Recovery" busy={busy} onClose={() => setShowRecovery(false)} footer={<><button disabled={busy} type="button" onClick={() => setShowRecovery(false)}>Cancel</button><button className="primary" disabled={busy||!isManualNumber(recovery,{min:0,max:soulDamage,optional:true})} type="button" onClick={applyLongRest}>Request Long Rest</button></>}>
      <div className="react-soul-recovery-form">
        <p>Soul Damage can recover only through the natural passage of time. Enter the amount recovered during this long rest.</p>
        <ResourceBar label="Current Soul Damage" kind="hp" value={resourcePair(character.hp)[0]} maximum={resourcePair(character.hp)[1]} reserved={soulDamage} />
        <label>Soul Damage Recovered<ManualNumberInput autoFocus min="0" max={soulDamage} value={recovery} onChange={event => setRecovery(event.target.value)} /></label>
        <small>{soulDamage} Soul Damage currently recorded. The Soul Damage System or GM determines the natural recovery amount.</small>
      </div>
    </Modal> : null}
  </DashboardPanel>;
}

function SummaryPanels({ character, characters, partyWorkspace, onNavigate, only = '' }) {
  const currentQuests = openDashboardQuests(selectQuests(character, partyWorkspace)).slice(0,3);
  const journals = values(character.journal).slice().sort((left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0)).slice(0, 3);
  const party = Object.values(characters || {}).filter(member => member.id !== character.id).slice(0, 4);
  const panels = {
    quests:<DashboardPanel icon="quest" title="Current Quests" compact action={<button type="button" onClick={() => onNavigate('quest')}>Open Quest Log</button>}><div className="react-summary-list">{currentQuests.map(quest => <button key={quest.id} onClick={() => onNavigate('quest')}><b>{quest.name}</b><span>{quest.description || 'No quest summary recorded.'}</span></button>)}{!currentQuests.length ? <DashboardEmpty title="No Active Quests" description="Tracked campaign quests will appear here." /> : null}</div></DashboardPanel>,
    journal:<DashboardPanel icon="journal" title="Recent Journal" compact action={<button type="button" onClick={() => onNavigate('journal')}>Open Journal</button>}><div className="react-summary-list">{journals.map((entry, index) => <button key={entry.id || index} onClick={() => onNavigate('journal')}><b>{entry.title || 'Journal Entry'}</b><span>{entry.body || entry.text || ''}</span></button>)}{!journals.length ? <DashboardEmpty title="No Journal Entries" description="Session notes and discoveries will appear here." /> : null}</div></DashboardPanel>,
    party:<DashboardPanel icon="party" title="Party" compact action={<button type="button" onClick={() => onNavigate('party')}>Open Party</button>}><div className="react-dashboard-party-summary">{party.map(member => <button key={member.id} onClick={() => onNavigate('party')}><span>{member.image || member.portrait ? <img src={member.image || member.portrait} alt="" loading="lazy" decoding="async" /> : String(member.name || '?').charAt(0)}</span><b>{member.name}</b><small>{member.klass || member.class || 'Adventurer'} | Level {Number(member.level || 0)}</small></button>)}{!party.length ? <DashboardEmpty title="No Linked Party Members" description="Campaign party members will appear after they link a character." /> : null}</div></DashboardPanel>
  };
  if(only)return panels[only]||null;
  return <div className="react-dashboard-summary-grid">{panels.quests}{panels.journal}{panels.party}</div>;
}

export function PlayerDashboardOverview({ campaignId, campaign, character, characters, partyWorkspace, editable, abilityEditable=editable, canEditLayout=editable, isGM=false, sessionEditable=editable, clock={}, onNavigate, combat, resolvedSkills, rankReveal=null }) {
  const {message,busy,run}=useAsyncAction();
  const talents = unlockedClassTalents(character);
  const spells = knownSpells(character);
  const skills = resolvedSkills ?? selectedSkills(character);
  // Resource/condition clocks can refresh the reconciled character every second.
  // Layout preferences are independent of that clock: reuse the normalized
  // panel settings unless their saved Firestore preference data actually changes.
  const preferences = useMemo(
    () => normalizeDashboardPreferences({dashboardPreferences:character.dashboardPreferences}),
    [character.dashboardPreferences]
  );
  const saveQueue=useRef(Promise.resolve());
  const saveCanvas=nextCanvas=>{
    if(!canEditLayout)return Promise.resolve({ok:false,error:'Only the character owner can edit this canvas.'});
    const nextLayout={...preferences.dashboardLayout,
      playerCanvas:normalizePlayerCanvasLayout(nextCanvas)};
    // Retain the existing owned-character preference write and permission
    // checks. A serial queue avoids racing edits when moving several windows.
    const write=saveQueue.current.then(()=>
      firebaseService.updateDashboardPreferences(campaignId,character.id,{
        dashboardLayout:nextLayout
      }));
    saveQueue.current=write.catch(()=>{});
    return write;
  };
  const summary = id => <SummaryPanels character={character} characters={characters} partyWorkspace={partyWorkspace} onNavigate={onNavigate} only={id}/>;
  const shortcut = (title,description,tab) => <DashboardPanel icon="quick" title={title} compact><p className="react-help">{description}</p><button type="button" onClick={()=>onNavigate(tab)}>Open {title}</button></DashboardPanel>;
  const renderPanel=id=>{
    switch(id) {
      case 'armour':return <ArmourPanel character={character} onNavigate={onNavigate}/>;
      case 'quick':return <QuickItemsPanel campaignId={campaignId} character={character} editable={abilityEditable} combat={combat} busy={busy} onNavigate={onNavigate} run={run}/>;
      case 'talents':return <TalentSummary key={character.id} combat={combat} talents={talents} campaignId={campaignId} character={character} characters={characters} clock={clock} editable={abilityEditable} onNavigate={onNavigate}/>;
      case 'spells':return <SpellSummary combat={combat} campaignId={campaignId} character={character} spells={spells} editable={abilityEditable} busy={busy} onNavigate={onNavigate} run={run}/>;
      case 'skills':return <SkillsSummary activationEditable={abilityEditable} key={campaignId+':'+character.id} combat={combat} rankReveal={rankReveal} skills={skills} character={character} campaignId={campaignId} clock={clock} onNavigate={onNavigate}/>;
      case 'conditions':return <ConditionsPanel campaignId={campaignId} character={character} isGM={isGM} editable={abilityEditable} online={abilityEditable} clock={clock}/>;
      case 'effects':return <EffectsSummary character={character} clock={clock}/>;
      case 'specialDamage':return <SpecialDamagePanel character={character}/>;
      case 'rest':return <RestRecoveryPanel campaignId={campaignId} character={character} editable={abilityEditable} busy={busy} run={run}/>;
      case 'currency':return <CurrencyPanel character={character} campaign={campaign} editable={editable} onCurrencyChange={(currency,amount)=>run(()=>firebaseService.updateCurrency(campaignId,character.id,currency,amount,{source:'Character Dashboard Currency'}))} className="react-overview-currency"/>;
      case 'quests':case 'journal':case 'party':return summary(id);
      case 'combatOverview':return <PlayerCombatOverview character={character} combat={combat} onNavigate={onNavigate}/>;
      case 'explorationOverview':return <PlayerExplorationOverview campaign={campaign} partyWorkspace={partyWorkspace} character={character} onNavigate={onNavigate}/>;
      case 'questTracker':return <PlayerQuestTracker character={character} partyWorkspace={partyWorkspace} onNavigate={onNavigate}/>;
      case 'inventoryOverview':return <PlayerInventoryOverview character={character} onNavigate={onNavigate}/>;
      case 'battleMap':return campaignId?<PlayerBattleMapView campaignId={campaignId} encounter={clock.encounter} character={character}/>:null;
      case 'worldContext':return campaignId?<CalendarWeatherQuickPanel campaignId={campaignId}
        role="player" onNavigate={onNavigate}/>:null;
      case 'shortcutInventory':return shortcut('Inventory','View equipment, storage and consumables.','inventory');
      case 'shortcutQuest':return shortcut('Quest Log','Review active missions and objectives.','quest');
      case 'shortcutCharacter':return shortcut('Character Sheet','Review your character details and progression.','character');
      case 'shortcutSpells':return shortcut('Spellbook','Open known spells and casting details.','spells');
      case 'shortcutGallery':return shortcut('Gallery','Browse your character artwork.','gallery');
      case 'shortcutSettings':return shortcut('Dashboard Settings','Open player canvas settings.','settings');
      case 'activityLog':return <ActivityLog character={character}/>;
      default:return null;
    }
  };
  // Combat selectors are visibility overrides only. They do not alter the
  // player's saved hidden-window preferences or create duplicate panels.
  const forcedPanels=combat?.active?(
    combat.selector==='talent'?['talents']:
    combat.selector==='spell'?['spells']:
    ['skill','technique'].includes(combat.selector)?['skills']:[]
  ):[];
  return <>
    <CanvasWorkspace key={character.id+':player-main-canvas'}
      uid={firebaseService.currentUser()?.uid||''}
      campaignId={campaignId||'unassigned'}
      canvasScopeId={character.id}
      canvasConfig={PLAYER_DASHBOARD_CANVAS_CONFIG}
      layoutValue={preferences.dashboardLayout.playerCanvas}
      onSaveLayout={saveCanvas}
      canEditCanvas={canEditLayout}
      forcedPanelIds={forcedPanels}
      suppressedPanelIds={[...(preferences.hiddenInformationFields.includes('currency')?['currency']:[]),
        ...(!campaignId?['battleMap']:[])]}>
      {PLAYER_DASHBOARD_CANVAS_CONFIG.ids.map(id=><CombatCommandPanel id={id} key={id}>
        {renderPanel(id)}
      </CombatCommandPanel>)}
    </CanvasWorkspace>
    <p className="react-action-message" role="status">{message}</p>
  </>;
}

export default PlayerDashboardOverview;