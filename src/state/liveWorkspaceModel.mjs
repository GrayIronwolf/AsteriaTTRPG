import { baseCharacteristicValue } from './effectsEngine.mjs';
import { layoutFromPlayerPreferences } from './dashboardLayoutModel.mjs';
import { parseResourceCosts } from './resourceEngine.mjs';
import { normalizeMarketPricing } from '../systems/items/marketPricing.mjs';

export const SESSION_LIMIT_MS = 10 * 60 * 60 * 1000;

export const CHARACTERISTICS = [
  { key:'strength', short:'STR', label:'Strength' },
  { key:'dexterity', short:'DEX', label:'Dexterity' },
  { key:'agility', short:'AGI', label:'Agility' },
  { key:'constitution', short:'CON', label:'Constitution' },
  { key:'endurance', short:'END', label:'Endurance' },
  { key:'intelligence', short:'INT', label:'Intelligence' },
  { key:'wisdom', short:'WIS', label:'Wisdom' },
  { key:'charisma', short:'CHA', label:'Charisma' },
  { key:'luck', short:'LCK', label:'Luck' }
];

export const SKILL_RANKS = ['Novice','Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster'];
export const TALENT_TIER_LEVELS = { 1:1, 2:10, 3:20, 4:30, 5:40, 6:50, 7:60, 8:70, 9:80, 10:90 };

export const DEFAULT_DASHBOARD_PANELS = [
  'weapons', 'talents', 'spells', 'skills', 'conditions'
];

export const OPTIONAL_INFORMATION_FIELDS = [
  'portrait', 'title', 'party', 'currency', 'campaignDetails', 'liveSync'
];

export const DEFAULT_CHARACTER_STORAGES = [];

const LEGACY_AUTOMATIC_STORAGES = [
  { id:'storage-1', name:'Adventuring Pack' },
  { id:'storage-2', name:'Item Pouch' },
  { id:'storage-3', name:'Personal Storage' }
];

export const STORAGE_GRID_MIN = 1;
export const STORAGE_GRID_MAX = 20;

export function timestampMs(value) {
  if(!value) return 0;
  if(typeof value.toMillis === 'function') return value.toMillis();
  if(Number.isFinite(Number(value.seconds))) return Number(value.seconds) * 1000 + Number(value.nanoseconds || 0) / 1e6;
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

export function effectiveSession(session = {}, now = Date.now()) {
  const expiresAt = timestampMs(session.expiresAt);
  const expired = ['active','paused'].includes(session.status) && Boolean(expiresAt) && now >= expiresAt;
  return { ...session, status:expired ? 'expired' : (session.status || 'idle'), expired, expiresAtMs:expiresAt, editable:session.status === 'active' && !expired };
}

export function sessionRemainingMs(session, now = Date.now()) {
  const state = effectiveSession(session, now);
  return state.editable ? Math.max(0, state.expiresAtMs - now) : 0;
}

export function characteristicValue(character = {}, key) {
  return baseCharacteristicValue(character,key);
}

export function characteristicTier(score) {
  const value = Number(score || 0);
  if(value >= 100) return { label:'Tier V', modifier:5 };
  if(value >= 80) return { label:'Tier IV', modifier:4 };
  if(value >= 60) return { label:'Tier III', modifier:3 };
  if(value >= 40) return { label:'Tier II', modifier:2 };
  if(value >= 20) return { label:'Tier I', modifier:1 };
  return { label:'Tier 0', modifier:0 };
}

export function characteristicCap(character = {}, key) {
  const rules = character.characteristicRules || character.characteristic_rules || character.character?.characteristic_rules || {};
  const cap = rules.tierCaps?.[key] || rules.tier_caps?.[key];
  const value = Number(cap?.maxScore ?? cap?.max ?? cap?.score ?? 100);
  return Number.isFinite(value) ? value : 100;
}

export function applyCharacteristicPoints(character, key, amount) {
  const points = Math.max(1, Math.floor(Number(amount || 1)));
  const available = Math.max(0, Number(character.cp || 0));
  if(!CHARACTERISTICS.some(entry => entry.key === key)) throw new Error('Unknown characteristic.');
  if(points > available) throw new Error('Not enough Characteristic Points.');
  const before = characteristicValue(character, key);
  const cap = characteristicCap(character, key);
  const applied = Math.min(points, Math.max(0, cap - before));
  if(!applied) throw new Error('Characteristic tier cap reached.');
  const next = structuredCloneSafe(character);
  next.characteristics = { ...(next.characteristics || {}), [key]:before + applied };
  next.cp = available - applied;
  const resourceKey = { constitution:'hp', endurance:'sp', wisdom:'mp' }[key];
  if(resourceKey) {
    const pair = next[resourceKey];
    if(!Array.isArray(pair) || pair.length < 2 || !Number.isFinite(Number(pair[0])) || !Number.isFinite(Number(pair[1])) || Number(pair[1]) < 0) {
      throw new Error(`${resourceKey.toUpperCase()} data is missing or invalid. Refresh before applying Characteristic Points.`);
    }
    next[resourceKey] = [Math.max(0,Math.min(Number(pair[1]),Number(pair[0]))), Math.max(0,Number(pair[1])) + applied * 10];
  }
  return { character:next, applied };
}

export function applyCharacteristicAllocations(character, allocations = {}) {
  const requested = Object.entries(allocations)
    .map(([key, amount]) => [key, Math.max(0, Math.floor(Number(amount || 0)))])
    .filter(([, amount]) => amount > 0);
  if(!requested.length) throw new Error('Choose at least one Characteristic Point to apply.');
  const total = requested.reduce((sum, [, amount]) => sum + amount, 0);
  if(total > Math.max(0, Number(character.cp || 0))) throw new Error('Not enough Characteristic Points.');
  let next = structuredCloneSafe(character);
  const applied = {};
  requested.forEach(([key, amount]) => {
    const result = applyCharacteristicPoints(next, key, amount);
    next = result.character;
    applied[key] = result.applied;
  });
  return { character:next, applied, total:Object.values(applied).reduce((sum, amount) => sum + amount, 0) };
}

export function talentRankCost(nextRank, tier = 1) {
  return (Math.max(1, Math.min(5, Math.floor(Number(nextRank || 1)))) + Math.max(1, Math.min(5, Math.floor(Number(tier || 1)))) - 1) * 3;
}

export function talentTierUnlocked(level, tier) {
  const required=TALENT_TIER_LEVELS[Number(tier)];
  return required !== undefined && Number(level || 0) >= required;
}

export function skillRankNumber(value) {
  if(Number.isFinite(Number(value))) return Math.max(1, Math.min(SKILL_RANKS.length, Number(value)));
  const index = SKILL_RANKS.findIndex(rank => rank.toLowerCase() === String(value || '').toLowerCase());
  return index >= 0 ? index + 1 : 1;
}

// Seven-rank numeric records predate Expert. Keep historical Master (6)
// and Grandmaster (7) meanings unless the record has an explicit rank name.
export function skillRankFromSaved(value, namedRank='') {
  if(namedRank && SKILL_RANKS.some(rank=>rank.toLowerCase()===String(namedRank).toLowerCase()))
    return skillRankNumber(namedRank);
  const n=Number(value);
  if(n===6)return SKILL_RANKS.indexOf('Master')+1;
  if(n===7)return SKILL_RANKS.indexOf('Grandmaster')+1;
  return skillRankNumber(value);
}

export function nextSkillProgress(current = {}) {
  let rank = current.rankName?skillRankNumber(current.rankName):skillRankFromSaved(current.rank);
  let successes = Math.max(0, Number(current.successes || 0)) + 1;
  const target = rank >= SKILL_RANKS.length ? 0 : rank * 5;
  let rankedUp = false;
  if(rank < SKILL_RANKS.length && successes >= target) {
    rank += 1;
    successes = 0;
    rankedUp = true;
  }
  return { ...current, rank, rankName:SKILL_RANKS[rank - 1], successes, target:rank >= SKILL_RANKS.length ? 0 : rank * 5, rankedUp };
}

export function parseResourceCost(value, fallbackResource = 'mp') {
  return parseResourceCosts(value,fallbackResource);
}

export function structuredCloneSafe(value) {
  return JSON.parse(JSON.stringify(value || {}));
}

export function normalizeDashboardPreferences(character = {}) {
  const source = character.dashboardPreferences || {};
  const requested = Array.isArray(source.panelOrder) ? source.panelOrder : [];
  const panelOrder = [...new Set([...requested, ...DEFAULT_DASHBOARD_PANELS])]
    .filter(key => DEFAULT_DASHBOARD_PANELS.includes(key));
  return {
    panelOrder,
    dashboardLayout:layoutFromPlayerPreferences(source),
    hiddenPanels:Array.isArray(source.hiddenPanels) ? source.hiddenPanels.filter(key => DEFAULT_DASHBOARD_PANELS.includes(key)) : [],
    hiddenInformationFields:Array.isArray(source.hiddenInformationFields)
      ? source.hiddenInformationFields.filter(key => OPTIONAL_INFORMATION_FIELDS.includes(key))
      : [],
    visibleTitleId:String(source.visibleTitleId || ''),
    showPartyMembership:source.showPartyMembership !== false
  };
}

export function normalizeCharacterStorages(character = {}) {
  const current = Array.isArray(character.storages) ? character.storages : [];
  const legacy = Array.isArray(character.bags) ? character.bags : [];
  const keepStorage = storage => !LEGACY_AUTOMATIC_STORAGES.some(record =>
    String(storage?.id || '') === record.id && String(storage?.name || '') === record.name
  );
  const activeStorages = current.filter(keepStorage);
  const source = activeStorages.length ? activeStorages : legacy.filter(keepStorage);
  const limit = Math.max(3, Math.floor(Number(character.storageLimit || 3)), source.length);
  return source
    .slice(0, limit)
    .map((storage,index) => {
      const requestedSlots = Math.max(1, Number(storage.maxSlots || storage.capacity || 16));
      const requestedCols = Number(storage.cols ?? storage.columns ?? storage.gridCols);
      const cols = Math.max(STORAGE_GRID_MIN, Math.min(STORAGE_GRID_MAX, Math.floor(requestedCols || Math.ceil(Math.sqrt(requestedSlots)))));
      const requestedRows = Number(storage.rows ?? storage.gridRows);
      const rows = Math.max(STORAGE_GRID_MIN, Math.min(STORAGE_GRID_MAX, Math.floor(requestedRows || Math.ceil(requestedSlots / cols))));
      return {
        ...structuredCloneSafe(storage),
        id:String(storage.id || storage.bagId || `storage-${index+1}`),
        name:String(storage.name || storage.label || `Storage ${index+1}`),
        order:Number(storage.order ?? index),
        rows,
        cols,
        maxSlots:rows * cols
      };
    })
    .sort((left,right) => left.order - right.order)
    .map((storage,index) => ({ ...storage, order:index }));
}

// Display-only layout. Existing slot assignments are preserved; malformed,
// duplicate and out-of-range placements remain visible in the overflow list.
// No item may disappear just because an old bag has fewer slots than contents.
export function storageSlotLayout(items = [], storage = {}, sort = 'name') {
  const capacity=Math.max(1,Number(storage.maxSlots||Number(storage.rows||4)*Number(storage.cols||4)));
  const slots=Array(capacity).fill(null);
  const pending=[];
  const overflow=[];
  for(const item of Array.isArray(items)?items:[]) {
    const raw=item?.storageSlot ?? item?.bagSlot;
    const slot=raw===undefined||raw===null||raw===''?NaN:Number(raw);
    if(Number.isInteger(slot)&&slot>=0&&slot<capacity&&!slots[slot]) slots[slot]=item;
    else pending.push(item);
  }
  pending.sort((left,right)=>sort==='rarity'
    ? String(left.rarity||'').localeCompare(String(right.rarity||''))||String(left.name||'').localeCompare(String(right.name||''))
    : sort==='quantity'
      ? Number(right.qty||0)-Number(left.qty||0)
      : String(left.name||'').localeCompare(String(right.name||'')));
  let cursor=0;
  for(const item of pending) {
    while(cursor<capacity&&slots[cursor]) cursor+=1;
    if(cursor<capacity) slots[cursor]=item;
    else overflow.push(item);
  }
  return {slots,overflow,capacity,used:slots.filter(Boolean).length};
}

export function firstFreeStorageSlot(items = [], storage = {}, excludeItemId = '') {
  if(!storage?.id) return -1;
  const capacity = Math.max(1, Number(storage.maxSlots || Number(storage.rows || 4) * Number(storage.cols || 4)));
  const occupied = new Set(items
    .filter(item => String(item.storageId || item.bagId || '') === String(storage.id || '') && !item.equipped && String(item.id || '') !== String(excludeItemId || ''))
    .map(item => Number(item.storageSlot ?? item.bagSlot))
    .filter(slot => Number.isInteger(slot) && slot >= 0 && slot < capacity));
  for(let slot = 0; slot < capacity; slot += 1) if(!occupied.has(slot)) return slot;
  return -1;
}

// A definition identifies an item TYPE; instanceId identifies the actual inventory stack.
// Item variants must match before quantities can be combined.
export function itemDefinitionKey(item = {}) {
  const definition = String(item.definitionId || item.asteriaIdIndexCode || item['Asteria ID Index Code'] || '').trim().toLowerCase();
  if(definition) return `definition:${definition}`;
  const catalog = String(item.catalogId || '').trim().toLowerCase();
  if(catalog) return `catalog:${catalog}`;
  const name = String(item.trueName || item.name || item.title || '').trim().toLowerCase();
  return name ? `name:${name}` : '';
}

function canonicalStackValue(value) {
  if(Array.isArray(value)) return value.map(canonicalStackValue);
  if(value && typeof value === 'object') return Object.fromEntries(
    Object.keys(value).sort().map(key => [key, canonicalStackValue(value[key])])
  );
  return value;
}

export function itemStackFingerprint(item = {}) {
  // Exclude instanceId, id, quantity, storage location and timestamps: those
  // distinguish stacks, not the shared properties of the items within them.
  const keys = [
    'trueName', 'basicName', 'type', 'category', 'itemClass', 'rarity',
    'material', 'materials', 'quality', 'condition', 'durability', 'maxDurability',
    'enchantment', 'enchantments', 'enchanted', 'effects', 'effect', 'properties',
    'modifiers', 'bonuses', 'spell', 'spellData', 'isSpellbook', 'identified',
    'isSkillBook', 'skillId', 'skillName', 'skillRank', 'skillBookOrigin',
    'bound', 'locked', 'questItem', 'cursed', 'blessed', 'attuned', 'unique',
    'charges', 'maxCharges', 'uses', 'maxUses', 'marketValue', 'marketPrice',
    'weight', 'size', 'description', 'stackable', 'maxStack', 'raw', 'metadata',
    'serialNumber', 'ownerUid', 'origin', 'createdBy'
  ];
  return JSON.stringify(canonicalStackValue(Object.fromEntries(
    keys.filter(key => item[key] !== undefined).map(key => [key, item[key]])
  )));
}

export function stackableStorageItem(items = [], incoming = {}, storageId = '') {
  if(!storageId || incoming.stackable === false || incoming.unique === true ||
    incoming.bound === true || incoming.questItem === true || Number(incoming.maxStack || 0) === 1) return null;
  const identity = itemDefinitionKey(incoming);
  if(!identity) return null;
  const fingerprint = itemStackFingerprint(incoming);
  return items.find(item => {
    if(item.equipped || String(item.storageId || item.bagId || '') !== String(storageId)) return false;
    if(item.stackable === false || item.unique === true || item.bound === true ||
      item.questItem === true || Number(item.maxStack || 0) === 1) return false;
    const existingDefinition = String(item.definitionId || item.asteriaIdIndexCode || item['Asteria ID Index Code'] || '').trim().toLowerCase();
    const incomingDefinition = String(incoming.definitionId || incoming.asteriaIdIndexCode || incoming['Asteria ID Index Code'] || '').trim().toLowerCase();
    // Legacy records may lack the newer base definition ID. Allow fallback only
    // for matching catalog IDs, never for custom definitions or conflicting IDs.
    if(existingDefinition && incomingDefinition && existingDefinition !== incomingDefinition) return false;
    if((existingDefinition.startsWith('custom-item:') || incomingDefinition.startsWith('custom-item:')) &&
      existingDefinition !== incomingDefinition) return false;
    const existingCatalog = String(item.catalogId || '').trim().toLowerCase();
    const incomingCatalog = String(incoming.catalogId || '').trim().toLowerCase();
    if(existingDefinition !== incomingDefinition &&
      (!existingCatalog || existingCatalog !== incomingCatalog)) return false;
    if(!existingDefinition && !incomingDefinition && itemDefinitionKey(item) !== identity) return false;
    if(itemStackFingerprint(item) !== fingerprint) return false;
    const stackLimit = Number(item.maxStack || incoming.maxStack || 0);
    return !Number.isFinite(stackLimit) || stackLimit <= 0 ||
      Number(item.qty || 1) + Number(incoming.qty || 1) <= stackLimit;
  }) || null;
}

export function characterKnowsIdentify(character = {}) {
  const spells = [character.spells, character.activeSpells, character.knownSpells]
    .flatMap(value => Array.isArray(value) ? value : [])
    .map(value => slug(value?.name || value?.title || value));
  return spells.includes('identify');
}

export function unidentifiedItemName(item = {}) {
  if(item.identified !== false) return String(item.name || item.title || 'Item');
  if(item.basicName) return String(item.basicName);
  const text = `${item.type || ''} ${item.category || ''} ${item.name || item.title || ''}`.toLowerCase();
  if(/spellbook|book|tome|grimoire/.test(text)) return 'Book';
  if(/shield/.test(text)) return 'Shield';
  const weaponType = [
    ['sword','Sword'], ['axe','Axe'], ['dagger','Dagger'], ['mace','Mace'],
    ['spear','Spear'], ['staff','Staff'], ['crossbow','Crossbow'], ['bow','Bow']
  ].find(([pattern]) => text.includes(pattern));
  if(weaponType) return weaponType[1];
  if(/weapon/.test(text)) return 'Weapon';
  if(/armour|armor|helmet|helm|breastplate|robe|boots|gloves/.test(text)) return 'Equipment';
  if(/potion|elixir|poison|vial/.test(text)) return 'Vial';
  return 'Item';
}

export function normalizeLiveItem(item = {}, index = 0, character = {}) {
  const storages = normalizeCharacterStorages(character);
  const identified = item.identified !== false;
  const storedSlot = Number(item.storageSlot ?? item.bagSlot);
  const stableId = String(item.instanceId || item.id || item.catalogId || slug(item.name || item.title) || `item-${index}`);
  return normalizeMarketPricing({
    ...structuredCloneSafe(item),
    id:stableId,
    instanceId:String(item.instanceId || stableId),
    name:unidentifiedItemName(item),
    trueName:String(item.trueName || item.name || item.title || 'Unknown Item'),
    basicName:String(item.basicName || unidentifiedItemName({ ...item, identified:false })),
    identified,
    storageId:String(item.storageId || item.bagId || storages[0]?.id || ''),
    storageSlot:Number.isInteger(storedSlot) && storedSlot >= 0 ? storedSlot : null,
    isSkillBook:Boolean(item.isSkillBook === true || /skill[\\s-]*book/i.test(`${item.type || ''} ${item.category || ''} ${item.itemType || ''}`)),
    isSpellbook:Boolean(!item.isSkillBook && !/skill[\\s-]*book/i.test(`${item.type || ''} ${item.category || ''} ${item.itemType || ''}`) &&
      (item.isSpellbook || /spellbook|grimoire|tome/i.test(`${item.type || ''} ${item.category || ''}`))),
    spell:item.spell || item.spellData || null
  }, { legacy:true, removeLegacy:true, migratedRecord:true });
}

export function stableInventoryItemId(item = {}, index = 0) {
  return String(item.instanceId || item.id || item.catalogId || slug(item.name || item.title) || `item-${index}`);
}

export function normalizeInventoryItems(items = [], character = {}) {
  const seen = new Set();
  return (Array.isArray(items) ? items : []).map((source, index) => {
    const normalized = normalizeLiveItem(typeof source === 'string' ? { name:source } : source || {}, index, character);
    const base = stableInventoryItemId(normalized, index);
    let unique = base;
    let occurrence = 1;
    while(seen.has(unique)) {
      occurrence += 1;
      unique = `${base}-${occurrence}`;
    }
    seen.add(unique);
    if(unique !== normalized.id || unique !== normalized.instanceId) {
      // A generated inventory instance ID must never become a catalog/base ID.
      // Preserve the source's catalogId and definitionId without inventing either.
      normalized.id = unique;
      normalized.instanceId = unique;
    }
    return normalized;
  });
}

export function slug(value) {
  return String(value || '').trim().toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
