import {
  defaultCombatWorkspaceLayout,normalizeCombatWorkspace
} from '../dashboards/combat/combatWorkspaceLayoutModel.mjs';
import {
  DASHBOARD_GRID_RULES, DASHBOARD_GRID_COLUMNS, DASHBOARD_GRID_START_ROWS,
  dashboardGridRule, dashboardPointerProposal, defaultGridDimensions, clampGridDimensions, legacyGridDimensions,
  normalizeGridPlacements, packGridPlacements, gridPositionIsFree, gridRowCount, validGridPlacement
} from './dashboardGridModel.mjs';
export {
  DASHBOARD_GRID_RULES, DASHBOARD_GRID_COLUMNS, DASHBOARD_GRID_START_ROWS,
  dashboardGridRule, dashboardPointerProposal, defaultGridDimensions, clampGridDimensions, gridRowCount
};
/**
 * Canonical, presentation-only dashboard layout configuration.
 * IDs refer to existing components or safe shortcuts; never arbitrary React code.
 * There is deliberately no resource/header/GM sidebar entry in either registry.
 */
export const DASHBOARD_PANEL_REGISTRY = {
  player: [
    {id:'armour',label:'Equipment & Armour',category:'Character',size:'3x3'},
    // Legacy grid identifier: kept for saved layout compatibility only.
    {id:'weapons',label:'Equipped Weapons',category:'Equipment',size:'3x3'},
    {id:'quick',label:'Quick Items',category:'Equipment',size:'3x3'},
    {id:'talents',label:'Class Talents',category:'Abilities',size:'3x3'},
    {id:'spells',label:'Active Spells',category:'Abilities',size:'3x3'},
    {id:'skills',label:'Skills',category:'Character',size:'3x3'},
    {id:'conditions',label:'Conditions',category:'Combat',size:'3x3'},
    {id:'effects',label:'Active Effects',category:'Combat',size:'3x3'},
    {id:'specialDamage',label:'Special Damage',category:'Combat',size:'3x3'},
    {id:'rest',label:'Rest & Recovery',category:'Character',size:'3x3'},
    {id:'currency',label:'Currency',category:'Equipment',size:'3x3'},
    {id:'quests',label:'Current Quests',category:'Adventures',size:'3x3'},
    {id:'journal',label:'Recent Journal',category:'Adventures',size:'3x3'},
    {id:'party',label:'Party',category:'Social',size:'3x3'},
    {id:'shortcutInventory',label:'Inventory Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutQuest',label:'Quest Log Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutCharacter',label:'Character Sheet Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutSpells',label:'Spellbook Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutGallery',label:'Gallery Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutSettings',label:'Dashboard Settings Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'combatOverview',label:'Combat Overview',category:'Focus Panels',size:'3x3',optional:true},
    {id:'explorationOverview',label:'Exploration Overview',category:'Focus Panels',size:'3x3',optional:true},
    {id:'questTracker',label:'Quest Tracker',category:'Focus Panels',size:'3x3',optional:true},
    {id:'inventoryOverview',label:'Inventory Overview',category:'Focus Panels',size:'3x3',optional:true},
    {id:'worldContext',label:'Calendar & Weather',category:'Adventures',size:'3x3',optional:true},
    {id:'battleMap',label:'Battle Map',category:'Combat',size:'3x3',optional:true}
  ],
  gm: [
    {id:'restRequests',label:'Rest Requests',category:'Session',size:'3x3'},
    {id:'encounter',label:'Campaign Encounter',category:'Combat',size:'3x3'},
    {id:'xp',label:'XP Distribution',category:'Rewards',size:'3x3'},
    {id:'specialDamage',label:'Special Damage',category:'Combat',size:'3x3'},
    {id:'loot',label:'Loot Rewards',category:'Rewards',size:'3x3',optional:true},
    {id:'magicRewards',label:'Magic Element Rewards',category:'Rewards',size:'3x3',optional:true},
    {id:'acInspector',label:'Armour Class Inspector',category:'Characters',size:'3x3',optional:true},
    {id:'playerManagement',label:'Player Titles & Storage',category:'Characters',size:'3x3',optional:true},
    {id:'partySummary',label:'Party Summary',category:'Characters',size:'3x3',optional:true},
    {id:'shortcutInventory',label:'PC Inventory Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutQuests',label:'Quests Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutNotes',label:'GM Notes Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutEconomy',label:'Economy Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutCrafting',label:'Crafting Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutTools',label:'GM Tools Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'shortcutWorld',label:'World Systems Shortcut',category:'Shortcuts',size:'3x3',optional:true},
    {id:'combatOverview',label:'Combat Overview',category:'Focus Panels',size:'3x3',optional:true},
    {id:'explorationOverview',label:'Exploration Overview',category:'Focus Panels',size:'3x3',optional:true},
    {id:'questTracker',label:'Quest Tracker',category:'Focus Panels',size:'3x3',optional:true},
    {id:'inventoryOverview',label:'Inventory Overview',category:'Focus Panels',size:'3x3',optional:true}
  ]
};

/** GM and Player Main dashboards use the shared freeform canvas. Each dashboard
 * retains its own allowlisted panel registry and per-scope saved layout.
 * Superseded main-dashboard grid renderers/editors are no longer mounted. */
export const GM_CANVAS_DEFAULT_IDS=Object.freeze([
  'gmResources','combatOverview','requestsOverview','preparedOverview',
  'quickNotes','questTracker','calendarWeather','sessionOverview'
]);
const GM_CANVAS_NEW_OPTIONALS=Object.freeze([
  'diceQuick','npcQuick','soundboardQuick','worldQuick','playerDisplayQuick','focusModes','playerManagerQuick','worldContext','skillInspector'
]);
const GM_CORE_POSITIONS=Object.freeze({
  // Four compact desktop columns; the party-resource monitor occupies a double
  // width, double-height block. Existing saved positions are never overwritten.
  gmResources:{x:0,y:0,w:490,h:670},
  combatOverview:{x:510,y:0,w:235,h:320},
  requestsOverview:{x:765,y:0,w:235,h:320},
  preparedOverview:{x:510,y:340,w:235,h:330},
  quickNotes:{x:765,y:340,w:235,h:330},
  questTracker:{x:0,y:690,w:235,h:330},
  calendarWeather:{x:255,y:690,w:235,h:330},
  sessionOverview:{x:510,y:690,w:490,h:330}
});
const GM_CANVAS_LABEL_EXTRAS=Object.freeze({
  gmResources:'GM Player Resources',
  requestsOverview:'Player Requests & Notifications',
  preparedOverview:'Prepared Encounters',
  quickNotes:'GM Quick Notes',
  calendarWeather:'Asteria Calendar & Weather',
  sessionOverview:'Session Overview',
  diceQuick:'Dice Roller',
  npcQuick:'NPC Quick Reference',
  soundboardQuick:'Soundboard & Ambience',
  worldQuick:'World Overview',
  playerDisplayQuick:'Player Display',
  focusModes:'GM Focus Modes',
  playerManagerQuick:'Player Manager Quick Access',
  skillInspector:'GM Skills',
  worldContext:'Calendar & Weather'
});
const gmCanvasIds=[...GM_CANVAS_DEFAULT_IDS,
  ...DASHBOARD_PANEL_REGISTRY.gm.map(item=>item.id).filter(id=>!GM_CANVAS_DEFAULT_IDS.includes(id)),
  ...GM_CANVAS_NEW_OPTIONALS];
const gmOptional=gmCanvasIds.filter(id=>!GM_CANVAS_DEFAULT_IDS.includes(id));
export const GM_DASHBOARD_CANVAS_CONFIG=Object.freeze({
  kind:'gm',
  ids:Object.freeze(gmCanvasIds),
  labels:Object.freeze({
    ...Object.fromEntries(DASHBOARD_PANEL_REGISTRY.gm.map(item=>[item.id,item.label])),
    ...GM_CANVAS_LABEL_EXTRAS
  }),
  defaultHidden:Object.freeze(gmOptional),
  defaultPositions:Object.freeze({
    ...GM_CORE_POSITIONS,
    ...Object.fromEntries(gmOptional.map((id,i)=>[id,{
      x:i%2?510:0,y:1880+Math.floor(i/2)*460,w:490,h:440
    }]))
  }),
  categories:Object.freeze([
    {id:'core',label:'Core GM Windows',panels:GM_CANVAS_DEFAULT_IDS},
    {id:'tools',label:'GM Controls & Rewards',panels:[
      'restRequests','encounter','xp','specialDamage','loot','magicRewards',
      'acInspector','playerManagement','partySummary','focusModes','playerManagerQuick','skillInspector'
    ]},
    {id:'overviews',label:'Quick Reference',panels:[
      'diceQuick','npcQuick','soundboardQuick','worldQuick','playerDisplayQuick',
      'explorationOverview','inventoryOverview','worldContext'
    ]},
    {id:'shortcuts',label:'Other Page Shortcuts',panels:DASHBOARD_PANEL_REGISTRY.gm
      .filter(item=>item.category==='Shortcuts').map(item=>item.id)}
  ])
});
export function defaultGMCanvasLayout(){
  return defaultCombatWorkspaceLayout(GM_DASHBOARD_CANVAS_CONFIG);
}
export function normalizeGMCanvasLayout(raw,oldGrid=null){
  if(raw&&typeof raw==='object'&&!Array.isArray(raw))
    return normalizeCombatWorkspace(raw,GM_DASHBOARD_CANVAS_CONFIG);
  const base=defaultGMCanvasLayout();
  // Preserve legacy optional selections (including named Focus snapshots) on
  // first conversion, but use the eight approved quick windows for the default.
  if(!oldGrid||oldGrid.mode!=='custom')return base;
  const oldHidden=new Set(Array.isArray(oldGrid.hidden)?oldGrid.hidden:[]);
  const enabled=DASHBOARD_PANEL_REGISTRY.gm.filter(item=>item.optional&&!oldHidden.has(item.id))
    .map(item=>item.id);
  if(!enabled.length)return base;
  const positions={...base.freeform.positions};
  for(const [index,id] of enabled.entries()){
    const saved=oldGrid.placements?.[id],position=positions[id];
    if(saved&&Number.isFinite(saved.x)&&Number.isFinite(saved.y)){
      positions[id]={
        ...position,
        x:Math.round(Math.max(0,saved.x)*1000/12),
        y:1900+Math.max(0,saved.y)*85,
        w:Math.round(Math.max(3,saved.w||5)*1000/12),
        h:Math.max(260,Math.round(Math.max(3,saved.h||4)*85))
      };
    }else positions[id]={...position,y:1900+index*400};
  }
  return normalizeCombatWorkspace({...base,freeform:{...base.freeform,positions},
    hidden:base.hidden.filter(id=>!enabled.includes(id))},GM_DASHBOARD_CANVAS_CONFIG);
}

// Twelve-column dashboard: three horizontal units; height is minimum only.
/** Player Main uses the same canvas geometry/interaction engine as GM and
 * Combat. The original registry remains the permission-safe panel allowlist. */
export const PLAYER_CANVAS_DEFAULT_IDS=Object.freeze([
  'armour','quick','talents','spells','conditions','quests','party'
]);
const PLAYER_CANVAS_DEFAULT_POSITIONS=Object.freeze({
  armour:{x:0,y:0,w:235,h:360},
  quick:{x:255,y:0,w:235,h:360},
  talents:{x:510,y:0,w:235,h:360},
  spells:{x:765,y:0,w:235,h:360},
  conditions:{x:0,y:380,w:235,h:360},
  quests:{x:255,y:380,w:235,h:360},
  party:{x:510,y:380,w:235,h:360}
});
const playerCanvasIds=[...PLAYER_CANVAS_DEFAULT_IDS,
  ...DASHBOARD_PANEL_REGISTRY.player.map(item=>item.id)
    .filter(id=>id!=='weapons'&&!PLAYER_CANVAS_DEFAULT_IDS.includes(id)),'activityLog'];
const playerOptional=playerCanvasIds.filter(id=>!PLAYER_CANVAS_DEFAULT_IDS.includes(id));
const playerCategories=['Character','Equipment','Abilities','Combat','Adventures',
  'Social','Focus Panels','Shortcuts'].map(category=>({
    id:category.toLowerCase().replace(/[^a-z0-9]+/g,'-'),
    label:category==='Focus Panels'?'Quick Views':category==='Shortcuts'?'Page Shortcuts':category,
    panels:[
      ...DASHBOARD_PANEL_REGISTRY.player.filter(item=>item.category===category&&item.id!=='weapons').map(item=>item.id),
      ...(category==='Social'?['activityLog']:[])
    ]
  }));
export const PLAYER_DASHBOARD_CANVAS_CONFIG=Object.freeze({
  kind:'player',
  ids:Object.freeze(playerCanvasIds),
  labels:Object.freeze({
    ...Object.fromEntries(DASHBOARD_PANEL_REGISTRY.player.map(item=>[item.id,item.label])),
    activityLog:'Action / Resource Log'
  }),
  defaultHidden:Object.freeze(playerOptional),
  defaultPositions:Object.freeze({
    ...PLAYER_CANVAS_DEFAULT_POSITIONS,
    ...Object.fromEntries(playerOptional.map((id,i)=>[id,{
      x:i%2?510:0,y:770+Math.floor(i/2)*380,w:490,h:350
    }]))
  }),
  categories:Object.freeze(playerCategories)
});
export function defaultPlayerCanvasLayout(){
  return defaultCombatWorkspaceLayout(PLAYER_DASHBOARD_CANVAS_CONFIG);
}
export function normalizePlayerCanvasLayout(raw,oldGrid=null){
  if(raw&&typeof raw==='object'&&!Array.isArray(raw)){
    // "weapons" is a retired independent window. Its functionality now
    // lives in armour; map a visible old Weapons window to the combined one.
    const legacyWeaponsPresent=Object.hasOwn(raw.freeform?.positions||{},'weapons');
    const wasWeaponsVisible=legacyWeaponsPresent&&Array.isArray(raw.hidden)&&
      !raw.hidden.includes('weapons');
    const wasArmourHidden=Array.isArray(raw.hidden)&&raw.hidden.includes('armour');
    const next=wasWeaponsVisible&&wasArmourHidden?{...raw,
      hidden:raw.hidden.filter(id=>id!=='armour')} : raw;
    if(Array.isArray(next.hidden)&&!next.freeform?.positions?.battleMap)
      return normalizeCombatWorkspace({...next,hidden:[...next.hidden,'battleMap']},PLAYER_DASHBOARD_CANVAS_CONFIG);
    return normalizeCombatWorkspace(next,PLAYER_DASHBOARD_CANVAS_CONFIG);
  }
  const base=defaultPlayerCanvasLayout();
  if(!oldGrid||typeof oldGrid!=='object')return base;
  // One-time conversion keeps explicitly hidden player windows, legacy lock
  // choices and desktop placements. The old grid is not rendered afterwards.
  const legacyHidden=Array.isArray(oldGrid.hidden)?oldGrid.hidden:[];
  const hidden=Array.isArray(oldGrid.hidden)?[...legacyHidden,'battleMap']:base.hidden;
  const locked=(Array.isArray(oldGrid.lockedPositions)?oldGrid.lockedPositions:[])
    .filter(id=>PLAYER_DASHBOARD_CANVAS_CONFIG.ids.includes(id));
  const positions={...base.freeform.positions};
  if(oldGrid.mode==='custom'&&oldGrid.placements&&typeof oldGrid.placements==='object'){
    for(const id of PLAYER_DASHBOARD_CANVAS_CONFIG.ids){
      const rect=oldGrid.placements[id];
      if(!rect||!Number.isFinite(rect.x)||!Number.isFinite(rect.y))continue;
      positions[id]={
        x:Math.round(rect.x*1000/12),
        y:Math.round(rect.y*115),
        w:Math.max(140,Math.round((rect.w||4)*1000/12)),
        h:Math.max(230,Math.round((rect.h||2)*190))
      };
    }
  }
  return normalizeCombatWorkspace({...base,
    freeform:{...base.freeform,positions},
    hidden,locked
  },PLAYER_DASHBOARD_CANVAS_CONFIG);
}

export const DASHBOARD_SIZE_COLUMNS = Object.freeze({'3x3':4,'6x3':8,'3x6':4,'9x3':12});
export const DASHBOARD_SIZE_ROWS = Object.freeze({'3x3':1,'6x3':1,'3x6':2,'9x3':1});
export const DASHBOARD_BACKGROUND_STYLES = Object.freeze(['obsidian','slate','arcane']);
export const DASHBOARD_LAYOUT_VERSION = 4;
// Saved GM Focus snapshots are bounded inside the existing private dashboard document.
export const GM_FOCUS_LIMIT = 8;
export const DASHBOARD_LAYOUT_PRESETS = {
  player:{
    default:[],
    combat:['armour','weapons','quick','spells','talents','skills','conditions','effects','specialDamage','rest'],
    exploration:['quests','journal','party','skills','currency','shortcutInventory','shortcutQuest','shortcutGallery'],
    roleplaying:['party','journal','quests','shortcutCharacter','shortcutQuest','shortcutGallery','skills']
  },
  gm:{
    default:[],
    combat:['encounter','restRequests','specialDamage','xp','loot','magicRewards','acInspector'],
    exploration:['partySummary','shortcutQuests','shortcutNotes','shortcutWorld','encounter','restRequests'],
    roleplaying:['partySummary','shortcutNotes','shortcutQuests','playerManagement','xp'],
    encounter:['encounter','restRequests','specialDamage','xp','loot','magicRewards','acInspector','partySummary']
  }
};

function registry(role='player') {
  return DASHBOARD_PANEL_REGISTRY[role==='gm'?'gm':'player'];
}
export function dashboardPanelIds(role='player') { return registry(role).map(row=>row.id); }
const safeArray=value=>Array.isArray(value)?value:[];
const unique=(rows)=>[...new Set(rows)];
const validPreset=(role,preset)=>Object.hasOwn(DASHBOARD_LAYOUT_PRESETS[role],preset);

export function defaultDashboardLayout(role='player') {
  const panels=registry(role);
  return {
    version:DASHBOARD_LAYOUT_VERSION,
    mode:'default',
    preset:'default',
    order:panels.map(p=>p.id),
    hidden:panels.filter(p=>p.optional).map(p=>p.id),
    sizes:Object.fromEntries(panels.map(p=>[p.id,p.size])),
    placements:normalizeGridPlacements(role,panels.map(p=>p.id),panels.filter(p=>p.optional).map(p=>p.id)),
    lockedPositions:[],
    backgroundStyle:'obsidian',
    panelBackgrounds:{},
    ...(role==='gm'?{gmCanvas:defaultGMCanvasLayout()}:
      {playerCanvas:defaultPlayerCanvasLayout()})
  };
}
export function normalizeDashboardLayout(value,role='player') {
  const scope=role==='gm'?'gm':'player';
  const defaults=defaultDashboardLayout(scope);
  if(!value || typeof value!=='object' || Array.isArray(value))return defaults;
  const ids=dashboardPanelIds(scope);
  const known=new Set(ids);
  const ordered=unique(safeArray(value.order).filter(id=>typeof id==='string'&&known.has(id)));
  const hidden=new Set(safeArray(value.hidden).filter(id=>typeof id==='string'&&known.has(id)));
  // New optional panel types must stay opt-in for layouts saved before their introduction.
  for(const item of registry(scope))if(item.optional&&!ordered.includes(item.id))hidden.add(item.id);
  const sizes={};
  const rawSizes=value.sizes&&typeof value.sizes==='object'&&!Array.isArray(value.sizes)?value.sizes:{};
  // Older custom sizes retain the user's explicit choice. Existing default layouts
  // start at 3x3 instead of inheriting the former oversized defaults.
  const normaliseSize=size=>{
    const legacy={compact:'3x3',standard:'3x3',wide:'6x3',long:'6x3',tall:'3x6',full:'9x3'};
    return Object.hasOwn(legacy,size)?legacy[size]:Object.hasOwn(DASHBOARD_SIZE_COLUMNS,size)?size:null;
  };
  const custom=value.mode==='custom';
  for(const item of registry(scope))sizes[item.id]=custom?(normaliseSize(rawSizes[item.id])||item.size):item.size;
  const rawBackgrounds=value.panelBackgrounds&&typeof value.panelBackgrounds==='object'&&!Array.isArray(value.panelBackgrounds)?value.panelBackgrounds:{};
  const panelBackgrounds={};
  for(const id of ids)if(DASHBOARD_BACKGROUND_STYLES.includes(rawBackgrounds[id]))panelBackgrounds[id]=rawBackgrounds[id];
  const backgroundStyle=DASHBOARD_BACKGROUND_STYLES.includes(value.backgroundStyle)?value.backgroundStyle:'obsidian';
  const order=[...ordered,...ids.filter(id=>!ordered.includes(id))];
  const hiddenIds=ids.filter(id=>hidden.has(id));
  const legacySizes=Number(value.version||0)<DASHBOARD_LAYOUT_VERSION&&custom?rawSizes:{};
  const placements=normalizeGridPlacements(scope,order,hiddenIds,value.placements||value.positions,legacySizes);
  const lockedPositions=safeArray(value.lockedPositions).filter(id=>known.has(id));
  // A single saved record contains three independent viewport layouts. Older
  // layouts remain valid and act as the fallback until a viewport is edited.
  const viewportLayouts={};
  const rawViews=value.viewportLayouts&&typeof value.viewportLayouts==='object'&&!Array.isArray(value.viewportLayouts)?value.viewportLayouts:{};
  for(const viewport of ['desktop','tablet','mobile']){
    const candidate=rawViews[viewport];
    if(candidate&&typeof candidate==='object'&&!Array.isArray(candidate))
      viewportLayouts[viewport]=normalizeDashboardLayout({...candidate,viewportLayouts:null},scope);
  }
  // Focuses are GM-only display snapshots. Strip recursive focus metadata from
  // snapshots, allowlist all panels via this same normalizer, and cap document
  // growth. Player layouts and legacy GM layouts keep their original shape.
  const focusModes=[];
  let focusHome=null;
  if(scope==='gm'){
    const validSnapshot=value=>{
      if(!value||typeof value!=='object'||Array.isArray(value))return null;
      const snapshot=normalizeDashboardLayout({...value,focusModes:null,focusHome:null,activeFocusId:null},'gm');
      const clean={...snapshot};
      delete clean.focusModes;delete clean.focusHome;delete clean.activeFocusId;
      return clean;
    };
    const seenIds=new Set(),seenNames=new Set();
    for(const candidate of safeArray(value.focusModes).slice(0,GM_FOCUS_LIMIT*4)){
      if(focusModes.length===GM_FOCUS_LIMIT)break;
      if(!candidate||typeof candidate!=='object'||Array.isArray(candidate))continue;
      const id=typeof candidate.id==='string'?candidate.id:'';
      const name=typeof candidate.name==='string'?[...candidate.name].map(ch=>ch.charCodeAt(0)<32||ch.charCodeAt(0)===127?' ':ch).join('').trim().replace(/\s+/g,' ').slice(0,48):'';
      if(!/^[a-zA-Z0-9_-]{1,72}$/.test(id)||!name||seenIds.has(id)||seenNames.has(name.toLocaleLowerCase()))continue;
      const snapshot=validSnapshot(candidate.layout);
      if(!snapshot)continue;
      seenIds.add(id);seenNames.add(name.toLocaleLowerCase());
      focusModes.push({id,name,layout:snapshot});
    }
    focusHome=validSnapshot(value.focusHome);
  }
  const activeFocusId=typeof value.activeFocusId==='string'&&focusModes.some(row=>row.id===value.activeFocusId)?value.activeFocusId:'';
  return {
    version:DASHBOARD_LAYOUT_VERSION,
    mode:value.mode==='custom'?'custom':'default',
    preset:typeof value.preset==='string'&&(value.preset==='custom'||validPreset(scope,value.preset))?value.preset:'default',
    order,
    hidden:hiddenIds,
    sizes,
    placements,
    lockedPositions,
    backgroundStyle,
    panelBackgrounds,
    ...(scope==='gm'?{gmCanvas:normalizeGMCanvasLayout(value.gmCanvas,value)}:
      {playerCanvas:normalizePlayerCanvasLayout(value.playerCanvas,value)}),
    ...(Object.keys(viewportLayouts).length?{viewportLayouts}:{}),
    ...(scope==='gm'&&focusModes.length?{focusModes}:{}),
    ...(scope==='gm'&&focusHome?{focusHome}:{}),
    ...(scope==='gm'&&activeFocusId?{activeFocusId}:{})
  };
}
/** Backgrounds belong to this user/character dashboard; panel override wins. */
export function dashboardBackgroundForPanel(layout,role,id){
  const settings=normalizeDashboardLayout(layout,role);
  return settings.panelBackgrounds[id]||settings.backgroundStyle;
}
export function setDashboardBackground(layout,role,style,panelId=''){
  const settings=normalizeDashboardLayout(layout,role);
  if(!DASHBOARD_BACKGROUND_STYLES.includes(style) && style!=='default')return settings;
  if(panelId){
    if(!dashboardPanelIds(role).includes(panelId))return settings;
    const panelBackgrounds={...settings.panelBackgrounds};
    if(style==='default')delete panelBackgrounds[panelId];
    else panelBackgrounds[panelId]=style;
    return {...settings,mode:'custom',preset:'custom',panelBackgrounds};
  }
  if(style==='default')return settings;
  return {...settings,mode:'custom',preset:'custom',backgroundStyle:style,panelBackgrounds:{}};
}
export function layoutFromPlayerPreferences(preferences={}) {
  const source=preferences?.dashboardPreferences||preferences||{};
  if(source.dashboardLayout)return normalizeDashboardLayout(source.dashboardLayout,'player');
  const layout=defaultDashboardLayout('player');
  const legacy=safeArray(source.hiddenPanels);
  const mapping={weapons:['armour','weapons','quick'],talents:['talents'],spells:['spells'],skills:['skills'],conditions:['conditions']};
  for(const group of legacy)for(const panel of mapping[group]||[]) layout.hidden.push(panel);
  const hidden=unique(layout.hidden);
  return {...layout,hidden,
    playerCanvas:normalizePlayerCanvasLayout(null,{...layout,hidden})};
}
export function visibleDashboardPanels(layout,role='player'){
  const normalized=normalizeDashboardLayout(layout,role);
  const hidden=new Set(normalized.hidden);
  return normalized.order.filter(id=>!hidden.has(id));
}
export function applyDashboardPreset(layout,role='player',preset='default'){
  const scope=role==='gm'?'gm':'player';
  if(!validPreset(scope,preset))return normalizeDashboardLayout(layout,scope);
  const previous=normalizeDashboardLayout(layout,scope);
  // A built-in preset never erases the user's saved named Focus library.
  if(preset==='default'){
    const metadata=scope==='gm'?{
      ...(previous.focusModes?.length?{focusModes:previous.focusModes}:{}),
      ...(previous.focusHome?{focusHome:previous.focusHome}:{})
    }:{};
    return {...defaultDashboardLayout(scope),...metadata};
  }
  const defaults=defaultDashboardLayout(scope);
  const requested=DASHBOARD_LAYOUT_PRESETS[scope][preset];
  const selected=new Set(requested);
  const order=[...requested,...defaults.order.filter(id=>!selected.has(id))];
  const hidden=defaults.order.filter(id=>!selected.has(id));
  const base={...previous};delete base.activeFocusId;
  return {...base,version:DASHBOARD_LAYOUT_VERSION,mode:'custom',preset,
    order,hidden,
    placements:packGridPlacements(scope,order,hidden,previous.placements,previous.lockedPositions)};
}
export function moveDashboardPanel(layout,role='player',id,target){
  const previous=normalizeDashboardLayout(layout,role);
  if(id===target || !previous.order.includes(id) || !previous.order.includes(target))return layout && typeof layout==='object'?layout:previous;
  const order=previous.order.filter(x=>x!==id);
  order.splice(order.indexOf(target),0,id);
  return {...previous,mode:'custom',preset:'custom',order,
    placements:packGridPlacements(role,order,previous.hidden,previous.placements,previous.lockedPositions)};
}
export function nudgeDashboardPanel(layout,role='player',id,direction){
  const previous=normalizeDashboardLayout(layout,role);
  const visible=visibleDashboardPanels(previous,role);
  const index=visible.indexOf(id),target=visible[index+direction];
  if(index<0||!target)return previous;
  const order=[...previous.order];
  const from=order.indexOf(id),to=order.indexOf(target);
  [order[from],order[to]]=[order[to],order[from]];
  return {...previous,mode:'custom',preset:'custom',order,
    placements:packGridPlacements(role,order,previous.hidden,previous.placements,previous.lockedPositions)};
}
export function toggleDashboardPanel(layout,role='player',id,enabled){
  const previous=normalizeDashboardLayout(layout,role);
  if(!previous.order.includes(id))return previous;
  if(previous.hidden.includes(id)===!enabled)return previous;
  const hidden=new Set(previous.hidden);
  if(enabled)hidden.delete(id);else hidden.add(id);
  return {...previous,mode:'custom',preset:'custom',hidden:[...hidden],
    placements:normalizeGridPlacements(role,previous.order,[...hidden],previous.placements)};
}
/** Legacy preset-size entrypoint retained for saved dashboards and older callers. */
export function resizeDashboardPanel(layout,role='player',id,size){
  const previous=normalizeDashboardLayout(layout,role);
  if(!previous.order.includes(id)||!Object.hasOwn(DASHBOARD_SIZE_COLUMNS,size))return previous;
  const dim=legacyGridDimensions(role,id,size);
  if(!dim)return previous;
  const proposed={...previous.placements,
    [id]:{x:0,y:0,w:dim.w,h:dim.h}};
  const order=[id,...previous.order.filter(name=>name!==id)];
  const placements=packGridPlacements(role,order,previous.hidden,proposed,previous.lockedPositions);
  return {...previous,mode:'custom',preset:'custom',
    placements,sizes:{...previous.sizes,[id]:size}};
}
export function dashboardSizeForColumns(columns){
  if(columns>=10)return '9x3';
  if(columns>=6)return '6x3';
  return '3x3';
}
export function dashboardGridPlacement(layout,role,id){
  return normalizeDashboardLayout(layout,role).placements[id]||null;
}
/** Move one panel to its requested square when there is no collision. */
export function moveDashboardGridPanel(layout,role,id,x,y){
  const previous=normalizeDashboardLayout(layout,role);
  if(previous.hidden.includes(id)||previous.lockedPositions.includes(id))return previous;
  const current=previous.placements[id];
  if(!current)return previous;
  const nx=Number(x),ny=Number(y);
  if(!Number.isInteger(nx)||!Number.isInteger(ny)||nx<0||ny<0||
    nx+current.w>DASHBOARD_GRID_COLUMNS||ny+current.h>600)return previous;
  const candidate={...current,x:nx,y:ny};
  if(candidate.x===current.x&&candidate.y===current.y)return previous;
  if(!gridPositionIsFree(candidate,visiblePlacements(previous),id))return previous;
  return {...previous,mode:'custom',preset:'custom',
    placements:{...previous.placements,[id]:candidate}};
}
function visiblePlacements(layout){
  const result={};
  for(const id of layout.order)if(!layout.hidden.includes(id)&&layout.placements[id])
    result[id]=layout.placements[id];
  return result;
}
/** Test a proposed editor position against the exact saved-layout rules.
 * Pointer previews and keyboard feedback must not imply that blocked moves
 * or resizes will be saved. Hidden and locked panels cannot be edited. */
export function dashboardGridCandidateIsFree(layout,role,id,candidate){
  const previous=normalizeDashboardLayout(layout,role);
  if(previous.hidden.includes(id)||previous.lockedPositions.includes(id)||!previous.order.includes(id))return false;
  if(!previous.placements[id]||!validGridPlacement(role,id,candidate))return false;
  return gridPositionIsFree(candidate,visiblePlacements(previous),id);
}
/** Resize width and height independently, enforcing role-specific panel size rules. */
export function resizeDashboardGridPanel(layout,role,id,width,height){
  const previous=normalizeDashboardLayout(layout,role);
  if(previous.hidden.includes(id)||previous.lockedPositions.includes(id))return previous;
  const current=previous.placements[id];
  const dimensions=clampGridDimensions(role,id,width,height);
  if(!current||!dimensions)return previous;
  const candidate={...current,...dimensions,
    x:Math.min(current.x,DASHBOARD_GRID_COLUMNS-dimensions.w)};
  if(candidate.x===current.x&&candidate.w===current.w&&candidate.h===current.h)return previous;
  if(candidate.y+candidate.h>600||!gridPositionIsFree(candidate,visiblePlacements(previous),id))return previous;
  return {...previous,mode:'custom',preset:'custom',
    placements:{...previous.placements,[id]:candidate}};
}
export function lockDashboardGridPanel(layout,role,id,lock=true){
  const previous=normalizeDashboardLayout(layout,role);
  if(!previous.order.includes(id))return previous;
  if(previous.lockedPositions.includes(id)===Boolean(lock))return previous;
  const locked=new Set(previous.lockedPositions);
  if(lock)locked.add(id);else locked.delete(id);
  return {...previous,mode:'custom',preset:'custom',lockedPositions:[...locked]};
}
export function autoArrangeDashboardLayout(layout,role='player'){
  const previous=normalizeDashboardLayout(layout,role);
  return {...previous,mode:'custom',preset:'custom',
    placements:packGridPlacements(role,previous.order,previous.hidden,previous.placements,previous.lockedPositions)};
}

/** Browser width selects an independently saved layout; no user-agent sniffing. */
export const DASHBOARD_VIEWPORTS=Object.freeze(['desktop','tablet','mobile']);
export function dashboardViewportFromWidth(width){
  const pixels=Number(width);
  return !Number.isFinite(pixels)||pixels>900?'desktop':pixels>620?'tablet':'mobile';
}
export function dashboardLayoutForViewport(source,role='player',viewport='desktop'){
  const root=normalizeDashboardLayout(source,role);
  const key=DASHBOARD_VIEWPORTS.includes(viewport)?viewport:'desktop';
  if(root.viewportLayouts?.[key])return normalizeDashboardLayout(root.viewportLayouts[key],role);
  const fallback={...root};delete fallback.viewportLayouts;
  return fallback;
}
export function setDashboardViewportLayout(source,role='player',viewport='desktop',next){
  const root=normalizeDashboardLayout(source,role);
  const key=DASHBOARD_VIEWPORTS.includes(viewport)?viewport:'desktop';
  const updated=normalizeDashboardLayout(next,role);
  const single={...updated};delete single.viewportLayouts;
  const views={...(root.viewportLayouts||{}),[key]:single};
  const result=key==='desktop'?{...root,...single,viewportLayouts:views}:{...root,viewportLayouts:views};
  // Viewport editor drafts describe only panels. They must never overwrite
  // Focus metadata saved at the root of this per-GM dashboard document.
  if(role==='gm'){
    delete result.focusModes;delete result.focusHome;delete result.activeFocusId;
    if(root.focusModes?.length)result.focusModes=root.focusModes;
    if(root.focusHome)result.focusHome=root.focusHome;
    if(root.activeFocusId)result.activeFocusId=root.activeFocusId;
  }
  return result;
}
/** Displayable size choices are derived from actual per-panel grid constraints. */
export function dashboardPanelSizeChoices(role,id){
  const rule=dashboardGridRule(role,id);
  if(!rule)return [];
  if(rule.fixed)return [{label:rule.defaultW+'×'+rule.defaultH,w:rule.defaultW,h:rule.defaultH}];
  // Each panel offers three or four actual sizes derived from its own rules.
  const raw=[
    {w:rule.minW,h:rule.minH},
    {w:rule.defaultW,h:rule.defaultH},
    {w:Math.min(rule.maxW,Math.max(rule.defaultW+2,rule.minW+1)),h:rule.defaultH},
    ...(rule.portrait?[{w:rule.portrait.w,h:rule.portrait.minH}]:[]),
    {w:rule.defaultW,h:Math.min(rule.maxH,Math.max(rule.defaultH+2,rule.minH+1))},
    {w:rule.maxW,h:rule.maxH}
  ];
  const seen=new Set();
  return raw.filter(option=>{
    const key=option.w+'x'+option.h;
    if(seen.has(key))return false;
    seen.add(key);
    const sized=clampGridDimensions(role,id,option.w,option.h);
    return sized?.w===option.w&&sized?.h===option.h;
  }).slice(0,rule.defaultW<=2&&rule.defaultH<=2?3:4).map(option=>({...option,label:option.w+'×'+option.h}));
}
function reflowDashboardPlacements(previous,role,id,candidate){
  const ids=previous.order.filter(name=>!previous.hidden.includes(name));
  const occupied={};
  const reserve=(name,pos)=>{occupied[name]=pos;};
  for(const name of previous.lockedPositions){
    if(name===id||!ids.includes(name))continue;
    const saved=previous.placements[name];
    if(saved)reserve(name,saved);
  }
  if(!gridPositionIsFree(candidate,occupied,id))return null;
  reserve(id,candidate);
  const result={...previous.placements,[id]:candidate};
  for(const name of ids){
    if(occupied[name])continue;
    const saved=previous.placements[name];
    if(saved&&gridPositionIsFree(saved,occupied,name)){
      result[name]=saved;reserve(name,saved);continue;
    }
    if(!saved)continue;
    let found=null;
    for(let y=0;y<=600-saved.h&&!found;y++)
      for(let x=0;x<=DASHBOARD_GRID_COLUMNS-saved.w;x++){
        const option={x,y,w:saved.w,h:saved.h};
        if(gridPositionIsFree(option,occupied,name)){found=option;break;}
      }
    if(found){result[name]=found;reserve(name,found);}
  }
  return result;
}
/** Other unlocked panels move out of the way; locked panels never move. */
export function placeDashboardGridPanel(layout,role,id,x,y){
  const previous=normalizeDashboardLayout(layout,role);
  if(previous.hidden.includes(id)||previous.lockedPositions.includes(id))return previous;
  const old=previous.placements[id],rule=dashboardGridRule(role,id);
  if(!old||!rule)return previous;
  const candidate={...old,x:Number(x),y:Number(y)};
  if(!validGridPlacement(role,id,candidate))return previous;
  if(old.x===candidate.x&&old.y===candidate.y)return previous;
  const locked=Object.fromEntries(previous.lockedPositions.filter(name=>name!==id&&!previous.hidden.includes(name))
    .filter(name=>previous.placements[name]).map(name=>[name,previous.placements[name]]));
  if(!gridPositionIsFree(candidate,locked,id))return previous;
  const prioritized=[id,...previous.order.filter(name=>name!==id)];
  const placements=reflowDashboardPlacements(previous,role,id,candidate);
  if(!placements)return previous;
  return {...previous,mode:'custom',preset:'custom',order:prioritized,placements};
}
/** Select an explicit size without drag handles; resolve unlocked collisions. */
export function fitDashboardGridPanel(layout,role,id,width,height){
  const previous=normalizeDashboardLayout(layout,role);
  if(previous.hidden.includes(id)||previous.lockedPositions.includes(id))return previous;
  const old=previous.placements[id],rule=dashboardGridRule(role,id);
  if(!old||!rule||rule.fixed)return previous;
  const dimensions=clampGridDimensions(role,id,width,height);
  if(!dimensions)return previous;
  if(old.w===dimensions.w&&old.h===dimensions.h)return previous;
  const candidate={...old,...dimensions,x:Math.min(old.x,DASHBOARD_GRID_COLUMNS-dimensions.w)};
  const prioritized=[id,...previous.order.filter(name=>name!==id)];
  const placements=reflowDashboardPlacements(previous,role,id,candidate);
  if(!placements)return previous;
  return {...previous,mode:'custom',preset:'custom',order:prioritized,placements};
}
