/* Asteria Phase 3A Character Forge.
   Frontend-safe gameplay foundations connected to the universal compendium database. */
(function(){
  'use strict';

  const VERSION = 'asteria-character-forge-final';
  const STORE_KEY = 'asteria.phase3.gameplay.v1';
  const ATTRIBUTE_KEYS = ['strength','dexterity','agility','constitution','endurance','intelligence','wisdom','charisma','luck'];
  // Divine patronage is a conditional subpage of Class, never a numbered stage.
  const FORGE_STAGES = {
    Race:'Race & Family', Class:'Class & Multiclass', Appearance:'Identity & Appearance',
    Origin:'Origin & Background', Characteristics:'Characteristics', Magic:'Magic Elements', Skills:'Skills',
    'Affinity Rolls':'Skill & Magic Affinity', Languages:'Languages & Beliefs',
    Equipment:'Equipment & Currency', Review:'Review & Forge'
  };
  const FORGE_TABS = Object.keys(FORGE_STAGES).flatMap(tab => tab === 'Class' ? [tab, 'Patron'] : [tab]);
  const forgeStage = tab => tab === 'Patron' ? 'Class' : tab;
  const FORGE_CHARACTERISTICS = ATTRIBUTE_KEYS;
  const FORGE_STAT_LABELS = { strength:'STR', dexterity:'DEX', agility:'AGI', constitution:'CON', endurance:'END', intelligence:'INT', wisdom:'WIS', charisma:'CHA', luck:'LCK' };
  const statActivity = new WeakMap();
  const statState = d => {
    if(!statActivity.has(d))statActivity.set(d,{busy:new Set(),errors:new Map()});
    return statActivity.get(d);
  };
  const CARD_COLOUR_OPTIONS = ['#26d9ff','#9b5cff','#d94cff','#2fe68a','#d4a24a','#ef4444'];
  const MAX_CHARACTER_CLASSES = 2;
  const { CLASS_MAGIC_CATEGORY_SLOTS, CLASS_MAGIC_REQUIRED } = window.ASTERIA_MAGIC_LIBRARY || {};
  const CLASS_MAGIC_NOTES = {
    cleric:'One magical element slot must be patron-linked.',
    creed:'One magical element slot must be patron-linked.',
    inquisitor:'One magical element slot must be patron-linked.',
    paladin:'One magical element slot must be patron-linked.',
    sentinel:'One magical element slot must be patron-linked.',
    mancer:'Choose one selected element for affinity advantage. Other selected elements are treated as disadvantage.',
    druid:'Druid requires Earth Magic.',
    bloodhunter:'Blood Magic is required.',
    primal:'Chaos Magic is required.',
    reaper:'Death Magic is required.'
  };
  function magicLibrary(){
    return window.ASTERIA_MAGIC_LIBRARY || null;
  }
  function magicGroups(){
    const MAGIC_TYPE_GROUPS=magicLibrary()?.groups;
    if(MAGIC_TYPE_GROUPS?.length){
      return MAGIC_TYPE_GROUPS.map(group => ({
        label:group.label,
        elements:group.elements.map(element => ({ ...element, type:element.name }))
      }));
    }
    return [];
  }
  function magicInfoByName(name){
    const library = magicLibrary();
    const key = library?.slugFor?.(name);
    return (key && library.bySlug?.[key]) || magicGroups().flatMap(group => group.elements).find(element => element.name === name || element.type === name) || { name, label:String(name || '').replace(/\s+Magic$/i, ''), color:'#26d9ff', desc:'Magic information coming soon.' };
  }
  const CREATOR_STEPS = Object.keys(FORGE_STAGES);
  const SYSTEMS = [
    { id:'characterCreator', label:'Character Forge', tag:'Player', tabs:FORGE_TABS },
    { id:'characterSheet', label:'Character Sheet', tag:'Character', tabs:['Sheet','Inventory','Notes'] },
    { id:'appearanceBuilder', label:'Appearance Builder', tag:'Character', tabs:['Preview','Controls','Profile'] },
    { id:'talentTree', label:'Talent Tree Viewer', tag:'Progression', tabs:['Class Tree','Locked Talents','Planner'] },
    { id:'encounterBuilder', label:'Encounter Builder', tag:'GM', tabs:['Build','Creatures','Rewards'] },
    { id:'lootGenerator', label:'Loot Generator', tag:'GM', tabs:['Random Loot','Manual Loot','History'] },
    { id:'craftingSystem', label:'Crafting System', tag:'System', tabs:['Recipes','Ingredients','Checks'] },
    { id:'professionSystem', label:'Profession System', tag:'Campaign', tabs:['Progress','Recipes','GM Assign'] },
    { id:'partySystem', label:'Party System', tag:'Campaign', tabs:['Members','Shared Notes','Guild Bank'] },
    { id:'adventureGuild', label:'Adventure Guild', tag:'Guild', tabs:['Contracts','Rank','Bank'] },
    { id:'gmDashboard', label:'GM Campaign Tools', tag:'GM', tabs:['Overview','Encounters','World State'] }
  ];
  const FALLBACK_BACKGROUNDS = [
    { slug:'wanderer', title:'Wanderer', tags:['travel','survival'], skills:['Foraging','Survival'] },
    { slug:'apprentice', title:'Guild Apprentice', tags:['craft','city'], skills:['Foraging'] },
    { slug:'outcast', title:'Outcast', tags:['street','shadow'], skills:['Stealth'] },
    { slug:'scholar', title:'Scholar', tags:['study','lore'], skills:['Arcana'] }
  ];
  const SKILL_RANKS = ['Novice','Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster'];
  // The shared AFFINITY_RANKS are also used by the trusted Forge action.
  const AFFINITY_RANKS = kind=>window.AsteriaForgeSkills.affinity.charts[kind];

  let state = loadState();
  let activeSystem = 'characterCreator';
  let activeTab = '';
  let forgeMode = 'hub';
  let forgeDetailEntry = null;
  let draftOwner = '';
  let forgeSaving = false;
  let forgeNotice = '';
  let forgeFocus = '';
  const forgePanels = {nav:false,preview:false};
  const forgeCompact = window.matchMedia?.('(max-width: 1100px)');
  let originalOpenDashboard = null;
  let originalWorkspaceEntries = null;

  function byId(id){ return document.getElementById(id); }
  function qsa(selector, root=document){ return Array.from(root.querySelectorAll(selector)); }
  function esc(value){ return String(value ?? '').replace(/[&<>"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[char])); }
  function slug(value){ return String(value || '').trim().toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'') || 'entry'; }
  function array(value){ return Array.isArray(value) ? value.filter(Boolean) : (value ? [value] : []); }
  function titleCase(value){ return String(value || '').replace(/[-_]+/g,' ').replace(/\b\w/g, char => char.toUpperCase()).trim(); }
  function now(){ return new Date().toISOString(); }
  function currentUserKey(){
    const session = window.AsteriaAuthBridge?.getSession?.() || window.session || {};
    return session.uid || session.account || session.email || 'local-player';
  }
  function isGMMode(){
    const session = window.AsteriaAuthBridge?.getSession?.() || window.session || {};
    return document.body?.dataset?.role === 'gm' || session.role === 'gm' || byId('gm')?.classList.contains('show');
  }
  function accountCharacterIds(){
    if(window.AsteriaFirebase && !window.AsteriaFirebase.isReady?.()) return [];
    const uid = window.AsteriaFirebase?.getUser?.()?.uid ||
      (!window.AsteriaFirebase ? window.session?.uid : '');
    return window.AsteriaCharacterAccess?.ownedIds(window.chars, uid) || [];
  }

  function activeCampaign(){
    const index = Number(window.activeCampaign || 0);
    return (window.campaigns || [])[index] || (window.campaigns || [])[0] || null;
  }
  function selectedCharacterId(){
    return window.session?.character || window.selected || Object.keys(window.chars || {})[0] || '';
  }
  function selectedCharacter(){
    const id = selectedCharacterId();
    return id ? Object.assign({ id }, window.chars?.[id] || {}) : null;
  }

  function defaultState(){
    return {
      version:VERSION,
      drafts:{
        characterCreator:{
          activeTab:'Race',
          editCharacterId:'',
          lockedClassSlug:'',
          raceSlug:'',
          forgeRaceFamily:null,
          visited:[],
          classSlug:'',
          classMode:'single',
          extraClassSlugs:[],
          activePatronClassSlug:'',
          patronChoices:{},
          previewTier:1,
          classCategory:'',
          originSlug:'',socialClass:'',
          backgroundSlug:'',
          equipmentPackSlug:'',
          cardColour:CARD_COLOUR_OPTIONS[0],
          attributes:Object.fromEntries(ATTRIBUTE_KEYS.map(key => [key, 10])),
          characteristics:{},characteristicRolls:{},
          magicTypes:[],
          patronMagicType:'', patronMagicTypes:{}, patronMagicOwners:{}, forgeSequence:11,
          classPatrons:{},
          mancerAdvantageMagicType:'',
          affinityRolls:{ magic:{}, skills:{} },
          forgeSearch:{ race:'', class:'', patron:'', skill:'' },
          skillCategory:'',
          skills:[],
          equipment:[],
          appearance:{},
          origin:{
            birthplace:'',
            history:'',
            backstory:'',
            personality:'',
            goals:'',
            ideals:'',
            flaws:'',
            notes:''
          },
          family_tree:{
            father:'',
            mother:'',
            siblings:'',
            partner:'',
            children:''
          },
          details:{ name:'', nickname:'', age:'', gender:'', pronouns:'' }
        }
      },
      characters:{},
      parties:{},
      encounters:{
        active:{
          id:'encounter-local',
          name:'New Encounter',
          partySize:4,
          partyLevel:1,
          biome:'',
          threatTier:'',
          difficulty:'Standard',
          creatures:[],
          notes:'',
          xp:0,
          lootPreview:[]
        }
      },
      lootRolls:[],
      crafting:{
        recipes:[],
        activeRecipe:null
      },
      professions:{},
      guild:{
        rank:'Unregistered',
        reputation:0,
        contracts:[],
        bounties:[],
        notices:[],
        guildBank:{ coins:{ copper:0, silver:0, gold:0 }, items:[] }
      },
      worldState:{ loreUnlocks:[], npcNotes:[], sessionLogs:[], gmNotes:'' },
      party:{ sharedNotes:'', chat:[], sharedInventory:[], questLog:[], sessionHistory:[] }
    };
  }

  function loadState(){
    try {
      return Object.assign(defaultState(), JSON.parse(localStorage.getItem(STORE_KEY) || '{}'));
    } catch {
      return defaultState();
    }
  }

  // A device draft has no side effects on account, campaign or character saves.
  function forgeOwner(){
    return window.AsteriaFirebase?.getUser?.()?.uid || currentUserKey();
  }

  function draftKey(id = ''){
    return STORE_KEY + '.draft.' + JSON.stringify([draftOwner,id]);
  }

  function restoreForgeSequence(saved){
    if(saved.forgeSequence===11)return saved;
    // Old indexes included Magic after Class and sometimes included Patron.
    const old=['Race','Class',...(Object.keys(saved.classPatrons || {}).length?['Patron']:[]),
      'Magic','Appearance','Origin','Characteristics','Skills','Affinity Rolls','Languages','Equipment','Review'];
    const tab=old.includes(saved.activeTab)?saved.activeTab:old[Number(saved.step)] || 'Race';
    saved.activeTab=tab;
    saved.forgeSequence=11;
    delete saved.returnToAffinity;
    return saved;
  }

  function restoreLocalDraft(id = ''){
    draftOwner = forgeOwner();
    forgeNotice = '';
    forgeDetailEntry = null;
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey(id)) || 'null');
      if(saved && saved.editCharacterId === id && (!id || accountCharacterIds().includes(id))){
        if(id && saved.sourceRevision !== undefined && saved.sourceRevision !== Number(window.chars[id].coreRevision || 0)){
          forgeNotice = 'Your character changed since the draft was saved. Showing the current sheet.';
          return null;
        }
        forgeNotice = 'Resumed the draft saved on this device.';
        return Object.assign(defaultState().drafts.characterCreator,restoreForgeSequence(saved));
      }
      const legacy = state.drafts?.characterCreator;
      if(!id && !legacy?.editCharacterId && legacy?.raceSlug &&
         (legacy.ownerUid === draftOwner || (!legacy.ownerUid && draftOwner === 'local-player'))){
        forgeNotice = 'Resumed your local draft.';
        return restoreForgeSequence(legacy);
      }
    } catch {
      forgeNotice = 'The local draft could not be read.';
    }
    return null;
  }

  function persistForgeDraft(){
    if(activeSystem === 'appearanceBuilder') return saveState('appearance-change');
    const d = state.drafts.characterCreator;
    try {
      if(draftOwner !== forgeOwner()) throw Error('Account changed');
      d.ownerUid = draftOwner;
      const key = draftKey(d.editCharacterId);
      const data = JSON.stringify(d);
      localStorage.setItem(key,data);
      if(localStorage.getItem(key) !== data) throw Error('Storage unavailable');
      return true;
    } catch {
      const message = 'Draft could not be saved on this device. Keep this page open and check your account and browser storage.';
      const status = byId('forgeDraftStatus');
      if(status) status.textContent = message;
      window.toast?.(message);
      return false;
    }
  }


  // Only explicit Save Draft and Exit publish to the account. Keystrokes
  // stay in the device recovery slot until the user saves or leaves.
  const draftWrites=new WeakMap();
  const draftLocation=d=>d.editCharacterId?'edit-'+d.editCharacterId:'new';
  function draftMessage(d,text){
    if(d!==state.drafts.characterCreator || d.ownerUid!==forgeOwner())return;
    const status=byId('forgeDraftStatus');
    if(status)status.textContent=text;
    window.toast?.(text);
  }
  function syncForgeDraft(d){
    const api=window.AsteriaFirebase;
    if(!api?.saveForgeDraft || !api.isReady?.() || !api.getUser?.()?.uid){
      draftMessage(d,'Draft saved on this device.');
      return;
    }
    const task=(draftWrites.get(d) || Promise.resolve()).then(async()=>{
      if(d!==state.drafts.characterCreator || d.ownerUid!==forgeOwner())return;
      if(!d.editCharacterId)d.originCreationId ||= window.crypto.randomUUID();
      const slot=draftLocation(d),owner=d.ownerUid;
      const next=await api.saveForgeDraft(slot,d,Number(d.cloudRevision || 0));
      if(d!==state.drafts.characterCreator || owner!==forgeOwner())return;
      d.cloudRevision=next;
      persistForgeDraft();
      draftMessage(d,'Draft saved to your account.');
    }).catch(error=>draftMessage(d,'Saved on this device only. '+(error.message || 'Account sync unavailable.')));
    draftWrites.set(d,task);
    return task;
  }

  function decodeForgeDraft(record,id,owner){
    if(!record || record.ownerUid!==owner)return null;
    const saved=JSON.parse(record.payload,(key,value)=>['__proto__','constructor','prototype'].includes(key)?undefined:value);
    if(!saved || saved.ownerUid!==owner || saved.editCharacterId!==id || saved.pendingCreation ||
        !saved.details || !saved.appearance || !saved.origin || !Array.isArray(saved.skills) ||
        !FORGE_TABS.includes(saved.activeTab) || record.characterId!==(id || saved.originCreationId))return null;
    if(id && (!accountCharacterIds().includes(id) || saved.sourceRevision!==Number(window.chars[id].coreRevision || 0)))return null;
    if(!id && window.chars?.[record.characterId])return null;
    if(id){
      // A private draft is untrusted input. Reopen only editable fields over
      // the freshly loaded owner sheet, never draft progression or patrons.
      const {details,appearance,origin,family_tree,storyDirty,activeTab}=saved;
      return {...state.drafts.characterCreator,details,appearance,origin,family_tree,storyDirty,activeTab,cloudRevision:record.revision};
    }
    return {...defaultState().drafts.characterCreator,...restoreForgeSequence(saved),cloudRevision:record.revision};
  }
  async function restoreAccountDraft(d,local){
    const api=window.AsteriaFirebase,owner=draftOwner,id=d.editCharacterId;
    if(!api?.loadForgeDraft || !api.isReady?.() || !api.getUser?.()?.uid)return;
    const before=JSON.stringify(d);
    const current=()=>owner===forgeOwner() && d===state.drafts.characterCreator && forgeMode==='create' && !forgeSaving;
    try{
      const record=await api.loadForgeDraft(draftLocation(d));
      if(!current() || !record || record.revision<=Number(d.cloudRevision || 0) && record.characterId===(id || d.originCreationId))return;
      const restored=decodeForgeDraft(record,id,owner);
      if(!restored)return;
      if(local || before!==JSON.stringify(d)){
        if(!window.confirm('There is another saved account draft. Load it instead of the draft on this device? Cancel keeps this device’s draft. Use Save Draft to replace the account copy.')){
          d.cloudRevision=record.revision;
          persistForgeDraft();
          return;
        }
      }
      state.drafts.characterCreator=restored;
      activeTab=restored.activeTab;
      forgeNotice='Resumed your account draft.';
      persistForgeDraft();
      render();
    }catch{
      if(current())draftMessage(d,'Account draft unavailable. Using this device only.');
    }
  }
  function resumeMarkup(saved){
    return `<article class="rf-unfinished"><strong>${esc(saved.details?.name || 'Unnamed Character')} · Unfinished</strong>
      <button type="button" data-forge-new-character>Resume Draft</button></article>`;
  }
  async function showAccountDraft(root){
    const slot=root.querySelector('[data-forge-resume]');
    const api=window.AsteriaFirebase,owner=forgeOwner();
    if(!slot || slot.children.length || !api?.loadForgeDraft || !api.getUser?.()?.uid || !api.isReady?.())return;
    try{
      const record=await api.loadForgeDraft('new');
      if(!slot.isConnected || owner!==forgeOwner() || forgeMode!=='hub')return;
      const saved=decodeForgeDraft(record,'',owner);
      if(saved?.raceSlug)slot.innerHTML=resumeMarkup(saved);
    }catch{ /* The local gallery remains available offline. */ }
  }
  function unfinishedCard(){
    const owner=forgeOwner();
    try{
      const saved=JSON.parse(localStorage.getItem(STORE_KEY+'.draft.'+JSON.stringify([owner,''])) || 'null');
      if(!saved?.raceSlug || saved.ownerUid!==owner || saved.editCharacterId || window.chars?.[saved.originCreationId])return '';
      return resumeMarkup(saved);
    }catch{return '';}
  }


  function saveState(reason = 'phase3-save'){
    state.version = VERSION;
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    window.saveAsteriaState?.();
    window.saveAccountState?.();
    window.AsteriaDataSync?.scheduleSave?.(reason);
    return state;
  }

  function databaseEntries(domain){
    const api = window.AsteriaUniversalCompendium;
    const list = typeof api?.entries === 'function' ? api.entries() : array(window.ASTERIA_UNIVERSAL_COMPENDIUM_INDEX?.entries);
    return list.filter(entry => entry.domain === domain || entry.type === domain).sort((a,b) => String(a.title || a.name).localeCompare(String(b.title || b.name)));
  }

  function metadataValue(entry, keys){
    const metadata = entry?.metadata || {};
    const filters = entry?.filters || {};
    for(const key of keys){
      if(metadata[key] !== undefined && metadata[key] !== null && metadata[key] !== '') return metadata[key];
      if(filters[key] !== undefined && filters[key] !== null && filters[key] !== '') return filters[key];
    }
    return '';
  }

  function isPublicPlayerEntry(entry){
    const visibility = String(entry?.visibility || entry?.metadata?.visibility || '').toLowerCase();
    const status = String(entry?.metadata?.status || entry?.metadata?.availability || '').toLowerCase();
    return !entry?.gmOnly && !visibility.includes('gm') && !status.includes('gm') && !status.includes('hidden');
  }

  function isPlayableEntry(entry){
    const playable = metadataValue(entry, ['playable']);
    const availability = String(metadataValue(entry, ['availability']) || '').toLowerCase();
    return playable === true || String(playable).toLowerCase() === 'true' || availability === 'playable' || availability === 'true';
  }

  function normaliseForgeEntry(domain, entry){
    const title = entry?.title || entry?.name || 'Untitled';
    const path = array(entry?.categoryPath || entry?.path);
    const metadata = Object.assign({}, entry?.metadata || {}, entry || {});
    const filters = Object.assign({}, entry?.filters || {}, {
      category:entry?.category || path[path.length - 1] || titleCase(domain),
      primaryCategory:entry?.primaryCategory || path[0] || '',
      role:entry?.role || entry?.metadata?.role || '',
      difficulty:entry?.difficulty || entry?.metadata?.difficulty || '',
      size:entry?.size || entry?.metadata?.size || ''
    });
    return Object.assign({}, entry || {}, {
      domain,
      type:domain,
      title,
      name:title,
      slug:slug(entry?.slug || title),
      categoryPath:path,
      path,
      category:entry?.category || path[path.length - 1] || titleCase(domain),
      summary:entry?.summary || entry?.role || entry?.notes || entry?.metadata?.summary || 'Information coming soon.',
      metadata,
      filters,
      imagePath:entry?.imagePath || entry?.image || '',
      images:entry?.images || {},
      tags:array(entry?.tags || entry?.metadata?.tags)
    });
  }

  function characteristicKey(value){
    return window.AsteriaForgeStats.characteristicKey(value);
  }

  function raceCharacteristicRulesFor(entry){
    return window.AsteriaForgeStats.raceRules(entry);
  }


  function raceInfoPayloadForEntry(entry){
    const metadata = entry?.metadata || {};
    const pick = (...keys) => {
      for(const key of keys){
        const value = metadata[key] ?? entry?.[key];
        if(value !== undefined && value !== null && value !== '') return value;
      }
      return '';
    };
    return {
      title:entry?.title || entry?.name || '',
      featuresMarkdown:pick('racialFeaturesMarkdown','racial_features_markdown'),
      traitsMarkdown:pick('racialTraitsMarkdown','racial_traits_markdown'),
      movementMarkdown:pick('racialMovementMarkdown','racial_movement_markdown'),
      bonusesMarkdown:pick('racialBonusesMarkdown','racial_bonuses_markdown','racialDrawbacksMarkdown','racial_drawbacks_markdown'),
      loreMarkdown:pick('loreMarkdown','lore_markdown'),
      overviewMarkdown:pick('overviewMarkdown','overview_markdown'),
      traits:array(pick('racialTraits','racial_traits')),
      characteristicRows:array(pick('characteristicRows','characteristic_rows')),
      statRolls:pick('statRolls','stat_rolls','characteristicStatRolls','characteristic_stat_rolls') || {},
      rollModifiers:pick('rollModifiers','roll_modifiers','characteristicModifiers','characteristic_modifiers') || {},
      tierCaps:pick('tierCaps','tier_caps','characteristicTierCaps','characteristic_tier_caps') || {},
      movement:pick('movement'),
      senses:pick('senses'),
      languages:pick('languages'),
      magicAffinity:pick('magicAffinity','magic_affinity'),
      naturalAC:window.AsteriaArmour?.resolveNaturalAC?.({race:entry})?.value ?? Math.max(1,Math.min(12,Number(pick('naturalAC','natural_ac','NAC','Neutral AC') || 1))),
      naturalACSource:window.AsteriaArmour?.resolveNaturalAC?.({race:entry})?.source || pick('naturalACSource') || 'fallback'
    };
  }

  function armourPreviewForDraft(d = draft()){
    const raceEntry=entryBySlug('race',d.raceSlug);
    if(establishedSheet(d) && window.AsteriaArmour?.calculateCharacterAC){
      return window.AsteriaArmour.calculateCharacterAC({...window.chars[d.editCharacterId],race:raceEntry});
    }
    const naturalAC=raceInfoPayloadForEntry(raceEntry).naturalAC;
    const character={race:raceEntry,naturalAC,raceData:raceInfoPayloadForEntry(raceEntry),inventory:[],equipment:{}};
    return window.AsteriaArmour?.calculateCharacterAC?.(character)||{naturalAC,armourAC:0,armourTypeSetBonus:0,modifierTotal:0,rawAC:naturalAC,finalAC:naturalAC,validation:{errors:[],warnings:[]}};
  }

  function savedForgeStats(character){
    if(!character) return null;
    const sheet = character.character || {};
    const race = sheet.race?.slug || character.raceSlug || slug(character.race?.title || character.race || sheet.race?.title);
    const final = normalizedCharacteristics(character.characteristics || sheet.characteristics);
    const rules = raceCharacteristicRulesFor(entryBySlug('race',race));
    const base = Object.fromEntries(FORGE_CHARACTERISTICS.map(key => [key,character.characteristicRolls?.[key]?.value ?? Math.max(0,final[key]-rules.modifiers[key])]));
    return {race,base,final};
  }

  function establishedSheet(d){
    return !d.pendingCreation && d.editCharacterId ? window.chars?.[d.editCharacterId] : null;
  }

  function characteristicIssue(d){
    if(establishedSheet(d))return '';
    if(!window.AsteriaForgeStats)return 'Loading characteristic rules…';
    const rules=raceCharacteristicRulesFor(entryBySlug('race',d.raceSlug));
    return window.AsteriaForgeStats.issue(d,rules);
  }

  function finalForgeCharacteristics(d=draft()){
    const saved=establishedSheet(d);
    if(saved)return savedForgeStats(saved).final;
    const rules=raceCharacteristicRulesFor(entryBySlug('race',d.raceSlug));
    return Object.fromEntries(FORGE_CHARACTERISTICS.map(key=>[key,
      window.AsteriaForgeStats.finalValue(d.characteristics[key],rules,key)]));
  }

  function signed(value){
    const numeric = Number(value || 0);
    return numeric > 0 ? `+${numeric}` : String(numeric);
  }

  function compendiumEntriesForDomain(domain){
    if(domain === 'race'){
      const list = typeof window.AsteriaRaceCompendium?.entries === 'function' ? window.AsteriaRaceCompendium.entries() : [];
      return list.map(entry => normaliseForgeEntry('race', entry));
    }
    if(domain === 'class'){
      const list = typeof window.AsteriaCodexCompendium?.classEntries === 'function' ? window.AsteriaCodexCompendium.classEntries() : [];
      return list.map(entry => normaliseForgeEntry('class', entry));
    }
    return [];
  }

  // Registry definitions are immutable after hydration. Do not cache partial entries.
  const forgeCatalogue = new Map();
  function forgeDatabaseEntries(domain){
    const loaded = window.AsteriaContent?.domainsReady?.([domain]);
    if(!loaded || (domain !== 'race' && domain !== 'class')) return readForgeEntries(domain);
    if(!forgeCatalogue.has(domain)) forgeCatalogue.set(domain,readForgeEntries(domain));
    return forgeCatalogue.get(domain);
  }

  function readForgeEntries(domain){
    const universal = () => databaseEntries(domain).map(entry => normaliseForgeEntry(domain, entry)).filter(isPublicPlayerEntry);
    if(domain === 'race'){
      let entries = compendiumEntriesForDomain('race').filter(isPublicPlayerEntry);
      if(!entries.length) entries = universal();
      // Public races default to playable unless the catalogue explicitly opts out.
      return entries.filter(entry => !/^(false|no|0)$/i.test(String(metadataValue(entry,['playable']))) &&
        !/^(non[- ]?playable|unavailable|disabled|npc|false)$/i.test(String(metadataValue(entry,['availability']))))
        .map(entry => Object.assign({}, entry, { playable:true, availability:'playable' }))
        .sort((a,b) => String(a.title).localeCompare(String(b.title)));
    }
    if(domain === 'class'){
      let entries = compendiumEntriesForDomain('class').filter(isPublicPlayerEntry);
      if(!entries.length) entries = universal();
      const playable = entries.filter(entry => (isPlayableEntry(entry) || metadataValue(entry,['playable']) === '') &&
        !/^(false|no|0|non[- ]?playable|unavailable|disabled|npc|private)$/i.test(String(metadataValue(entry,['availability']))) &&
        entry.visibility !== 'private');
      return playable.sort((a,b) => String(a.title).localeCompare(String(b.title)));
    }
    return universal();
  }

  function entryCategory(entry, fallback = ''){
    const path = array(entry?.categoryPath || entry?.path);
    return metadataValue(entry, ['raceCategory','race_category','classCategory','class_category','category']) || entry?.category || path[path.length - 1] || path[0] || fallback;
  }

  function entryImage(entry, kind = ''){
    if(!entry) return '';
    if(kind === 'class') return entry.images?.symbol || entry.imagePath || entry.image || entry.images?.image || '';
    return entry.imagePath || entry.image || entry.images?.female || entry.images?.male || entry.images?.image || entry.images?.portrait || entry.images?.artwork || entry.images?.symbol || '';
  }

  function renderMarkdown(markdown){
    const body = String(markdown || '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
    if(typeof window.mdToHtml === 'function') return window.mdToHtml(body);
    return body
      .split(/\r?\n{2,}/)
      .map(block => {
        const heading = block.match(/^(#{1,4})\s+(.+)$/);
        if(heading) return `<h${Math.min(6, heading[1].length + 1)}>${esc(heading[2])}</h${Math.min(6, heading[1].length + 1)}>`;
        if(/^[-*]\s+/m.test(block)) return `<ul>${block.split(/\r?\n/).filter(Boolean).map(line => `<li>${esc(line.replace(/^[-*]\s+/, ''))}</li>`).join('')}</ul>`;
        return `<p>${esc(block)}</p>`;
      })
      .join('');
  }

  function forgeTabsForDraft(d = state.drafts?.characterCreator || {}){
    return religiousClassSelections(d).length ? FORGE_TABS.slice() : FORGE_TABS.filter(tab => tab !== 'Patron');
  }

  function tabIndex(tab = activeTab, d = state.drafts?.characterCreator || {}){
    return Math.max(0, forgeTabsForDraft(d).indexOf(tab));
  }

  function firstEntry(domain){
    return (domain === 'race' || domain === 'class' ? forgeDatabaseEntries(domain) : databaseEntries(domain))[0] || null;
  }

  function entryBySlug(domain, slugValue){
    if(!slugValue) return null;
    if(domain === 'item' && window.AsteriaContent) return window.AsteriaContent.item(slugValue);
    const key = slug(slugValue);
    const source = domain === 'race' || domain === 'class' ? forgeDatabaseEntries(domain) : databaseEntries(domain);
    return source.find(entry => entry.slug === key || slug(entry.title || entry.name) === key) || null;
  }

  function classEntryFromValue(value){
    const key = slug(value);
    if(!key) return null;
    return forgeDatabaseEntries('class').find(entry => entry.slug === key || slug(entry.title || entry.name) === key) || null;
  }

  function classSlugFromValue(value){
    if(!value) return '';
    return classEntryFromValue(value)?.slug || slug(value);
  }

  function classSlugsFromDraft(d){
    const primary = classSlugFromValue(d.classSlug || d.lockedClassSlug);
    const extra = d.classMode === 'multi' ? array(d.extraClassSlugs).map(classSlugFromValue).filter(Boolean).filter(value => value !== primary) : [];
    return Array.from(new Set([primary, ...extra].filter(Boolean))).slice(0, MAX_CHARACTER_CLASSES);
  }

  function classEntriesFromDraft(d){
    return classSlugsFromDraft(d).map(slugValue => entryBySlug('class', slugValue)).filter(Boolean);
  }

  function classDisplayNameFromDraft(d){
    const names = classEntriesFromDraft(d).map(entry => entry.title);
    return names.length ? names.join(' / ') : classNameFromDraft(d);
  }

  function safeCardColour(value){
    const colour = String(value || '').trim();
    return /^#[0-9a-f]{6}$/i.test(colour) ? colour.toLowerCase() : CARD_COLOUR_OPTIONS[0];
  }

  function classNameFromDraft(draft){
    return entryBySlug('class', draft.classSlug)?.title || draft.classSlug || '';
  }

  function classKeyFromEntry(entry, fallbackTitle = ''){
    const trees = window.asteriaClassTalentTrees || window.AsteriaProgressionUI?.asteriaClassTalentTrees || {};
    const raw = [entry?.slug, entry?.metadata?.slug, entry?.title, entry?.name, fallbackTitle].filter(Boolean);
    const candidates = [];
    raw.forEach(value => {
      const key = slug(value);
      if(key){
        candidates.push(key);
        candidates.push(key.replace(/-/g, ''));
      }
    });
    return candidates.find(key => trees[key]) || candidates[0] || '';
  }

  function classInfoFromEntry(entry, title = '', key = ''){
    return {
      slug:entry?.slug || slug(title),
      key,
      title:title || entry?.title || '',
      category:metadataValue(entry, ['classCategory','class_category','category']) || entry?.category || array(entry?.categoryPath)[0] || '',
      role:metadataValue(entry, ['role']) || '',
      primaryStat:metadataValue(entry, ['primaryStat','primary_stat']) || '',
      secondaryStat:metadataValue(entry, ['secondaryStat','secondary_stat']) || '',
      combatStyle:metadataValue(entry, ['combatStyle','combat_style']) || '',
      magicType:metadataValue(entry, ['magicType','magic_type']) || '',
      difficulty:metadataValue(entry, ['difficulty']) || ''
    };
  }

  function classMagicCategoryKey(entry){
    return slug(metadataValue(entry, ['classCategory','class_category','category']) || entry?.category || array(entry?.categoryPath)[0] || '');
  }

  function classMagicBaseSlots(entry){
    return CLASS_MAGIC_CATEGORY_SLOTS[classMagicCategoryKey(entry)] || 1;
  }

  function isReligiousClassEntry(entry){
    return classMagicCategoryKey(entry) === 'religious-classes';
  }

  // Theology contains pantheon pages as well as gods. Never offer a group
  // overview as a patron, even if it shares the same public category.
  function theologyEntries(){
    return databaseEntries('religion').filter(entry =>
      String(entry.sourcePath || '').replace(/\\/g, '/').toLowerCase().startsWith('content/theology/') &&
      isPublicPlayerEntry(entry) && !/^(private|hidden)$/i.test(entry.visibility || entry.metadata?.visibility));
  }

  function isPantheon(entry){
    return ['pantheon','court'].includes(entry.metadata?.type) || array(entry.tags || entry.metadata?.tags).includes('pantheon') ||
      /^pantheons$/i.test(entry.category);
  }

  function patronCategory(entry){
    return metadataValue(entry, ['pantheon','court']) || (isPantheon(entry) ? entry.title : entry.category);
  }

  function patronDatabaseEntries(){
    return theologyEntries().filter(entry => !isPantheon(entry) && patronCategory(entry) &&
      (['theology','god','deity'].includes(entry.metadata?.type) || array(entry.tags).some(tag => ['god','deity'].includes(tag))));
  }

  function patronGroups(){
    const pages = new Map(theologyEntries().filter(isPantheon).map(entry => [patronCategory(entry),entry]));
    const groups = new Map();
    for(const entry of patronDatabaseEntries()){
      const name = patronCategory(entry);
      if(!groups.has(name)) groups.set(name,{name,page:pages.get(name),deities:[]});
      groups.get(name).deities.push(entry);
    }
    return [...groups.values()];
  }

  // Only explicit Compendium constraints apply. A local draft is never evidence
  // of GM approval. Existing, adjudicated relationships are read-only in Forge.
  function patronRestriction(item,entry,d,group){
    if(!entry || !group || !group.deities.includes(entry)) return 'Unavailable';
    for(const record of [group.page,entry]){
      if(!record) continue;
      const meta = record.metadata || {};
      if(meta.available === false || meta.playable === false || /^(unavailable|disabled|npc|hidden)$/i.test(meta.availability || meta.status)) return 'Unavailable';
      if(meta.gmApprovalRequired || meta.requiresGMApproval || meta.restricted || /restricted|gm approval/i.test(meta.availability || meta.status)) return 'Requires GM approval';
      if(meta.allowedClasses?.length && !array(meta.allowedClasses).map(slug).includes(item.slug)) return 'Unavailable to this class';
    }
    const rules = item.entry.metadata || {};
    if(rules.allowedPantheons?.length && !array(rules.allowedPantheons).map(slug).includes(slug(group.name))) return 'Unavailable to this class';
    if(rules.allowedPatrons?.length && !array(rules.allowedPatrons).map(slug).includes(entry.slug)) return 'Unavailable to this class';
    for(const [key,value] of Object.entries(d.classPatrons || {})){
      if(key === item.slug || value === entry.slug) continue;
      const other = patronEntryBySlug(value);
      const conflicts = record => array(record?.metadata?.incompatiblePatrons || record?.metadata?.incompatibleDeities).map(slug);
      if(conflicts(entry).includes(value) || conflicts(other).includes(entry.slug)) return 'Conflicting patrons require GM approval';
    }
    return '';
  }

  function validPatron(item,value,d,groups = patronGroups()){
    if(!value) return false;
    const group = groups.find(g => g.deities.some(entry => entry.slug === value));
    const entry = group?.deities.find(record => record.slug === value);
    return Boolean(entry && !patronRestriction(item,entry,d,group));
  }

  function activePatronClass(d){
    const religious = religiousClassSelections(d);
    return religious.find(item => item.slug === d.activePatronClassSlug) ||
      religious.find(item => !d.classPatrons?.[item.slug]) || religious[0];
  }

  function patronChoice(d,item){
    const choice = d.patronChoices?.[item.slug];
    if(choice) return choice;
    const entry = patronEntryBySlug(d.classPatrons?.[item.slug]);
    return {category:entry ? patronCategory(entry) : '',candidate:entry?.slug || ''};
  }


  function classPatronKey(entry){
    return classSlugFromValue(entry?.slug || entry?.title || entry?.name);
  }

  function religiousClassSelections(d = draft()){
    return classSlugsFromDraft(d)
      .map((slugValue, index) => {
        const entry = entryBySlug('class', slugValue);
        if(!entry || !isReligiousClassEntry(entry)) return null;
        return {
        entry,
        slug:classPatronKey(entry),
        title:entry.title || entry.name || 'Religious Class',
        role:index === 0 ? 'Primary' : 'Secondary'
        };
      })
      .filter(Boolean);
  }

  function syncReligiousClassPatrons(d = draft()){
    d.classPatrons = d.classPatrons && typeof d.classPatrons === 'object' && !Array.isArray(d.classPatrons) ? d.classPatrons : {};
    if(d.editCharacterId) return d.classPatrons;
    const allowed = new Set(religiousClassSelections(d).map(item => item.slug));
    d.patronChoices ||= {};
    for(const key of Object.keys(d.patronChoices)) if(!allowed.has(key)) delete d.patronChoices[key];
    if(!allowed.has(d.activePatronClassSlug)) d.activePatronClassSlug = '';
    Object.keys(d.classPatrons).forEach(key => {
      if(!allowed.has(key)) delete d.classPatrons[key];
    });
    return d.classPatrons;
  }

  function patronEntryBySlug(slugValue){
    const key = slug(slugValue);
    if(!key) return null;
    return patronDatabaseEntries().find(entry => entry.slug === key || slug(entry.title || entry.name) === key) || null;
  }

  function patronTitleLine(entry){
    if(!entry) return '';
    return forgeText(metadataValue(entry, ['deityTitle','deity_title','divineDomain','divine_domain']));
  }

  function classPatronRecordsForDraft(d = draft()){
    const patrons = d.classPatrons || {};
    return religiousClassSelections(d).map(item => {
      const patronSlug = patrons[item.slug] || '';
      const patronEntry = patronEntryBySlug(patronSlug);
      return {
        classSlug:item.slug,
        className:item.title,
        classRole:item.role,
        patronSlug:patronEntry?.slug || patronSlug,
        patronName:patronEntry?.title || patronEntry?.name || patronSlug,
        patronDomain:patronTitleLine(patronEntry)
      };
    }).filter(record => record.patronSlug || record.patronName);
  }

  function classPatronMapFrom(value){
    if(value && typeof value === 'object' && !Array.isArray(value)) return Object.assign({}, value);
    if(Array.isArray(value)) {
      return Object.fromEntries(value
        .map(record => [record.classSlug || record.class || record.className, record.patronSlug || record.patron || record.patronName])
        .filter(([key, patron]) => key && patron)
        .map(([key, patron]) => [classSlugFromValue(key), slug(patron) || patron]));
    }
    return {};
  }

  function establishedClasses(sheet){
    const nested = sheet.character || {};
    const values = window.AsteriaTalents?.characterClasses?.(sheet) ||
      [sheet.primaryClassSlug, nested.primaryClassSlug, sheet.classSlug, nested.class?.slug,
        sheet.classSlugs,nested.classSlugs,sheet.secondaryClassSlugs,nested.secondaryClassSlugs,
        sheet.classInfo?.classes,sheet.klass,sheet.class,sheet.classes,sheet.talentClasses,sheet.talentClass,nested.class];
    const classes = values.flat().filter(Boolean).flatMap(value =>
      String(typeof value === 'object' ? value.slug || value.title || value.name || '' : value).split(/\s*[/,|+]\s*/));
    return [...new Set(classes.filter(Boolean).map(classSlugFromValue))].slice(0,MAX_CHARACTER_CLASSES);
  }

  function establishedPatrons(sheet){
    const nested = sheet.character || {};
    const sources = [sheet.classPatrons,sheet.religiousPatrons,nested.classPatrons,nested.religiousPatrons,
      nested.magic?.classPatrons,nested.magic?.patrons,nested.class?.patrons];
    return classPatronMapFrom(sources.find(source => source && Object.keys(source).length));
  }

  function classSelectionIssue(d){
    const extras = array(d.extraClassSlugs);
    const selected = [d.classSlug,...extras].map(classSlugFromValue);
    if(d.editCharacterId){
      const sheet = window.chars?.[d.editCharacterId];
      if(!sheet || JSON.stringify(establishedClasses(sheet)) !== JSON.stringify(selected.filter(Boolean)) ||
        JSON.stringify(establishedPatrons(sheet)) !== JSON.stringify(d.classPatrons || {}))
        return 'Classes and patrons are locked. Reopen this character.';
      return '';
    }
    if(!d.classSlug || !classEntryFromValue(d.classSlug)) return 'Choose a primary class.';
    if(extras.length >= MAX_CHARACTER_CLASSES || new Set(selected).size !== selected.length) return 'Choose up to two different classes.';
    if(extras.length !== (d.classMode === 'multi' ? 1 : 0) || extras.some(value => !classEntryFromValue(value)))
      return 'Choose a second class or cancel the extra slot.';
    return '';
  }

  function religiousPatronIssues(d = draft()){
    if(d.editCharacterId) return [];
    const religious = religiousClassSelections(d);
    if(!religious.length) return [];
    const groups = patronGroups();
    if(!groups.length) return ['Theology patrons are not loaded yet.'];
    return religious.filter(item => !validPatron(item,d.classPatrons?.[item.slug],d,groups) ||
      Boolean(d.patronChoices?.[item.slug]?.candidate && d.patronChoices[item.slug].candidate !== d.classPatrons?.[item.slug]))
      .map(item => `Confirm a Divine Patron for ${item.title}.`);
  }


  function classMagicRulesForDraft(d = draft()){
    const entries = classEntriesFromDraft(d);
    const rules = {
      slots:0,
      required:[],
      notes:[],
      classes:[],
      hasPatronRequirement:false,
      hasMancer:false
    };
    entries.forEach((entry, index) => {
      const key = slug(entry?.title || entry?.name);
      const categoryKey = classMagicCategoryKey(entry);
      const baseSlots = classMagicBaseSlots(entry);
      const secondaryBonus = magicLibrary().secondarySlots(categoryKey);
      const appliedSlots = index === 0 ? baseSlots : secondaryBonus;
      const required = array(CLASS_MAGIC_REQUIRED[key]);
      const note = CLASS_MAGIC_NOTES[key] || (categoryKey === 'religious-classes' ? 'One magical element slot must be patron-linked.' : '');
      if(categoryKey === 'religious-classes') rules.hasPatronRequirement = true;
      if(key === 'mancer') rules.hasMancer = true;
      rules.slots += appliedSlots;
      rules.required.push(...required);
      if(note) rules.notes.push(`${entry.title}: ${note}`);
      rules.classes.push({
        slug:entry.slug,
        title:entry.title || entry.name || 'Class',
        category:entryCategory(entry, 'Class'),
        baseSlots,
        appliedSlots,
        role:index === 0 ? 'Primary' : 'Secondary',
        required,
        note
      });
    });
    rules.required = Array.from(new Set(rules.required));
    rules.notes = Array.from(new Set(rules.notes));
    return rules;
  }

  function racialMagicProfile(d){
    const saved=establishedSheet(d);
    if(saved)return {innate:characterRacialMagicTypes(saved),fixed:saved.startingMagic?.fixed || {},hints:[]};
    return magicLibrary()?.raceProfile(entryBySlug('race',d.raceSlug)) || {innate:[],fixed:{},hints:[]};
  }

  function patronMagicRows(d){
    return religiousClassSelections(d).map(item=>{
      const patron=d.classPatrons?.[item.slug] || '';
      const entry=patronEntryBySlug(patron);
      const profile=magicLibrary().patronProfile(entry);
      return {...item,patron,patronName:entry?.title || patron,
        ...profile,choices:d.magicTypes.filter(n=>!profile.restricted || profile.allowed.includes(n))};
    });
  }

  function enforceMagicRules(d = draft()){
    const rules=classMagicRulesForDraft(d);
    if(establishedSheet(d))return rules;
    syncReligiousClassPatrons(d);
    const {innate}=racialMagicProfile(d);
    const required=rules.required;
    const basis=JSON.stringify([classSlugsFromDraft(d),innate]);
    if(d.elementBasis!==basis){
      // Reconcile only on a build change. Invalid submissions must fail validation.
      const optional=[...new Set(d.magicTypes.map(canonicalMagicType))].filter(name=>
        magicLibrary()?.slugFor(name) && !innate.includes(name) && !required.includes(name) &&
        !d.autoElements?.includes(name));
      d.autoElements=required.filter(name=>d.autoElements?.includes(name) || !d.magicTypes.includes(name));
      d.magicTypes=required.concat(optional).slice(0,rules.slots);
      d.elementBasis=basis;
    }
    const links={},owners={};
    const prior=d.patronMagicTypes || {};
    // A legacy single designation is evidence for one patron only.
    const legacy=!d.magicLinksMigrated && !Object.keys(prior).length ? d.patronMagicType : '';
    const rows=patronMagicRows(d);
    rows.forEach(({slug:key,patron,choices},i)=>{
      const name=prior[key] || (!i && legacy);
      if(patron && (!d.patronMagicOwners?.[key] || d.patronMagicOwners[key]===patron) && choices.includes(name)){
        links[key]=name;
        owners[key]=patron;
      }
    });
    d.magicLinksMigrated=true;
    d.patronMagicTypes=links;
    d.patronMagicOwners=owners;
    d.patronMagicType=links[rows[0]?.slug] || '';
    if(!rules.hasMancer || !d.magicTypes.includes(d.mancerAdvantageMagicType))d.mancerAdvantageMagicType='';
    return rules;
  }

  function magicSelectionIssues(d = draft()){
    if(establishedSheet(d))return [];
    const rules=classMagicRulesForDraft(d), selected=d.magicTypes;
    const {innate}=racialMagicProfile(d);
    if(!rules.classes.length)return ['Choose a class before selecting magic.'];
    if(!magicLibrary()?.all?.length)return ['The magic library is unavailable.'];
    if(!Array.isArray(selected) || selected.some(n=>!magicLibrary().all.some(e=>e.name===n)) ||
      new Set(selected).size!==selected.length || selected.some(n=>innate.includes(n) && !rules.required.includes(n)))
      return ['Choose distinct class elements from the magic library.'];
    if(rules.required.some(n=>!selected.includes(n)))return ['A required class element is missing.'];
    if(selected.length!==rules.slots)return [selected.length<rules.slots ?
      `Choose ${rules.slots-selected.length} more class element${rules.slots-selected.length===1?'':'s'}.` :
      `Your classes allow ${rules.slots} elements.`];
    const links=d.patronMagicTypes || {};
    const rows=patronMagicRows(d);
    for(const row of rows){
      if(!row.patron || d.patronMagicOwners?.[row.slug]!==row.patron || !row.choices.includes(links[row.slug]))
        return [`Choose the patron-linked class element for ${row.title}.`];
    }
    if(Object.keys(links).length!==rows.length)return ['Review the patron-linked elements.'];
    if(rules.hasMancer ? !selected.includes(d.mancerAdvantageMagicType) : !!d.mancerAdvantageMagicType)
      return ['Designate one selected class element for Mancer advantage.'];
    return [];
  }

  function magicTypeIsRequired(name, d = draft()){
    return classMagicRulesForDraft(d).required.includes(name);
  }

  function raceNameFromDraft(draft){
    return entryBySlug('race', draft.raceSlug)?.title || draft.raceSlug || '';
  }

  function canonicalMagicType(value){
    const cleaned = String(value || '').replace(/\s+\d+%.*$/i, '').trim();
    if(!cleaned) return '';
    return magicInfoByName(cleaned).name || cleaned;
  }

  function racialMagicTypesForEntry(entry){
    return magicLibrary()?.raceProfile(entry).innate || [];
  }

  function racialMagicTypesForDraft(d = draft()){
    return racialMagicTypesForEntry(entryBySlug('race', d.raceSlug));
  }

  function entriesForSelect(domain, fallback){
    const entries = databaseEntries(domain);
    return entries.length ? entries : fallback;
  }

  function appearanceOptionsForRace(entry){
    const config=identity.options(entry,draft().details.gender);
    const label=value=>value ? identity.rangeLabel(value) : '';
    const {fields,palettes}=config;
    return {
      height_range:label(config.height),weight_range:label(config.weight),
      body_types:fields.body_type?.values || [],hair_styles:fields.hair_style?.values || [],
      facial_features:fields.facial_features?.values || [],
      skin_colours:palettes.skin_colour || [],eye_colours:palettes.eye_colour || [],hair_colours:palettes.hair_colour || [],
      fur_colours:palettes.fur_colour || [],feather_colours:palettes.feather_colour || [],scale_colours:palettes.scale_colour || [],
      special_features:Object.fromEntries(Object.keys(fields).filter(key=>key.startsWith('feature_')).map(key=>[key.slice(8),true]))
    };
  }

  let loadedSkills;
  function skillCatalogue(){
    const model = window.AsteriaForgeSkills;
    if(!model) return null;
    if(loadedSkills) return loadedSkills;
    const index = model.catalogue(entriesForSelect('skill', []));
    if(index.rows.length && window.AsteriaContent?.domainsReady?.(['skill'])) loadedSkills = index;
    return index;
  }

  function forgeSkills(d){
    const index=skillCatalogue();
    if(!index) return {selected:[],racial:{rows:[]},issue:'Loading the Skill Compendium…'};
    return window.AsteriaForgeSkills.selection(d,entryBySlug('race',d.raceSlug),index,establishedSheet(d));
  }

  // Apply racial changes only when the complete skill domain is available.
  // Keep older named choices resolvable and never consume a free slot twice.
  function reconcileSkills(d){
    if(!d.raceSlug || establishedSheet(d) || window.AsteriaContent?.domainsReady?.(['skill'])===false)return;
    const index=skillCatalogue();
    if(!index?.rows.length)return;
    const racial=forgeSkills(d).racial.rows;
    if(racial.length)d.skills=d.skills.filter(value=>!racial.includes(index.resolve(value)));
  }

  function skillNames(d){
    const view=forgeSkills(d);
    return (view.learned || view.selected).map(row=>row.name).join(', ') || 'None selected';
  }

  function affinityRankForValue(value, kind='skills'){
    const n=cleanAffinityValue(value);
    return AFFINITY_RANKS(kind).find(row=>n>=row.min && n<=row.max) || {label:'Unrolled',range:'-',modifier:0};
  }

  function cleanAffinityValue(value){
    return window.AsteriaForgeSkills.affinity.d100(value);
  }

  function selectedAffinityItems(d){
    const {innate,fixed}=racialMagicProfile(d);
    const classTypes=array(d.magicTypes);
    const mancer=classMagicRulesForDraft(d).hasMancer;
    const magicItems=[...new Set([...classTypes,...innate])].filter(n=>n!=='No Magic').map(name=>{
      const info=magicInfoByName(name);
      const title=info.name || name;
      const patrons=Object.entries(d.patronMagicTypes || {}).filter(([,v])=>v===title).map(([key])=>key);
      const choice=classTypes.includes(name);
      const mode=mancer && choice && d.mancerAdvantageMagicType ?
        (name===d.mancerAdvantageMagicType?'advantage':'disadvantage'):'';
      return {kind:'magic',key:slug(title),title,elementId:info.slug,colour:info.color || '#26d9ff',
        source:choice?'class':'racial',racial:innate.includes(name),patrons,fixed:fixed[name],mode,
        type:[choice?'Class element':'Racial magic',choice && innate.includes(name)?'Racial':'',
          ...patrons.map(key=>entryBySlug('class',key)?.title || key)].filter(Boolean).join(' · ')};
    });
    const skillItems = window.AsteriaForgeSkills?.affinityItems(forgeSkills(d)) || [];
    return magicItems.concat(skillItems);
  }

  function normaliseAffinityRecord(raw, item){
    if(raw?.rollId && Array.isArray(raw.dice) && item.fixed==null && !(item.kind==='skills' && raw.affinityVersion===1)){
      const {mode,patronClasses,source,racial,...saved}=raw;
      return window.AsteriaForgeSkills.affinity.project(item,saved);
    }
    if(item.kind==='magic'){
      const fixed=item.fixed!=null;
      const history=raw?.locked && !raw.fixed && (raw.value!=null || raw.roll!=null);
      if(history && !fixed)return {...raw,key:item.key,title:item.title,kind:'magic',type:item.type,
        value:raw.value ?? raw.roll,rank:raw.rank || affinityRankForValue(raw.value ?? raw.roll,'magic').label,
        affinityRange:raw.affinityRange || affinityRankForValue(raw.value ?? raw.roll,'magic').range,
        rankModifier:raw.rankModifier ?? affinityRankForValue(raw.value ?? raw.roll,'magic').modifier};
      if(fixed){
        const rank=affinityRankForValue(item.fixed,'magic');
        return {key:item.key,kind:'magic',title:item.title,type:item.type,fixed:true,locked:true,value:item.fixed,
          rank:item.fixed===0?'No affinity':rank.label,affinityRange:item.fixed+'%',rankModifier:rank.modifier};
      }
      const dice=raw?.fixed?[]:(Array.isArray(raw?.dice)?raw.dice:[raw?.value ?? raw?.roll,'']);
      const inputs=[0,1].map(i=>dice[i]??'');
      const numbers=inputs.slice(0,item.mode?2:1).map(Number);
      const valid=numbers.every(n=>Number.isInteger(n)&&n>=1&&n<=100);
      const value=!valid?'':item.mode==='advantage'?Math.max(...numbers):Math.min(...numbers);
      const rank=affinityRankForValue(value,'magic');
      return {key:item.key,kind:'magic',title:item.title,type:item.type,mode:item.mode,
        dice:inputs,value,locked:false,rank:rank.label,affinityRange:rank.range,rankModifier:rank.modifier};
    }
    const value = cleanAffinityValue(raw?.value ?? raw?.roll ?? '');
    const current = affinityRankForValue(value,item.kind);
    // Retain historical locked rank labels until the explicit migration in 1.2.
    // The original D100 value is never changed by this normalization.
    const historicalRecord = item.kind === 'skills' && raw?.affinityVersion !== 2 &&
      (Boolean(raw?.rank) || raw?.locked || raw?.affinityVersion === 1);
    // Historical caps are preserved until reviewed. Records without a saved
    // rank use the previous seven-rank D100 chart, never the new chart.
    const historical = affinityRankForValue(value, 'magic');
    const rank = historicalRecord ? {
      label:raw.rank || historical.label,
      range:raw.affinityRange || historical.range,
      modifier:raw.rankModifier ?? historical.modifier
    } : current;
    const migrationReview = historicalRecord && raw?.locked && value !== '' && rank.label !== current.label ? {
      status:'gm-review-required', historicalRank:rank.label, proposedRank:current.label,
      originalD100:value, proposedModifier:current.modifier
    } : null;
    return {
      key:item.key,
      kind:item.kind,
      title:item.title,
      type:item.type,
      value,
      locked:Boolean(raw?.locked && value !== ''),
      ...(item.kind === 'skills' && (raw?.affinityVersion === 2 || historicalRecord) ?
        {affinityVersion:historicalRecord ? 1 : 2} : {}),
      ...(migrationReview ? {migrationReview} : {}),
      rank:rank.label,
      affinityRange:rank.range,
      rankModifier:rank.modifier
    };
  }

  function normalizeAffinityRolls(raw = {}, d = draft()){
    const source = raw || {};
    // Keep inactive records in this local draft so reselecting a skill cannot
    // create another affinity attempt. Only active items enter the next stage.
    const output = { magic:{...source.magic}, skills:{...source.skills} };
    selectedAffinityItems(d).forEach(item => {
      const bucket = source[item.kind] || {};
      const found = bucket[item.key] || bucket[slug(item.title)] || source[item.key] || {};
      if(establishedSheet(d)){
        const saved=Object.keys(found).length?found:Object.entries(bucket).find(([k])=>slug(k)===item.key)?.[1];
        if(saved)output[item.kind][item.key]=saved;
        return;
      }
      if(item.kind==='skills'){
        if(found.value!=null || found.roll!=null)output.skills[item.key]={...found,...normaliseAffinityRecord(found,item)};
      }else {
        const prior=found.fixed ? found.previousRoll || {} : found;
        const record=normaliseAffinityRecord(prior,item);
        if(record.fixed && (prior.locked || prior.rollId || prior.dice?.some(Boolean)))record.previousRoll=prior;
        output.magic[item.key]=record;
      }
    });
    return output;
  }

  function finalAffinityRolls(d = draft()){
    const rolls=normalizeAffinityRolls(d.affinityRolls,d);
    const items=selectedAffinityItems(d);
    const active=new Set(items.filter(item=>item.kind==='skills').map(item=>item.key));
    rolls.magic=Object.fromEntries(items.filter(i=>i.kind==='magic').map(i=>{
      const record={...rolls.magic[i.key],elementId:i.elementId,source:i.source,racial:i.racial,patronClasses:i.patrons};
      delete record.previousRoll;
      return [i.key,record];
    }));
    rolls.skills=Object.fromEntries(Object.entries(rolls.skills).filter(([key])=>active.has(key)));
    return rolls;
  }

  function affinityRollsComplete(d = draft()){
    const rolls=normalizeAffinityRolls(d.affinityRolls,d);
    return selectedAffinityItems(d).every(item=>{
      const record=rolls[item.kind]?.[item.key];
      if(item.kind==='skills' && !record?.rollId)return false;
      return window.AsteriaForgeSkills.affinity.validRecord(item,record);
    });
  }

  function talentsForClass(classTitle){
    const key = slug(classTitle);
    return databaseEntries('talent').filter(entry => !classTitle ||
      slug(metadataValue(entry,['classSlug','className','class_name'])) === key);
  }

  function workspaceView(){
    let view = byId('workspace');
    if(!view){
      view = document.createElement('section');
      view.id = 'workspace';
      view.className = 'view workspace-view';
      (document.querySelector('main.main') || document.querySelector('main') || document.body).appendChild(view);
    }
    qsa('main .view,.view').forEach(item => item.classList.toggle('show', item.id === 'workspace'));
    document.body.classList.add('workspace-active');
    return view;
  }

  function shell(){
    const view = workspaceView();
    let root = byId('phase3GameplayShell');
    if(root) return root;
    root = document.createElement('section');
    root.id = 'phase3GameplayShell';
    root.className = 'phase3-shell';
    view.replaceChildren(root);
    return root;
  }

  function systemConfig(id = activeSystem){
    return SYSTEMS.find(system => system.id === id) || SYSTEMS[0];
  }

  const dHasSkills=()=>state.drafts?.characterCreator?.skills?.length;
  let unmountForgeSkills=null;
  function render(){
    const system = systemConfig();
    if(!activeTab || !system.tabs.includes(activeTab)) activeTab = system.tabs[0];
    const creating = activeSystem === 'characterCreator' && forgeMode !== 'hub';
    const previous = creating ? forgeViewState() : null;
    const root = shell();
    unmountForgeSkills?.();
    unmountForgeSkills=null;
    const forgeDomains={Race:[],Class:['talent','religion'],Patron:['religion'],Appearance:[],Languages:['religion'],Origin:['origin','location'],Characteristics:[],Magic:['spell','religion'],Skills:['skill'],'Affinity Rolls':['spell','skill'],Equipment:['item'],Review:['talent','religion','origin','spell','skill','item']};
    const systemDomains={characterSheet:['race','class','talent','skill','spell','item'],appearanceBuilder:['race'],talentTree:['class','talent'],encounterBuilder:['creature'],lootGenerator:['item'],craftingSystem:['item','profession'],professionSystem:['profession','item']};
    const dependencies=activeSystem==='characterCreator' ? (forgeMode==='hub'?[]:['race','class',...(dHasSkills() ? ['skill'] : []),...(forgeDomains[activeTab] || []),...(state.drafts?.characterCreator?.origin?.worship?.deityId || Object.keys(state.drafts?.characterCreator?.classPatrons || {}).length ? ['religion'] : [])]) : (systemDomains[activeSystem] || []);
    // A delayed content callback must not reactivate a workspace after
    // the user has returned to Home.
    const refreshIfStillVisible = () => {
      const view = byId('workspace');
      if(!root.isConnected || !view?.classList.contains('show') ||
         view.classList.contains('clean-hidden') || !view.contains(root)) return;
      render();
    };
    if(window.AsteriaContent?.readyForView && !window.AsteriaContent.readyForView(root,dependencies,refreshIfStillVisible))return;
    if(activeSystem === 'characterCreator'){
      const d = creating ? draft() : state.drafts?.characterCreator || {};
      if(creating && activeTab !== 'Race' && !forgeRaceFamilyReady(d)) activeTab = 'Race';
      const visibleTabs = forgeTabsForDraft(d);
      if(!visibleTabs.includes(activeTab)) activeTab = visibleTabs.includes(d.activeTab) ? d.activeTab : visibleTabs[0];
      if(creating && !['Race','Class'].includes(activeTab) && !(activeTab==='Review' && d.reviewReturn)){
        const index=CREATOR_STEPS.indexOf(activeTab);
        const redirect = classSelectionIssue(d) ? 'Class' : religiousPatronIssues(d).length ? 'Patron' :
          index>2 && identityIssue(d) ? 'Appearance' : index>3 && originIssue(d) ? 'Origin' :
          index>4 && characteristicIssue(d) ? 'Characteristics' : index>5 && magicSelectionIssues(d).length ? 'Magic' :
          index>6 && forgeSkills(d).issue ? 'Skills' :
          index>7 && !forgeTabComplete('Affinity Rolls',d) ? 'Affinity Rolls' :
          index>8 && !forgeTabComplete('Languages',d) ? 'Languages' :
          index>9 && !forgeTabComplete('Equipment',d) ? 'Equipment' : '';
        if(redirect && redirect !== activeTab){
          activeTab = d.activeTab = redirect;
          return render();
        }
      }
      if(forgeMode !== 'hub') d.activeTab = activeTab;
      root.classList.add('phase3-forge-shell');
      root.classList.toggle('phase3-forge-hub-shell', forgeMode === 'hub');
      root.innerHTML = forgeMode !== 'hub' ? renderCharacterCreator() : `
        <section class="forge-page-frame forge-navigation-host">
          <header class="forge-page-heading"><h1>Character Forge</h1></header>
          <div class="forge-page-layout">
            <aside class="forge-page-sidebar asteria-account-sidebar" aria-label="Character Forge navigation">
              <h2>Character Forge</h2>
              <nav class="forge-page-navigation asteria-account-sidebar-options" aria-label="Character Forge sections">
                <button type="button" class="${forgeMode === 'hub' ? '' : 'active'}" aria-selected="${forgeMode !== 'hub'}" data-forge-new-character><span class="asteria-account-link-label">Forge a Character</span></button>
                <button type="button" class="${forgeMode === 'hub' ? 'active' : ''}" aria-selected="${forgeMode === 'hub'}" data-forge-my-characters><span class="asteria-account-link-label">My Characters</span></button>
              </nav>
            </aside>
            <main class="forge-page-content">
              ${forgeMode === 'hub' ? renderCharacterForgeHub() : renderCharacterCreator()}
            </main>
          </div>
        </section>
      `;
      bind();
      if(forgeMode==='hub')showAccountDraft(root);
      if(creating){
        if(activeTab === 'Race' && !d.forgeRaceFamily && d.forgeSearch.race) filterForgeFamilies(root,d);
        restoreForgeView(root, previous);
        if(activeTab==='Appearance') bindPortrait(root);
        if(activeTab==='Skills') bindForgeSkills(root,d);
        if(activeTab==='Affinity Rolls')bindForgeAffinities(root,d);
      }
      return;
    }
    root.classList.remove('phase3-forge-shell');
    root.classList.remove('phase3-forge-hub-shell');
    root.innerHTML = `
      <header class="phase3-header">
        <div>
          <p class="eyebrow">Phase 3A Character Forge</p>
          <h1>${esc(system.label)}</h1>
          <p>Metadata-driven RPG tools connected to the Asteria compendium databases.</p>
        </div>
        <div class="phase3-status">
          <span>${esc(VERSION)}</span>
          <b>${databaseEntries('race').length + databaseEntries('class').length + databaseEntries('creature').length + databaseEntries('item').length} linked entries</b>
        </div>
      </header>
      <section class="phase3-layout">
        <aside class="phase3-nav">
          <h3>Gameplay Systems</h3>
          ${SYSTEMS.map(item => `<button type="button" class="${item.id === activeSystem ? 'active' : ''}" data-phase3-open="${esc(item.id)}"><span>${esc(item.label)}</span><small>${esc(item.tag)}</small></button>`).join('')}
        </aside>
        <main class="phase3-main">
          <nav class="phase3-tabs">${system.tabs.map(tab => `<button type="button" class="${phase3TabClass(tab)}" data-phase3-tab="${esc(tab)}">${esc(tab)}</button>`).join('')}</nav>
          <section class="phase3-window">${renderSystem(system.id)}</section>
        </main>
      </section>
    `;
    bind();
  }

  function phase3TabClass(tab){
    const classes = [];
    if(tab === activeTab) classes.push('active');
    if(activeSystem === 'characterCreator' && forgeTabComplete(tab)) classes.push('complete');
    return classes.join(' ');
  }

  function forgeTabComplete(tab,d = draft()){
    if(tab === 'Race') return forgeRaceFamilyReady(d);
    if(tab === 'Class') return !classSelectionIssue(d);
    if(tab === 'Patron') return !religiousPatronIssues(d).length;
    if(tab === 'Magic') return !magicSelectionIssues(d).length;
    if(tab === 'Skills') return !forgeSkills(d).issue;
    if(tab === 'Affinity Rolls') return !!establishedSheet(d) || (!forgeSkills(d).issue && !religiousPatronIssues(d).length && !magicSelectionIssues(d).length && affinityRollsComplete(d));
    if(tab === 'Languages') return !languageView(d).issue && !religiousPatronIssues(d).length;
    if(tab === 'Appearance') return !identityIssue(d);
    if(tab === 'Origin') return !originIssue(d);
    if(tab === 'Characteristics') return !characteristicIssue(d);
    if(tab === 'Equipment')return !equipmentView(d).issue;
    return d.visited.includes(tab);
  }

  function forgeRequirement(tab,d){
    if(tab === 'Race' && !forgeRaceFamilyReady(d)) return 'Choose a family and an individual race.';
    if(tab === 'Appearance') return identityIssue(d);
    if(tab === 'Equipment')return equipmentView(d).issue;
    if(tab === 'Languages') return languageView(d).issue || religiousPatronIssues(d)[0] || '';
    if(tab === 'Origin') return originIssue(d);
    if(tab === 'Characteristics') return characteristicIssue(d);
    if(tab === 'Class') return classSelectionIssue(d);
    if(tab === 'Patron') return religiousPatronIssues(d)[0] || '';
    if(tab === 'Magic') return magicSelectionIssues(d)[0] || '';
    if(tab === 'Skills') return forgeSkills(d).issue;
    if(tab === 'Affinity Rolls' && !forgeTabComplete(tab,d)) return 'Confirm each outstanding skill and magic roll.';
    if(tab==='Review')return reviewChecks(d).find(row=>row.issue)?.issue || '';
    return '';
  }

  function stageBlocked(index,d){
    if(index===10 && d.reviewReturn && forgeRaceFamilyReady(d))return false;
    return (index>0 && !forgeRaceFamilyReady(d)) ||
      (index>1 && Boolean(classSelectionIssue(d) || religiousPatronIssues(d).length)) ||
      (index>2 && !!identityIssue(d)) || (index>3 && !!originIssue(d)) ||
      (index>4 && !!characteristicIssue(d)) || (index>5 && !!magicSelectionIssues(d).length) ||
      (index>6 && !!forgeSkills(d).issue) || (index>7 && !forgeTabComplete('Affinity Rolls',d)) ||
      (index>8 && !forgeTabComplete('Languages',d)) || (index>9 && !forgeTabComplete('Equipment',d));
  }

  function navigateForge(tab){
    const d = draft();
    if(!forgeTabsForDraft(d).includes(tab) || (tab !== 'Race' && !forgeRaceFamilyReady(d))) return;
    if(!(tab==='Review' && d.reviewReturn)){
      if(!['Race','Class'].includes(tab) && classSelectionIssue(d)) return;
      if(!['Race','Class','Patron'].includes(tab) && religiousPatronIssues(d).length) return;
    }
    if(stageBlocked(CREATOR_STEPS.indexOf(tab),d))return;
    if(activeTab !== tab && !forgeRequirement(activeTab,d) && !d.visited.includes(activeTab)) d.visited.push(activeTab);
    if(tab==='Review')d.reviewReturn=true;
    d.activeTab = activeTab = tab;
    d.step = CREATOR_STEPS.indexOf(forgeStage(tab));
    forgeFocus = '.forge-stage-title';
    persistForgeDraft();
    render();
  }

  function forgeViewState(){
    const shell = byId('phase3GameplayShell')?.querySelector('.forge-creation-shell');
    if(!shell) return null;
    const focus = document.activeElement;
    const attr = shell.contains(focus) && [...focus.attributes].find(a => /^data-(phase3|forge)-/.test(a.name) &&
      !['data-phase3-affinity-kind','data-phase3-forge-category'].includes(a.name));
    return {
      selector:attr ? `[${attr.name}="${CSS.escape(attr.value)}"]` : '',
      caret:attr && focus.selectionStart,
      offsets:qsa('[data-forge-scroll]',shell).map(node => [node.dataset.forgeScroll,node.scrollTop])
    };
  }

  function restoreForgeView(root,previous){
    for(const [name,offset] of previous?.offsets || []){
      if(name === 'stage' && forgeFocus === '.forge-stage-title') continue;
      const node = root.querySelector(`[data-forge-scroll="${name}"]`);
      if(node) node.scrollTop = offset;
    }
    const dialog = root.querySelector('.phase3-detail-viewer');
    if(dialog){
      dialog.addEventListener('cancel', event => { event.preventDefault(); closeForgeDetails(); });
      dialog.showModal();
      dialog.querySelector('button')?.focus();
      return;
    }
    const selector = forgeFocus || previous?.selector;
    const target = selector && root.querySelector(selector);
    if(target){
      target.focus({preventScroll:true});
      if(!forgeFocus && previous?.caret != null && target.setSelectionRange) target.setSelectionRange(previous.caret,previous.caret);
      if(forgeFocus) target.scrollIntoView({block:forgeFocus === '.forge-stage-title' ? 'start' : 'nearest'});
    }
    forgeFocus = '';
    qsa('[data-forge-panel]',root).forEach(panel => {
      const summary = panel.querySelector('summary');
      summary.tabIndex = forgeCompact?.matches ? 0 : -1;
      summary.addEventListener('click',event => { if(!forgeCompact?.matches) event.preventDefault(); });
      panel.addEventListener('toggle',() => {
        if(forgeCompact?.matches && panel.isConnected) forgePanels[panel.dataset.forgePanel] = panel.open;
      });
    });
    qsa('.forge-creation-main article:is(.phase3-pick-card,.phase3-magic-card,[data-phase3-class-patron-card])',root).forEach(card => {
      card.tabIndex = 0;
      card.setAttribute('role','button');
      card.setAttribute('aria-pressed',String(card.classList.contains('selected')));
      card.addEventListener('keydown',event => {
        if(event.key === 'Enter' || event.key === ' '){ event.preventDefault(); card.click(); }
      });
    });
    qsa('[data-forge-tier]',root).forEach(tab => tab.addEventListener('keydown',event => {
      const tier = Number(tab.dataset.forgeTier);
      const next = {ArrowRight:tier%5+1,ArrowLeft:(tier+3)%5+1,Home:1,End:5}[event.key];
      if(!next) return;
      event.preventDefault();
      root.querySelector(`[data-forge-tier="${next}"]`)?.click();
    }));
    qsa('.forge-creation-shell img',root).forEach(img => {
      const fallback = () => { img.hidden = true; };
      img.addEventListener('error',fallback,{once:true});
      if(img.complete && !img.naturalWidth) fallback();
    });
  }

  function closeForgeDetails(){
    forgeFocus = forgeDetailEntry?.domain === 'race' ? `[data-forge-race-info="${CSS.escape(forgeDetailEntry.slug)}"]` :
      forgeDetailEntry?.id ? `[data-forge-codex="${CSS.escape(forgeDetailEntry.id)}"]` : '.forge-stage-title';
    forgeDetailEntry = null;
    render();
  }

  forgeCompact?.addEventListener?.('change',() => {
    qsa('[data-forge-panel]').forEach(panel => { panel.open = !forgeCompact.matches || forgePanels[panel.dataset.forgePanel];
      panel.querySelector('summary').tabIndex = forgeCompact.matches ? 0 : -1; });
  });

  function renderSystem(id){
    if(id === 'characterCreator') return renderCharacterCreator();
    if(id === 'characterSheet') return renderCharacterSheet();
    if(id === 'appearanceBuilder') return renderAppearanceBuilderPanel();
    if(id === 'talentTree') return renderTalentTree();
    if(id === 'encounterBuilder') return renderEncounterBuilder();
    if(id === 'lootGenerator') return renderLootGenerator();
    if(id === 'craftingSystem') return renderCraftingSystem();
    if(id === 'professionSystem') return renderProfessionSystem();
    if(id === 'partySystem') return renderPartySystem();
    if(id === 'adventureGuild') return renderAdventureGuild();
    if(id === 'gmDashboard') return renderGMDashboard();
    return '<section class="phase3-card"><h2>System coming soon</h2></section>';
  }

  function draft(){
    state.drafts = state.drafts || {};
    const d = state.drafts.characterCreator ||= defaultState().drafts.characterCreator;
    d.visited = array(d.visited);
    if(d.raceSlug && d.forgeRaceFamily == null){
      const race = entryBySlug('race', d.raceSlug);
      if(race) d.forgeRaceFamily = forgeRaceFamily(race);
    }
    d.attributes = Object.assign(Object.fromEntries(ATTRIBUTE_KEYS.map(key => [key, 10])), d.attributes || {});
    const legacy = d.characteristics || {};
    const migratedCharacteristics = Object.assign({}, legacy);
    if(legacy.might !== undefined && migratedCharacteristics.strength === undefined) migratedCharacteristics.strength = Number(legacy.might || 10);
    if(legacy.agility !== undefined && legacy.might !== undefined && migratedCharacteristics.dexterity === undefined) migratedCharacteristics.dexterity = Number(legacy.agility || 10);
    if(legacy.might !== undefined && migratedCharacteristics.constitution === undefined) migratedCharacteristics.constitution = Number(legacy.might || 10);
    if(legacy.willpower !== undefined && migratedCharacteristics.endurance === undefined) migratedCharacteristics.endurance = Number(legacy.willpower || 10);
    if(legacy.intellect !== undefined && migratedCharacteristics.intelligence === undefined) migratedCharacteristics.intelligence = Number(legacy.intellect || 10);
    if(legacy.willpower !== undefined && migratedCharacteristics.wisdom === undefined) migratedCharacteristics.wisdom = Number(legacy.willpower || 10);
    if(legacy.presence !== undefined && migratedCharacteristics.charisma === undefined) migratedCharacteristics.charisma = Number(legacy.presence || 10);
    if(legacy.aether !== undefined && migratedCharacteristics.luck === undefined) migratedCharacteristics.luck = Number(legacy.aether || 10);
    d.characteristics = migratedCharacteristics;
    d.characteristicRolls ||= {};
    d.magicTypes = array(d.magicTypes);
    d.forgeSearch = Object.assign({ race:'', class:'', patron:'', skill:'' }, d.forgeSearch || {});
    d.skillCategory = d.skillCategory || '';
    d.skills = array(d.skills);
    d.classMode = d.classMode === 'multi' ? 'multi' : 'single';
    d.activePatronClassSlug = d.activePatronClassSlug || '';
    d.patronChoices ||= {};
    d.patronMagicType = d.patronMagicType || '';
    d.mancerAdvantageMagicType = d.mancerAdvantageMagicType || '';
    // Never prune a restored draft against a partially loaded catalogue.
    if(!window.AsteriaContent?.domainsReady || window.AsteriaContent.domainsReady(['class','race'])){
      // The gallery can open an edit before full race rules have loaded.
      if(d.awaitingRaceRules && d.editCharacterId && window.chars?.[d.editCharacterId]){
        d.characteristics = savedForgeStats(window.chars[d.editCharacterId]).base;
        delete d.awaitingRaceRules;
      }
      // An empty family is deliberate while browsing back from a selected race.
      // A different family in a restored draft must never display stale bonuses.
      if(d.forgeRaceFamily && d.raceSlug && !forgeRaceFamilyReady(d)) d.raceSlug = '';
      enforceMagicRules(d);
      reconcileSkills(d);
      d.affinityRolls = normalizeAffinityRolls(d.affinityRolls || {}, d);
    }
    d.equipment = array(d.equipment);
    d.extraClassSlugs = array(d.extraClassSlugs);
    d.editCharacterId = d.editCharacterId || '';
    d.lockedClassSlug = d.lockedClassSlug || '';
    d.cardColour = safeCardColour(d.cardColour);
    d.appearance = d.appearance || {};
    d.origin = Object.assign(defaultState().drafts.characterCreator.origin, d.origin || {});
    d.family_tree = Object.assign(defaultState().drafts.characterCreator.family_tree, d.family_tree || {});
    d.details = Object.assign({ name:'', nickname:'', age:'', gender:'', pronouns:'' }, d.details || {});
    d.details.name=String(d.details.name ?? '');
    const religious = religiousClassSelections(d);
    const religiousSlugs = new Set(religious.map(item => item.slug));
    if(!religiousSlugs.has(d.activePatronClassSlug)) d.activePatronClassSlug = religious[0]?.slug || '';
    const visibleTabs = forgeTabsForDraft(d);
    if(!visibleTabs.includes(d.activeTab)) d.activeTab = CREATOR_STEPS[Number(d.step)] || CREATOR_STEPS[0];
    d.step = CREATOR_STEPS.indexOf(forgeStage(d.activeTab));
    // Older drafts tracked narrative edits in the build fingerprint.
    // Established saves now always write just the profile and changed story.
    if(d.editCharacterId && d.editBuild && !d.originFingerprintUpdated){
      try{if(JSON.parse(d.editBuild)?.length===11)d.storyDirty=true;}catch{ /* Legacy value. */ }
      delete d.editBuild;
    }
    return d;
  }

  function characterImage(character){
    const schema = character?.character || {};
    const candidates = [
      character?.portrait,
      character?.image,
      character?.avatar,
      character?.characterImage,
      character?.appearance?.image,
      character?.appearance?.portrait,
      schema?.appearance?.portrait,
      schema?.image,
      schema?.race?.metadata?.imagePath,
      schema?.race?.metadata?.image
    ].filter(Boolean);
    for(const value of candidates){
      const url=typeof value==='string' ? value : value.url || value.src || value.downloadURL;
      if(url) return url;
    }
    return '';
  }

  function characterCampaignName(character){
    const saved=character?.campaign?.name || (typeof character?.campaign==='string' && character.campaign) || character?.campaignName || character?.character?.campaign?.name;
    const linked=[character?.campaignId,character?.sharedCampaignId,...array(character?.linkedCampaignIds)].filter(Boolean);
    return saved || (window.campaigns || []).find(c=>linked.includes(c.id))?.name || 'Unassigned Campaign';
  }

  function renderCharacterForgeCard(id){
    const character = window.chars?.[id];
    if(!character) return '';
    const dashboard = window.ensureCharacterDashboardLink?.(id) || character.dashboard || {};
    return renderCharacterCard(character,id,dashboard);
  }

  function renderCharacterCard(character,id,dashboard){
    const image = characterImage(character);
    const title = character.name || 'Unnamed Character';
    const colour = safeCardColour(character.cardColour || character.cardColor || character.character?.cardColour);
    const race = character.race || character.character?.race?.name || 'Unselected Race';
    const classes = array(character.classSlugs || character.talentClasses || [character.talentClass]).filter(Boolean);
    const classLabel = character.klass || classes.join(' / ') || 'Unselected Class';
    const level = Number(character.level ?? character.character?.level ?? character.characterLevel ?? 1);
    const displayLevel = Number.isFinite(level) ? Math.max(0, Math.floor(level)) : 1;
    return `
      <article class="forge-character-card" style="--character-card-colour:${esc(colour)}" ${id ? `tabindex="0" role="group" aria-label="${esc(title)} character. Double-click or press Enter to open." data-forge-character-id="${esc(id)}" data-dashboard-id="${esc(dashboard.id || '')}"` : 'aria-label="Character card preview"'}>
        <div class="forge-character-image">
          ${image ? `<img data-forge-framed src="${esc(image)}" style="${identity?.cropStyle(character.appearance?.portraitCrop || character.character?.appearance?.portraitCrop) || ''}" alt="${esc(title)} portrait" loading="lazy" decoding="async">` : `<span>${esc(character.initial || title.charAt(0).toUpperCase() || '?')}</span>`}
        </div>
        ${id ? `<details class="forge-card-menu">
          <summary class="forge-card-colour-settings" aria-label="${esc(title)} card settings" title="Card settings"><span></span><span></span><span></span></summary>
          <div class="forge-card-menu-options">
            <button type="button" data-forge-edit-character="${esc(id)}">Edit</button>
            <button type="button" data-forge-card-colour-settings="${esc(id)}">Border colour</button>
            <button type="button" data-forge-delete-character="${esc(id)}">Delete</button>
          </div>
        </details>` : ''}
        <div class="forge-character-card-body">
          <div class="forge-character-level" aria-label="Level ${displayLevel}"><span>${displayLevel}</span></div>
          <div class="forge-character-details">
            <h3>${esc(title)}</h3>
            <p>${esc(race)}</p>
            <p>${esc(classLabel)}</p>
            <p class="forge-character-campaign">${esc(characterCampaignName(character))}</p>
          </div>
        </div>
      </article>
    `;
  }

  function openCharacterCardColourSettings(id){
    const character = window.chars?.[id];
    if(!character){
      window.toast?.('Character not found.');
      return false;
    }
    if(typeof window.openAsteriaInfoModal !== 'function'){
      window.toast?.('Colour settings are unavailable.');
      return false;
    }
    const title = character.name || 'Unnamed Character';
    const campaign = characterCampaignName(character);
    const colour = safeCardColour(character.cardColour || character.cardColor || character.character?.cardColour);
    window.openAsteriaInfoModal({
      eyebrow:'Character Card Settings',
      title:'Card Colour',
      subtitle:`Choose the border and glow colour for ${title}.`,
      body:`
        <section class="forge-colour-settings" data-forge-colour-settings-id="${esc(id)}" style="--preview-colour:${esc(colour)}">
          <div class="forge-colour-preview" aria-live="polite">
            <span>${esc(character.initial || title.charAt(0).toUpperCase() || '?')}</span>
            <div><strong>${esc(title)}</strong><small>${esc(campaign)}</small></div>
          </div>
          <label class="forge-colour-wheel-label">
            <span>Card colour</span>
            <input type="color" value="${esc(colour)}" data-forge-colour-picker aria-label="Choose character card colour">
          </label>
          <div class="forge-colour-presets" aria-label="Asteria colour presets">
            ${CARD_COLOUR_OPTIONS.map(option => `<button type="button" class="${option === colour ? 'active' : ''}" style="--swatch:${esc(option)}" data-forge-colour-preset="${esc(option)}" aria-label="Use ${esc(option)}"></button>`).join('')}
          </div>
          <div class="modal-action-row forge-colour-actions">
            <button type="button" class="primary" data-forge-colour-save>Save Colour</button>
            <button type="button" class="outline" data-forge-colour-reset>Reset</button>
          </div>
        </section>
      `
    });

    const modal = document.getElementById('asteriaInfoModal');
    const settings = modal?.querySelector(`[data-forge-colour-settings-id="${CSS.escape(String(id))}"]`);
    const picker = settings?.querySelector('[data-forge-colour-picker]');
    const preview = settings?.querySelector('.forge-colour-preview');
    const presets = Array.from(settings?.querySelectorAll('[data-forge-colour-preset]') || []);
    const updatePreview = nextColour => {
      const selected = safeCardColour(nextColour);
      if(picker) picker.value = selected;
      settings?.style.setProperty('--preview-colour', selected);
      preview?.style.setProperty('--preview-colour', selected);
      presets.forEach(button => button.classList.toggle('active', button.dataset.forgeColourPreset === selected));
    };
    picker?.addEventListener('input', () => updatePreview(picker.value));
    presets.forEach(button => button.addEventListener('click', () => updatePreview(button.dataset.forgeColourPreset)));
    settings?.querySelector('[data-forge-colour-save]')?.addEventListener('click', () => {
      setCharacterCardColour(id, picker?.value || colour);
      window.closeAsteriaInfoModal?.();
    });
    settings?.querySelector('[data-forge-colour-reset]')?.addEventListener('click', () => {
      setCharacterCardColour(id, CARD_COLOUR_OPTIONS[0]);
      window.closeAsteriaInfoModal?.();
    });
    return true;
  }

  // An automatic character load must never open Character Forge from Home.
  // render() activates #workspace, so refresh only a currently visible Forge hub.
  function refreshVisibleForgeHubAfterCharacterLoad(){
    if(forgeMode !== 'hub' || activeSystem !== 'characterCreator') return;
    const view = byId('workspace');
    const root = byId('phase3GameplayShell');
    if(!view?.classList.contains('show') ||
      view.classList.contains('clean-hidden') ||
      !root?.isConnected ||
      !view.contains(root) ||
      !root.classList.contains('phase3-forge-hub-shell')) return;
    render();
  }
  window.addEventListener('asteria:owned-characters-loaded', refreshVisibleForgeHubAfterCharacterLoad);

  function renderCharacterForgeHub(){
    const ids = accountCharacterIds();
    return `
      <section class="character-forge-hub">
        <header class="character-forge-hub-head">
          <h2>My Characters</h2>
          <span class="forge-character-count">${ids.length} character${ids.length === 1 ? '' : 's'}</span>
        </header>
        <div data-forge-resume>${unfinishedCard()}</div>
        ${ids.length ? `
          <div class="forge-gallery-controls">
            <label>Sort <select data-forge-gallery-sort aria-label="Sort characters">
              <option value="default">Recently added</option>
              <option value="name">Name</option>
              <option value="level">Level</option>
            </select></label>
          </div>
          <section class="forge-character-gallery" aria-label="Character Forge character gallery">
            ${ids.map(renderCharacterForgeCard).join('')}
          </section>
        ` : `
          <div class="forge-gallery-empty"><p>No characters yet.</p><button type="button" data-forge-new-character>Forge Your First Character</button></div>
        `}
      </section>
    `;
  }

  // Size is a filter, never a family. Use the most specific authored category.
  function forgeRaceFamily(entry){
    const meta = entry.metadata || {};
    const path = entryPath(entry);
    const explicit = meta.racialFamily || meta.racial_family || meta.raceFamily || entry.racialFamily;
    const categories = path.length ? path : [entryCategory(entry),meta.secondaryCategory,meta.tertiaryCategory];
    const name = explicit || categories.slice().reverse().find(value => value &&
      !/^(?:(?:tiny|small|medium|large|extra[- ]large|huge|giant|gargantuan)(?:[- ]sized?)?(?: races?)?|races?|other races)$/i.test(value.trim()));
    return name ? String(name).trim().replace(/\s+/g,' ') : 'Family unavailable';
  }

  function forgeFamilyKey(name){
    return String(name || '').toLowerCase().replace(/ races?$/,'');
  }

  function forgeRaceFamilies(entries){
    const families = new Map();
    const seen = new Set();
    for(const entry of entries){
      const identity = entry.slug || entry.id || entry.title;
      if(seen.has(identity)) continue;
      seen.add(identity);
      const name = forgeRaceFamily(entry);
      const key = forgeFamilyKey(name);
      if(!families.has(key)) families.set(key,[name,[]]);
      families.get(key)[1].push(entry);
    }
    return [...families.values()].sort(([a],[b]) => a.localeCompare(b));
  }

  function forgeRaceArt(entry, label){
    const image = entryImage(entry, 'race');
    return `<span class="forge-art" aria-hidden="true">
      <span class="forge-art-fallback">${esc(label.charAt(0))}</span>
      ${image ? `<img src="${esc(image)}" alt="" loading="lazy" decoding="async">` : ''}
    </span>`;
  }

  function forgeRaceFamilyReady(d){
    const race = entryBySlug('race',d.raceSlug);
    return Boolean(race && d.forgeRaceFamily && forgeFamilyKey(forgeRaceFamily(race)) === forgeFamilyKey(d.forgeRaceFamily));
  }

  function forgeNames(values){
    return [...new Set(array(values).map(value => typeof value === 'object' ?
      value.title || value.name || value.label || value.skill || value.language : value).filter(Boolean))];
  }

  function raceSkills(entry){
    const m = entry?.metadata || {};
    return forgeNames(m.automaticRacialSkills || m.automaticSkills || m.automatic_skills ||
      m.racialSkills || m.racial_skills || m.grantedSkills || m.granted_skills || m.bonusSkills || m.bonus_skills ||
      m.raceInfo?.racialSkills || m.raceInfo?.automaticSkills);
  }

  function forgeSummary(entry){
    const text = String(entry.summary || '').replace(/[*_#]/g,'').trim();
    if(!text || /^information coming soon/i.test(text)) return '';
    if(text.startsWith('- ')){
      return text.split(/\r?\n/).filter(row => /Race Type:|Parent Race:|Rarity:/.test(row))
        .map(row => row.replace(/^.*?:\s*/, '')).join(' · ');
    }
    const words = text.split(/[.!?]\s/)[0].split(/\s+/);
    return words.slice(0,18).join(' ') + (words.length > 18 ? '…' : '');
  }

  function renderForgeFacts(title,rows){
    return `<section class="forge-facts"><h3>${esc(title)}</h3><dl>${rows.map(([key,value]) =>
      `<div><dt>${esc(key)}</dt><dd>${esc(value || 'Unavailable')}</dd></div>`).join('')}</dl></section>`;
  }

  function renderSelectedRaceInfo(entry){
    if(!entry) return '';
    const info = raceInfoPayloadForEntry(entry);
    const rules = raceCharacteristicRulesFor(entry);
    const keys = new Set([...Object.keys(info.rollModifiers),...Object.keys(info.statRolls),...Object.keys(info.tierCaps)].map(characteristicKey));
    return `<div class="forge-selected-race" tabindex="-1" aria-label="Selected race">
      ${renderForgeFacts(entry.title,[
        ['Racial traits',forgeNames(info.traits).join(', ')],
        ['Automatic skills',raceSkills(entry).join(', ')],
        ['Languages',forgeNames(info.languages).join(', ')],
        ['Movement',info.movement],['Senses',info.senses],
        ['Natural AC',info.naturalACSource === 'fallback' ? '' : info.naturalAC],
        ['Magic affinity',forgeNames(info.magicAffinity).join(', ')]
      ])}
      <div class="forge-rule-strip"><strong>Characteristics</strong>${FORGE_CHARACTERISTICS.filter(key => keys.has(key)).map(key =>
        `<span>${esc(FORGE_STAT_LABELS[key])} ${esc(signed(rules.modifiers[key]))}${rules.statRolls[key] ? ' · '+esc(rules.statRolls[key]) : ''}${rules.tierCaps[key]?.label ? ' · '+esc(rules.tierCaps[key].label) : ''}</span>`).join('') || 'Unavailable'}</div>
      <button type="button" class="forge-secondary" data-forge-race-info="${esc(entry.slug)}" aria-haspopup="dialog">Open full Compendium entry</button>
    </div>`;
  }

  function renderForgeChoiceCard(entry,family,selected){
    const races = family?.[1];
    const label = family ? family[0].replace(/ Races$/i,'') : entry.title;
    const languages = forgeNames(entry.metadata?.languages);
    const traits = forgeNames(entry.metadata?.racialTraits);
    const symbol = entry.images?.symbol || entry.images?.emblem;
    const fact = family ? `${races.length} playable ${races.length === 1 ? 'race' : 'races'}` :
      languages.join(', ') || traits[0] || 'Details unavailable';
    const summary = family ? races.slice(0,3).map(r => r.title).join(' · ') + (races.length > 3 ? ` +${races.length - 3}` : '') :
      forgeSummary(entry) || (entryPath(entry).filter(part => part !== forgeRaceFamily(entry)).join(' · ') || 'Overview unavailable');
    return `<article class="forge-choice ${selected ? 'is-selected' : ''}">
      <button type="button" class="forge-choice-select" ${family ? `data-forge-race-family="${esc(family[0])}"` : `data-phase3-race="${esc(entry.slug)}"`} aria-pressed="${Boolean(selected)}">
        ${forgeRaceArt(entry,label)}
        <span class="forge-choice-copy">
          <strong>${symbol ? `<img src="${esc(symbol)}" alt="">` : '<span aria-hidden="true">✧</span>'} ${esc(label)}</strong>
          <span class="forge-choice-description">${esc(summary)}</span>
          <small><span aria-hidden="true">◆</span> ${esc(fact)}${!family && languages.length && traits.length ? ' · '+esc(traits[0]) : ''}</small>
        </span>
        ${selected ? '<span class="forge-selection-mark" aria-hidden="true">✓</span>' : ''}
      </button>
      ${family ? '' : `<button type="button" class="forge-choice-info" data-forge-race-info="${esc(entry.slug)}" aria-label="Open ${esc(label)} in the Compendium" aria-haspopup="dialog">i</button>`}
    </article>`;
  }

  function renderForgeRaceStage(d){
    const entries = forgeDatabaseEntries('race');
    const families = forgeRaceFamilies(entries);
    const family = families.find(([name]) => forgeFamilyKey(name) === forgeFamilyKey(d.forgeRaceFamily));
    const picked = family?.[1].find(entry => entry.slug === d.raceSlug);
    if(establishedSheet(d) && picked)return `<section class="forge-race-stage">
      ${renderForgeHeading('Race & Family','Your existing race and racial grants are preserved.')}
      ${renderSelectedRaceInfo(picked)}
    </section>`;
    const illustrated = group => group[1].find(entry => entryImage(entry,'race'));
    const ordered = families.sort((a,b) => Number(!!illustrated(b)) - Number(!!illustrated(a)));
    const cards = family ? family[1].map(entry => renderForgeChoiceCard(entry,null,entry === picked)) :
      ordered.map(group => renderForgeChoiceCard(illustrated(group) || group[1][0],group,group[1].some(entry => entry.slug === d.raceSlug)));
    return `<section class="forge-race-stage">
      ${renderForgeHeading(family ? 'Select a Race' : 'Select a Racial Family',
        family ? 'Choose the race that defines your ancestry.' : 'Choose a family to explore its playable races.')}
      <div class="forge-race-tools">${family ?
        `<button type="button" class="forge-secondary" data-forge-family-back aria-label="Change racial family">‹ &nbsp; ${esc(family[0])}</button>` :
        `<input aria-label="Find a family or race" type="search" data-forge-find placeholder="Find a family or race…" value="${esc(d.forgeSearch.race)}">`}
      </div>
      <div class="forge-choice-grid">${cards.join('')}</div>
      <p class="forge-empty" role="status" ${cards.length ? 'hidden' : ''}>No playable races found.</p>
      ${renderSelectedRaceInfo(picked)}
    </section>`;
  }

  function filterForgeFamilies(root,d){
    const query = d.forgeSearch.race.trim().toLowerCase();
    const groups = new Map(forgeRaceFamilies(forgeDatabaseEntries('race')));
    const buttons = qsa('[data-forge-race-family]',root);
    let count = 0;
    for(const button of buttons){
      const name = button.dataset.forgeRaceFamily;
      const show = !query || name.toLowerCase().includes(query) ||
        groups.get(name)?.some(entry => entry.title.toLowerCase().includes(query));
      button.closest('article').hidden = !show;
      if(show) count++;
    }
    const empty = root.querySelector('.forge-empty');
    if(empty) empty.hidden = count > 0;
  }

  function forgePortrait(d,race,existing){
    if(d.appearance?.portraitSource==='race') return d.appearance.portrait || entryImage(race,'race');
    return d.appearance?.portrait || characterImage(existing) || entryImage(race,'race');
  }

  function forgeWealth(value){
    if(value == null || value === '') return 'Unavailable';
    if(typeof value !== 'object') return String(value);
    return Object.entries(value).filter(([,amount]) => typeof amount === 'number' || typeof amount === 'string')
      .map(([coin,amount]) => `${amount} ${titleCase(coin)}`).join(', ') || 'Unavailable';
  }

  function languageContext(d){
    return {race:entryBySlug('race',d.raceSlug),races:forgeDatabaseEntries('race'),saved:establishedSheet(d),
      groups:patronGroups(),classes:classRows(d),patrons:classPatronRecordsForDraft(d),
      esc,illustration:forgeIllustration,emblem:forgeEmblem,domains:deityDomains,title:patronTitleLine,info:forgeCompendiumButton};
  }
  function languageView(d){
    return window.AsteriaForgeOrigin?.languages?.view(d,languageContext(d)) ||
      {issue:'Loading languages…',rows:[]};
  }

  function forgeResource(stat,existing,key){
    if(Array.isArray(existing?.[key]))return existing[key].slice();
    if(stat==null)return [];
    const calc = window.asteriaResourceMaxFromCharacteristic || ((value,modifier = 0) => 10 + Math.max(0,Number(value)||0)*10 + (Number(modifier)||0));
    const maximum = calc(stat,existing?.resourceMods?.[key]);
    return [maximum,maximum];
  }

  function statResources(stats,existing){
    return Object.fromEntries(window.AsteriaForgeStats.resources.map(([id,key])=>[id,forgeResource(stats[key],existing,id)]));
  }

  // Pure read of a normalised draft. Never apply or persist a grant during rendering.
  function renderForgeLivePreview(d){
    const race = entryBySlug('race',d.raceSlug);
    const existing = establishedSheet(d);
    const portrait = forgePortrait(d,race,existing);
    const stats = finalForgeCharacteristics(d);
    const origin = entryBySlug('origin',d.originSlug) || FALLBACK_BACKGROUNDS.find(bg => bg.slug === d.originSlug || bg.slug === d.backgroundSlug);
    const {title,wealth}=originSummary(d);
    const rows = [
      ['Level',existing?.level ?? existing?.character?.level ?? 0],
      ...(d.details.nickname ? [['Title',d.details.nickname]] : []),
      ['Racial family',d.forgeRaceFamily || (race && forgeRaceFamily(race)) || 'Unselected'],
      ['Race',race?.title || 'Unselected'],
      ...(d.classSlug ? classRows(d).flatMap(row => [
        [row.role+' class',row.title,row.entry],...(row.patron ? [[row.title+' patron',row.patron]] : [])
      ]) : [['Class',existing?.klass || 'Unselected']]),
      ['Social class',wealth?.group.name || 'Unselected'],
      ['Background',title || origin?.title || existing?.originTitle || existing?.character?.origin?.title || 'Unselected'],
      ['Birthplace',d.origin.birthplace || 'Unspecified'],
      ['Starting wealth',wealth ? wealth.value+(wealth.locked?' · Locked':existing?' · Issued':' · At forging') : forgeWealth(existing?.startingWealth)],
      ...(wealth?[['Approval',wealth.status]]:[]),
      ...(race || existing ? languageView(d).rows : [['Languages','—']]),
      ...(activeTab==='Review' && d.origin.beliefs ? [['Personal beliefs',d.origin.beliefs]] : []),
      [existing ? 'Learned skills' : 'Starting skills ('+forgeSkills(d).selected.length+'/6)',skillNames(d)],
      ...(activeTab==='Skills' && race ? [['Automatic racial skills',racialSkillSummary(d)]] : [])
    ];
    return `<div class="forge-live-portrait">${portraitMarkup(portrait,d.appearance.portraitCrop)}
        <h3 class="forge-live-name">${esc(d.details.name || 'Unnamed Character')}</h3>
      </div>
      <dl class="forge-live-summary">${rows.map(([label,value,entry]) => `<div><dt>${esc(label)}</dt><dd>${entry ? forgeEmblem(entry) : label==='Starting wealth' && wealth ? `<img width="20" height="20" alt="" src="assets/currency/${window.AsteriaForgeOrigin.coinArt[wealth.group.key]}.png"> ` : ''}${esc(value)}</dd></div>`).join('')}</dl>
      ${equipmentPreview(d)}
      ${d.classSlug && (activeTab==='Magic' || d.magicTypes.length || racialMagicTypesForDraft(d).length)?renderMagicPreview(d):''}
      ${['Affinity Rolls','Review'].includes(activeTab)?affinityPreview(d):''}
      <h3 class="forge-divider">Characteristics</h3>
      <div class="forge-live-stats">${FORGE_CHARACTERISTICS.map(key => `<div><span>${FORGE_STAT_LABELS[key]}</span><b>${race && stats[key]!=null ? esc(stats[key]) : '—'}</b></div>`).join('')}</div>
      ${window.AsteriaForgeStats.resourceBars(race ? statResources(stats,existing) : {})}
      ${race && activeTab!=='Skills' ? `<div class="forge-racial-skills"><h3>Automatic racial skills</h3>${esc(racialSkillSummary(d))}</div>` : ''}
      ${activeTab==='Appearance' ? `<p class="identity-live" aria-label="Identity and appearance">${esc([d.details.age && 'Age '+d.details.age,d.details.gender,d.details.pronouns,identity.description(d.appearance)].filter(Boolean).join(' · '))}</p>` : ''}`;
  }

  const identity = window.AsteriaForgeIdentity;
  const uploads = new WeakMap();
  // Established sheets can have legacy skill counts and missing affinity
  // records. Identity edits preserve the original sheet without re-forging it.
  function identityIssue(d){
    if(!String(d.details.name ?? '').trim()) return 'Enter a character name.';
    if(uploads.get(d)?.busy) return 'Wait for the portrait upload to finish.';
    if(!establishedSheet(d) && identity?.issue){
      const entry=entryBySlug('race',d.raceSlug);
      return identity.issue(entry,d.details,d.appearance,forgePortrait(d,entry),forgeOwner(),
        ['127.0.0.1','localhost','[::1]'].includes(window.location?.hostname));
    }
    for(const key of ['height','weight']){
      const v=d.appearance[key];
      if(v!=='' && v!=null && Number.isFinite(Number(v)) && Number(v)<=0) return 'Height and weight must be positive or empty.';
    }
    return '';
  }

  function portraitMarkup(url,style,alt='Character portrait'){
    return url ? `<img data-forge-framed src="${esc(url)}" style="${identity?.cropStyle(style) || ''}" alt="${esc(alt)}">` : '';
  }

  function draftCard(d,race,portrait){
    const saved=window.chars?.[d.editCharacterId];
    const character={
      name:d.details.name.trim() || 'Unnamed Character',race:race?.title,klass:classDisplayNameFromDraft(d),
      level:saved?.level ?? saved?.character?.level ?? saved?.characterLevel ?? 0,
      campaign:saved ? characterCampaignName(saved) : 'Unassigned Campaign',
      portrait,cardColour:d.cardColour,appearance:d.appearance
    };
    return renderCharacterCard(character,'',null);
  }

  function identityStage(d){
    const race=entryBySlug('race',d.raceSlug);
    const portrait=forgePortrait(d,race,window.chars?.[d.editCharacterId]);
    return identity.render(d,race,{esc,portrait,card:draftCard(d,race,portrait),...uploads.get(d)});
  }

  function refreshIdentity(root,d){
    const preview=root.querySelector('[data-forge-live-preview]');
    if(preview) preview.innerHTML=renderForgeLivePreview(d);
    const card=root.querySelector('[data-identity-card]');
    if(card){
      const race=entryBySlug('race',d.raceSlug);
      card.innerHTML=draftCard(d,race,forgePortrait(d,race,window.chars?.[d.editCharacterId]));
    }
    const issue=identityIssue(d);
    const required=forgeRequirement(activeTab,d);
    const button=root.querySelector('[data-phase3-forge-next],[data-phase3-save-character]');
    if(button) button.disabled=Boolean(required || forgeSaving);
    const field=root.querySelector('[data-phase3-detail=name]');
    if(field) field.setAttribute('aria-invalid',String(!d.details.name.trim()));
    const note=root.querySelector('.forge-note');
    if(note) note.textContent=required || (activeTab==='Review'?'Ready to save.':'Appearance is cosmetic. You can update it in My Characters.');
    const steps=qsa('[data-phase3-step]',root);
    for(const step of steps){
      const stage=CREATOR_STEPS[Number(step.dataset.phase3Step)];
      if(stage==='Appearance'){
        step.classList.toggle('done',!issue);
        const check=step.querySelector('.forge-step-check');
        if(issue) check?.remove();
        else if(!check) step.insertAdjacentHTML('beforeend','<span class="forge-step-check" aria-label="Complete">✓</span>');
      }
      if(CREATOR_STEPS.indexOf(stage)>2) step.disabled=stageBlocked(Number(step.dataset.phase3Step),d);
    }
  }

  function setFrame(d,value,root){
    identity.frame(d.appearance,value);
    const style=identity.cropStyle(d.appearance.portraitCrop);
    qsa('[data-forge-framed]',root).forEach(image=>image.style.cssText=style);
    qsa('[data-forge-frame]',root).forEach(control=>{
      control.value=d.appearance.portraitCrop[control.dataset.forgeFrame];
      control.nextElementSibling.textContent=control.value+'%';
    });
  }

  function bindPortrait(root){
    const area=root.querySelector('.identity-frame');
    if(!area) return;
    const d=state.drafts.characterCreator;
    const file=root.querySelector('[data-forge-file]');
    file.addEventListener('change',()=>{
      const selected=file.files?.[0];
      file.value='';
      if(selected) uploadPortrait(d,selected);
    });
    const progress=root.querySelector('[data-forge-upload-progress]');
    if(uploads.get(d)?.percent!=null) progress.value=uploads.get(d).percent;
    const img=area.querySelector('img');
    if(!img) return;
    const reportError=()=>{
      const status=root.querySelector('[data-forge-upload-message]');
      if(status) status.textContent='Portrait unavailable. Check the connection or choose another image.';
    };
    img.addEventListener('error',reportError,{once:true});
    if(img.complete && !img.naturalWidth) reportError();
    let start=null;
    area.addEventListener('pointerdown',event=>{
      if(event.button!==0 || start) return;
      area.setPointerCapture(event.pointerId);
      start={pointer:event.pointerId,x:event.clientX,y:event.clientY,value:identity.crop(d.appearance.portraitCrop)};
    });
    area.addEventListener('pointermove',event=>{
      if(!start || start.pointer!==event.pointerId) return;
      const {width,height}=area.getBoundingClientRect();
      const zoom=start.value.zoom/100;
      const scale=Math.max(width/img.naturalWidth,height/img.naturalHeight);
      const dx=Math.max(1,img.naturalWidth*scale*zoom-width);
      const dy=Math.max(1,img.naturalHeight*scale*zoom-height);
      setFrame(d,{...start.value,x:dx<=1?start.value.x:start.value.x+(start.x-event.clientX)*100/dx,
        y:dy<=1?start.value.y:start.value.y+(start.y-event.clientY)*100/dy},root);
    });
    area.addEventListener('lostpointercapture',()=>{start=null;persistForgeDraft();});
  }

  async function uploadPortrait(d,file){
    const firebase=window.AsteriaFirebase;
    const uid=forgeOwner();
    if(uploads.get(d)?.busy) return;
    const stateForUpload={busy:true,message:'Preparing portrait…'};
    uploads.set(d,stateForUpload);
    const current=()=>d===state.drafts.characterCreator && uid===forgeOwner() && draftOwner===uid;
    const visible=()=>current() && activeSystem==='characterCreator' && forgeMode==='create' && activeTab==='Appearance';
    if(visible()) render();
    try{
      if(!firebase?.isReady?.() || !firebase.uploadForgePortrait) throw Error('Sign in and reconnect before uploading a portrait.');
      const image=await identity.prepare(file);
      if(!current()) return;
      const url=await firebase.uploadForgePortrait(d.editCharacterId,image,percent=>{
        stateForUpload.percent=percent;
        stateForUpload.message=percent===100?'Loading new portrait…':`Uploading portrait · ${percent}%`;
        if(!visible()) return;
        const root=byId('phase3GameplayShell');
        const progress=root?.querySelector('[data-forge-upload-progress]');
        if(progress) progress.value=percent;
        const message=root?.querySelector('[data-forge-upload-message]');
        if(message) message.textContent=stateForUpload.message;
      });
      if(!current()) return;
      const check=new Image();
      check.src=url;
      try{ await check.decode(); }catch{ throw Error('The uploaded portrait could not be displayed. Try again.'); }
      if(!current()) return;
      identity.setPortrait(d.appearance,url,'upload');
      stateForUpload.message=persistForgeDraft() ? 'Portrait uploaded. The selection is saved in this device draft.' : 'Portrait uploaded. This draft could not be saved on this device.';
    }catch(error){
      stateForUpload.message=(error.message || 'Upload failed.')+' Your previous portrait is unchanged.';
    }finally{
      stateForUpload.busy=false;
      if(visible()){
        forgeFocus='[data-forge-upload]';
        render();
      }else if(current() && activeSystem==='characterCreator' && forgeMode==='create') render();
    }
  }

  function updateAppearance(target,root,d){
    const data=target.dataset;
    if(data.forgeFile!==undefined) return true; // handled by change, after file selection
    if(data.forgeFrame){
      setFrame(d,{...identity.crop(d.appearance.portraitCrop),[data.forgeFrame]:target.value},root);
      persistForgeDraft();
      return true;
    }
    const key=data.identitySelect || data.identityCustom;
    if(key){
      let value=target.value;
      if(data.identitySelect){
        const input=target.nextElementSibling;
        const custom=value==='@custom';
        input.hidden=!custom;
        if(custom){
          value=input.value;
          input.focus();
        }
        const detail=target.parentElement.querySelector('small');
        if(detail) detail.remove();
        if(!custom && value.length>25) target.parentElement.insertAdjacentHTML('beforeend',`<small>${esc(value)}</small>`);
      }
      d[data.scope][key]=value;
      if(key==='gender'){
        const config=identity.options(entryBySlug('race',d.raceSlug),value);
        for(const range of qsa('[data-forge-range]',root)) range.textContent=identity.rangeLabel(config[range.dataset.forgeRange]);
      }
    }else if(data.forgeColour){
      d.appearance[data.forgeColour]=target.value;
      const group=target.closest('.identity-palette');
      group.querySelectorAll('[aria-pressed]').forEach(button=>button.setAttribute('aria-pressed','false'));
      target.parentElement.style.setProperty('--paint',target.value);
      target.parentElement.firstChild.textContent='✓';
      group.querySelector('small').textContent=target.value;
    }else if(['height','weight'].includes(data.phase3Appearance)){
      const output=root.querySelector(`[data-forge-imperial="${data.phase3Appearance}"]`);
      if(output) output.textContent=identity.imperial(data.phase3Appearance,target.value);
      return false;
    }else return false;
    persistForgeDraft();
    refreshIdentity(root,d);
    return true;
  }

  function appearanceAction(target){
    const data=target.dataset;
    const root=byId('phase3GameplayShell');
    const d=state.drafts.characterCreator;
    if(data.forgeUpload!==undefined){
      root.querySelector('[data-forge-file]').click();
      return true;
    }
    if(data.forgeResetFrame!==undefined){
      setFrame(d,null,root);
      persistForgeDraft();
      return true;
    }
    if(data.forgeSwatch){
      const key=data.forgeSwatch;
      d.appearance[key]=data.value;
      const group=target.closest('.identity-palette');
      group.querySelectorAll('[aria-pressed]').forEach(button=>button.setAttribute('aria-pressed',String(button===target)));
      const picker=group.querySelector('.identity-picker');
      picker.firstChild.textContent='+';
      picker.style.setProperty('--paint','transparent');
      group.querySelector('small').textContent=data.value;
      persistForgeDraft();
      refreshIdentity(root,d);
      return true;
    }
    if(data.forgeArt!==undefined){
      const src=identity.artwork(entryBySlug('race',d.raceSlug))[Number(data.forgeArt)];
      if(src && !uploads.get(d)?.busy){
        identity.setPortrait(d.appearance,src,'race');
        uploads.delete(d);
        persistForgeDraft();
        render();
      }
      return true;
    }
    return false;
  }


  function renderForgeLanguages(d){
    return window.AsteriaForgeOrigin?.languages?.render(d,languageContext(d)) || 'Loading languages…';
  }

  function renderForgeHeading(title,description){
    return `<header class="forge-stage-heading"><h2 class="forge-stage-title forge-divider" tabindex="-1">${esc(title)}</h2><p>${esc(description)}</p></header>`;
  }

  function renderCharacterCreator(){
    const d = draft();
    const tabs = forgeTabsForDraft(d);
    const stage = forgeStage(activeTab);
    const current = CREATOR_STEPS.indexOf(stage);
    const progress = Math.round((current + 1) * 100 / CREATOR_STEPS.length);
    const familyOpen = activeTab === 'Race' && !establishedSheet(d) && Boolean(d.forgeRaceFamily);
    const required = forgeRequirement(activeTab,d);
    const canLeaveClass = !classSelectionIssue(d) && !religiousPatronIssues(d).length;
    const toPatron = activeTab === 'Class' && !canLeaveClass && !required;
    const patron = activeTab === 'Patron' && activePatronClass(d);
    const hasDetail = (activeTab === 'Class' && d.classSlug) || (patron && patronChoice(d,patron).candidate);
    const instructions = {
      Class:'Choose a primary class and an optional second class. Both become permanent when forged.',
      Patron:'Select a pantheon and confirm a deity for each religious class.',
      Magic:establishedSheet(d)?'Your saved magic is read-only here.':'Choose your class elements. Inspect any emblem for details. Racial grants are separate.',
      Appearance:'Define who your character is and how they appear in the world of Asteria.',
      Origin:'Choose a background and record your character’s story.',
      Characteristics:establishedSheet(d) ? 'Saved characteristics are read-only. Spend points through character progression.' :
        'Roll once digitally or enter your physical dice total with the pencil. Racial modifiers apply automatically.',
      Skills:establishedSheet(d) ? 'Learned skills are read-only here. Use your character dashboard for training.' : 'Choose six starting skills. Racial skills are granted automatically.',
      'Affinity Rolls':'Roll for each skill and element. Skill caps limit training. New skills start at Novice.',
      Languages:'Define your character’s known languages, religious affiliation and personal beliefs.',
      Equipment:establishedSheet(d) ? 'Review the items on your character sheet.' : 'Choose your gear, plan purchases and keep unspent currency.',
      Review:'Expand a summary to check its details. Choose Edit to make changes.'
    };
    const notice = forgeNotice;
    forgeNotice = '';
    return `<section class="phase3-creator forge-creation-shell forge-navigation-host">
      <aside class="forge-creation-panel forge-creation-nav forge-page-sidebar" aria-label="Character Forge stages">
        <div class="forge-panel-scroll" data-forge-scroll="navigation">
          <details data-forge-panel="nav" ${!forgeCompact?.matches || forgePanels.nav ? 'open' : ''}>
            <summary><span class="forge-anvil" aria-hidden="true"></span>Character Forge<small>Step ${current+1} of ${CREATOR_STEPS.length}</small></summary>
            <div class="forge-subtitle">${d.editCharacterId ? 'Edit Your Character' : 'Create Your Character'}</div>
            <nav class="phase3-stepper forge-creation-stepper" aria-label="Creation stages">
              ${CREATOR_STEPS.map((step,index) => {
                const done = step !== 'Review' && tabs.filter(key => forgeStage(key) === step).every(key => forgeTabComplete(key,d));
                return `<div><button type="button" class="${step===stage?'active':''} ${done?'done':''}" aria-current="${step===stage?'step':'false'}" data-phase3-step="${index}" ${stageBlocked(index,d) ? 'disabled' : ''}>
                  <b>${index+1}</b><span>${esc(FORGE_STAGES[step])}${step==='Class'?'<small class="forge-patron-step">Divine Patronage</small>':''}</span>${done ? '<span class="forge-step-check" aria-label="Complete">✓</span>' : ''}
                </button></div>`;
              }).join('')}
            </nav>
            <div class="forge-creation-progress"><span>Step ${current+1} of ${CREATOR_STEPS.length}</span><span>${progress}%</span><progress max="100" value="${progress}" aria-label="Creation progress"></progress></div>
            <div class="forge-draft-actions">
              <button type="button" class="asteria-menu-button" data-forge-save-draft>Save Draft</button>
              <button type="button" class="asteria-menu-button" data-forge-my-characters>Exit to My Characters</button>
            </div>
          </details>
        </div>
      </aside>
      <main class="forge-creation-panel forge-creation-main phase3-creator-body" aria-label="Current creation stage">
        <div class="forge-panel-scroll" data-forge-scroll="stage">
          <div id="forgeDraftStatus" role="status">${esc(notice)}${notice && !d.editCharacterId ? '<button type="button" data-forge-start-over>Start over</button>' : ''}</div>
          ${activeTab === 'Race' ? '' : renderForgeHeading(activeTab === 'Characteristics' ? '5. Characteristics' : ['Magic','Skills','Affinity Rolls','Languages','Equipment','Review'].includes(activeTab) ? (current+1)+'. '+FORGE_STAGES[activeTab] : activeTab === 'Patron' ? 'Divine Patron Selection' : FORGE_STAGES[activeTab] || activeTab,instructions[activeTab])}
          ${stage === 'Class' ? `<div class="forge-substeps" role="group" aria-label="Class requirements">${tabs.filter(key => forgeStage(key) === 'Class').map(key =>
            `<button type="button" class="forge-secondary" data-forge-tab="${key}" aria-pressed="${key === activeTab}" ${key !== 'Class' && !forgeTabComplete('Class',d) ? 'disabled' : ''}>${key === 'Patron' ? 'Divine Patronage' : key}</button>`).join('')}</div>` : ''}
          ${renderForgeTab(activeTab)}
        </div>
      </main>
      <aside class="forge-creation-panel forge-creation-preview" aria-label="Character preview">
        <div class="forge-panel-scroll" data-forge-scroll="preview">
          <details data-forge-panel="preview" ${!forgeCompact?.matches || forgePanels.preview ? 'open' : ''}>
            <summary>Character Preview</summary>
            <div data-forge-live-preview>${renderForgeLivePreview(d)}</div>
          </details>
        </div>
      </aside>
      <footer class="phase3-actions forge-creation-footer">
        <button type="button" class="asteria-menu-button" data-phase3-forge-prev ${current === 0 && !familyOpen ? 'disabled' : ''}>‹ &nbsp; Previous</button>
        <span class="forge-note" role="status">${familyOpen && forgeRaceFamilyReady(d) ? '<button type="button" data-forge-view-details>View selected race details ↓</button>' :
          hasDetail && !required ? '<button type="button" data-forge-jump="info">View selection details ↓</button>' :
          esc(required || (activeTab==='Characteristics' ? (establishedSheet(d) ? 'Saved values preserved.' : 'All nine characteristics recorded.') : activeTab === 'Review' ? 'Ready to save.' : instructions[activeTab] || 'Select a race to continue.'))}</span>
        ${activeTab==='Review' ? '' : d.reviewReturn && forgeRaceFamilyReady(d) ?
          '<button type="button" class="asteria-menu-button primary" data-forge-tab="Review">Return to Review &amp; Forge</button>' :
          `<button type="button" class="asteria-menu-button primary" data-phase3-forge-next ${required ? 'disabled' : ''}>${toPatron ? 'Choose Patron' : activeTab==='Magic' ? 'Continue to Skills' : activeTab==='Skills' ? 'Continue to Affinity' : activeTab==='Affinity Rolls' ? 'Continue to Languages &amp; Beliefs' : activeTab==='Languages' ? 'Continue to Equipment &amp; Currency' : activeTab==='Equipment' ? 'Continue to Review &amp; Forge' : 'Continue'} &nbsp; ›</button>`}
      </footer>
      ${forgeDetailEntry ? renderForgeDetailViewer(forgeDetailEntry) : ''}
    </section>`;
  }

  function entryPath(entry){
    return array(entry?.categoryPath || entry?.path);
  }

  function renderForgeTab(tab){
    const d = draft();
    // Campaign-specific race limits will be controlled later in Campaign Forge.
    if(tab === 'Race') return renderForgeRaceStage(d);
    if(tab === 'Languages') return renderForgeLanguages(d);
    if(tab === 'Class') return renderClassSelection(d);
    if(tab === 'Patron') return renderPatronSelection();
    if(tab === 'Appearance') return identityStage(d);
    if(tab === 'Origin') return renderOriginBuilder();
    if(tab === 'Characteristics') return renderCharacteristics();
    if(tab === 'Magic') return renderMagicSelection();
    if(tab === 'Skills') return renderStartingSkills();
    if(tab === 'Affinity Rolls') return renderAffinityRolls();
    if(tab === 'Equipment') return renderStartingEquipment();
    return renderCharacterReview();
  }

  // These are coordinates in the illustrative fallback sheets, never the
  // catalogue. A new entry works without art and its own images take priority.
  const classPortraitTiles = [
    'artificer','barbarian','bloodhunter','cleric','creed','druid',
    'duelist','fighter','guardian','inquisitor','mancer','monk',
    'nightstalker','occultist','paladin','phantom','primal','ranger',
    'reaper','rogue','scout','sentinel','shadow-blade','sorcerer',
    'spellblade','summoner','warden','warlock','warrior','wizard'
  ];
  const pantheonTiles = ['pantheon-of-elements','aetherion-pantheon','light-court','the-nethyros-pantheon',
    'the-outsiders','dark-court','primordials','old-iron-saints'];

  function forgeIllustration(entry,kind){
    const artwork = entry.images?.portrait || entry.images?.artwork || entry.imagePath || entry.metadata?.image;
    const id = slug(entry.slug || entry.title);
    const index = kind === 'class' ? classPortraitTiles.indexOf(id) : kind === 'pantheon' ?
      pantheonTiles.indexOf(id) : 8 + [...id].reduce((hash,ch) => (hash * 31 + ch.charCodeAt(0)) % 8,0);
    const columns = kind === 'class' ? 6 : 4;
    const rows = kind === 'class' ? 5 : 4;
    const x = index % columns * 100 / (columns-1);
    const y = Math.floor(index / columns) * 100 / (rows-1);
    return `<span class="forge-illustration" aria-hidden="true">
      ${index < 0 ? '' : `<i class="forge-tile-${kind}" style="background-position:${x}% ${y}%"></i>`}
      ${artwork ? `<img alt="" src="${esc(artwork)}" loading="lazy">` : ''}
    </span>`;
  }

  function forgeEmblem(entry,kind = 'class'){
    const icon = entry.images?.symbol || entry.images?.emblem || entry.metadata?.emblemPath || (kind === 'talent' && entry.imagePath);
    const symbol = entry.metadata?.symbol || entry.symbol || entry.title?.charAt(0) || '✦';
    const colour = entry.metadata?.classColour || entry.classColour;
    return `<span aria-hidden="true" class="forge-emblem" style="--crest:${/^#[0-9a-f]{6}$/i.test(colour) ? colour : '#edcc84'}">
      ${esc(String(symbol).length > 3 ? entry.title.charAt(0) : symbol)}${icon ? `<img src="${esc(icon)}" alt="">` : ''}
    </span>`;
  }

  function forgeText(value){
    const text = array(value).map(item => typeof item === 'object' ? item.title || item.name : item)
      .filter(Boolean).join(' · ').replace(/[*_\x60#]/g,'').trim();
    return /^(information coming soon|gm-only|excellent —|here[’']s |certainly[!,])/i.test(text) ? '' : text;
  }

  function forgeDescription(entry){
    if(!entry) return '';
    const overview = String(entry.sections?.Overview || '').replace(/^# .*$/m,'').trim();
    const text = [entry.metadata?.description,overview,entry.summary,entry.description].map(forgeText)
      .find(value => value && value !== entry.title) || '';
    return text.split(/\r?\n/)[0];
  }

  // Keep complete lore in the panel and dialogue. Long title lists and
  // domain paragraphs otherwise change the height of every card in the grid.
  function cardExcerpt(value,words){
    const parts = forgeText(value).split(/\s+/);
    return parts.slice(0,words).join(' ') + (parts.length > words ? '…' : '');
  }

  function forgeCompendiumButton(entry,label){
    return `<button type="button" class="forge-secondary" data-forge-codex="${esc(entry.id)}">${esc(label)}</button>`;
  }

  function renderClassTalents(entry,d){
    const tier = Number(d.previewTier) || 1;
    const entries = talentsForClass(entry.title).filter(isPublicPlayerEntry);
    // Use the same class identity and duplicate resolution as the dashboard.
    const catalogue = window.AsteriaTalents?.buildTalentCatalog?.({classSlug:entry.slug},entries);
    const visible = catalogue ? catalogue.filter(t => t.tier === tier)
      .map(t => entries.find(e => (e.id || e.slug) === t.sourceId)).filter(Boolean) :
      entries.filter(t => Number(String(metadataValue(t,['talentTier','tier'])).match(/\d+/)?.[0]) === tier);
    return `<section class="forge-talents" aria-label="Class talent preview">
      <h4>Class Talents</h4>
      <div role="tablist" aria-label="Talent tiers">${[1,2,3,4,5].map(n =>
        `<button type="button" role="tab" id="forge-tier-${n}" data-forge-tier="${n}" aria-label="Tier ${n}" aria-controls="forge-talents"
          tabindex="${n===tier?0:-1}" aria-selected="${n===tier}">T${n}</button>`).join('')}</div>
      <div id="forge-talents" role="tabpanel" aria-labelledby="forge-tier-${tier}" tabindex="0" data-forge-scroll="tier-${entry.slug}-${tier}">
        ${visible.map(talent => {
          const m = talent.metadata || {};
          const rank = String(m.rankDetails?.[0] || '').split(/^### /m).find(section => /^Description/i.test(section));
          const description = forgeText(rank?.split(/\n/).slice(1).find(line => line.trim())) || forgeDescription(talent);
          const costs = [m.cost,m.hpCost,m.staminaCost,m.manaCost,m.resourceCost].map(forgeText).filter(v => v && !/^none$/i.test(v));
          const details = [m.abilityType,m.range,m.duration].map(forgeText).filter(Boolean);
          return `<article>${forgeEmblem(talent,'talent')}<div>
            <button type="button" data-forge-codex="${esc(talent.id)}" aria-label="Inspect ${esc(talent.title)}">${esc(talent.title)}</button>
            <p>${esc(description || 'Description unavailable')}</p>
            <small>Requires ${esc(forgeText(m.prerequisite || m.requirements) || 'unavailable')}${costs.length ? ` · ${esc(costs.join(' · '))}` : ''}</small>
            ${details.length ? `<small>${esc(details.join(' · '))}</small>` : ''}
          </div></article>`;
        }).join('') || `<p>Tier ${tier} information unavailable for ${esc(entry.title)}.</p>`}
      </div>
      <small>Preview only. Tier 1 purchases unlock at Level 1.</small>
    </section>`;
  }

  function selectedClassInfo(entry,d){
    const info = classInfoFromEntry(entry);
    const m = entry.metadata;
    return `<section class="forge-inspection" tabindex="-1" aria-label="Selected class">
      <div class="forge-selected-portrait">${forgeIllustration(entry,'class')}${forgeEmblem(entry)}</div>
      <div class="forge-profile">
        <h3>${esc(entry.title)}</h3><p>${esc(forgeDescription(entry) || 'Description unavailable')}</p>
        ${renderForgeFacts('Class focus',[
          ['Role',info.role],['Focus',forgeText(m.focus || info.combatStyle)],
          ['Recommended',forgeText(m.recommendedCharacteristics || [info.primaryStat,info.secondaryStat])],
          ['Strengths',forgeText(m.strengths || entry.sections?.Strengths)],['Weaknesses',forgeText(m.weaknesses || entry.sections?.Weaknesses)]
        ])}
        ${forgeCompendiumButton(entry,'Class Compendium')}
      </div>
      ${renderClassTalents(entry,d)}
    </section>`;
  }

  function classRows(d){
    const patrons = classPatronRecordsForDraft(d);
    return classSlugsFromDraft(d).map((id,index) => {
      const entry = classEntryFromValue(id);
      const patron = patrons.find(record => record.classSlug === id);
      return {id,entry,title:entry?.title || titleCase(id),role:index ? 'Secondary' : 'Primary',
        patron:patron?.patronName || (isReligiousClassEntry(entry) ? (d.editCharacterId ? 'Unrecorded' : 'Awaiting confirmation') : '')};
    });
  }

  function renderSelectedClasses(d){
    return `<section class="forge-selected-classes" tabindex="-1" aria-label="Selected classes">
      <h3>Selected Classes</h3>
      <div class="forge-slot-list">
        ${classRows(d).map(({id,entry,role,title,patron},i) => `<div class="forge-slot">
          <button type="button" data-forge-inspect-class="${esc(id)}" aria-pressed="${(d.previewClass || d.classSlug) === id}">
            ${forgeEmblem(entry || {title})}<span><small>${role} class</small>${esc(title)}</span>
          </button>
          ${patron ? `<button type="button" data-phase3-patron-class="${esc(id)}">Patron · ${esc(patron)}</button>` : ''}
          ${d.editCharacterId ? '' : `<div><button type="button" data-forge-change="${i}">Change ${role.toLowerCase()}</button>
            ${i ? '<button type="button" data-phase3-class-mode="single">Remove</button>' : ''}</div>`}
        </div>`).join('')}
        ${!d.editCharacterId && d.classSlug && !d.extraClassSlugs.length ? (d.classMode === 'multi' ?
          '<button type="button" class="forge-secondary" data-phase3-class-mode="single">Cancel second class</button>' :
          '<button type="button" class="forge-secondary" data-phase3-class-mode="multi">＋ Add Second Class</button>') : ''}
        <aside><h4>Multiclass rules</h4>Choose up to two classes. Both progress with your character level. Classes are permanent once forged.</aside>
      </div>
    </section>`;
  }

  function renderClassSelection(d){
    const catalogue = forgeDatabaseEntries('class');
    const categories = [...new Set(catalogue.map(entry => entryCategory(entry)))].sort();
    const selected = classSlugsFromDraft(d);
    const search = d.forgeSearch.class.trim().toLowerCase();
    const filtered = catalogue.filter(entry => (!d.classCategory || entryCategory(entry) === d.classCategory) &&
      [entry.title,entryCategory(entry),entry.metadata.role,entry.metadata.combatStyle].join(' ').toLowerCase().includes(search));
    const current = classEntryFromValue(selected.includes(d.previewClass) ? d.previewClass : d.classSlug);
    const slot = d.classMode === 'multi' && d.classSlot !== 0 ? 'secondary' : 'primary';
    return `<section class="forge-stage-two">
      ${d.editCharacterId ? '<p class="forge-rule-note">Classes are permanent. Patron changes require GM approval in play.</p>' : `
      <div class="forge-catalogue-tools">
        <label>Class filter<select data-forge-class-category><option value="">All classes</option>${categories.map(name =>
          `<option ${d.classCategory===name?'selected':''}>${esc(name)}</option>`).join('')}</select></label>
        <label>Search<input data-phase3-forge-search="class" type="search" value="${esc(d.forgeSearch.class)}" placeholder="Search classes"></label>
      </div>
      <div class="forge-grid-heading"><span role="status">Choose ${slot} class · ${filtered.length} available</span>
        ${d.classSlug ? '<button type="button" data-forge-jump="classes">Selected classes ↓</button>' : ''}</div>
      <div class="forge-catalogue-grid" role="group" aria-label="Playable classes" data-forge-scroll="classes-${esc(d.classCategory)}-${esc(search)}">
        ${filtered.map(entry => {
          const i = selected.indexOf(entry.slug);
          return `<button type="button" class="forge-illustrated" data-phase3-class="${esc(entry.slug)}" aria-pressed="${i>=0}">
            ${forgeIllustration(entry,'class')}${i>=0 ? `<small>✓ ${i ? 'Secondary':'Primary'}</small>` : ''}
            ${forgeEmblem(entry)}<strong>${esc(entry.title)}</strong>
          </button>`;
        }).join('') || '<p>No matching classes. Change your filter or search.</p>'}
      </div>`}
      ${current ? selectedClassInfo(current,d) : ''}
      ${renderSelectedClasses(d)}
    </section>`;
  }

  function deityField(entry,keys,headings=[]){
    const value = forgeText(metadataValue(entry,keys));
    if(value) return value;
    for(const heading of headings){
      const section = forgeText(entry.sections?.[heading]);
      if(section) return section;
      const line = (entry.body || '').split(/\n/).map(forgeText).find(text => text.toLowerCase().startsWith(heading.toLowerCase()+':'));
      if(line) return line.slice(heading.length+1).trim();
    }
    return '';
  }

  function deityDomains(entry){
    return deityField(entry,['divineDomains','domains'],['Domains','Domain']) || forgeText(entry.metadata?.divineDomain);
  }

  function renderPatronInfo(entry,item,d,group){
    const issue = patronRestriction(item,entry,d,group);
    const confirmed = d.classPatrons[item.slug] === entry.slug && !issue;
    const title = forgeText(entry.metadata?.deityTitle);
    return `<section class="forge-inspection forge-divinity" tabindex="-1" aria-label="Divine patron details">
      <div class="forge-selected-portrait">${forgeIllustration(entry,'deity')}${forgeEmblem(entry,'deity')}</div>
      <div class="forge-profile">
        <h3>${esc(entry.title)}${title ? ` · ${esc(title)}` : ''}</h3>
        <p>${esc(forgeDescription(entry) || 'Description unavailable')}</p>
        <div class="forge-divine-facts">
          ${renderForgeFacts('Divinity',[
            ['Domains',deityDomains(entry)],
            ['Associated magic',deityField(entry,['magicalElements','associatedMagic','elements','magicType'],['Associated Magic','Elements'])],
            ['Blessings',deityField(entry,['blessings','divineBlessings'],['Blessings'])]
          ])}
          ${renderForgeFacts('Beliefs',[
            ['Beliefs',deityField(entry,['beliefs'],['Beliefs','Worship'])],
            ['Teachings',deityField(entry,['teachings','doctrine'],['Teachings','Doctrine'])],
            ['Philosophy',deityField(entry,['philosophy'],['Philosophy'])]
          ])}
          ${renderForgeFacts('Patronage',[
            ['Obligations',deityField(entry,['obligations','duties'],['Obligations','Duties'])],
            ['Restrictions',issue || deityField(entry,['restrictions'],['Restrictions'])],
            ['Requirements',deityField(entry,['patronageRequirements','requirements'],['Requirements','Patronage Requirements'])]
          ])}
        </div>
        <div class="forge-patron-actions">
          ${forgeCompendiumButton(entry,'Deity Compendium')}
          <button type="button" class="forge-secondary" data-forge-confirm="${esc(item.slug)}" ${confirmed || issue || d.editCharacterId ? 'disabled':''}>
            ${esc(issue || (confirmed ? '✓ Confirmed for '+item.title : 'Confirm Divine Patron'))}
          </button>
        </div>
      </div>
    </section>`;
  }

  function renderPatronSelection(){
    const d = draft();
    const item = activePatronClass(d);
    if(!item) return '';
    const choice = patronChoice(d,item);
    const groups = patronGroups();
    const selected = groups.find(group => group.name === choice.category);
    const deity = selected?.deities.find(entry => entry.slug === choice.candidate);
    const search = d.forgeSearch.patron.trim().toLowerCase();
    const visible = (selected?.deities || []).filter(entry =>
      [entry.title,patronTitleLine(entry),deityDomains(entry)].join(' ').toLowerCase().includes(search));
    const requirement = religiousPatronIssues(d)[0];
    return `<section class="forge-stage-two">
      <div class="forge-patron-switch" role="group" aria-label="Religious classes">
        ${religiousClassSelections(d).map(row => `<button type="button" data-phase3-patron-class="${esc(row.slug)}" aria-pressed="${row.slug===item.slug}">
          ${forgeEmblem(row.entry)}<span>${row.role} · ${esc(row.title)}<small>${esc(patronEntryBySlug(d.classPatrons[row.slug])?.title || d.classPatrons[row.slug] || 'Requires Divine Patron')}</small></span>
        </button>`).join('')}
        <p>${esc(item.entry.metadata.role || item.title)}<small role="status">${esc(d.editCharacterId ? 'Changes require GM approval in play.' : requirement || 'Patronage confirmed.')}</small></p>
      </div>
      ${d.editCharacterId ? '' : `<h3>1. Select a Pantheon</h3>
      <div class="forge-catalogue-grid forge-pantheons" data-forge-scroll="pantheons-${esc(item.slug)}">
        ${groups.map(group => {
          const available = group.deities.filter(entry => !patronRestriction(item,entry,d,group)).length;
          const record = group.page || {title:group.name};
          return `<button type="button" class="forge-illustrated" data-forge-pantheon="${esc(group.name)}"
            aria-pressed="${group===selected}" ${!available ? 'disabled':''}>
            ${forgeIllustration(record,'pantheon')}
            <strong>${forgeEmblem(record,'pantheon')}${esc(group.name)}${group===selected?' ✓':''}</strong>
            <span>${esc(cardExcerpt(forgeDescription(record),9) || 'Description unavailable')}</span>
            <b>${available ? `${available} ${available===1?'deity':'deities'}` : 'Unavailable · Check with GM'}</b>
          </button>`;
        }).join('') || '<p>Pantheon information unavailable.</p>'}
      </div>
      ${selected ? `<div class="forge-grid-heading">
        <h3 tabindex="-1" id="forgeDeityHeading">2. Select a Deity · ${esc(selected.name)}</h3>
        <button type="button" data-forge-pantheon-back>Back to pantheons</button></div>
        <input type="search" aria-label="Search deities" data-phase3-patron-search value="${esc(d.forgeSearch.patron)}" placeholder="Search deities and domains">
        <div class="forge-catalogue-grid forge-deities" data-forge-scroll="deities-${esc(selected.name)}-${esc(search)}">
          ${visible.map(entry => {
            const title = forgeText(entry.metadata?.deityTitle);
            const domains = deityDomains(entry);
            const issue = patronRestriction(item,entry,d,selected);
            const summary = forgeDescription(entry).replace(/^Titles?:\s*/i,'').split(',')[0];
            return `<button type="button" class="forge-illustrated" data-phase3-class-patron-card="${esc(entry.slug)}" aria-pressed="${deity===entry}">
              ${forgeIllustration(entry,'deity')}
              <strong>${forgeEmblem(entry,'deity')}${esc(entry.title)}${deity===entry?' ✓':''}</strong>
              <span>${esc(cardExcerpt([title,domains!==title && domains].filter(Boolean).join(' · '),6) || 'Domain unavailable')}</span>
              ${issue ? `<b>${esc(issue)}</b>` : ''}<span>${esc(cardExcerpt(summary,5) || 'Description unavailable')}</span>
            </button>`;
          }).join('') || '<p>No deities match your search.</p>'}
        </div>` : ''}`}
      ${deity ? renderPatronInfo(deity,item,d,selected) : ''}
      ${renderSelectedClasses(d)}
    </section>`;
  }


  function originEntries(){
    return entriesForSelect('origin', FALLBACK_BACKGROUNDS);
  }
  function originLocations(){
    return window.AsteriaForgeOrigin.worldCatalogue(databaseEntries('location'),window.asteriaEconomy?.regionCatalogue);
  }
  function originIssue(d){
    if(!window.AsteriaForgeOrigin) return 'Loading backgrounds…';
    return window.AsteriaForgeOrigin.originIssue(d,originEntries());
  }
  function originSummary(d){
    return window.AsteriaForgeOrigin?.summary(d,originEntries(),window.chars?.[d.editCharacterId]) || {};
  }
  function renderOriginBuilder(){
    const d=draft();
    return window.AsteriaForgeOrigin?.render(d,{esc,entries:originEntries(),nodes:originLocations(),saved:window.chars?.[d.editCharacterId]}) || 'Loading backgrounds…';
  }

  const nOrDash=n=>n==null?'—':n;
  const die='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M12 1 22 7v10l-10 6-10-6V7zM2 7l10-2 10 2-4 10-6 6-6-6zM12 5l6 12H6zM12 1v4M2 17h4m12 0h4"/></svg>';
  const badge=(i,key)=>`<span class="stat-medal" data-emblem="${key}" aria-hidden="true" style="background-position:${i%3*50}% ${Math.floor(i/3)*50}%"></span>`;

  function renderCharacteristicCard({key,label,short},i,ctx){
    const model=window.AsteriaForgeStats;
    const {CHARACTERISTIC_TIER_RULES}=model;
    const {d,rules,existing,stats,busy,errors}=ctx;
    const record=existing ? existing.characteristicRolls?.[key] : d.characteristicRolls?.[key];
    const digital=record?.source==='server-digital' && model.confirmedRoll(record.roll,record.formula,record.requestId);
    const pending=!existing && d.statRequests?.[key];
    const value=stats[key];
    const input=existing ? record?.value : d.characteristics[key];
    const {min,max,modifierKnown}=rules.limits[key];
    const formula=rules.statRolls[key];
    const hasDice=formula!=='Manual';
    const locked=existing || digital || pending;
    const done=existing || model.completed(d,rules,key);
    const cap=rules.tierCaps[key];
    const invalid=!done && input!=null && input!=='';
    const title=busy.has(key) ? 'Rolling…' : pending ? 'Retry roll' : 'Roll '+formula;
    const status=errors.get(key) || (!done && input!=null && input!=='' && !record && model.baseValue(input,rules.limits[key])!==null ?
      'Earlier draft. Confirm your base roll by entering it again.' : invalid ? 'Enter a whole number from '+min+' to '+max+'.' :
      !done && !hasDice ? 'Formula unavailable · enter manually' :
      done && Number(input)+rules.modifiers[key]!==value && !existing ? 'Racial limit applied' : '');
    const detail=existing && !record ? 'Base roll unavailable' : hasDice ? formula+' · '+min+'–'+max : 'Manual · '+min+'–'+max;
    return `<article data-stat-card="${key}" class="stat-frame stat-card-forge" aria-labelledby="stat-title-${key}" data-complete="${Boolean(done)}">
      <div class="stat-frame-body">
        <div class="stat-top">${badge(i,key)}
          <h3 id="stat-title-${key}">${label} <small>(${short})</small></h3>
          <div class="stat-math"><span>Base <b>${esc(nOrDash(done?input:null))}</b></span>
            <span title="Racial Modifier">Racial <b>${modifierKnown ? signed(rules.modifiers[key]) : '—'}</b></span></div>
          <output class="stat-plate" aria-label="Final ${label}" for="stat-input-${key}"><span>${esc(nOrDash(value))}</span></output>
        </div>
        <div class="stat-actions">
          ${digital && record.roll ? `<button type="button" class="stat-roll" data-stat-replay="${key}" aria-label="View ${label} dice in 3D" title="${esc(record.roll.results[0].faces.join(' + '))} = ${esc(record.value)}">${die} View dice</button>` :
            existing || !hasDice ? `<span class="stat-source">${existing?'Saved':'Manual'}</span>` :
            `<button type="button" data-stat-roll="${key}" class="stat-roll" aria-label="${title} for ${label}" ${done || busy.has(key)?'disabled':''}>${die}${title}</button>`}
          <label class="stat-manual" title="Enter a physical roll for ${label}">
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m3 13 10-10 4 4L7 17l-5 1zM11 5l4 4M3 13l4 4"/></svg>
            <input id="stat-input-${key}" data-phase3-characteristic="${key}" type="text" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="—"
              aria-label="Manual ${label} base roll" aria-describedby="stat-rule-${key} stat-message-${key}"
              value="${esc(input??'')}" aria-invalid="${invalid}" ${locked?'readonly':''}>
          </label>
        </div>
        <div class="stat-line" id="stat-rule-${key}"><span>${esc(detail)}</span><span class="stat-checked">${done?'✓ '+(digital?'Digital':record?.source==='manual'?'Manual':'Complete'):'Pending'}</span></div>
        <dl class="phase3-characteristic-lines stat-limits"><div><dt title="${CHARACTERISTIC_TIER_RULES.map(row=>row.label).join(', ')}">Tier</dt><dd>${value==null?'—':model.characteristicTier(value).label.slice(5)}</dd></div>
          <div title="Characteristic Tier Cap"><dt>Max</dt><dd>${cap.known ? esc(cap.label)+' · '+cap.maxScore : '—'}</dd></div></dl>
        <div class="stat-message" id="stat-message-${key}" role="status">${esc(status)}</div>
      </div></article>`;
  }

  function structuredRolls(d){
    return Object.fromEntries(FORGE_CHARACTERISTICS.map(key=>[key,JSON.parse(JSON.stringify(d.characteristicRolls[key]))]));
  }

  function renderCharacteristics(){
    const d=draft();
    const existing=establishedSheet(d);
    const stats=finalForgeCharacteristics(d);
    const rules=raceCharacteristicRulesFor(entryBySlug('race',d.raceSlug));
    const original=existing?.characteristicRules || existing?.characteristic_rules || existing?.character?.characteristic_rules;
    // An older character can have a different cap and modifier from today's catalogue.
    if(original){
      for(const key of FORGE_CHARACTERISTICS){
        const cap=original.tierCaps?.[key] || original.tier_caps?.[key];
        if(Number.isInteger(cap?.maxScore)){
          rules.tierCaps[key]={maxScore:cap.maxScore,known:cap.known!==false,
            label:window.AsteriaForgeStats.characteristicTier(cap.maxScore).label};
        }
        if(Number.isInteger(original.modifiers?.[key])){
          rules.modifiers[key]=original.modifiers[key];
          rules.limits[key].modifierKnown=original.limits?.[key]?.modifierKnown!==false;
        }
      }
    }
    return window.AsteriaForgeStats.renderStats({d,existing,stats,rules,esc,card:renderCharacteristicCard,
      resources:statResources(stats,existing),...statState(d)});
  }

  // Patch only the affected card. Replacing a focused input closes mobile keyboards.
  function refreshStats(d,key){
    const root=byId('phase3GameplayShell');
    const card=root?.querySelector?.('[data-stat-card="'+key+'"]');
    if(!card || activeTab!=='Characteristics' || d!==state.drafts.characterCreator)return;
    const view=document.createElement('template');
    view.innerHTML=renderCharacteristics();
    const updated=view.content.querySelector('[data-stat-card="'+key+'"]');
    const field=card.querySelector('input');
    const replacement=updated.querySelector('input');
    const focusing=card.querySelector('button')===document.activeElement;
    card.dataset.complete=updated.dataset.complete;
    for(const selector of ['.stat-top','.stat-line','.stat-limits','.stat-actions > :first-child']){
      card.querySelector(selector).replaceWith(updated.querySelector(selector));
    }
    card.querySelector('.stat-message').textContent=updated.querySelector('.stat-message').textContent;
    if(field.value!==replacement.value && (replacement.readOnly || field!==document.activeElement))field.value=replacement.value;
    field.readOnly=replacement.readOnly;
    field.setAttribute('aria-invalid',replacement.getAttribute('aria-invalid'));
    if(focusing)(card.querySelector('button:enabled') || field).focus({preventScroll:true});
    root.querySelector('.stat-info').replaceWith(view.content.querySelector('.stat-info'));
    root.querySelector('[data-forge-live-preview]').innerHTML=renderForgeLivePreview(d);
    const issue=characteristicIssue(d);
    root.querySelector('[data-phase3-forge-next]').disabled=Boolean(issue);
    root.querySelector('.forge-note').textContent=issue || 'All nine characteristics recorded.';
    for(const step of qsa('[data-phase3-step]',root)){
      const index=Number(step.dataset.phase3Step);
      if(index>4)step.disabled=stageBlocked(Number(step.dataset.phase3Step),d);
      if(index!==4)continue;
      step.classList.toggle('done',!issue);
      const check=step.querySelector('.forge-step-check');
      if(issue)check?.remove();
      else if(!check)step.insertAdjacentHTML('beforeend','<span class="forge-step-check" aria-label="Complete">✓</span>');
    }
  }

  async function requestCharacteristic(d,key){
    const model=window.AsteriaForgeStats;
    const row=model.CHARACTERISTICS.find(item=>item.key===key);
    const {busy,errors}=statState(d);
    const uid=draftOwner;
    if(!row || establishedSheet(d) || busy.has(key) || d.characteristicRolls[key] || uid!==forgeOwner())return;
    const rules=raceCharacteristicRulesFor(entryBySlug('race',d.raceSlug));
    const formula=rules.statRolls[key];
    const pool=model.poolFor(formula);
    if(!pool)return;
    const firebase=window.AsteriaFirebase;
    if(!firebase?.advancedDiceAction || firebase.getUser?.()?.uid!==uid || !window.crypto?.randomUUID){
      errors.set(key,'Digital dice unavailable. Sign in or use physical dice.');
      refreshStats(d,key);
      return;
    }
    d.statRequests ||= {};
    const retry=d.statRequests[key];
    const pending=d.statRequests[key] ||= {formula,id:window.crypto.randomUUID()};
    if(pending.formula!==formula || !persistForgeDraft()){
      if(!retry)delete d.statRequests[key];
      errors.set(key,'Save this draft on your device before rolling.');
      refreshStats(d,key);
      return;
    }
    busy.add(key);
    errors.delete(key);
    refreshStats(d,key);
    const current=()=>uid===draftOwner && uid===forgeOwner() && d===state.drafts.characterCreator &&
      d.statRequests[key]?.id===pending.id && !establishedSheet(d);
    try{
      const label='Character Forge · '+row.label;
      const result=await firebase.advancedDiceAction({action:'roll',requestId:pending.id,pool:[pool],modifier:0,label});
      if(!current())return;
      if(!result?.ok || result.roll?.label!==label || !model.confirmedRoll(result.roll,formula,pending.id))throw Error('Unconfirmed dice');
      const roll=result.roll;
      d.characteristicRolls[key]={value:roll.total,source:'server-digital',formula,requestId:pending.id,roll};
      d.characteristics[key]=roll.total;
      delete d.statRequests[key];
      if(!persistForgeDraft())errors.set(key,'Roll recorded in this tab. Save Draft before leaving.');
    }catch{
      if(current())errors.set(key,'Roll not confirmed. Wait a moment, then retry the same request.');
    }finally{
      busy.delete(key);
      if(uid===forgeOwner())refreshStats(d,key);
    }
  }

  function magicEmblem(name){
    const info=magicInfoByName(name);
    if(!info.image)return '';
    const image=info.slug==='abyssal' ? 'background-image:url('+info.image+');background-size:cover' :
      `background-position:${(info.tile%6)*20}% ${Math.floor(info.tile/6)*50}%`;
    return `<i class="element-seal" aria-hidden="true" data-seal="${esc(info.slug)}" style="--magic-color:${info.color};${image}"></i>`;
  }

  function elementTags(d,name,rules,profile){
    return [rules.required.includes(name)?'Required':'',profile.innate.includes(name)?'Racial':'',
      ...rules.classes.filter(c=>d.patronMagicTypes?.[c.slug]===name).map(c=>c.title+' patron'),
      d.mancerAdvantageMagicType && d.magicTypes.includes(name)?
        (name===d.mancerAdvantageMagicType?'Advantage':'Disadvantage'):'',
      profile.fixed[name]!=null?profile.fixed[name]+'% fixed':''].filter(Boolean);
  }

  function renderMagicPreview(d){
    const rules=classMagicRulesForDraft(d),profile=racialMagicProfile(d);
    const existing=establishedSheet(d);
    const added=array(existing?.gmGrantedMagicTypes || existing?.character?.magic?.gmGrantedTypes);
    const names=[...new Set([...d.magicTypes,...profile.innate,...added])];
    return `<section class="forge-element-preview" aria-label="Magic Elements">
      <h3 class="forge-divider">Magic Elements</h3>
      <div>${names.map(name=>{
        const tags=elementTags(d,name,rules,profile);
        if(added.includes(name))tags.push('GM grant');
        return `<span>${magicEmblem(name)}${esc(magicInfoByName(name).label)}<small>${esc(tags.join(' · '))}</small></span>`;
      }).join('')}</div>
      <p>${existing?'Saved access':`Class ${d.magicTypes.length} / ${rules.slots} · ${Math.max(0,rules.slots-d.magicTypes.length)} left`} · Racial ${profile.innate.length}</p>
    </section>`;
  }

  function renderMagicRuleControls(rules,d,profile,links){
    const locked=!!establishedSheet(d);
    const options=(names,value)=>`<option value="">Choose an element</option>${names.map(n=>
      `<option value="${esc(n)}" ${value===n?'selected':''}>${esc(n)}</option>`).join('')}`;
    return `<div class="element-rules">
      <section class="element-panel">
        <h3>Racial Magic</h3>
        ${profile.innate.map(name=>`<div class="element-line">${magicEmblem(name)}<strong>${esc(name)}</strong>
          <small>${profile.fixed[name]!=null?profile.fixed[name]+'% fixed':'Innate'}</small></div>`).join('') ||
          `<p>No automatic element recorded for ${esc(raceNameFromDraft(d))}.</p>`}
        ${Object.entries(profile.fixed).filter(([name])=>!profile.innate.includes(name)).map(([name,pct])=>`<p>${esc(name)} · ${pct}% fixed</p>`).join('')}
        <p class="element-hint">Racial grants do not use class magical element slots.</p>
      </section>
      <section class="element-panel">
        <h3>Class Allowance</h3>
        ${rules.classes.map((c,i)=>`<div class="element-line"><span>${c.role} · ${esc(c.title)}</span><b>${i?'+':''}${c.appliedSlots}</b></div>`).join('')}
        <div class="element-total"><strong>Total allowance</strong><b>${rules.slots}</b></div>
        <p data-element-count role="status">${d.magicTypes.length} selected · ${Math.max(0,rules.slots-d.magicTypes.length)} remaining</p>
      </section>
      <section class="element-panel">
        <h3>Requirements &amp; Bonuses</h3>
        ${rules.classes.map(c=>`<p class="element-rule"><b>${esc(c.title)}</b> · ${c.required.length?esc(c.required.join(', '))+' required':
          c.slug==='mancer'?'Choose one advantage':links.some(l=>l.slug===c.slug)?'Patron link required':'No required element'}</p>`).join('')}
        <p class="element-hint">${locked?'Saved magic is protected.':links.length?'Link each patron below.':'No patron link required.'}</p>
      </section>
    </div>
    ${(links.length || rules.hasMancer)?`<section class="element-panel element-choices">
      ${links.map(row=>`<div><label>${esc(row.title)} · ${esc(row.patronName || 'Confirm a patron')}
        <select data-phase3-patron-magic="${esc(row.slug)}" ${locked?'disabled':''}>${options(row.choices,d.patronMagicTypes[row.slug])}</select></label>
        <p>${row.restricted?'Allowed': 'Associated'} elements · ${esc((row.restricted?row.allowed:row.associated).join(', ') || 'Not specified')}</p>
        ${!row.restricted?'<small>Link one selected class element.</small>':''}</div>`).join('')}
      ${rules.hasMancer?`<div><label>Mancer advantage
        <select data-phase3-mancer-advantage ${locked?'disabled':''}>${options(d.magicTypes,d.mancerAdvantageMagicType)}</select></label>
        <p>${d.mancerAdvantageMagicType?'Disadvantage · '+esc(d.magicTypes.filter(n=>n!==d.mancerAdvantageMagicType).join(', ')):
          'All other class elements have disadvantage.'}</p>
        <small>At affinity, keep the higher D100 with advantage and the lower with disadvantage. Fixed affinities stay fixed.</small></div>`:''}
    </section>`:''}`;
  }

  function renderElementInfo(info,d,rules,profile){
    if(!info)return '';
    const spells=new Set(info.spells.map(row=>row[0]));
    for(const entry of databaseEntries('spell')){
      if(!entry.gmOnly && magicLibrary().slugFor(entry.metadata?.magicType || entry.metadata?.element)===info.slug)spells.add(entry.title);
    }
    const races=forgeDatabaseEntries('race').filter(e=>racialMagicTypesForEntry(e).includes(info.name)).map(e=>e.title);
    const patrons=patronDatabaseEntries().filter(e=>magicLibrary().patronProfile(e).associated.includes(info.name)).map(e=>e.title);
    const required=forgeDatabaseEntries('class').filter(e=>CLASS_MAGIC_REQUIRED[e.slug]?.includes(info.name)).map(e=>e.title);
    const tags=elementTags(d,info.name,rules,profile);
    return `<section class="element-panel element-inspection" tabindex="-1" data-element-detail aria-label="Element Information">
      <h3>Element Information</h3><div class="element-body">${magicEmblem(info.name)}
        <div><h4>${esc(info.name)}</h4><small>${esc(info.group.replace(/s$/,''))} · ${esc(info.colourName)}</small>
          <p>${esc(info.description)}</p></div></div>
      ${tags.length?`<p class="element-status">${esc(tags.join(' · '))}</p>`:''}
      <details><summary>Spells &amp; associations</summary>
        ${[['Associated spells',[...spells]],['Mancer',[info.mancer]],['Required by',required],['Innate magic',races],
          ['Divine associations',patrons],['Restrictions',array(info.restrictions)]].map(([label,list])=>
          `<p><strong>${label}</strong> · ${esc(list.join(', ') || 'None recorded')}</p>`).join('')}
      </details></section>`;
  }

  function renderMagicSelection(){
    const d=draft(),rules=classMagicRulesForDraft(d),profile=racialMagicProfile(d);
    const links=patronMagicRows(d),locked=!!establishedSheet(d);
    const selected=d.magicTypes;
    const inspected=magicLibrary().bySlug[magicLibrary().slugFor(d.inspectedElement || selected[0] || profile.innate[0])] || magicLibrary().all[0];
    const card=info=>{
      const name=info.name,chosen=selected.includes(name),required=rules.required.includes(name),innate=profile.innate.includes(name);
      const label=required?'Required':innate?'Racial':locked?'Saved':chosen?'Remove':'Select';
      const readOnly=locked || required || innate;
      const tags=elementTags(d,name,rules,profile);
      return `<div class="element-frame ${chosen?'is-selected':''} ${innate?'is-innate':''}" style="--magic-color:${info.color}">
        <button type="button" class="phase3-magic-card" data-phase3-magic="${esc(name)}" aria-label="${esc([readOnly?'Inspect':label,name,...tags].join(' '))}"
          ${readOnly?'':`aria-pressed="${chosen}"`}>
          ${magicEmblem(name)}<b>${esc(info.label)}</b>
          ${required||innate?`<small>${required?'Required':'Racial'}</small>`:`<i class="element-check" aria-hidden="true">${chosen?'✓':''}</i>`}
        </button>
        <button type="button" class="element-inspect" data-forge-magic-info="${info.slug}" aria-label="Inspect ${esc(name)}">i</button>
      </div>`;
    };
    const slot=name=>{
      const info=magicInfoByName(name), tags=elementTags(d,name,rules,profile);
      const inspect=locked || rules.required.includes(name);
      return `<button type="button" class="element-slot" ${inspect?`data-forge-magic-info="${esc(info.slug)}"`:`data-phase3-magic="${esc(name)}"`}
          aria-label="${inspect?'Inspect':'Remove'} ${esc(name)} from class slots">
        ${magicEmblem(name)}<b>${esc(info.label)}</b><small>${esc(tags.join(' · '))}</small>${inspect?'':'<em aria-hidden="true">×</em>'}</button>`;
    };
    return `<div class="forge-elements">
      ${renderMagicRuleControls(rules,d,profile,links)}
      ${magicGroups().map(group=>`<section class="element-band" aria-label="${esc(group.label)}">
        <h3 class="forge-divider">${esc(group.label)} (${group.elements.length})</h3>
        <div class="element-grid" data-element-group="${group.elements.length}">${group.elements.map(card).join('')}</div>
      </section>`).join('')}
      <div class="element-bottom"><section class="element-panel">
        <h3>Selected Elements (${selected.length} / ${rules.slots})</h3>
        <div class="element-slots">${selected.map(slot).join('')}${locked?'':Array.from({length:Math.max(0,rules.slots-selected.length)},()=>
          '<div class="element-slot is-empty"><i aria-hidden="true">+</i>Empty slot</div>').join('')}</div>
        ${profile.innate.length?`<p class="element-hint">Racial · ${esc(profile.innate.join(', '))} (additional)</p>`:''}
      </section>${renderElementInfo(inspected,d,rules,profile)}</div>
      <p class="element-note">Elements give magical access. You start without spells. Affinity is recorded in Stage 8.</p>
    </div>`;
  }

  function racialSkillSummary(d){
    const view=forgeSkills(d);
    const names=view.racial.rows.map(r=>r.name);
    if(view.racial.missing?.length)names.push('Unavailable: '+view.racial.missing.join(', '));
    return names.join(', ') || (view.locked ? 'None recorded' : view.racial.published?'None':'Not specified');
  }

  function renderStartingSkills(){
    return '<div data-forge-skills><p role="status">Loading skills…</p></div>';
  }

  async function bindForgeSkills(root,d){
    const host=root.querySelector('[data-forge-skills]');
    const current=()=>host?.isConnected && activeTab==='Skills' && d===state.drafts.characterCreator;
    if(!host)return;
    try{
      if(!window.mountForgeSkills)throw Error('Skills component unavailable.');
      const dispose=await window.mountForgeSkills(host,{
        catalogue:skillCatalogue(), snapshot:forgeSkills(d),
        initial:{category:d.skillCategory,search:d.forgeSearch?.skill,page:d.skillPage || 0},
        updateFilters({category,search,page}){
          if(!current())return;
          d.skillCategory=category;
          d.forgeSearch.skill=search;
          d.skillPage=page;
          persistForgeDraft();
        },
        choose(id){
          if(!current())return;
          const next=toggleSkill(d,id);
          const issue=next.issue;
          root.querySelector('[data-forge-live-preview]').innerHTML=renderForgeLivePreview(d);
          root.querySelector('[data-phase3-forge-next]').disabled=Boolean(issue);
          root.querySelector('.forge-note').textContent=issue || 'All six starting skills selected.';
          for(const button of qsa('[data-phase3-step]',root)){
            const index=Number(button.dataset.phase3Step);
            if(index>6)button.disabled=stageBlocked(index,d);
            if(index!==6)continue;
            button.classList.toggle('done',!issue);
            const check=button.querySelector('.forge-step-check');
            if(issue)check?.remove();
            else if(!check)button.insertAdjacentHTML('beforeend','<span class="forge-step-check" aria-label="Complete">✓</span>');
          }
          return next;
        }
      });
      if(current())unmountForgeSkills=dispose;
      else dispose?.();
    }catch(error){
      if(current())host.textContent='The Skill Compendium could not load. Reload to try again. Your draft is retained.';
      console.warn('Forge skill catalogue',error);
    }
  }

  function renderAffinityRolls(){
    const items=selectedAffinityItems(draft());
    return `<div data-forge-affinities>
      <p role="status">Loading affinity controls…</p>
      <ul>${items.filter(i=>i.kind==='skills').map(i=>`<li>${esc(i.title)} · ${i.source==='racial'?'Racial skill':'Selected skill'}</li>`).join('')}</ul>
    </div>`;
  }

  function affinityCampaign(d){
    const sheet=establishedSheet(d);
    if(sheet)return sheet.sharedCampaignId || array(sheet.linkedCampaignIds)[0] || Object.keys(sheet.campaignCharacterIds||{})[0] || '';
    let pending=window.AsteriaPendingCampaignJoin;
    if(!pending)try{pending=JSON.parse(localStorage.getItem('asteriaPendingCampaignJoin') || '{}');}catch{ /* No linked campaign. */ }
    return pending?.campaignId || '';
  }

  function affinityBuild(d){
    return {race:d.raceSlug,classes:classSlugsFromDraft(d),skills:forgeSkills(d).selected.map(r=>r.id),
      selected:[...d.magicTypes],links:{...d.patronMagicTypes},advantage:d.mancerAdvantageMagicType || ''};
  }

  function affinityCompleteForView(item,record,existing){
    const model=window.AsteriaForgeSkills.affinity;
    // Old sheets predate server reservations. Show their saved outcomes as
    // recorded, even when the original chart or racial profile differs.
    if(existing)return !!record?.locked && (record.fixed || !!(record.rank && model.d100(record.value ?? record.roll)));
    return (item.kind!=='skills' || !!record?.rollId) && model.validRecord(item,record);
  }

  function affinityView(d){
    const sheet=establishedSheet(d),snapshot=forgeSkills(d);
    const rows=snapshot.learned || [...snapshot.selected,...snapshot.racial.rows];
    const classes=classMagicRulesForDraft(d).classes;
    const patrons=classPatronRecordsForDraft(d);
    const rolls=normalizeAffinityRolls(d.affinityRolls,d);
    const items=selectedAffinityItems(d).map(item=>{
      const skill=item.kind==='skills';
      const saved=rolls[item.kind]?.[item.key] || {};
      const record=sheet && saved.value==null && saved.roll!=null?{...saved,value:saved.roll}:saved;
      return {...item,record,complete:affinityCompleteForView(item,record,!!sheet),
        row:skill?rows.find(r=>r.id===item.catalogId):null,
        magic:skill?null:magicInfoByName(item.title),
        required:skill?[]:classes.filter(c=>CLASS_MAGIC_REQUIRED[c.slug]?.includes(item.title)).map(c=>c.title),
        patrons:skill?[]:patrons.filter(p=>item.patrons.includes(p.classSlug)),
        request:skill?d.affinityRequests?.[item.key]:null};
    });
    return {items,existing:!!sheet,campaign:affinityCampaign(d),race:entryBySlug('race',d.raceSlug)?.title,
      initial:d.affinityView || {},inputs:d.affinityInputs || {}};
  }

  const affinityBusy=new WeakSet();
  async function affinityAction(d,action){
    const owner=forgeOwner(),api=window.AsteriaFirebase;
    if(affinityBusy.has(d))throw Error('Wait for the previous roll to finish.');
    if(!api?.forgeAffinity || !owner || owner!==api.getUser?.()?.uid || (draftOwner && draftOwner!==owner))
      throw Error('Sign in to verify affinities.');
    const sheet=establishedSheet(d);
    const id=d.editCharacterId || (d.originCreationId ||= window.crypto.randomUUID());
    if(draftOwner && !persistForgeDraft())throw Error('Save your draft before rolling.');
    const item=selectedAffinityItems(d).find(i=>i.kind===action.kind && i.key===action.key);
    const campaign=affinityCampaign(d);
    const build=sheet?null:affinityBuild(d);
    const input={...action,name:d.details.name,build};
    if(item?.kind==='skills' && action.approval)input.approval=d.affinityRequests?.[item.key]?.id;
    affinityBusy.add(d);
    try{
      const result=await api.forgeAffinity(campaign || 'personal',id,input);
      if(owner!==forgeOwner() || d!==state.drafts.characterCreator)throw Error('The active character changed.');
      if(!result?.ok)throw Error(result?.error || 'Could not verify the affinity. Retry to recover your result.');
      if(action.op==='finish'){
        if(JSON.stringify(build)!==JSON.stringify(affinityBuild(d)))throw Error('Selections changed. Review your affinities.');
        const expected=languageView(d).grants;
        if(!expected || JSON.stringify(result.languages)!==JSON.stringify(expected.languages) ||
          result.startingLanguages?.additional!==expected.startingLanguages.additional ||
          JSON.stringify(result.startingLanguages?.racial)!==JSON.stringify(expected.startingLanguages.racial) ||
          JSON.stringify(action.worship)!==JSON.stringify(d.origin.worship))
          throw Error('The language or worship selection changed. Review Languages & Beliefs.');
        if(action.plan){
          if(!window.AsteriaForgeOrigin.equipment.verified(equipmentView(d),result.purchase))
            throw Error('The equipment or prices changed. Review Equipment & Currency before saving.');
          return result;
        }
        return result.rolls;
      }
      d.affinityRequests=result.requests || {};
      d.affinityRolls=normalizeAffinityRolls(d.affinityRolls,d);
      for(const current of selectedAffinityItems(d)){
        const raw=result.bank?.[current.kind]?.[current.key];
        if(!raw)continue;
        const record=window.AsteriaForgeSkills.affinity.project({...current,fixed:undefined},raw);
        if(sheet && !(current.kind==='skills' && record.history?.length))continue;
        d.affinityRolls[current.kind][current.key]=record;
        if(record.locked && d.affinityInputs)delete d.affinityInputs[current.kind+':'+current.key];
      }
      d.affinityRolls=normalizeAffinityRolls(d.affinityRolls,d);
      if(sheet && action.op==='confirm' && action.approval){
        // Receive the server's new revision without replacing the rest of the local edit.
        const next=result.updatedSheet;
        if(next && next.coreRevision===Number(sheet.coreRevision||0)+1){
          Object.assign(sheet,next);
          d.sourceRevision=next.coreRevision;
        }
      }
      if(draftOwner)persistForgeDraft();
      return affinityView(d);
    }finally{affinityBusy.delete(d);}
  }

  async function bindForgeAffinities(root,d){
    const host=root.querySelector('[data-forge-affinities]');
    const current=()=>host?.isConnected && activeTab==='Affinity Rolls' && d===state.drafts.characterCreator;
    if(!host)return;
    try{
      const dispose=await window.mountForgeAffinities(host,{
        initial:affinityView(d),
        remember(view,inputs){
          if(!current())return;
          d.affinityView=view;
          d.affinityInputs=inputs;
          persistForgeDraft();
        },
        async act(action){
          if(!current())throw Error('Reopen the current character.');
          const view=await affinityAction(d,action);
          if(!current())return view;
          root.querySelector('[data-forge-live-preview]').innerHTML=renderForgeLivePreview(d);
          const issue=forgeRequirement('Affinity Rolls',d);
          root.querySelector('[data-phase3-forge-next]').disabled=!!issue;
          root.querySelector('.forge-note').textContent=issue || 'All required affinities recorded.';
          for(const button of qsa('[data-phase3-step]',root)){
            const i=Number(button.dataset.phase3Step);
            if(i>7)button.disabled=stageBlocked(i,d);
            if(i!==7)continue;
            button.classList.toggle('done',!issue);
            const check=button.querySelector('.forge-step-check');
            if(issue)check?.remove();
            else if(!check)button.insertAdjacentHTML('beforeend','<span class="forge-step-check" aria-label="Complete">✓</span>');
          }
          return view;
        }
      });
      if(current())unmountForgeSkills=dispose;
      else dispose?.();
    }catch(error){
      if(current())host.textContent='Affinity controls could not load. Your draft is retained. Reload to try again.';
      console.warn('Forge affinities',error);
    }
  }

  function affinityPreview(d){
    const items=selectedAffinityItems(d);
    const sheet=establishedSheet(d);
    const rolls=normalizeAffinityRolls(d.affinityRolls,d);
    const complete=i=>affinityCompleteForView(i,rolls[i.kind]?.[i.key],!!sheet);
    const rows=['skills','magic'].map(kind=>{
      const list=items.filter(i=>i.kind===kind);
      return `<span>${kind==='skills'?'Skills':'Magic'} ${list.filter(complete).length}/${list.length}</span>`;
    });
    const caps=items.filter(i=>i.kind==='skills' && complete(i)).map(i=>esc(i.title)+' · '+esc(rolls.skills[i.key].rank));
    return `<h3 class="forge-divider">Affinity Progress</h3><div class="af-preview">${rows.join(' · ')}
      ${caps.length?`<details><summary>Confirmed skill caps</summary>${caps.join('<br>')}</details>`:''}</div>`;
  }

  function equipmentView(d){
    const model=window.AsteriaForgeOrigin?.equipment;
    if(!model)return {issue:'Loading equipment…'};
    if(establishedSheet(d))return {issue:''};
    const items=databaseEntries('item');
    if(!items.length)return {issue:'Loading equipment…'};
    return model.view(d,[...items,entryBySlug('race',d.raceSlug),...classEntriesFromDraft(d)].filter(Boolean),classSlugsFromDraft(d));
  }

  function equipmentContext(d,state){
    const inventory=window.AsteriaInventory;
    const record=establishedSheet(d) || {characteristics:finalForgeCharacteristics(d)};
    const capacity=inventory?.capacityFor?.(record);
    const weight=state.q?.weight;
    const load=capacity && weight!=null ? inventory.assessLoad(weight,capacity).state : '';
    return {armour:armourPreviewForDraft(d),capacity,load,illustration:forgeIllustration,emblem:forgeEmblem,
      assessLoad:inventory?.assessLoad,inferSlots:inventory?.inferSlots,itemCard:window.AsteriaItemEcosystem?.itemCard};
  }

  function renderStartingEquipment(){
    const d=draft(), state=equipmentView(d),ctx=equipmentContext(d,state);
    const model=window.AsteriaForgeOrigin.equipment;
    return establishedSheet(d)?model.owned(establishedSheet(d),ctx):model.render(d,state,ctx);
  }

  function equipmentPreview(d){
    if(!['Equipment','Review'].includes(activeTab) || establishedSheet(d))return '';
    const state=equipmentView(d);
    return window.AsteriaForgeOrigin.equipment.preview(state,equipmentContext(d,state));
  }

  function updateEquipment(field,value){
    const d=draft();
    if(establishedSheet(d) || forgeSaving)return;
    window.AsteriaForgeOrigin.equipment.interact(d,equipmentView(d),field,value);
    persistForgeDraft();
    render();
  }

  function renderClassTalentsReview(){
    const d = draft();
    return `<article class="phase3-card">
      <h2>Classes &amp; Divine Patrons</h2>
      ${classRows(d).map(row => `<p>${row.role} · ${esc(row.title)}${row.patron ? ' · '+esc(row.patron) : ''}</p>`).join('')}
      <p>${d.editCharacterId ? 'Existing classes, patrons, talents and spells are preserved.' :
        'Level 0 · No starting talents or spells. Tier 1 talent purchases unlock at Level 1.'}</p>
    </article>`;
  }

  function talentMiniList(list, label){
    return list.length ? `<div class="phase3-mini-list">${list.map(entry => `<article><span>${esc(label)}</span><b>${esc(entry.title)}</b><small>${esc(entry.filters?.talentTier || entry.category || 'Talent')}</small></article>`).join('')}</div>` : '<p class="muted smallnote">No matching talent entries found yet.</p>';
  }

  function renderForgeDetailViewer(entry){
    const image = entryImage(entry, entry.domain);
    const body = String(entry.body || entry.content || entry.summary || '').replace(/^## GM Notes\b[\s\S]*$/im, '');
    const tabs = array(entry.tabs).filter(tab => !/gm notes/i.test(tab));
    return `
      <dialog class="phase3-detail-viewer" aria-modal="true" aria-label="${esc(entry.title)} compendium page">
        <article class="phase3-detail-panel">
          <button type="button" class="phase3-detail-close" data-phase3-close-detail>Close</button>
          <header class="phase3-detail-head">
            ${image ? `<img src="${esc(image)}" alt="${esc(entry.title)}" loading="lazy" decoding="async">` : `<span>${esc(String(entry.title || '?').charAt(0).toUpperCase())}</span>`}
            <div>
              <p class="eyebrow">${esc(entry.compendium || titleCase(entry.domain || 'Compendium'))}</p>
              <h2>${esc(entry.title)}</h2>
              <p>${esc(entryCategory(entry, entry.domain))}</p>
            </div>
          </header>
          <nav class="phase3-detail-tabs">${tabs.map(tab => `<span>${esc(tab)}</span>`).join('')}</nav>
          ${pageMetaForEntry(entry)}
          <div class="markdown-body phase3-detail-body">${renderMarkdown(body)}</div>
        </article>
      </dialog>
    `;
  }

  function pageMetaForEntry(entry){
    const metadata = entry?.metadata || {};
    const rows = [
      ['Category', entryCategory(entry, '')],
      ['Playable',['class','race'].includes(entry.domain) ? (isPlayableEntry(entry) ? 'Yes' : 'No') : ''],
      ['Pantheon',metadata.pantheon],['Domain',forgeText(metadata.divineDomain)],
      ['Talent tier',metadata.talentTier],['Prerequisite',metadata.prerequisite],
      ['Cost',forgeText([metadata.cost,metadata.manaCost,metadata.staminaCost,metadata.hpCost].filter(cost => cost !== 'None'))],
      ['Size', metadata.size || entry.filters?.size],
      ['Role', metadata.role || entry.filters?.role],
      ['Difficulty', metadata.difficulty || entry.filters?.difficulty],
      ['Tags', array(entry.tags).join(', ')]
    ].filter(([, value]) => value !== undefined && value !== null && value !== '');
    return rows.length ? `<dl class="phase3-detail-meta">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : '';
  }

  function reviewChecks(d){
    return CREATOR_STEPS.slice(0,-1).map((tab,index)=>{
      const issue=forgeRequirement(tab,d) || (tab==='Class' && forgeRequirement('Patron',d)) || '';
      return {index,label:FORGE_STAGES[tab],issue,visited:d.visited.includes(tab) || d.reviewReturn};
    });
  }

  function renderCharacterReview(){
    const d=draft(), sheet=establishedSheet(d), origin=originSummary(d);
    const api=window.AsteriaForgeOrigin, raceEntry=entryBySlug('race',d.raceSlug);
    const race=raceNameFromDraft(d) || 'Unselected Race';
    const info=raceInfoPayloadForEntry(raceEntry);
    const language=languageView(d), outfit=equipmentView(d), equipment=equipmentContext(d,outfit);
    const stats=finalForgeCharacteristics(d), rules=raceCharacteristicRulesFor(raceEntry);
    const classes=classRows(d), skills=forgeSkills(d);
    const patrons=classPatronRecordsForDraft(d).map(p=>p.className+' · '+p.patronName);
    const magicRules=classMagicRulesForDraft(d), racial=racialMagicProfile(d).innate.join(', ');
    const magic={selected:d.magicTypes.join(', '),racial};
    const rolls=sheet?.affinityRolls || finalAffinityRolls(d);
    const affinities={skills:[],magic:[]};
    for(const item of selectedAffinityItems(d)){
      const row=rolls[item.kind]?.[item.key];
      const value=row && (row.fixed || row.locked || sheet) ? [
        row.fixed?'Fixed racial':('D100 '+(row.dice?.join(' / ') || row.value)),
        !row.fixed && item.mode, item.kind==='skills'?'Cap '+row.rank:row.rank
      ].filter(Boolean).join(' · ') : 'Outstanding';
      affinities[item.kind].push([item.title,value]);
    }
    const ac=equipment.armour;
    const racialStats=FORGE_CHARACTERISTICS.map(k=>FORGE_STAT_LABELS[k]+' '+signed(rules.modifiers[k])).join(' · ');
    const originHtml=api.review(d,{esc,entries:originEntries(),saved:sheet,inline:true});
    const skillList=skillNames(d);
    return api.reviewStage.render(d,{
      esc,stages:reviewChecks(d),sheet,race,level:Number(sheet?.level ?? sheet?.character?.level ?? 0),
      portrait:portraitMarkup(forgePortrait(d,raceEntry,sheet),d.appearance.portraitCrop,race),
      crests:(raceEntry?forgeEmblem(raceEntry,'race'):'')+esc(race)+classes.map(row=>
        (row.entry?forgeEmblem(row.entry):'')+esc(row.title)).join(' / '),
      patrons,origin,wealth:origin.wealth,language,magic,skills:skills.learned || [...skills.selected,...skills.racial.rows],
      stats:FORGE_CHARACTERISTICS.map(k=>[FORGE_STAT_LABELS[k]+' '+(stats[k] ?? '—'),sheet?'Current score':
        'Base '+(d.characteristics[k] ?? '—')+' · Racial '+signed(rules.modifiers[k])+' · Limit '+rules.tierCaps[k].maxScore]),
      resources:window.AsteriaForgeStats.resourceBars(statResources(stats,sheet)),
      affinities,gear:outfit.q,busy:forgeSaving,
      summary:{
        classes:classDisplayNameFromDraft(d),classesHtml:renderClassTalentsReview(),originHtml,skillNames:skillList,
        languageHtml:api.languages.review(d,languageContext(d),true),
        equipmentHtml:sheet?api.equipment.owned(sheet,equipment):api.equipment.review(outfit,true)
      },
      rows:{
        race:[['Family',d.forgeRaceFamily],['Race',race],['Characteristics',racialStats],
          ['Traits',info.traitsMarkdown || info.traits.map(t=>t.name || t.title || t).join(', ')],
          ['Abilities',info.featuresMarkdown],['Bonuses',info.bonusesMarkdown],['Movement',info.movementMarkdown || info.movement],
          ['Racial skills',racialSkillSummary(d)],['Racial languages',language.racial.map(id=>language.index.get(id)?.title || id).join(', ') || 'No racial grant recorded'],
          ['Racial magic',racial || 'None recorded']],
        identity:[['Name',d.details.name],['Title',d.details.nickname],['Age',d.details.age],['Gender',d.details.gender],
          ['Pronouns',d.details.pronouns],['Height',d.appearance.height],['Weight',d.appearance.weight],
          ['Appearance',identity.description(d.appearance)]],
        magic:[['Class allowance',magicRules.slots],['Class choices',magic.selected || 'None'],['Required',magicRules.required.join(', ') || 'None'],
          ['Racial magic',racial || 'None'],...patronMagicRows(d).map(row=>[row.title+' · '+row.patronName,d.patronMagicTypes[row.slug] || 'Select an element']),
          ['Mancer advantage',d.mancerAdvantageMagicType]],
        skills:[[sheet?'Learned':'Starting skills',skillList],['Racial skills',racialSkillSummary(d)],['Rank',sheet?'Current ranks retained':'Novice · −2']],
        gear:sheet?[]:[['Inventory',outfit.q?.inventory.map(({item,qty})=>item.name+' ×'+qty).join(', ')],
          ['Assignments','Stored in inventory'],['Armour Class',ac.finalAC+' · Natural '+ac.naturalAC+' · Equipment '+ac.armourAC],
          ['Carrying capacity',equipment.capacity?equipment.capacity+' kg · '+(equipment.load || 'Unknown'):'Unavailable'],
          ['Missing catalogue entries',outfit.catalog?.missing?.join(', ')]]
      }
    });
  }

  function renderAppearanceBuilder(raceSlug, compact = false){
    const race = entryBySlug('race', raceSlug) || firstEntry('race');
    const opts = appearanceOptionsForRace(race);
    const d = draft();
    const appearance = d.appearance || {};
    return `
      <section class="phase3-appearance ${compact ? 'compact' : ''}">
        <div class="phase3-preview-card">
          <div class="phase3-avatar">${esc((race?.title || 'A').charAt(0).toUpperCase())}</div>
          <h2>${esc(race?.title || 'Select a race first')}</h2>
          <p>${esc(race?.summary || 'Appearance controls unlock from race metadata.')}</p>
          <dl>
            <div><dt>Height</dt><dd>${esc(appearance.height || opts.height_range)}</dd></div>
            <div><dt>Body Type</dt><dd>${esc(appearance.body_type || opts.body_types[0])}</dd></div>
            <div><dt>Special</dt><dd>${esc(Object.entries(opts.special_features).filter(([, enabled]) => enabled).map(([key]) => titleCase(key)).join(', ') || 'None')}</dd></div>
          </dl>
        </div>
        <div class="phase3-card">
          <div class="phase3-panel-head"><h2>Race-Locked Appearance</h2><div><button type="button" data-phase3-random-appearance>Randomise</button><button type="button" data-phase3-reset-appearance>Reset</button></div></div>
          <div class="phase3-form-grid">
            ${appearanceControl('height', 'Height', [opts.height_range])}
            ${appearanceControl('weight', 'Weight', [opts.weight_range])}
            ${appearanceControl('body_type', 'Body Type', opts.body_types)}
            ${appearanceControl('skin_colour', 'Skin Colour', opts.skin_colours)}
            ${opts.fur_colours.length ? appearanceControl('fur_colour', 'Fur Colour', opts.fur_colours) : ''}
            ${opts.scale_colours.length ? appearanceControl('scale_colour', 'Scale Colour', opts.scale_colours) : ''}
            ${opts.feather_colours.length ? appearanceControl('feather_colour', 'Feather Colour', opts.feather_colours) : ''}
            ${appearanceControl('hair_style', 'Hair Style', opts.hair_styles)}
            ${appearanceControl('hair_colour', 'Hair Colour', opts.hair_colours)}
            ${appearanceControl('eye_colour', 'Eye Colour', opts.eye_colours)}
            ${appearanceControl('facial_features', 'Facial Features', opts.facial_features)}
            <label>Scars<input data-phase3-appearance="scars" value="${esc(appearance.scars || '')}" placeholder="Optional"></label>
            <label>Tattoos<input data-phase3-appearance="tattoos" value="${esc(appearance.tattoos || '')}" placeholder="Optional"></label>
            <label>Markings<input data-phase3-appearance="markings" value="${esc(appearance.markings || '')}" placeholder="Optional"></label>
            <label>Clothing Style<input data-phase3-appearance="clothing_style" value="${esc(appearance.clothing_style || '')}" placeholder="Travel, noble, tribal..."></label>
            <label>Voice / Accent Notes<textarea data-phase3-appearance="voice_notes">${esc(appearance.voice_notes || '')}</textarea></label>
          </div>
          <div class="phase3-feature-grid">
            ${Object.entries(opts.special_features).map(([key, enabled]) => `<label class="${enabled ? '' : 'disabled'}"><input type="checkbox" data-phase3-special="${esc(key)}" ${enabled ? '' : 'disabled'} ${appearance.special_features?.[key] ? 'checked' : ''}> ${esc(titleCase(key))}</label>`).join('')}
          </div>
        </div>
      </section>
    `;
  }

  function appearanceControl(key, label, values){
    const appearance = draft().appearance || {};
    const list = array(values);
    if(list.length <= 1) return `<label>${esc(label)}<input data-phase3-appearance="${esc(key)}" value="${esc(appearance[key] || list[0] || '')}"></label>`;
    return `<label>${esc(label)}<select data-phase3-appearance="${esc(key)}">${list.map(value => `<option value="${esc(value)}" ${appearance[key] === value ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select></label>`;
  }

  function renderAppearanceBuilderPanel(){
    const character = selectedCharacter();
    if(character?.appearance && !draft().raceSlug){
      draft().raceSlug = slug(character.race);
      draft().appearance = Object.assign({}, character.appearance);
    }
    return renderAppearanceBuilder(draft().raceSlug || slug(character?.race || ''), false);
  }

  function renderCharacterSheet(){
    const character = selectedCharacter();
    if(!character) return '<section class="phase3-card"><h2>No Character Selected</h2><p>Create or select a character first.</p></section>';
    const armour = window.AsteriaArmour?.calculateCharacterAC?.(character) || { finalAC:Math.max(1,Number(character.naturalAC || 1)) };
    const professions = array(character.professions);
    const skills = Object.entries(character.skills || {}).map(([name, rank]) => ({ name, rank }));
    return `
      <section class="phase3-sheet-grid">
        <article class="phase3-card span-2">
          <div class="phase3-panel-head"><div><p class="eyebrow">Character Sheet</p><h2>${esc(character.name || 'Unnamed Character')}</h2></div><span>${esc(character.race || 'Race')} / ${esc(character.klass || 'Class')}</span></div>
          <dl class="phase3-review-list">
            <div><dt>Level</dt><dd>${esc(character.level || 0)}</dd></div>
            <div><dt>XP</dt><dd>${esc(window.AsteriaProgression?.progressSummary?.(character)?.label || `${character.xp || 0} / ${character.xpMax || 1000} XP`)}</dd></div>
            <div><dt>HP</dt><dd>${esc(character.hp?.[0] ?? 10)} / ${esc(character.hp?.[1] ?? 10)}</dd></div>
            <div><dt>SP</dt><dd>${esc(character.sp?.[0] ?? 10)} / ${esc(character.sp?.[1] ?? 10)}</dd></div>
            <div><dt>MP</dt><dd>${esc(character.mp?.[0] ?? 10)} / ${esc(character.mp?.[1] ?? 10)}</dd></div>
            <div><dt>Armour Class</dt><dd>${esc(armour.finalAC)}</dd></div>
            <div><dt>Movement</dt><dd>${esc(character.movement || 'Standard')}</dd></div>
            <div><dt>Campaign</dt><dd>${esc(character.campaign || 'Unassigned')}</dd></div>
          </dl>
        </article>
        <article class="phase3-card"><h3>Attributes</h3><div class="phase3-stat-grid">${ATTRIBUTE_KEYS.map(key => `<span><b>${esc(key.slice(0,3).toUpperCase())}</b>${esc(character.characteristics?.[key] ?? 10)}</span>`).join('')}</div></article>
        <article class="phase3-card"><h3>Skills</h3>${skills.length ? skills.map(skill => `<p><b>${esc(skill.name)}</b> ${esc(SKILL_RANKS[Number(skill.rank) - 1] || skill.rank)}</p>`).join('') : '<p class="muted smallnote">No skills recorded yet.</p>'}</article>
        <article class="phase3-card"><h3>Talents</h3>${talentMiniList(array(character.talents).map(name => ({ title:name, category:'Unlocked' })), 'Unlocked')}</article>
        <article class="phase3-card"><h3>Spells</h3>${array(character.spells).length ? array(character.spells).map(name => `<p>${esc(name)}</p>`).join('') : '<p class="muted smallnote">No spells prepared.</p>'}</article>
        <article class="phase3-card"><h3>Inventory</h3>${array(character.inventory).length ? array(character.inventory).map(item => `<p>${esc(item.name || item)}</p>`).join('') : '<p class="muted smallnote">Inventory is empty.</p>'}</article>
        <article class="phase3-card"><h3>Money Pouch</h3>${renderCoins(character.coins || character.money || {})}</article>
        <article class="phase3-card"><h3>Profession Slots</h3>${professions.length ? professions.map(name => `<p>${esc(name)}</p>`).join('') : '<p>No Profession Learned</p>'}</article>
        <article class="phase3-card span-2"><h3>Appearance</h3><p>${esc(character.appearance?.voice_notes || 'Appearance information can be saved from the Appearance Builder.')}</p></article>
      </section>
    `;
  }

  function renderCoins(coins){
    const keys = ['copper','silver','gold','platinum_crown','royal_crown','royal_platinum'];
    return `<div class="phase3-coin-grid">${keys.map(key => `<span><b>${esc(titleCase(key))}</b>${esc(coins[key] || 0)}</span>`).join('')}</div>`;
  }

  function renderTalentTree(){
    const character = selectedCharacter();
    const classTitle = classNameFromDraft(draft()) || character?.klass || '';
    const talents = talentsForClass(classTitle);
    const byTier = [1,2,3,4,5].map(tier => ({
      tier,
      list:talents.filter(entry => String(entry.filters?.talentTier || entry.metadata?.talentTier || entry.metadata?.talent_tier || entry.category || '').includes(String(tier)))
    }));
    return `
      <section class="phase3-card">
        <div class="phase3-panel-head"><div><h2>Talent Tree Viewer</h2><p>Players can view and plan builds here. Unlocking remains controlled by progression rules.</p></div><span>${esc(classTitle || 'All Classes')}</span></div>
        <div class="phase3-tree-grid">
          ${byTier.map(group => `<section><h3>Tier ${group.tier}</h3>${group.list.length ? group.list.map(talent => `<article class="phase3-talent-node ${group.tier === 1 ? 'unlocked' : 'locked'}"><b>${esc(talent.title)}</b><small>${group.tier === 1 ? 'Available / starter' : 'Locked future talent'}</small><p>${esc(talent.summary || 'Information coming soon.')}</p></article>`).join('') : '<p class="muted smallnote">No entries yet.</p>'}</section>`).join('')}
        </div>
      </section>
    `;
  }

  function renderEncounterBuilder(){
    const encounter = state.encounters.active;
    const creatures = databaseEntries('creature');
    return `
      <section class="phase3-encounter-grid">
        <article class="phase3-card">
          <h2>Create Encounter</h2>
          <div class="phase3-form-grid">
            <label>Encounter Name<input data-phase3-encounter="name" value="${esc(encounter.name)}"></label>
            <label>Party Size<input type="number" min="1" data-phase3-encounter="partySize" value="${Number(encounter.partySize || 4)}"></label>
            <label>Party Level<input type="number" min="0" data-phase3-encounter="partyLevel" value="${Number(encounter.partyLevel || 1)}"></label>
            <label>Biome<input data-phase3-encounter="biome" value="${esc(encounter.biome)}" placeholder="Forest, cave, ruins..."></label>
            <label>Threat Tier<input data-phase3-encounter="threatTier" value="${esc(encounter.threatTier)}" placeholder="Tier 1, Tier 2..."></label>
            <label>Difficulty<select data-phase3-encounter="difficulty"><option ${encounter.difficulty === 'Easy' ? 'selected' : ''}>Easy</option><option ${encounter.difficulty === 'Standard' ? 'selected' : ''}>Standard</option><option ${encounter.difficulty === 'Hard' ? 'selected' : ''}>Hard</option><option ${encounter.difficulty === 'Boss' ? 'selected' : ''}>Boss</option></select></label>
          </div>
          <label>Encounter Notes<textarea data-phase3-encounter="notes">${esc(encounter.notes)}</textarea></label>
          <button type="button" class="primary" data-phase3-recalc-encounter>Calculate XP + Loot Preview</button>
        </article>
        <article class="phase3-card">
          <h2>Creature Selection</h2>
          <input id="phase3CreatureSearch" placeholder="Search creatures..." value="">
          <div class="phase3-mini-list selectable">${creatures.map(creature => `<article data-phase3-add-creature="${esc(creature.slug)}"><span>${esc(creature.filters?.threatTier || creature.category || 'Creature')}</span><b>${esc(creature.title)}</b><small>${esc(creature.summary || '')}</small></article>`).join('') || '<p class="muted smallnote">No creature entries found yet.</p>'}</div>
        </article>
        <article class="phase3-card span-2">
          <h2>Encounter Roster</h2>
          ${encounter.creatures.length ? encounter.creatures.map((creature, index) => `<div class="phase3-row"><b>${esc(creature.name)}</b><span>${esc(creature.threatTier || 'Threat pending')}</span><button type="button" data-phase3-remove-creature="${index}">Remove</button></div>`).join('') : '<p class="muted smallnote">No creatures added yet.</p>'}
          <div class="phase3-result-strip"><span>XP Preview: <b>${esc(encounter.xp || 0)}</b></span><span>Soul Preview: <b>${esc(encounter.soulValue || 0)}</b></span><span>Loot: <b>${esc(array(encounter.lootPreview).join(', ') || 'None')}</b></span></div>
        </article>
      </section>
    `;
  }

  function renderLootGenerator(){
    const rolls = state.lootRolls.slice(-8).reverse();
    return `
      <section class="phase3-encounter-grid">
        <article class="phase3-card">
          <h2>Loot Generator</h2>
          <p>Uses item rarity, creature metadata, biome, threat tier, profession materials, and future soul systems.</p>
          <div class="phase3-form-grid">
            <label>Mode<select id="phase3LootMode"><option>Random Loot</option><option>Harvest Materials</option><option>Alchemy Materials</option><option>Crafting Materials</option><option>Soul Stone Drops</option><option>Boss Loot</option></select></label>
            <label>Threat Tier<input id="phase3LootThreat" value="${esc(state.encounters.active.threatTier || '')}" placeholder="Tier 1"></label>
            <label>Biome<input id="phase3LootBiome" value="${esc(state.encounters.active.biome || '')}" placeholder="Cave"></label>
          </div>
          <button type="button" class="primary" data-phase3-generate-loot>Generate Loot</button>
        </article>
        <article class="phase3-card">
          <h2>Recent Loot Rolls</h2>
          ${rolls.length ? rolls.map(roll => `<div class="phase3-row"><b>${esc(roll.name)}</b><span>${esc(roll.mode)}</span><small>${esc(roll.createdAt)}</small></div>`).join('') : '<p class="muted smallnote">No loot rolls yet.</p>'}
        </article>
      </section>
    `;
  }

  function renderCraftingSystem(){
    const items = databaseEntries('item').slice(0, 12);
    const professions = databaseEntries('profession');
    return `
      <section class="phase3-encounter-grid">
        <article class="phase3-card">
          <h2>Crafting Foundations</h2>
          <div class="phase3-form-grid">
            <label>Recipe Name<input id="phase3RecipeName" placeholder="Iron Longsword"></label>
            <label>Profession Requirement<select id="phase3RecipeProfession"><option value="">None</option>${professions.map(entry => `<option>${esc(entry.title)}</option>`).join('')}</select></label>
            <label>Crafting Time<input id="phase3RecipeTime" placeholder="2 hours"></label>
            <label>Skill Check<input id="phase3RecipeCheck" placeholder="Smithing DC 12"></label>
            <label>Ingredients<textarea id="phase3RecipeIngredients" placeholder="Iron Ingot x2, Leather x1"></textarea></label>
            <label>Failure Results<textarea id="phase3RecipeFailure" placeholder="Material loss, flawed item..."></textarea></label>
          </div>
          <button type="button" class="primary" data-phase3-save-recipe>Save Recipe Draft</button>
        </article>
        <article class="phase3-card">
          <h2>Database Ingredients</h2>
          ${items.map(item => `<div class="phase3-row"><b>${esc(item.title)}</b><span>${esc(item.filters?.rarity || item.category || 'Item')}</span></div>`).join('') || '<p class="muted smallnote">No item entries found yet.</p>'}
        </article>
      </section>
    `;
  }

  function renderProfessionSystem(){
    const character = selectedCharacter();
    const progress = state.professions[character?.id || 'local'] || { slots:[], xp:0, level:0, knownRecipes:[] };
    const professionEntries = databaseEntries('profession');
    return `
      <section class="phase3-encounter-grid">
        <article class="phase3-card">
          <h2>Profession Progression</h2>
          <p>Professions are earned during campaigns. Character creation keeps these slots empty.</p>
          <dl class="phase3-review-list">
            <div><dt>Profession XP</dt><dd>${esc(progress.xp || 0)}</dd></div>
            <div><dt>Profession Level</dt><dd>${esc(progress.level || 0)}</dd></div>
            <div><dt>Known Recipes</dt><dd>${esc(array(progress.knownRecipes).length)}</dd></div>
          </dl>
          <div class="phase3-empty-slots">${[0,1,2].map(index => `<span>${esc(progress.slots?.[index] || 'No Profession Learned')}</span>`).join('')}</div>
        </article>
        <article class="phase3-card">
          <h2>GM Assignment</h2>
          <p class="muted smallnote">Visible as a foundation. GM enforcement connects through campaign permissions.</p>
          <label>Profession<select id="phase3ProfessionAssign">${professionEntries.map(entry => `<option value="${esc(entry.title)}">${esc(entry.title)}</option>`).join('')}</select></label>
          <button type="button" class="primary" data-phase3-assign-profession ${isGMMode() ? '' : 'disabled'}>Assign Profession</button>
        </article>
      </section>
    `;
  }

  function renderPartySystem(){
    const campaign = activeCampaign();
    const partyIds = array(campaign?.party);
    return `
      <section class="phase3-encounter-grid">
        <article class="phase3-card">
          <h2>${esc(campaign?.name || 'Party Workspace')}</h2>
          <p>Party support includes members, chat placeholder, shared notes, shared inventory, quest log, and session history.</p>
          ${partyIds.map(id => {
            const ch = window.chars?.[id] || {};
            return `<div class="phase3-row"><b>${esc(ch.name || id)}</b><span>${esc(ch.race || 'Race')} / ${esc(ch.klass || 'Class')}</span></div>`;
          }).join('') || '<p class="muted smallnote">No party members linked yet.</p>'}
        </article>
        <article class="phase3-card">
          <h2>Shared Notes</h2>
          <textarea data-phase3-party-notes>${esc(state.party.sharedNotes || '')}</textarea>
        </article>
        <article class="phase3-card">
          <h2>Shared Inventory</h2>
          ${state.party.sharedInventory.length ? state.party.sharedInventory.map(item => `<p>${esc(item.name || item)}</p>`).join('') : '<p class="muted smallnote">No shared items yet.</p>'}
        </article>
        <article class="phase3-card">
          <h2>Guild Bank</h2>
          <p class="muted smallnote">Guild bank is separate from personal inventory and money pouches.</p>
          ${renderCoins(state.guild.guildBank.coins || {})}
        </article>
      </section>
    `;
  }

  function renderAdventureGuild(){
    const guild = state.guild;
    return `
      <section class="phase3-encounter-grid">
        <article class="phase3-card">
          <h2>Adventure Guild</h2>
          <dl class="phase3-review-list">
            <div><dt>Guild Rank</dt><dd>${esc(guild.rank)}</dd></div>
            <div><dt>Reputation</dt><dd>${esc(guild.reputation)}</dd></div>
            <div><dt>Party Registration</dt><dd>${esc(activeCampaign()?.name || 'Unregistered')}</dd></div>
          </dl>
        </article>
        <article class="phase3-card"><h2>Contracts</h2>${guild.contracts.length ? guild.contracts.map(contract => `<p>${esc(contract.name)}</p>`).join('') : '<p class="muted smallnote">No contracts posted.</p>'}</article>
        <article class="phase3-card"><h2>Bounties</h2>${guild.bounties.length ? guild.bounties.map(bounty => `<p>${esc(bounty.name)}</p>`).join('') : '<p class="muted smallnote">No bounties posted.</p>'}</article>
        <article class="phase3-card"><h2>Guild Quest Board</h2><button type="button" data-phase3-add-contract>Add Placeholder Contract</button></article>
      </section>
    `;
  }

  function renderGMDashboard(){
    const campaign = activeCampaign();
    const partyIds = array(campaign?.party);
    const gmOnly = isGMMode() || window.AsteriaAuthBridge?.isLoggedIn?.();
    return `
      <section class="phase3-encounter-grid">
        <article class="phase3-card span-2">
          <div class="phase3-panel-head"><div><p class="eyebrow">GM Toolkit</p><h2>${esc(campaign?.name || 'Campaign Overview')}</h2></div><span>${gmOnly ? 'GM tools ready' : 'Login required'}</span></div>
          <p>Campaign overview, player characters, active parties, encounter management, loot tools, lore unlocks, NPC notes, world state, session logs, and GM-only notes.</p>
        </article>
        <article class="phase3-card"><h3>Player Characters</h3>${partyIds.map(id => `<button type="button" class="phase3-link-row" data-phase3-open-character="${esc(id)}">${esc(window.chars?.[id]?.name || id)}</button>`).join('') || '<p class="muted smallnote">No party characters linked.</p>'}</article>
        <article class="phase3-card"><h3>Active Parties</h3><p>${esc(partyIds.length)} party members linked.</p><button type="button" data-phase3-open="partySystem">Open Party System</button></article>
        <article class="phase3-card"><h3>Encounter Management</h3><button type="button" class="primary" data-phase3-open="encounterBuilder">Open Encounter Builder</button></article>
        <article class="phase3-card"><h3>Loot Tools</h3><button type="button" class="primary" data-phase3-open="lootGenerator">Open Loot Generator</button></article>
        <article class="phase3-card"><h3>Lore Unlocks</h3>${state.worldState.loreUnlocks.length ? state.worldState.loreUnlocks.map(item => `<p>${esc(item.title)}</p>`).join('') : '<p class="muted smallnote">No lore unlocks tracked yet.</p>'}</article>
        <article class="phase3-card span-2"><h3>GM-only Notes</h3><textarea data-phase3-gm-notes>${esc(state.worldState.gmNotes || '')}</textarea></article>
      </section>
    `;
  }

  function bind(){
    const root = byId('phase3GameplayShell');
    if(!root) return;
    qsa('[data-phase3-open]', root).forEach(button => {
      button.addEventListener('click', () => openSystem(button.dataset.phase3Open));
    });
    qsa('[data-phase3-tab]', root).forEach(button => {
      button.addEventListener('click', () => { activeTab = button.dataset.phase3Tab; render(); });
    });
    byId('phase3GameplayShell')?.addEventListener('input', handleInput);
    root.addEventListener('click', handleClick);
    root.addEventListener('dblclick', handleDoubleClick);
    qsa('[data-forge-character-id]', root).forEach(card => card.addEventListener('keydown', event => {
      if(event.target !== card || !['Enter',' '].includes(event.key)) return;
      event.preventDefault();
      openCharacterDashboardFromForge(card.dataset.forgeCharacterId);
    }));
  }

  function handleInput(event){
    const target = event.target;
    if(target.closest?.('[data-forge-skills],[data-forge-affinities]'))return; // React owns the filters and persists their draft state.
    if(activeSystem==='characterCreator' && activeTab==='Review' && target.dataset.forgeBiography!==undefined){
      const d=state.drafts.characterCreator;
      d.origin.backstory=target.value;
      d.storyDirty=true;
      const counter=byId('forgeWords');
      if(counter)counter.textContent=window.AsteriaForgeOrigin.reviewStage.wordCount(target.value)+' words';
      persistForgeDraft();
      return;
    }
    if(activeSystem==='characterCreator' && activeTab==='Appearance' && updateAppearance(target,byId('phase3GameplayShell'),state.drafts.characterCreator)) return;
    if(activeSystem==='characterCreator' && activeTab==='Equipment' && target.dataset.forgeGearField){
      updateEquipment(target.dataset.forgeGearField,target.value);
      return;
    }
    if(activeSystem==='characterCreator' && activeTab==='Languages'){
      const d=draft();
      const update=window.AsteriaForgeOrigin.languages.input(d,target.dataset.forgeWorshipDeity!==undefined?languageContext(d):null,target);
      if(update){
        persistForgeDraft();
        if(update==='render')render();
        return;
      }
    }
    if(target.dataset.forgeFind !== undefined){
      const d = state.drafts.characterCreator;
      d.forgeSearch.race = target.value;
      filterForgeFamilies(byId('phase3GameplayShell'),d);
      persistForgeDraft();
      return;
    }
    if(target.dataset.phase3PatronSearch !== undefined){
      draft().forgeSearch.patron = target.value;
      persistForgeDraft();
      render();
      return;
    }
    if(target.dataset.forgeClassCategory !== undefined){
      draft().classCategory = target.value;
      persistForgeDraft();
      render();
      return;
    }
    if(target.dataset.phase3ForgeSearch){
      draft().forgeSearch[target.dataset.phase3ForgeSearch] = target.value;
      persistForgeDraft();
      render();
      return;
    }
    if(target.dataset.phase3AffinityValue !== undefined){
      const d = draft();
      const kind = target.dataset.phase3AffinityKind;
      const key = target.dataset.phase3AffinityKey;
      const item = selectedAffinityItems(d).find(entry => entry.kind === kind && entry.key === key);
      if(item){
        if(establishedSheet(d) || d.affinityRolls?.[kind]?.[item.key]?.locked || d.affinityRolls?.[kind]?.[item.key]?.rollId || item.fixed!=null)return;
        const previous = d.affinityRolls?.[kind]?.[key] || {};
        const dice=[...(previous.dice || ['',''])];
        dice[target.dataset.phase3AffinityValue==='1'?1:0]=target.value;
        const record = normaliseAffinityRecord({ ...previous, value:target.value, locked:false,dice,
          ...(kind === 'skills' && !previous.rank ? {affinityVersion:2} : {}) }, item);
        d.affinityRolls = d.affinityRolls || { magic:{}, skills:{} };
        d.affinityRolls[kind] = d.affinityRolls[kind] || {};
        d.affinityRolls[kind][key] = record;
        const card = target.closest('[data-phase3-affinity-card]');
        const rank = card?.querySelector('.phase3-affinity-rank');
        const lines = card?.querySelector('.phase3-affinity-lines');
        if(rank) rank.textContent = (item.mode && record.value!==''?record.value+' · ':'')+record.rank;
        if(lines) {
          lines.innerHTML = `<div><dt>${kind==='magic'?'Magic Affinity Rank':'Skill Rank Cap'}</dt><dd>${esc(record.rank)}</dd></div><div><dt>Affinity Range</dt><dd>${esc(record.affinityRange)}</dd></div><div><dt>Rank Modifier</dt><dd>${esc(signed(record.rankModifier))}</dd></div>`;
        }
      }
      persistForgeDraft();
      return;
    }
    if(target.dataset.phase3Attribute) draft().attributes[target.dataset.phase3Attribute] = Number(target.value || 0);
    if(target.dataset.phase3Characteristic){
      const d=draft();
      const key=target.dataset.phase3Characteristic;
      if(activeTab!=='Characteristics' || !FORGE_CHARACTERISTICS.includes(key) || establishedSheet(d))return;
      const rules=raceCharacteristicRulesFor(entryBySlug('race',d.raceSlug));
      window.AsteriaForgeStats.enter(d,rules,key,target.value);
      statState(d).errors.delete(key);
      persistForgeDraft();
      refreshStats(d,key);
      return;
    }
    if(target.dataset.phase3Detail) draft().details[target.dataset.phase3Detail] = target.value;
    if(activeSystem==='characterCreator' && (activeTab==='Origin' || activeTab==='Review')){
      const focus=window.AsteriaForgeOrigin.input(draft(),target,target.dataset.birth ? originLocations():[]);
      if(focus){ forgeFocus=focus; persistForgeDraft(); render(); return; }
    }
    if(target.dataset.phase3PatronMagic !== undefined || target.dataset.phase3MancerAdvantage !== undefined){
      const d=draft();
      if(activeTab!=='Magic' || establishedSheet(d))return;
      const key=target.dataset.phase3PatronMagic;
      if(key){
        const row=patronMagicRows(d).find(r=>r.slug===key);
        if(!row || (target.value && !row.choices.includes(target.value)))return;
        d.patronMagicTypes[key]=target.value;
        d.patronMagicOwners[key]=row.patron;
      }else if(classMagicRulesForDraft(d).hasMancer && (!target.value || d.magicTypes.includes(target.value))){
        d.mancerAdvantageMagicType=target.value;
      }
      enforceMagicRules(d);
      persistForgeDraft();
      render();
      return;
    }
    if(target.dataset.phase3Special){
      const appearance = draft().appearance;
      appearance.special_features = {...appearance.special_features,[target.dataset.phase3Special]:target.checked};
    }
    if(target.dataset.phase3Appearance) {
      draft().appearance = draft().appearance || {};
      draft().appearance[target.dataset.phase3Appearance] = target.value;
    }
    if(target.dataset.phase3Encounter) {
      const value = target.type === 'number' ? Number(target.value || 0) : target.value;
      state.encounters.active[target.dataset.phase3Encounter] = value;
    }
    if(target.dataset.phase3PartyNotes) state.party.sharedNotes = target.value;
    if(target.dataset.phase3GmNotes) state.worldState.gmNotes = target.value;
    if(activeSystem === 'characterCreator' && forgeMode === 'create') persistForgeDraft();
    else if(activeSystem !== 'characterCreator') saveState('phase3-input');
    const preview = byId('phase3GameplayShell')?.querySelector('[data-forge-live-preview]');
    if(preview && activeSystem === 'characterCreator' && forgeMode !== 'hub'){
      const d = state.drafts.characterCreator;
      if(activeTab==='Appearance' || activeTab==='Review') return refreshIdentity(byId('phase3GameplayShell'),d);
      preview.innerHTML = renderForgeLivePreview(d);
      const next = byId('phase3GameplayShell').querySelector('[data-phase3-forge-next]');
      if(next) next.disabled = Boolean(forgeRequirement(activeTab,d));
      if(activeTab==='Origin'){
        const issue=originIssue(d);
        const root=byId('phase3GameplayShell');
        root.querySelector('.forge-note').textContent=issue || 'Your story can be expanded at review.';
        for(const step of qsa('[data-phase3-step]',root)){
          if(Number(step.dataset.phase3Step)>3) step.disabled=stageBlocked(Number(step.dataset.phase3Step),d);
          if(Number(step.dataset.phase3Step)===3)step.classList.toggle('done',!issue);
        }
      }
    }
  }

  function updateForgeGallery(){
    const root = document.querySelector('.character-forge-hub');
    if(!root) return;

    const sort = root.querySelector('[data-forge-gallery-sort]')?.value || 'default';
    const gallery = root.querySelector('.forge-character-gallery');
    if(!gallery) return;
    const cards = Array.from(gallery.querySelectorAll('[data-forge-character-id]'));
    cards.sort((a,b) => {
      if(sort === 'name') return (a.querySelector('h3')?.textContent || '').localeCompare(b.querySelector('h3')?.textContent || '');
      if(sort === 'level') return Number(b.querySelector('.forge-character-level span')?.textContent || 0)-Number(a.querySelector('.forge-character-level span')?.textContent || 0);
      return 0;
    }).forEach(card => {
      gallery.appendChild(card);
    });
  }
  document.addEventListener('change', event => {
    if(event.target.matches('[data-forge-gallery-sort]')) updateForgeGallery();
  });

  function handleClick(event){
    if(event.target.closest('[data-forge-affinities]'))return;
    if(event.target.closest('.forge-card-menu')) {
      const action = event.target.closest('button');
      if(!action) return;
    }
    const openButton = event.target.closest('[data-forge-open-character]');
    if(openButton){
      openCharacterDashboardFromForge(openButton.dataset.forgeOpenCharacter);
      return;
    }

    const target = event.target.closest('button,article,label');
    if(!target) return;
    if(activeSystem==='characterCreator' && activeTab==='Appearance' && appearanceAction(target)) return;
    if(activeSystem==='characterCreator' && activeTab==='Equipment' && target.dataset.forgeGear){
      updateEquipment(target.dataset.forgeGear);
      return;
    }
    if(activeSystem==='characterCreator' && activeTab==='Languages' &&
      ['forgeLanguage','forgeWorshipGroup','forgeRelationship','forgeAllPantheons'].some(key=>target.dataset[key]!==undefined)){
      const d=draft();
      if(window.AsteriaForgeOrigin.languages.action(d,languageContext(d),target.dataset)){
        persistForgeDraft();
        render();
      }
      return;
    }
    if(activeTab==='Characteristics' && target.dataset.statRoll)return requestCharacteristic(draft(),target.dataset.statRoll);
    if(activeTab==='Characteristics' && target.dataset.statReplay){
      const d=draft();
      const entry=(establishedSheet(d) || d).characteristicRolls?.[target.dataset.statReplay];
      if(window.AsteriaForgeStats.confirmedRoll(entry?.roll,entry?.formula,entry?.requestId)){
        window.AsteriaShowForgeRoll?.(entry.roll);
      }
      return;
    }
    if(target.dataset.forgeDeleteCharacter){
      deleteForgedCharacter(target.dataset.forgeDeleteCharacter);
      return;
    }
    if(target.dataset.forgeEditCharacter){
      editForgedCharacter(target.dataset.forgeEditCharacter);
      return;
    }
    if(target.dataset.forgeCardColourSettings){
      openCharacterCardColourSettings(target.dataset.forgeCardColourSettings);
      return;
    }
    if(target.dataset.forgeCardColour && target.dataset.forgeCharacterColourId){
      setCharacterCardColour(target.dataset.forgeCharacterColourId, target.dataset.forgeCardColour);
      return;
    }
    if(target.dataset.forgeReviewEdit!==undefined && activeTab==='Review'){
      const d=draft(),index=Number(target.dataset.forgeReviewEdit);
      if(!Number.isInteger(index) || index<0 || index>=10)return;
      d.reviewReturn=true;
      const first=reviewChecks(d).find(row=>row.issue && row.index<index);
      if(first)forgeNotice='Resolve '+first.label+' before editing '+FORGE_STAGES[CREATOR_STEPS[index]]+'.';
      const tab=CREATOR_STEPS[first?.index ?? index];
      navigateForge(tab==='Class' && !classSelectionIssue(d) && religiousPatronIssues(d).length?'Patron':tab);
      return;
    }
    if(target.dataset.phase3Step !== undefined){ navigateForge(CREATOR_STEPS[Number(target.dataset.phase3Step)]); return; }
    if(target.dataset.forgeTab){ navigateForge(target.dataset.forgeTab); return; }
    if(target.dataset.forgeStartOver !== undefined){
      if(window.confirm('Discard this local draft and start a new character?')){
        const revision=state.drafts.characterCreator.cloudRevision;
        state.drafts.characterCreator = {...defaultState().drafts.characterCreator,cloudRevision:revision};
        navigateForge('Race');
      }
      return;
    }
    if(target.dataset.forgeSaveDraft !== undefined){
      if(persistForgeDraft())syncForgeDraft(state.drafts.characterCreator);
      return;
    }
    if((target.dataset.forgeRaceFamily!==undefined || target.dataset.phase3Race) && establishedSheet(draft()))return;
    if((target.dataset.forgeRaceFamily!==undefined || target.dataset.phase3Race) && statState(draft()).busy.size){
      window.toast?.('Wait for the characteristic roll to finish.');
      return;
    }
    if(target.dataset.forgeRaceFamily !== undefined){
      const family = target.dataset.forgeRaceFamily;
      if(!forgeRaceFamilies(forgeDatabaseEntries('race')).some(([name]) => name === family)) return;
      const d = draft();
      d.forgeRaceFamily = family;
      if(!forgeRaceFamilyReady(d)) d.raceSlug = '';
      navigateForge('Race');
      return;
    }
    if(target.dataset.forgeFamilyBack !== undefined){ goForgeTab(-1); return; }
    if(target.dataset.forgeViewDetails !== undefined){
      const info = byId('phase3GameplayShell').querySelector('.forge-selected-race');
      info?.focus({preventScroll:true});
      info?.scrollIntoView({block:'nearest'});
      return;
    }
    if(target.dataset.forgeRaceInfo !== undefined){
      const entry = entryBySlug('race',target.dataset.forgeRaceInfo);
      if(!entry || forgeFamilyKey(forgeRaceFamily(entry)) !== forgeFamilyKey(draft().forgeRaceFamily)) return;
      forgeDetailEntry = entry;
      render();
      return;
    }
    if(target.dataset.forgeNewCharacter !== undefined){
      startNewCharacterForge();
      return;
    }
    if(target.dataset.forgeMyCharacters !== undefined){
      if(forgeMode === 'create'){
        if(!persistForgeDraft())return;
        syncForgeDraft(state.drafts.characterCreator);
      }
      openCharacterForgeHub();
      return;
    }
    if(target.dataset.phase3ClassMode){
      setForgeClassMode(target.dataset.phase3ClassMode);
      return;
    }
    if(target.dataset.phase3AffinityLock !== undefined){
      lockAffinityRoll(target.dataset.phase3AffinityKind, target.dataset.phase3AffinityLock);
      return;
    }
    if(['forgeCodex','forgeChange','forgeInspectClass','forgeTier','forgeJump','phase3PatronClass','forgePantheon',
        'forgePantheonBack','phase3ClassPatronCard','forgeConfirm'].some(key => target.dataset[key] !== undefined)){
      classAction(target.dataset);
      return;
    }
    if(target.dataset.forgeCharacterId){
      // Touch users open a card with one tap; desktop users retain selection
      // and double-click. Settings actions are handled before this branch.
      if(event.pointerType === 'touch' || window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches){
        openCharacterDashboardFromForge(target.dataset.forgeCharacterId);
        return;
      }
      qsa('.forge-character-card').forEach(card => card.classList.toggle('selected', card.dataset.forgeCharacterId === target.dataset.forgeCharacterId));
      window.selected = target.dataset.forgeCharacterId;
      window.toast?.('Character selected. Double-click the card to open the dashboard.');
      return;
    }
    if(target.dataset.forgeMagicInfo){
      const info=magicLibrary().bySlug[target.dataset.forgeMagicInfo];
      if(activeTab==='Magic' && info?.name){
        draft().inspectedElement=info.slug;
        forgeFocus='[data-element-detail]';
        render();
      }
      return;
    }
    const magicCard = target.dataset.phase3Magic ? target : target.closest?.('[data-phase3-magic]');
    if(magicCard) {
      toggleMagicType(magicCard.dataset.phase3Magic);
      return;
    }
    if(target.dataset.phase3Race){
      const d = draft();
      const race = entryBySlug('race',target.dataset.phase3Race);
      if(!race || activeTab !== 'Race' || forgeFamilyKey(forgeRaceFamily(race)) !== forgeFamilyKey(d.forgeRaceFamily)) return;
      const previous=entryBySlug('race',d.appearanceRace || d.raceSlug);
      const priorPortrait=characterImage(window.chars?.[d.editCharacterId]);
      const oldArt=d.appearance.portraitSource==='race' ||
        (!d.appearance.portrait && identity.artwork(previous).includes(priorPortrait));
      identity.reconcile(d,race,previous);
      if(oldArt && previous?.slug!==race.slug && !d.appearance.portrait){
        identity.setPortrait(d.appearance,identity.artwork(race)[0] || '','race');
      }
      if(d.raceSlug!==race.slug && d.equipmentPlan && race.metadata?.size)d.equipmentPlan.ration='';
      d.raceSlug = race.slug;
      if(!establishedSheet(d) && window.AsteriaForgeOrigin?.languages?.racialIds(race).includes(d.additionalLanguage))d.additionalLanguage='';
      window.AsteriaForgeStats.reconcile(d,raceCharacteristicRulesFor(race));
      reconcileSkills(d);
      statState(d).errors.clear();
      persistForgeDraft();
      render();
      return;
    }
    if(target.dataset.phase3Class){ chooseForgeClass(target.dataset.phase3Class); }
    if(activeSystem==='characterCreator' && activeTab==='Origin'){
      const focus=window.AsteriaForgeOrigin.action(draft(),target,originEntries());
      if(focus){ forgeFocus=focus; persistForgeDraft(); render(); return; }
    }
    if(target.dataset.phase3Prev !== undefined || target.dataset.phase3ForgePrev !== undefined){ goForgeTab(-1); }
    if(target.dataset.phase3Next !== undefined || target.dataset.phase3ForgeNext !== undefined){ goForgeTab(1); }
    if(target.dataset.phase3CloseDetail !== undefined){ closeForgeDetails(); return; }
    if(target.dataset.phase3SaveCharacter !== undefined && !forgeSaving && activeTab === 'Review' && !forgeRequirement('Review',draft())){
      submitReview(target);
      return;
    }
    if(target.dataset.phase3RandomAppearance !== undefined) randomiseAppearance();
    if(target.dataset.phase3ResetAppearance !== undefined){
      const a=draft().appearance;
      draft().appearance=Object.fromEntries(Object.entries(a).filter(([key])=>key.startsWith('portrait')));
      persistForgeDraft();
      render();
    }
    if(target.dataset.phase3AddCreature) addCreatureToEncounter(target.dataset.phase3AddCreature);
    if(target.dataset.phase3RemoveCreature !== undefined) removeCreatureFromEncounter(Number(target.dataset.phase3RemoveCreature));
    if(target.dataset.phase3RecalcEncounter !== undefined){ recalcEncounter(); render(); }
    if(target.dataset.phase3GenerateLoot !== undefined) generateLoot();
    if(target.dataset.phase3SaveRecipe !== undefined) saveRecipeDraft();
    if(target.dataset.phase3AssignProfession !== undefined) assignProfession();
    if(target.dataset.phase3AddContract !== undefined) addGuildContract();
    if(target.dataset.phase3OpenCharacter){ window.selected = target.dataset.phase3OpenCharacter; openSystem('characterSheet'); }
  }

  function handleDoubleClick(event){
    if(event.target.closest('.forge-card-menu,[data-forge-open-character],[data-forge-delete-character],[data-forge-edit-character],[data-forge-card-colour],[data-forge-card-colour-settings]')) return;
    const characterCard = event.target.closest('[data-forge-character-id]');
    if(characterCard){
      event.preventDefault();
      event.stopPropagation();
      openCharacterDashboardFromForge(characterCard.dataset.forgeCharacterId);
      return;
    }
    const target = event.target.closest('[data-phase3-entry-domain][data-phase3-entry-slug]');
    if(!target) return;
    const entry = entryBySlug(target.dataset.phase3EntryDomain, target.dataset.phase3EntrySlug);
    if(!entry) return;
    event.preventDefault();
    event.stopPropagation();
    forgeDetailEntry = entry;
    render();
  }

  function goForgeTab(delta){
    const d = draft();
    const tabs = forgeTabsForDraft(d);
    if(activeTab === 'Race' && delta < 0 && d.forgeRaceFamily && !establishedSheet(d)){
      forgeFocus = `[data-forge-race-family="${CSS.escape(d.forgeRaceFamily)}"]`;
      d.forgeRaceFamily = '';
      persistForgeDraft();
      render();
      return;
    }
    if(activeTab === 'Race' && delta > 0 && !forgeRaceFamilyReady(d)) return;
    if(delta > 0 && forgeRequirement(activeTab,d)) return;
    if(delta > 0 && activeTab === 'Class' && religiousPatronIssues(d).length) return navigateForge('Patron');
    if(delta > 0 && ['Class','Patron'].includes(activeTab)) return navigateForge('Appearance');
    if(delta < 0 && activeTab === 'Appearance') return navigateForge(tabs.includes('Patron') ? 'Patron' : 'Class');
    navigateForge(tabs[tabIndex(activeTab,d) + delta]);
  }

  function toggleSkill(d,id){
    const index=skillCatalogue(), view=forgeSkills(d);
    if(view.locked || !index || d!==state.drafts.characterCreator || draftOwner!==forgeOwner())return view;
    const row=index.byId.get(id);
    if(id==='repair' && view.invalid)d.skills=view.selected.map(r=>r.id);
    else if(!row || view.racial.rows.includes(row))return view;
    else if(view.selected.includes(row))d.skills=d.skills.filter(key=>index.resolve(key)!==row);
    else if(d.skills.length < window.AsteriaForgeSkills.limit)d.skills.push(row.id);
    else return view;
    persistForgeDraft();
    return forgeSkills(d);
  }

  function lockAffinityRoll(kind, key){
    const d = draft();
    const item = selectedAffinityItems(d).find(entry => entry.kind === kind && entry.key === key);
    if(!item) return;
    const existing = d.affinityRolls?.[kind]?.[key] || {};
    if(establishedSheet(d) || existing.locked || item.fixed!=null)return;
    const value = cleanAffinityValue(existing.value);
    if(value === ''){
      window.toast?.(item.mode?'Enter both D100 results from 1 to 100.':'Enter a D100 result from 1 to 100.');
      return;
    }
    // Re-locking a historical character must not implicitly switch its cap.
    // Version 1 remains set across unlock/relock until GM-reviewed migration.
    const record = normaliseAffinityRecord({ ...existing, value, locked:!existing.locked,
      ...(kind === 'skills' && !existing.locked && !existing.rank ? {affinityVersion:2} : {}) }, item);
    d.affinityRolls = d.affinityRolls || { magic:{}, skills:{} };
    d.affinityRolls[kind] = d.affinityRolls[kind] || {};
    d.affinityRolls[kind][key] = record;
    persistForgeDraft();
    render();
  }

  function toggleMagicType(name){
    const d=draft();
    const info=magicLibrary().all.find(e=>e.name===name);
    if(!info || activeTab!=='Magic')return;
    d.inspectedElement=info.slug;
    const rules=classMagicRulesForDraft(d);
    if(!establishedSheet(d) && !magicTypeIsRequired(name,d) && !racialMagicTypesForDraft(d).includes(name)){
      if(d.magicTypes.includes(name)) d.magicTypes=d.magicTypes.filter(n=>n!==name);
      else if(d.magicTypes.length<rules.slots)d.magicTypes.push(name);
      else window.toast?.('All class slots are filled. Remove an optional element to choose another.');
      enforceMagicRules(d);
      persistForgeDraft();
    }
    render();
  }

  function randomiseAppearance(){
    const d=draft();
    identity.randomise(d,entryBySlug('race',d.raceSlug));
    persistForgeDraft();
    render();
  }

  // Preserve even absent keys on legacy sheets. Creating another spelling of
  // an established class can change which talent trees the dashboard resolves.
  function preserveEstablishedClasses(next,prior){
    const fields = ['class','klass','classSlug','classSlugs','classMode','classInfo','classLimit','primaryClassSlug',
      'secondaryClassSlugs','talentClass','talentClasses','classPatrons','religiousPatrons','classTalents',
      'magicTypes','magicRules','mancerAffinity','patronMagicType','patronMagicTypes','startingMagic',
      'racialMagicTypes','gmGrantedMagicTypes','gmBonusMagicSlots','magicAffinities','magic'];
    function restore(target,source,keys){
      for(const key of keys){
        if(Object.hasOwn(source,key)) target[key] = source[key];
        else delete target[key];
      }
    }
    restore(next,prior,fields);
    restore(next.character,prior.character || {},fields);

  }

  function submitReview(target){
    const d=draft(), owner=forgeOwner(), api=window.AsteriaForgeOrigin.reviewStage;
    const sheet=establishedSheet(d), entry=entryBySlug('race',d.raceSlug);
    const profile={esc,name:d.details.name,race:raceNameFromDraft(d),classes:classDisplayNameFromDraft(d),
      portrait:portraitMarkup(forgePortrait(d,entry,sheet),d.appearance.portraitCrop),locked:originSummary(d).wealth?.locked};
    const commit=async()=>{
      if(forgeSaving || d!==state.drafts.characterCreator || owner!==forgeOwner() || forgeRequirement('Review',d))return;
      const creator=target.closest('.forge-creation-shell'), text=target.innerHTML;
      const error=creator.querySelector('[data-forge-save-error]');
      error.textContent='';
      creator.inert=true;
      target.disabled=true;
      target.setAttribute('aria-busy','true');
      target.textContent=sheet?'Saving…':'Forging…';
      try{
        const outcome={};
        const id=await saveCharacterFromDraft(outcome);
        if(!id){
          error.textContent='Save incomplete. Your draft is retained. Check your connection and the marked stages, then retry.';
          return;
        }
        if(sheet || owner!==forgeOwner() || !window.chars?.[id])return;
        api.dialog({...profile,success:true,campaign:outcome.campaign},key=>{
          if(owner!==forgeOwner() || !accountCharacterIds().includes(id))return;
          if(key==='dashboard')openCharacterDashboardFromForge(id);
          if(key==='join')window.AsteriaWorkspace?.openCampaignJoinForm?.();
          if(key==='gallery')openCharacterForgeHub();
        });
      }catch(reason){
        error.textContent=reason.message || 'Could not confirm the save. Reopen your draft and retry.';
      }finally{
        creator.inert=false;
        target.disabled=false;
        target.removeAttribute('aria-busy');
        target.innerHTML=text;
        if(error.textContent)target.focus();
      }
    };
    if(sheet)return commit();
    api.dialog(profile,key=>{if(key==='confirm')commit();});
  }

  let pendingForgeSave;
  function saveCharacterFromDraft(outcome={}){
    if(pendingForgeSave)return pendingForgeSave;
    forgeSaving=true;
    pendingForgeSave=commitForgeDraft(outcome).finally(()=>{forgeSaving=false;pendingForgeSave=null;});
    return pendingForgeSave;
  }

  async function commitForgeDraft(outcome){

    try {
      const required=['race','class','talent','religion','origin','spell','skill','item'];
      if(window.AsteriaContent?.domainsReady?.(required)===false) await window.AsteriaContent.ensureDomains(required);
    } catch(error) {
      window.toast?.('Character rules could not load. Check the connection and retry Save.');
      console.warn('Character save deferred until rules are available.',error);
      return false;
    }
    const firebase = window.AsteriaFirebase;
    const authenticatedUid = firebase?.getUser?.()?.uid;
    if(firebase && (!authenticatedUid || !firebase.isReady?.())) {
      window.toast?.('Sign in and wait for Firebase to reconnect before saving. Your draft is retained.');
      return false;
    }
    const d = draft();
    if(draftWrites.has(d))await draftWrites.get(d);
    if(d!==state.drafts.characterCreator || draftOwner && draftOwner !== forgeOwner()){
      window.toast?.('Sign in to the original account to save this draft.');
      return false;
    }
    if(!forgeRaceFamilyReady(d)){
      activeTab = 'Race';
      persistForgeDraft();
      window.toast?.('Choose a race before saving.');
      render();
      return;
    }
    const classIssue = classSelectionIssue(d);
    if(classIssue){
      activeTab = 'Class';
      persistForgeDraft();
      window.toast?.(classIssue);
      render();
      return false;
    }
    const patronIssues = religiousPatronIssues(d);
    if(patronIssues.length){
      activeTab = 'Patron';
      persistForgeDraft();
      window.toast?.(patronIssues[0]);
      render();
      return;
    }
    const identityError=identityIssue(d);
    if(identityError){
      activeTab=d.activeTab='Appearance';
      window.toast?.(identityError);
      render();
      return false;
    }
    const magicIssues = magicSelectionIssues(d);
    if(magicIssues.length){
      activeTab = 'Magic';
      persistForgeDraft();
      window.toast?.(magicIssues[0]);
      render();
      return;
    }
    const identityOnly=Boolean(establishedSheet(d));
    const skillView=forgeSkills(d);
    if(skillView.issue){
      activeTab = 'Skills';
      persistForgeDraft();
      window.toast?.(skillView.issue);
      render();
      return;
    }
    if(!establishedSheet(d) && !affinityRollsComplete(d)){
      activeTab = 'Affinity Rolls';
      persistForgeDraft();
      window.toast?.('Confirm every skill and magical affinity before saving.');
      render();
      return false;
    }
    const language=languageView(d);
    if(language.issue){
      activeTab=d.activeTab='Languages';
      window.toast?.(language.issue);
      render();
      return false;
    }
    const storyError=originIssue(d);
    if(storyError){
      activeTab=d.activeTab='Origin';
      window.toast?.(storyError);
      render();
      return false;
    }
    const problem=characteristicIssue(d);
    if(problem){
      activeTab=d.activeTab='Characteristics';
      window.toast?.(problem);
      persistForgeDraft();
      render();
      return false;
    }
    const creating=!d.editCharacterId || Boolean(d.pendingCreation);
    const story=window.AsteriaForgeOrigin.storyFields(d,originEntries());
    const originalSlot = draftKey(d.editCharacterId);
    const name = String(d.details.name || '').trim();
    const editingId = d.editCharacterId && window.chars?.[d.editCharacterId] ? d.editCharacterId : '';
    if(d.editCharacterId && !accountCharacterIds().includes(d.editCharacterId)) { window.toast?.('Only the character owner can edit this character.'); return false; }
    const existingCharacter = editingId ? window.chars[editingId] : null;
    if(existingCharacter && d.sourceRevision !== undefined && Number(existingCharacter.coreRevision || 0) !== d.sourceRevision){
      window.toast?.('This character has changed. Reopen the current sheet before editing.');
      return false;
    }
    if(!firebase?.saveCharacter){
      window.toast?.('Connect your account to save. Your draft is retained on this device.');
      return false;
    }
    const id = editingId || d.originCreationId || window.crypto?.randomUUID?.() || uniqueCharacterId(name);
    const raceEntry = entryBySlug('race', d.raceSlug);
    const classSlugs = classSlugsFromDraft(d);
    const classEntries = classSlugs.map(slugValue => entryBySlug('class', slugValue)).filter(Boolean);
    const classEntry = classEntries[0] || entryBySlug('class', d.classSlug);
    const originEntry = window.AsteriaForgeOrigin?.selectedBackground(d,originEntries()) || entryBySlug('origin', d.originSlug) || FALLBACK_BACKGROUNDS.find(bg => bg.slug === d.originSlug || bg.slug === d.backgroundSlug);
    const race = raceEntry?.title || raceNameFromDraft(d) || 'Unselected';
    const klass = classDisplayNameFromDraft(d) || classEntry?.title || classNameFromDraft(d) || 'Unselected';
    const talentClassKey = classEntry?.slug || classKeyFromEntry(classEntry, klass);
    const talentClasses = classSlugs.slice();
    const classInfo = Object.assign(classInfoFromEntry(classEntry, classEntry?.title || klass, talentClassKey), {
      lockedPrimary:true,
      maxClasses:MAX_CHARACTER_CLASSES,
      classes:classEntries.map(entry => classInfoFromEntry(entry, entry.title, classKeyFromEntry(entry, entry.title)))
    });
    const characteristicRules = raceCharacteristicRulesFor(raceEntry);
    const racialInfo = raceInfoPayloadForEntry(raceEntry);
    const characteristics = finalForgeCharacteristics(d);
    let affinityRolls = finalAffinityRolls(d);
    let purchase;
    if(creating){
      const outfit=equipmentView(d);
      if(outfit.issue){
        activeTab=d.activeTab='Equipment';
        window.toast?.(outfit.issue);
        render();
        return false;
      }
      try{
        d.originCreationId=id;
        const legacy={magic:{}};
        for(const item of selectedAffinityItems(d)){
          const r=affinityRolls[item.kind][item.key];
          if(r.fixed || r.rollId)continue;
          if(item.kind==='skills')throw Error('Recover the original skill roll before saving.');
          legacy[item.kind][item.key]=(r.dice || [r.value]).slice(0,item.mode?2:1).map(Number);
        }
        const result=await affinityAction(d,{op:'finish',legacy,additionalLanguage:language.additional,
          profile:{name,age:d.details.age ?? '',gender:d.details.gender || '',pronouns:d.details.pronouns || '',
            nickname:d.details.nickname || '',appearance:d.appearance,portrait:forgePortrait(d,raceEntry) || '',
            origin:d.originSlug,originTitle:originEntry?.title || ''},
          socialClass:d.socialClass,plan:outfit.plan,...(story.worship ? {worship:story.worship} : {})});
        purchase=result.purchase;
        const verified=result.rolls;
        if(!verified || !selectedAffinityItems(d).every(i=>{
          const row=verified[i.kind]?.[i.key];
          const prior=affinityRolls[i.kind][i.key];
          return window.AsteriaForgeSkills.affinity.validRecord(i,row) && row.value===Number(prior.value) &&
            row.rank===prior.rank && (!prior.rollId || row.rollId===prior.rollId);
        }))throw Error('A recorded roll changed. Reopen affinity to recover the recorded result.');
        affinityRolls=verified;
      }catch(error){
        window.toast?.(error.message);
        return false;
      }
    }
    // Preserve learned skills and authoritative progression when editing a sheet.
    // Affinity records are caps, never a source of earned ranks.
    const oldSkillSource = existingCharacter?.skills ?? existingCharacter?.selectedSkills ?? existingCharacter?.character?.skills ?? {};
    const oldSkillRows = Array.isArray(oldSkillSource)
      ? oldSkillSource.map(row => typeof row === 'string' ? [row, 1] : [row?.name || row?.title, row])
      : Object.entries(oldSkillSource);
    const starter=creating ? window.AsteriaForgeSkills.initialSkills(skillView) : null;
    const savedSkills = Object.fromEntries(oldSkillRows.filter(([skill]) => typeof skill === 'string' && skill.trim()));
    const savedSkillProgress = Object.assign({}, existingCharacter?.skillProgress || {});
    if(!creating)affinityRolls.skills = {};
    const historicalRolls = Object.assign({}, existingCharacter?.character?.skillAffinities, existingCharacter?.skillAffinities, existingCharacter?.character?.affinityRolls?.skills, existingCharacter?.affinityRolls?.skills);
    for(const [name, record] of Object.entries(historicalRolls)){
      const key = slug(name);
      if(creating && record?.rollId)continue; // The retry uses the current verified selections.
      if(record?.locked || !affinityRolls.skills[key]) affinityRolls.skills[key] = record;
    }
    if(starter){
      // A failed first save can be retried with a different draft. Discard
      // obsolete draft-only choices, preserving historical records on old sheets.
      if(existingCharacter?.startingSkills){
        const prior=existingCharacter.startingSkills;
        for(const id of [...prior.selected,...prior.racial]){
          const row=skillCatalogue().byId.get(id);
          if(!row || starter.skills[row.name] || savedSkills[row.name]!==1)continue;
          const progress=savedSkillProgress[row.key];
          if(progress?.rank!==1 || progress.training || progress.successes || progress.pendingTechnique ||
             Object.keys(progress.techniquesByRank || {}).length || affinityRolls.skills[row.key])continue;
          delete savedSkills[row.name];
          delete savedSkillProgress[row.key];
        }
      }
      for(const [name,rank] of Object.entries(starter.skills))savedSkills[name] ??= rank;
      for(const [key,progress] of Object.entries(starter.skillProgress))savedSkillProgress[key] ??= progress;
    }
    if(!creating)affinityRolls.magic = {...affinityRolls.magic,...existingCharacter?.character?.magic?.affinities,...existingCharacter?.character?.magicAffinities,
      ...existingCharacter?.character?.affinityRolls?.magic,...existingCharacter?.magicAffinities,...existingCharacter?.affinityRolls?.magic};
    const magicRules = classMagicRulesForDraft(d);
    const classPatrons = classPatronRecordsForDraft(d);
    const existingGmGrantedMagic = array(existingCharacter?.gmGrantedMagicTypes || existingCharacter?.character?.magic?.gmGrantedTypes);
    const racialMagicTypes = racialMagicTypesForEntry(raceEntry);
    const existingGmBonusMagicSlots = Math.max(
      Number(existingCharacter?.gmBonusMagicSlots || existingCharacter?.character?.magic?.gmBonusSlots || 0),
      existingGmGrantedMagic.length
    );
    const mancerAffinity = magicRules.hasMancer ? {
      advantage:d.mancerAdvantageMagicType,
      disadvantage:d.magicTypes.filter(name => slug(name) !== slug(d.mancerAdvantageMagicType))
    } : null;
    const created = existingCharacter?.created || existingCharacter?.character?.created || now();
    const updated = now();
    const {hp,sp,mp}=statResources(characteristics,establishedSheet(d));
    const dashboard = {
      ...existingCharacter?.dashboard,
      id:existingCharacter?.dashboard?.id || existingCharacter?.character?.dashboard?.id || 'dashboard-'+id,
      characterId:id,
      route:'player',
      title:name+' Dashboard',
      created,
      updated
    };
    const inventory=creating ? purchase.inventory : existingCharacter?.inventory || [];
    const previous = existingCharacter?.character || {};
    const identityFields={nickname:d.details.nickname || '',gender:d.details.gender || '',age:d.details.age ?? '',pronouns:d.details.pronouns || ''};
    const art=d.appearance;
    const portrait=forgePortrait(d,raceEntry,existingCharacter);
    if(art.portrait && /^(?:data|blob):/i.test(art.portrait) && art.portrait!==characterImage(existingCharacter)){
      window.toast?.('Upload your portrait before saving.');
      return false;
    }
    if((portrait || art.portraitSource==='race') && !/^(?:data|blob):/i.test(portrait) &&
      (art.portraitSource || !existingCharacter || art.portraitCrop)){
      identityFields.image=portrait;
      identityFields.portrait=portrait;
    }
    if(art.portraitCrop) identityFields.portraitPosition=identity.crop(art.portraitCrop).x+'% '+identity.crop(art.portraitCrop).y+'%';
    const characterSchema = {
      ...previous,
      ...identityFields,
      id,
      name,
      race:{
        ...previous.race,
        slug:d.raceSlug,
        title:race,
        metadata:raceEntry?.metadata || {},
        info:racialInfo,
        traits:racialInfo.traits,
        featuresMarkdown:racialInfo.featuresMarkdown,
        traitsMarkdown:racialInfo.traitsMarkdown,
        movementMarkdown:racialInfo.movementMarkdown,
        bonusesMarkdown:racialInfo.bonusesMarkdown
      },
      naturalAC:racialInfo.naturalAC,
      naturalACSource:racialInfo.naturalACSource,
      class:{
        ...previous.class,
        slug:classSlugs[0] || d.classSlug,
        title:klass,
        key:talentClassKey,
        // The decorated class also contains the full talent tree. Store
        // just the authored class metadata, never the preview catalogue.
        metadata:classEntry?.metadata?.metadata || {},
        info:classInfo,
        patrons:classPatrons
      },
      classSlugs,
      primaryClassSlug:classSlugs[0] || d.classSlug,
      secondaryClassSlugs:classSlugs.slice(1),
      classMode:d.classMode,
      classLimit:{ max:MAX_CHARACTER_CLASSES, primaryLocked:true },
      cardColour:safeCardColour(d.cardColour),
      appearance:Object.assign({}, d.appearance),
      origin:{
        ...previous.origin,
        slug:d.originSlug || d.backgroundSlug || '',
        title:originEntry?.title || previous.origin?.title || '',
        data:{...story}
      },
      characteristics:Object.assign({}, characteristics),
      characteristic_rules:characteristicRules,
      racial_info:racialInfo,
      classPatrons,
      religiousPatrons:classPatrons,
      magic:{
        ...previous.magic,
        types:d.magicTypes.slice(),
        racialTypes:racialMagicTypes.slice(),
        gmGrantedTypes:existingGmGrantedMagic.slice(),
        gmBonusSlots:existingGmBonusMagicSlots,
        rules:magicRules,
        patronLinkedType:d.patronMagicType || '',
        patronLinkedTypes:{...d.patronMagicTypes},
        classPatrons,
        patrons:classPatrons,
        mancerAffinity,
        affinities:affinityRolls.magic
      },
      // Legacy sheets may keep all earned ranks inside this field.
      skills:starter ? Object.keys(starter.skills) : previous.skills || Object.keys(savedSkills),
      affinityRolls,
      magicAffinities:affinityRolls.magic,
      skillAffinities:affinityRolls.skills,
      equipment:creating ? {} : previous.equipment || {},
      family_tree:Object.assign({}, d.family_tree),
      backstory:{...story},
      dashboard,
      created,
      updated
    };
    let candidate = {
      ...existingCharacter,
      id,
      initial:name.charAt(0).toUpperCase() || 'N',
      name,
      race,
      klass,
      classSlug:classSlugs[0] || d.classSlug,
      classSlugs,
      primaryClassSlug:classSlugs[0] || d.classSlug,
      secondaryClassSlugs:classSlugs.slice(1),
      classMode:d.classMode,
      classLimit:{ max:MAX_CHARACTER_CLASSES, primaryLocked:true },
      classInfo,
      ...identityFields,
      origin:d.originSlug || d.backgroundSlug || '',
      originTitle:originEntry?.title || existingCharacter?.originTitle || '',
      originNotes:d.origin.notes || d.origin.backstory || '',
      ownerUid:existingCharacter?.ownerUid || authenticatedUid || currentUserKey(),
      ...(existingCharacter ? {sourceCharacterId:existingCharacter.sourceCharacterId,sharedCampaignId:existingCharacter.sharedCampaignId,linkedCampaignIds:existingCharacter.linkedCampaignIds,campaignCharacterIds:existingCharacter.campaignCharacterIds} : {}),
      level:Number(existingCharacter?.level ?? previous.level ?? 0),
      hp,sp,mp,
      xp:Number(existingCharacter?.xp ?? previous.xp ?? 0),
      xpMax:window.AsteriaProgression?.xpToNextLevel?.(Number(existingCharacter?.level ?? 0)) || Number(existingCharacter?.xpMax ?? 1000),
      cp:Number(existingCharacter?.cp ?? previous.cp ?? 0),
      tp:Number(existingCharacter?.tp ?? previous.tp ?? 0),
      campaign:existingCharacter?.campaign || 'Unassigned',
      session:existingCharacter?.session || 'No active session',
      resourceMods:Object.assign({ hp:0, sp:0, mp:0 }, existingCharacter?.resourceMods || {}),
      characteristics,
      ...(creating ? {characteristicRolls:structuredRolls(d)} : {}),
      characteristicRules,
      raceInfo:racialInfo,
      naturalAC:racialInfo.naturalAC,
      naturalACSource:racialInfo.naturalACSource,
      racialFeatures:racialInfo.featuresMarkdown,
      racialTraits:racialInfo.traits,
      racialTraitsMarkdown:racialInfo.traitsMarkdown,
      racialMovement:racialInfo.movementMarkdown || racialInfo.movement,
      racialBonuses:racialInfo.bonusesMarkdown,
      ...(existingCharacter?.skillAffinityResults ? {skillAffinityResults:existingCharacter.skillAffinityResults} : {}),
      ...(starter ? {startingSkills:starter.startingSkills} : {}),
      ...(creating ? language.grants : {}),
      skills:savedSkills,
      skillProgress:savedSkillProgress,
      affinityRolls,
      magicAffinities:affinityRolls.magic,
      skillAffinities:affinityRolls.skills,
      talents:existingCharacter?.talents ?? {},
      classTalents:existingCharacter?.classTalents ?? [],
      ...(!existingCharacter ? {forgeClassVersion:2} : {}),
      talentClass:talentClassKey,
      talentClasses,
      spells:array(existingCharacter?.spells),
      magicTypes:d.magicTypes.slice(),
      racialMagicTypes:racialMagicTypes.slice(),
      gmGrantedMagicTypes:existingGmGrantedMagic.slice(),
      gmBonusMagicSlots:existingGmBonusMagicSlots,
      magicRules,
      patronMagicType:d.patronMagicType || '',
      patronMagicTypes:{...d.patronMagicTypes},
      startingMagic:{selected:[...d.magicTypes],racial:racialMagicTypes,links:{...d.patronMagicTypes},
        advantage:d.mancerAdvantageMagicType || '',fixed:racialMagicProfile(d).fixed},
      classPatrons,
      religiousPatrons:classPatrons,
      mancerAffinity,
      inventory:creating?[]:inventory,
      equipment:existingCharacter?.equipment || {},
      bags:array(existingCharacter?.bags),
      coins:Object.assign({}, existingCharacter?.coins || {}),
      conditions:array(existingCharacter?.conditions),
      professions:array(existingCharacter?.professions),
      appearance:Object.assign({}, d.appearance),
      family_tree:Object.assign({}, d.family_tree),
      backstory:{...story},
      cardColour:safeCardColour(d.cardColour),
      dashboard,
      character:characterSchema,
      professionSlots:existingCharacter?.professionSlots ?? ['No Profession Learned','No Profession Learned','No Profession Learned']
    };
    if(window.AsteriaTalents && !identityOnly) candidate=window.AsteriaTalents.prepareForgeTalents(existingCharacter,candidate,window.ASTERIA_UNIVERSAL_COMPENDIUM_INDEX?.entries || []);
    if(identityOnly && existingCharacter){
      const profile={...identityFields,name,appearance:{...art}};
      if(d.storyDirty)Object.assign(profile,{backstory:story,family_tree:d.family_tree});
      const saved={...existingCharacter,...profile,initial:name.charAt(0).toUpperCase(),
        character:{...previous,...profile,...(d.storyDirty?{origin:{...previous.origin,data:story}}:{})}};
      if(!saved.skillAffinities && previous.skillAffinities) saved.skillAffinities=previous.skillAffinities;
      preserveEstablishedClasses(saved,existingCharacter);
      candidate=saved;
    }
    characterSchema.dashboard = candidate.dashboard || dashboard;
    try {
      if(firebase && firebase.getUser?.()?.uid !== authenticatedUid) {
        window.toast?.('Account changed during save. Your draft is retained. Sign in to the original account.');
        return false;
      }
      const grant=creating ? {startingWealth:window.AsteriaForgeOrigin.offerFor(d.socialClass),
        character:{...candidate.character,equipment:{pack:purchase.startingEquipment.pack,items:inventory.slice()}},
        coins:purchase.coins,startingEquipment:purchase.startingEquipment,inventory,equipment:{},bags:[]} : {};
      const submission={...candidate,...grant};
      if(firebase && !await firebase.saveCharacter(id, submission, { throwOnError:true, initialForge:creating, identityOnly, draftSlot:draftLocation(d), draftRevision:Number(d.cloudRevision || 0), storyDirty:Boolean(d.storyDirty), expectedCoreRevision:existingCharacter ? Number(existingCharacter.coreRevision || 0) : undefined })) {
        window.toast?.('Draft retained, but Firebase could not save it. Check the connection and retry Save.');
        return false;
      }
      candidate=submission;
    } catch(error) {
      const code = String(error?.code || '').replace(/^firestore\//,'');
      const messages = {
        'permission-denied':'Firebase denied the save. Check character ownership and deployed permissions.',
        'unauthenticated':'Authentication expired. Sign in to the original account and retry.',
        'invalid-argument':'Firebase rejected the character data.',
        'unavailable':'Firebase is temporarily unavailable. Retry when connected.',
        'deadline-exceeded':'Firebase did not respond in time. Retry Save.',
        'resource-exhausted':'Firebase storage or request limits were reached.'
      };
      window.toast?.(`Draft retained. ${messages[code] || error?.message || 'Save failed.'}`);
      console.warn('Character Forge cloud save failed.', error);
      return false;
    }
    if(firebase && firebase.getUser?.()?.uid !== authenticatedUid) {
      window.toast?.('Character saved to the original account. Sign in to that account to continue.');
      return id;
    }
    if(d!==state.drafts.characterCreator){
      window.toast?.('Character saved. Open My Characters to see it.');
      return id;
    }
    // Only acknowledged writes may acquire a dashboard or appear as playable.
    window.chars ||= {};
    window.chars[id]=candidate;
    window.AsteriaCharacterDashboards = window.AsteriaCharacterDashboards || {};
    window.AsteriaCharacterDashboards[id] = window.ensureCharacterDashboardLink?.(id) || dashboard;
    const accountKey = currentUserKey();
    window.accountUsers = window.accountUsers || {};
    window.accountUsers[accountKey] = window.accountUsers[accountKey] || { characters:[] };
    window.accountUsers[accountKey].characters = Array.from(new Set([...(window.accountUsers[accountKey].characters || []), id]));
    window.session = window.session || {};
    if(!window.session.account && !window.session.uid && !window.session.user) window.session.account = accountKey;
    window.session.character = id;
    window.selected = id;
    state.characters[id] = { id, createdAt:created, dashboard:characterSchema.dashboard, character:window.chars[id].character, build:d };
    let joinedCampaign = null;
    let linkStatus;
    try {
      if(creating){
        const pending=window.AsteriaWorkspace?.hasPendingCampaignJoin?.(id);
        joinedCampaign = await window.AsteriaWorkspace?.consumePendingCampaignJoin?.(id);
        linkStatus=joinedCampaign?.characterLinkStatus || (pending && !joinedCampaign?'failed':'');
      }
    } catch(error) {
      linkStatus='failed';
      console.warn('Character saved, but the pending campaign link failed.', error);
    }
    if(d!==state.drafts.characterCreator || firebase.getUser?.()?.uid!==authenticatedUid)return id;
    try {
      localStorage.removeItem?.(originalSlot);
      localStorage.removeItem?.(draftKey(id));
    } catch { window.toast?.('Character saved, but the device draft could not be cleared.'); }
    state.drafts.characterCreator = defaultState().drafts.characterCreator;
    try{saveState(creating?'phase3a-character-forged':'phase3a-character-updated');}catch{window.toast?.('Character saved to your account. Local storage unavailable.');}
    window.ensureProgressionData?.();
    window.ensureTalentData?.(id);
    window.renderPlayerHome?.();
    window.renderUnlockedTalentSummary?.(id);
    window.renderTalentTreeUI?.(id);
    if(document.getElementById('player')?.classList.contains('show')) window.loadPlayer?.(id);
    outcome.campaign=linkStatus==='failed'?'The campaign link failed. Open the campaign to retry.':
      linkStatus==='pending'?'Character link awaiting GM approval.':
      joinedCampaign?.name?'Linked to '+joinedCampaign.name+'.':'';
    const message=joinedCampaign?.name && linkStatus!=='pending'?' linked to '+joinedCampaign.name:
      outcome.campaign?'. '+outcome.campaign:'';
    window.toast?.(`${editingId ? 'Character updated' : 'Character saved'}: ${name}${message}`);
    openCharacterForgeHub();
    return id;
  }

  function normalizedCharacteristics(characteristics){
    const source = Object.assign({}, characteristics || {});
    if(source.might !== undefined && source.strength === undefined) source.strength = source.might;
    if(source.agility !== undefined && source.dexterity === undefined) source.dexterity = source.agility;
    if(source.might !== undefined && source.constitution === undefined) source.constitution = source.might;
    if(source.willpower !== undefined && source.endurance === undefined) source.endurance = source.willpower;
    if(source.intellect !== undefined && source.intelligence === undefined) source.intelligence = source.intellect;
    if(source.willpower !== undefined && source.wisdom === undefined) source.wisdom = source.willpower;
    if(source.presence !== undefined && source.charisma === undefined) source.charisma = source.presence;
    if(source.aether !== undefined && source.luck === undefined) source.luck = source.aether;
    return Object.fromEntries(FORGE_CHARACTERISTICS.map(key => [key, Number(source[key] ?? 10)]));
  }

  function uniqueCharacterId(name){
    const base = slug(name);
    let id = base;
    let index = 2;
    while(window.chars?.[id]) id = `${base}-${index++}`;
    return id;
  }

  function addCreatureToEncounter(slugValue){
    const entry = entryBySlug('creature', slugValue);
    if(!entry) return;
    state.encounters.active.creatures.push({
      slug:entry.slug,
      name:entry.title,
      threatTier:entry.filters?.threatTier || entry.metadata?.threatTier || '',
      levelRange:entry.filters?.levelRange || '',
      xp:valueFromThreat(entry.filters?.threatTier || entry.metadata?.threatTier),
      soulValue:Number(entry.metadata?.soulValue || entry.metadata?.soul_value || 0)
    });
    recalcEncounter();
    saveState('encounter-creature-added');
    render();
  }

  function removeCreatureFromEncounter(index){
    state.encounters.active.creatures.splice(index, 1);
    recalcEncounter();
    saveState('encounter-creature-removed');
    render();
  }

  function valueFromThreat(threat){
    const match = String(threat || '').match(/\d+/);
    const tier = match ? Number(match[0]) : 1;
    return tier * 100;
  }

  function recalcEncounter(){
    const encounter = state.encounters.active;
    encounter.xp = encounter.creatures.reduce((total, creature) => total + Number(creature.xp || valueFromThreat(creature.threatTier)), 0);
    encounter.soulValue = encounter.creatures.reduce((total, creature) => total + Number(creature.soulValue || 0), 0);
    encounter.lootPreview = generateLootPreview();
    saveState('encounter-recalculated');
    return encounter;
  }

  function generateLootPreview(){
    return databaseEntries('item').slice(0, 3).map(entry => entry.title);
  }

  function generateLoot(){
    const items = databaseEntries('item');
    const mode = byId('phase3LootMode')?.value || 'Random Loot';
    const pick = items[Math.floor(Math.random() * Math.max(1, items.length))];
    const roll = {
      id:`loot-${Date.now()}`,
      mode,
      name:pick?.title || 'Coins and salvage',
      itemSlug:pick?.slug || '',
      threatTier:byId('phase3LootThreat')?.value || state.encounters.active.threatTier || '',
      biome:byId('phase3LootBiome')?.value || state.encounters.active.biome || '',
      createdAt:now()
    };
    state.lootRolls.push(roll);
    saveState('loot-generated');
    render();
  }

  function saveRecipeDraft(){
    const recipe = {
      id:`recipe-${Date.now()}`,
      name:byId('phase3RecipeName')?.value || 'New Recipe',
      profession:byId('phase3RecipeProfession')?.value || '',
      craftingTime:byId('phase3RecipeTime')?.value || '',
      skillCheck:byId('phase3RecipeCheck')?.value || '',
      ingredients:byId('phase3RecipeIngredients')?.value || '',
      failureResults:byId('phase3RecipeFailure')?.value || '',
      createdAt:now()
    };
    state.crafting.recipes.push(recipe);
    saveState('recipe-saved');
    window.toast?.('Recipe draft saved.');
    render();
  }

  function assignProfession(){
    if(!isGMMode()) {
      window.toast?.('GM mode is required to assign professions.');
      return;
    }
    const character = selectedCharacter();
    if(!character) return;
    const profession = byId('phase3ProfessionAssign')?.value;
    if(!profession) return;
    const id = character.id;
    state.professions[id] = state.professions[id] || { slots:[], xp:0, level:0, knownRecipes:[] };
    state.professions[id].slots = Array.from(new Set([...(state.professions[id].slots || []), profession]));
    window.chars[id].professions = state.professions[id].slots;
    saveState('profession-assigned');
    render();
  }

  function addGuildContract(){
    state.guild.contracts.push({
      id:`contract-${Date.now()}`,
      name:'Open Contract',
      reward:'Pending',
      status:'Posted',
      createdAt:now()
    });
    saveState('guild-contract-added');
    render();
  }

  function updateClassView(focus = ''){
    forgeFocus = focus;
    persistForgeDraft();
    render();
  }

  function editClassSlot(d,slot){
    if(d.editCharacterId || (slot && !d.classSlug)) return;
    d.classSlot = slot;
    if(slot) d.classMode = 'multi';
    d.forgeSearch.class = '';
    d.classCategory = '';
    if(activeTab !== 'Class') navigateForge('Class');
    else updateClassView('[data-forge-class-category]');
  }

  function setForgeClassMode(mode){
    const d = draft();
    if(d.editCharacterId || !d.classSlug) return;
    if(mode === 'multi') return editClassSlot(d,1);
    d.classMode = 'single';
    d.extraClassSlugs = [];
    d.classSlot = 0;
    d.previewClass = d.classSlug;
    d.previewTier = 1;
    enforceMagicRules(d);
    if(activeTab === 'Patron' && !religiousClassSelections(d).length) return navigateForge('Class');
    updateClassView('.forge-selected-classes');
  }

  function chooseForgeClass(slugValue){
    const d = draft();
    if(activeTab !== 'Class' || d.editCharacterId) return;
    const entry = classEntryFromValue(slugValue);
    if(!entry) return;
    const picked = entry.slug;
    const selected = classSlugsFromDraft(d);
    const index = d.classMode === 'multi' && d.classSlot !== 0 && d.classSlug ? 1 : 0;
    if(!selected.includes(picked)){
      const previous = selected[index];
      const priorPatron = d.classPatrons[previous];
      if(index) d.extraClassSlugs = [picked];
      else d.classSlug = picked;
      d.lockedClassSlug = '';
      enforceMagicRules(d);
      const item = religiousClassSelections(d).find(row => row.slug === picked);
      if(priorPatron && item && validPatron(item,priorPatron,d)) d.classPatrons[picked] = priorPatron;
      // A new combination starts at the first unconfirmed religious class.
      d.activePatronClassSlug = '';
    }
    d.previewClass = picked;
    d.previewTier = 1;
    updateClassView();
  }

  function patronAction(data,d){
    if(data.phase3PatronClass){
      if(!religiousClassSelections(d).some(row => row.slug === data.phase3PatronClass)) return;
      d.activePatronClassSlug = data.phase3PatronClass;
      d.forgeSearch.patron = '';
      return navigateForge('Patron');
    }
    if(activeTab !== 'Patron' || d.editCharacterId) return;
    const item = activePatronClass(d);
    if(!item) return;
    const choice = patronChoice(d,item);
    const groups = patronGroups();
    const group = groups.find(record => record.name === choice.category);
    if(data.forgePantheonBack !== undefined){
      d.patronChoices[item.slug] = {category:'',candidate:''};
      d.forgeSearch.patron = '';
      return updateClassView('.forge-stage-title');
    }
    if(data.forgePantheon){
      const match = groups.find(record => record.name === data.forgePantheon);
      if(!match?.deities.some(entry => !patronRestriction(item,entry,d,match))) return;
      const confirmed = d.classPatrons[item.slug];
      d.patronChoices[item.slug] = {category:match.name,candidate:match === group ? choice.candidate :
        match.deities.some(entry => entry.slug === confirmed) ? confirmed : ''};
      d.forgeSearch.patron = '';
      return updateClassView('#forgeDeityHeading');
    }
    if(data.phase3ClassPatronCard){
      const entry = group?.deities.find(record => record.slug === data.phase3ClassPatronCard);
      if(!entry) return;
      d.patronChoices[item.slug] = {...choice,candidate:entry.slug};
      return updateClassView('.forge-divinity');
    }
    if(data.forgeConfirm !== item.slug || !validPatron(item,choice.candidate,d,groups) ||
       !group?.deities.some(entry => entry.slug === choice.candidate)) return;
    d.classPatrons[item.slug] = choice.candidate;
    delete d.patronChoices[item.slug];
    d.forgeSearch.patron = '';
    const next = religiousClassSelections(d).find(row => !validPatron(row,d.classPatrons[row.slug],d,groups) ||
      (d.patronChoices[row.slug]?.candidate && d.patronChoices[row.slug].candidate !== d.classPatrons[row.slug]));
    if(next) d.activePatronClassSlug = next.slug;
    updateClassView(next ? '.forge-stage-title' : '[data-phase3-forge-next]');
  }

  function classAction(data){
    const d = draft();
    if(data.forgeCodex){
      if(activeTab==='Languages' && data.forgeCodex.startsWith('language:')){
        const row=languageView(d).index.get(data.forgeCodex.slice('language:'.length));
        if(row){
          forgeDetailEntry=window.AsteriaForgeOrigin.languages.detail(row);
          render();
        }
        return;
      }
      const domain = activeTab === 'Equipment' ? ['item'] : activeTab === 'Class' ? ['class','talent'] : ['religion'];
      const entry = domain.flatMap(name => name === 'class' ? forgeDatabaseEntries(name) : databaseEntries(name))
        .find(record => record.id === data.forgeCodex && isPublicPlayerEntry(record));
      if(entry){
        forgeDetailEntry = entry;
        render();
      }
    }else if(data.forgeChange !== undefined){
      editClassSlot(d,Number(data.forgeChange) === 1 ? 1 : 0);
    }else if(data.forgeInspectClass && classSlugsFromDraft(d).includes(data.forgeInspectClass)){
      d.previewClass = data.forgeInspectClass;
      d.previewTier = 1;
      if(activeTab === 'Class') updateClassView('.forge-inspection');
      else navigateForge('Class');
    }else if(data.forgeTier && /^[1-5]$/.test(data.forgeTier)){
      d.previewTier = Number(data.forgeTier);
      updateClassView(`[data-forge-tier="${d.previewTier}"]`);
    }else if(data.forgeJump){
      updateClassView(data.forgeJump === 'classes' ? '.forge-selected-classes' : '.forge-inspection');
    }else patronAction(data,d);
  }


  function setCharacterCardColour(id, colour){
    if(!accountCharacterIds().includes(id)) { window.toast?.('Only the character owner can use Character Forge controls.'); return false; }
    const character = window.chars?.[id];
    if(!character) return false;
    character.cardColour = safeCardColour(colour);
    if(character.character) character.character.cardColour = character.cardColour;
    window.saveAccountState?.();
    window.saveAsteriaState?.();
    saveState('character-card-colour');
    render();
    return true;
  }

  function editForgedCharacter(id){
    if(!accountCharacterIds().includes(id)) { window.toast?.('Only the character owner can use Character Forge controls.'); return false; }
    const character = window.chars?.[id];
    if(!character){
      window.toast?.('Character not found.');
      return false;
    }
    const schema = character.character || {};
    const [primaryClassSlug = '',...secondaryClassSlugs] = establishedClasses(character);
    const skillSource = character.skills ?? character.selectedSkills ?? schema.skills ?? {};
    const skillKeys = Array.isArray(skillSource)
      ? skillSource.map(row => typeof row === 'string' ? row : row?.name || row?.title).filter(Boolean)
      : Object.keys(skillSource);
    const equipmentItems = array(schema.equipment?.items || character.inventory).map(item => item?.id || item?.slug || slug(item?.name || item?.title || item)).filter(Boolean);
    const savedClassPatrons = establishedPatrons(character);
    const resumed = restoreLocalDraft(id);
    const {race:raceSlug,base} = savedForgeStats(character);
    const awaitingRaceRules = window.AsteriaContent?.domainsReady?.(['race']) === false;
    state.drafts.characterCreator = resumed || Object.assign(defaultState().drafts.characterCreator, {
      activeTab:'Race',
      editCharacterId:id,
      sourceRevision:Number(character.coreRevision || 0),
      lockedClassSlug:primaryClassSlug,
      raceSlug,
      classSlug:primaryClassSlug,
      classMode:secondaryClassSlugs.length ? 'multi' : (schema.classMode || character.classMode || 'single'),
      extraClassSlugs:secondaryClassSlugs,
      originSlug:schema.origin?.slug || character.origin || '',
      backgroundSlug:schema.origin?.slug || character.origin || '',
      equipmentPackSlug:schema.equipment?.pack?.slug || '',
      cardColour:safeCardColour(character.cardColour || schema.cardColour),
      characteristics:{...base},
      awaitingRaceRules,
      magicTypes:array(character.magicTypes || schema.magic?.types),
      patronMagicType:character.patronMagicType || schema.magic?.patronLinkedType || '',
      classPatrons:savedClassPatrons,
      mancerAdvantageMagicType:character.mancerAffinity?.advantage || schema.magic?.mancerAffinity?.advantage || '',
      skills:skillKeys,
      affinityRolls:Object.assign({ magic:{}, skills:{} }, character.affinityRolls || schema.affinityRolls || { magic:character.magicAffinities || schema.magicAffinities || schema.magic?.affinities || {}, skills:character.skillAffinities || schema.skillAffinities || {} }),
      equipment:equipmentItems,
      appearanceRace:raceSlug,
      appearance:JSON.parse(JSON.stringify({...schema.appearance,...character.appearance})),
      socialClass:character.startingWealth?.socialClass || '',
      origin:Object.assign(defaultState().drafts.characterCreator.origin, window.AsteriaForgeOrigin.storyFrom(character)),
      family_tree:JSON.parse(JSON.stringify({...defaultState().drafts.characterCreator.family_tree,...schema.family_tree,...character.family_tree})),
      details:{name:character.name || schema.name || '',age:character.age ?? schema.age ?? '',
        nickname:character.nickname ?? schema.nickname ?? character.title ?? schema.title ?? '',
        gender:character.gender ?? schema.gender ?? '',pronouns:character.pronouns ?? schema.pronouns ?? ''}
    });
    // Never restore editable class aliases or draft deity choices over a saved sheet.
    Object.assign(state.drafts.characterCreator,{
      classSlug:primaryClassSlug,lockedClassSlug:primaryClassSlug,extraClassSlugs:secondaryClassSlugs,
      classMode:secondaryClassSlugs.length ? 'multi' : 'single',classPatrons:savedClassPatrons,patronChoices:{}
    });
    if(!state.drafts.characterCreator.pendingCreation){
      Object.assign(state.drafts.characterCreator,{
        raceSlug,forgeRaceFamily:null,
        magicTypes:array(character.magicTypes || schema.magic?.types),
        patronMagicType:character.patronMagicType || schema.magic?.patronLinkedType || '',
        patronMagicTypes:{...schema.magic?.patronLinkedTypes,...character.patronMagicTypes},
        mancerAdvantageMagicType:character.mancerAffinity?.advantage || schema.magic?.mancerAffinity?.advantage || '',
        affinityRolls:JSON.parse(JSON.stringify({magic:{...schema.magic?.affinities,...schema.magicAffinities,
          ...schema.affinityRolls?.magic,...character.magicAffinities,...character.affinityRolls?.magic},
          skills:{...schema.skillAffinities,...schema.affinityRolls?.skills,...character.skillAffinities,...character.affinityRolls?.skills,...character.skillAffinityResults}})),
        socialClass:character.startingWealth?.socialClass || '',
        originSlug:schema.origin?.slug || character.origin || '',
        backgroundSlug:schema.origin?.slug || character.origin || ''
      });
    }
    const editedRace = entryBySlug('race', state.drafts.characterCreator.raceSlug);
    if(!resumed || !state.drafts.characterCreator.pendingCreation){
      state.drafts.characterCreator.forgeRaceFamily = !awaitingRaceRules && editedRace ? forgeRaceFamily(editedRace) : null;
    }
    activeSystem = 'characterCreator';
    forgeMode = 'create';
    activeTab = state.drafts.characterCreator.activeTab;
    render();
    window.scrollTo?.({ top:0, left:0, behavior:'auto' });
    restoreAccountDraft(state.drafts.characterCreator,resumed);
    window.toast?.(`Editing ${character.name || 'character'}. Classes and patrons are locked.`);
    return true;
  }

  function deleteForgedCharacter(id){
    if(!accountCharacterIds().includes(id)) { window.toast?.('Only the character owner can use Character Forge controls.'); return false; }
    const character = window.chars?.[id];
    if(!character) {
      window.toast?.('Character not found.');
      return false;
    }
    const name = character.name || 'this character';
    if(!window.confirm?.(`Delete ${name}? This removes the local character card and dashboard link.`)) return false;
    window.accountUsers = window.accountUsers || {};
    Object.values(window.accountUsers).forEach(record => {
      if(record?.characters) record.characters = record.characters.filter(characterId => characterId !== id);
    });
    (window.campaigns || []).forEach(campaign => {
      campaign.party = array(campaign.party).filter(characterId => characterId !== id);
      if(campaign.characters) delete campaign.characters[id];
      if(campaign.playerCharacterLinks) delete campaign.playerCharacterLinks[id];
      Object.values(campaign.players || {}).forEach(player => {
        if(player?.characterIds) player.characterIds = player.characterIds.filter(characterId => characterId !== id);
      });
    });
    if(window.AsteriaCharacterDashboards) delete window.AsteriaCharacterDashboards[id];
    delete window.chars[id];
    delete state.characters[id];
    if(window.session?.character === id) window.session.character = accountCharacterIds().find(characterId => window.chars?.[characterId]) || null;
    if(window.selected === id) window.selected = window.session?.character || Object.keys(window.chars || {})[0] || null;
    window.saveAccountState?.();
    window.saveAsteriaState?.();
    saveState('character-forge-delete');
    window.toast?.(`${name} deleted.`);
    openCharacterForgeHub();
    return true;
  }

  function openCharacterDashboardFromForge(id){
    if(!accountCharacterIds().includes(id)) { window.toast?.('Only the character owner can use Character Forge controls.'); return false; }
    if(!window.chars?.[id]) {
      window.toast?.('Character not found.');
      return false;
    }
    window.ensureCharacterDashboardLink?.(id);
    window.session = window.session || {};
    window.session.character = id;
    window.selected = id;
    if(window.AsteriaReactMigration?.available && window.AsteriaReactMigration.openCurrentCharacter) return window.AsteriaReactMigration.openCurrentCharacter(id);
    const character=window.chars[id];
    const campaignId=character.sharedCampaignId || array(character.linkedCampaignIds)[0] ||
      array(window.campaigns).find(campaign => array(campaign?.party).includes(id))?.id || '';
    if(campaignId && window.AsteriaReactMigration?.available){
      window.AsteriaReactMigration.openCharacter(campaignId,id);
      return true;
    }
    if(typeof window.forceOpenPlayerDashboard === 'function') return window.forceOpenPlayerDashboard(id);
    document.querySelectorAll('.view').forEach(view => view.classList.remove('show'));
    byId('workspace')?.classList.remove('show');
    byId('player')?.classList.add('show');
    window.loadPlayer?.(id);
    window.saveAsteriaState?.();
    return true;
  }

  function allMagicTypeNames(){
    return magicGroups().flatMap(group => group.elements).map(element => magicInfoByName(element.name || element.type).name || element.name || element.type).filter(Boolean);
  }

  function activeMagicCampaign(){
    return array(window.campaigns)[Number(window.activeCampaign || 0)] || array(window.campaigns)[0] || null;
  }

  function campaignMagicCharacterIds(campaign = activeMagicCampaign()){
    if(!campaign) return [];
    const playerIds = Object.values(campaign.players || {}).flatMap(player => array(player?.characterIds));
    return Array.from(new Set([
      ...array(campaign.party),
      ...Object.keys(campaign.characters || {}),
      ...Object.keys(campaign.playerCharacterLinks || {}),
      ...playerIds
    ])).filter(Boolean);
  }

  function magicCharacter(id){
    const campaign = activeMagicCampaign();
    return window.chars?.[id] || campaign?.characters?.[id] || null;
  }

  function persistMagicCharacter(id, character, reason){
    if(!character) return;
    window.chars = window.chars || {};
    window.chars[id] = character;
    window.saveAccountState?.();
    window.saveAsteriaState?.();
    const user = window.AsteriaFirebase?.getUser?.();
    if(character.ownerUid === user?.uid) window.AsteriaFirebase?.saveCharacter?.(id, character);
    array(window.campaigns).filter(campaign => campaign?.characters?.[id] || campaignMagicCharacterIds(campaign).includes(id)).forEach(campaign => {
      if(campaign?.id) window.AsteriaFirebase?.saveCampaignCharacter?.(campaign.id, id, character);
    });
    window.AsteriaDataSync?.scheduleSave?.(reason);
    saveState(reason);
  }

  function characterRacialMagicTypes(character){
    const types = array(character?.racialMagicTypes || character?.character?.magic?.racialTypes).map(canonicalMagicType).filter(Boolean);
    const raceName = String(character?.race || character?.raceName || character?.character?.race?.name || '');
    if(/undien/i.test(raceName)) types.push('Water Magic');
    const pixie = raceName.match(/^(Air|Earth|Water|Fire|Life|Death|Light|Dark)\s+Pixie/i);
    if(pixie) types.push(`${pixie[1]} Magic`);
    return Array.from(new Set(types.map(canonicalMagicType).filter(Boolean)));
  }

  function characterGMBonusMagicSlots(character){
    const grants = array(character?.gmGrantedMagicTypes || character?.character?.magic?.gmGrantedTypes);
    return Math.max(Number(character?.gmBonusMagicSlots || character?.character?.magic?.gmBonusSlots || 0), grants.length);
  }

  function setCharacterGMBonusMagicSlots(id, amount){
    const character = magicCharacter(id);
    if(!character) return false;
    const grants = array(character.gmGrantedMagicTypes || character.character?.magic?.gmGrantedTypes);
    const slots = Math.max(grants.length, Math.min(20, Number(amount || 0)));
    character.gmBonusMagicSlots = slots;
    character.character = character.character || {};
    character.character.magic = Object.assign({}, character.character.magic || {}, { gmBonusSlots:slots });
    persistMagicCharacter(id, character, 'gm-magic-slot-update');
    installGMMagicGrantPanel(id);
    installGMPartyMagicPanel();
    window.toast?.(`${character.name} now has ${slots} GM bonus magic slot${slots === 1 ? '' : 's'}.`);
    return true;
  }

  function grantCharacterMagicType(id, type){
    const character = magicCharacter(id);
    const magicType = magicInfoByName(type).name || type;
    if(!character || !magicType) return false;
    const base = array(character.magicTypes || character.character?.magic?.types);
    const racial = characterRacialMagicTypes(character);
    const grants = array(character.gmGrantedMagicTypes || character.character?.magic?.gmGrantedTypes);
    const slots = characterGMBonusMagicSlots(character);
    if(base.concat(racial).some(name => slug(name) === slug(magicType))){
      window.toast?.(`${magicType} is already available to ${character.name}.`);
      return false;
    }
    if(grants.length >= slots){
      window.toast?.(`Grant an additional magic slot to ${character.name} first.`);
      return false;
    }
    if(!grants.some(name => slug(name) === slug(magicType))) grants.push(magicType);
    character.gmGrantedMagicTypes = grants;
    character.character = character.character || {};
    character.character.magic = Object.assign({}, character.character.magic || {}, { gmGrantedTypes:grants.slice() });
    persistMagicCharacter(id, character, 'gm-magic-grant');
    window.toast?.(`${magicType} granted to ${character.name}.`);
    installGMPartyMagicPanel();
    if(document.getElementById('gmPlayer')?.classList.contains('show')) window.renderGMPlayer?.();
    if(document.getElementById('player')?.classList.contains('show')) window.loadPlayer?.(id);
    return true;
  }

  function revokeCharacterMagicType(id, type){
    const character = magicCharacter(id);
    if(!character || !type) return false;
    const grants = array(character.gmGrantedMagicTypes || character.character?.magic?.gmGrantedTypes).filter(name => slug(name) !== slug(type));
    character.gmGrantedMagicTypes = grants;
    if(character.character?.magic) character.character.magic.gmGrantedTypes = grants.slice();
    persistMagicCharacter(id, character, 'gm-magic-revoke');
    window.toast?.(`${type} removed from GM-granted magic.`);
    installGMPartyMagicPanel();
    if(document.getElementById('gmPlayer')?.classList.contains('show')) window.renderGMPlayer?.();
    if(document.getElementById('player')?.classList.contains('show')) window.loadPlayer?.(id);
    return true;
  }

  function installGMMagicGrantPanel(id = selectedCharacterId()){
    if(window.AsteriaReactMigration?.isDashboardActive?.()) return;
    const character = magicCharacter(id);
    const host = document.querySelector('#gmPlayer .gm-player-grid') || document.querySelector('#gmPlayer');
    if(!host || !character) return;
    byId('phase3GMMagicGrantPanel')?.remove();
    const base = array(character.magicTypes || character.character?.magic?.types);
    const racial = characterRacialMagicTypes(character);
    const grants = array(character.gmGrantedMagicTypes || character.character?.magic?.gmGrantedTypes);
    const bonusSlots = characterGMBonusMagicSlots(character);
    const available = allMagicTypeNames().filter(name => !base.concat(racial, grants).some(existing => slug(existing) === slug(name)));
    const panel = document.createElement('section');
    panel.id = 'phase3GMMagicGrantPanel';
    panel.className = 'card phase3-gm-magic-grant-panel';
    panel.innerHTML = `
      <div class="section-head mini"><div><p class="eyebrow">GM Magic Access</p><h3>Grant Additional Elements</h3></div><span class="pill">GM override</span></div>
      <p class="muted smallnote">Race magic and class-selected elements stay separate. Each GM-granted element uses one bonus slot.</p>
      <div class="phase3-gm-magic-slot-row"><b>Bonus slots: ${grants.length}/${bonusSlots} used</b><button type="button" data-phase3-gm-slot-delta="-1" ${bonusSlots <= grants.length ? 'disabled' : ''}>- Slot</button><button type="button" data-phase3-gm-slot-delta="1">+ Slot</button></div>
      <div class="phase3-gm-magic-row"><label>Element<select id="phase3GMMagicGrantSelect">${available.map(name => `<option>${esc(name)}</option>`).join('')}</select></label><button type="button" class="primary" data-phase3-gm-grant-magic="${esc(id)}" ${available.length && grants.length < bonusSlots ? '' : 'disabled'}>Grant Element</button></div>
      <div class="phase3-gm-magic-list"><b>Class Magic</b><span>${esc(base.join(', ') || 'None')}</span></div>
      <div class="phase3-gm-magic-list"><b>Race Magic</b><span>${esc(racial.join(', ') || 'None')}</span></div>
      <div class="phase3-gm-magic-list"><b>GM Granted</b>${grants.length ? grants.map(name => `<button type="button" data-phase3-gm-revoke-magic="${esc(name)}" data-phase3-gm-revoke-id="${esc(id)}">${esc(name)} x</button>`).join('') : '<span>None</span>'}</div>
    `;
    host.appendChild(panel);
    panel.querySelector('[data-phase3-gm-grant-magic]')?.addEventListener('click', () => grantCharacterMagicType(id, byId('phase3GMMagicGrantSelect')?.value));
    qsa('[data-phase3-gm-slot-delta]', panel).forEach(button => button.addEventListener('click', () => {
      setCharacterGMBonusMagicSlots(id, bonusSlots + Number(button.dataset.phase3GmSlotDelta || 0));
    }));
    qsa('[data-phase3-gm-revoke-magic]', panel).forEach(button => button.addEventListener('click', () => revokeCharacterMagicType(button.dataset.phase3GmRevokeId, button.dataset.phase3GmRevokeMagic)));
  }

  function installGMPartyMagicPanel(){
    if(window.AsteriaReactMigration?.isDashboardActive?.()) return;
    const host = document.querySelector('#gm .gm-panels');
    if(!host) return;
    byId('phase3GMPartyMagicPanel')?.remove();
    const campaign = activeMagicCampaign();
    const ids = campaignMagicCharacterIds(campaign).filter(id => magicCharacter(id));
    const panel = document.createElement('section');
    panel.id = 'phase3GMPartyMagicPanel';
    panel.className = 'card phase3-gm-party-magic-panel';
    panel.dataset.gmSystem = 'gm-main';
    panel.innerHTML = `
      <div class="section-head mini"><div><p class="eyebrow">GM Magic Access</p><h3>Additional Element Slots</h3></div><span class="pill">Campaign linked</span></div>
      <p class="muted smallnote">Bonus elements are separate from class slots and race-granted affinities.</p>
      <div class="phase3-gm-party-magic-list">${ids.map(id => {
        const character = magicCharacter(id);
        const classTypes = array(character?.magicTypes || character?.character?.magic?.types).map(canonicalMagicType).filter(Boolean);
        const raceTypes = characterRacialMagicTypes(character);
        const granted = array(character?.gmGrantedMagicTypes || character?.character?.magic?.gmGrantedTypes).map(canonicalMagicType).filter(Boolean);
        const slots = characterGMBonusMagicSlots(character);
        const available = allMagicTypeNames().filter(name => !classTypes.concat(raceTypes, granted).some(existing => slug(existing) === slug(name)));
        return `<article class="phase3-gm-party-magic-row">
          <div><h4>${esc(character?.name || id)}</h4><small>Class: ${esc(classTypes.join(', ') || 'None')} | Race: ${esc(raceTypes.join(', ') || 'None')}</small></div>
          <div class="phase3-gm-magic-slot-row"><b>${granted.length}/${slots} bonus slots</b><button type="button" data-party-magic-slot="${esc(id)}" data-party-magic-delta="-1" ${slots <= granted.length ? 'disabled' : ''}>-</button><button type="button" data-party-magic-slot="${esc(id)}" data-party-magic-delta="1">+</button></div>
          <div class="phase3-gm-magic-row"><select data-party-magic-select="${esc(id)}">${available.map(name => `<option>${esc(name)}</option>`).join('')}</select><button type="button" class="primary" data-party-magic-grant="${esc(id)}" ${available.length && granted.length < slots ? '' : 'disabled'}>Grant</button></div>
          <div class="phase3-gm-magic-list"><b>GM Granted</b>${granted.length ? granted.map(name => `<button type="button" data-party-magic-revoke="${esc(id)}" data-party-magic-type="${esc(name)}">${esc(name)} x</button>`).join('') : '<span>None</span>'}</div>
        </article>`;
      }).join('') || '<p>No linked campaign characters are available.</p>'}</div>`;
    host.appendChild(panel);
    qsa('[data-party-magic-slot]', panel).forEach(button => button.addEventListener('click', () => {
      const character = magicCharacter(button.dataset.partyMagicSlot);
      setCharacterGMBonusMagicSlots(button.dataset.partyMagicSlot, characterGMBonusMagicSlots(character) + Number(button.dataset.partyMagicDelta || 0));
    }));
    qsa('[data-party-magic-grant]', panel).forEach(button => button.addEventListener('click', () => {
      grantCharacterMagicType(button.dataset.partyMagicGrant, panel.querySelector(`[data-party-magic-select="${button.dataset.partyMagicGrant}"]`)?.value);
    }));
    qsa('[data-party-magic-revoke]', panel).forEach(button => button.addEventListener('click', () => revokeCharacterMagicType(button.dataset.partyMagicRevoke, button.dataset.partyMagicType)));
    window.applyGMSystemPanel?.();
  }

  function openCharacterForgeHub(){
    activeSystem = 'characterCreator';
    forgeMode = 'hub';
    activeTab = state.drafts?.characterCreator?.activeTab || 'Race';
    render();
    window.scrollTo?.({ top:0, left:0, behavior:'auto' });
    return true;
  }

  function startNewCharacterForge(){
    const resumed=restoreLocalDraft();
    state.drafts.characterCreator = resumed || defaultState().drafts.characterCreator;
    activeSystem = 'characterCreator';
    forgeMode = 'create';
    activeTab = state.drafts.characterCreator.activeTab || 'Race';
    render();
    restoreAccountDraft(state.drafts.characterCreator,resumed);
    window.scrollTo?.({top:0,left:0,behavior:'auto'});
    return true;
  }

  function openSystem(id = 'characterCreator', mode = ''){
    if(id === 'characterCreator' && mode === 'create') return startNewCharacterForge();
    activeSystem = SYSTEMS.some(system => system.id === id) ? id : 'characterCreator';
    forgeMode = activeSystem === 'characterCreator' ? (mode === 'create' ? 'create' : 'hub') : 'system';
    activeTab = systemConfig(activeSystem).tabs[0];
    render();
    window.scrollTo?.({ top:0, left:0, behavior:'auto' });
    return true;
  }

  function gameplayEntries(){
    return SYSTEMS.map(system => ({
      id:`gameplay:${system.id}`,
      title:system.label,
      name:system.label,
      slug:system.id,
      section:'Gameplay Systems',
      workspaceSection:'Gameplay Systems',
      type:'Gameplay',
      domain:'gameplay',
      categoryPath:[system.tag],
      summary:`Phase 3A ${system.label} foundation.`,
      metadata:{ gameplaySystem:true, systemId:system.id, version:VERSION },
      searchTerms:[system.label, system.tag, 'phase 3a gameplay rpg campaign character gm forge'].join(' ').toLowerCase()
    }));
  }

  function installNav(){
    // Keep gameplay systems available through workspace/GM panels without adding a second sidebar menu.
  }

  function installGMPanel(){
    const host = document.querySelector('#gm .gm-panels') || document.querySelector('#gm .gm-main') || document.querySelector('#gm');
    if(!host || byId('phase3GMToolsPanel')) return;
    const panel = document.createElement('section');
    panel.id = 'phase3GMToolsPanel';
    panel.className = 'card phase3-gm-hook-panel';
    panel.dataset.gmSystem = 'phase-3a';
    panel.innerHTML = `
      <div class="section-head mini"><div><p class="eyebrow">Phase 3A</p><h3>Gameplay Toolkit</h3></div><span class="pill">Database-linked</span></div>
      <div class="phase3-hook-actions">
        <button type="button" data-phase3-side="encounterBuilder">Encounter Builder</button>
        <button type="button" data-phase3-side="lootGenerator">Loot Generator</button>
        <button type="button" data-phase3-side="partySystem">Party System</button>
        <button type="button" data-phase3-side="gmDashboard">GM Tools</button>
      </div>
    `;
    host.appendChild(panel);
    qsa('[data-phase3-side]', panel).forEach(button => button.addEventListener('click', () => openSystem(button.dataset.phase3Side)));
    window.applyGMSystemPanel?.();
  }

  function publish(){
    originalOpenDashboard = originalOpenDashboard || window.AsteriaWorkspace?.openDashboard;
    originalWorkspaceEntries = originalWorkspaceEntries || window.AsteriaWorkspace?.entries;
    const api = {
      version:VERSION,
      forgeTabs:() => forgeTabsForDraft(draft()).slice(),
      systems:() => SYSTEMS.map(system => Object.assign({}, system)),
      state:() => JSON.parse(JSON.stringify(state)),
      save:saveState,
      entries:gameplayEntries,
      openSystem,
      openCharacterForge:openCharacterForgeHub,
      openCharacterCreator:startNewCharacterForge,
      openCharacterSheet:() => openSystem('characterSheet'),
      openEncounterBuilder:() => openSystem('encounterBuilder'),
      openLootGenerator:() => openSystem('lootGenerator'),
      databaseEntries,
      appearanceOptionsForRace,
      recalcEncounter,
      generateLoot,
      saveCharacterFromDraft,
      openCharacterForgeHub,
      startNewCharacterForge,
      openCharacterDashboard:openCharacterDashboardFromForge,
      grantCharacterMagicType,
      revokeCharacterMagicType,
      setCharacterGMBonusMagicSlots,
      racialMagicTypesForEntry,
      classMagicRulesForDraft
    };
    function routedDashboard(mode, ...args){
      if(mode === 'createCharacter') return startNewCharacterForge();
      if(mode === 'characters') return openCharacterForgeHub();
      if(mode === 'characterSheet') return openSystem('characterSheet');
      return originalOpenDashboard?.(mode, ...args);
    }
    function entriesWithGameplay(){
      const base = typeof originalWorkspaceEntries === 'function' ? originalWorkspaceEntries() : [];
      return base.concat(gameplayEntries());
    }
    window.AsteriaGameplay = api;
    window.AsteriaWorkspace = Object.assign({}, window.AsteriaWorkspace || {}, {
      gameplay:api,
      openGameplaySystem:openSystem,
      openCharacterForge:api.openCharacterForgeHub,
      openCharacterCreator:api.openCharacterCreator,
      openEncounterBuilder:api.openEncounterBuilder,
      openLootGenerator:api.openLootGenerator,
      openDashboard:routedDashboard,
      entries:entriesWithGameplay
    });
    window.toggleCharacterCreator = function(){ return openCharacterForgeHub(); };
    window.AsteriaGameplayGrantMagic = grantCharacterMagicType;
    window.AsteriaGameplayRevokeMagic = revokeCharacterMagicType;
    window.AsteriaGameplaySetMagicSlots = setCharacterGMBonusMagicSlots;
  }

  function boot(){
    publish();
    installNav();
    window.AsteriaViewHooks?.afterGMRender?.('phase3-gm-toolkit', installGMPanel);
    window.AsteriaViewHooks?.afterGMRender?.('phase3-gm-party-magic', installGMPartyMagicPanel);
    window.AsteriaViewHooks?.afterGMPlayerRender?.('phase3-gm-magic-grants', id => installGMMagicGrantPanel(id));
    window.addEventListener('asteria:campaigns-refreshed', () => {
      if(byId('gm')?.classList.contains('show')) installGMPartyMagicPanel();
    });
    if(byId('gm')?.classList.contains('show')){
      installGMPanel();
      installGMPartyMagicPanel();
    }
    if(byId('gmPlayer')?.classList.contains('show')) installGMMagicGrantPanel();
  }

  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', boot) : boot();
})();
