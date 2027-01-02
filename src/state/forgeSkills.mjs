import { slug } from './liveWorkspaceModel.mjs';
import { grantNoviceSkill, earnedSkillRank } from './skillProgressionModel.mjs';

export const limit = 6;
const list = value => Array.isArray(value) ? value : [value];
const identity = value => typeof value === 'string' ? value.trim() :
  value?.catalogId || value?.skillId || value?.id || value?.slug || value?.title || value?.name || value?.skill;
const eligible = entry => {
  const m = entry.metadata || {};
  return entry.domain === 'skill' && entry.id && entry.title && !entry.gmOnly && !m.gmOnly &&
    ![entry.available, m.available, m.playable].some(v => /^(false|no|0)$/i.test(String(v))) &&
    !/gm|private|hidden|unavailable|disabled|npc|restricted|archived/i.test(
      [entry.visibility, m.visibility, entry.availability, m.availability, m.status].join(' '));
};

// Index existing records, including the names in pre-Stage 6 drafts. IDs stay
// canonical through the Forge, while gameplay still uses title and progress slug.
export function catalogue(entries) {
  const rows = [], byId = new Map(), lookup = new Map();
  for (const entry of entries.filter(eligible)) {
    if (byId.has(entry.id)) continue;
    const name = entry.title, key = slug(name);
    const path = entry.categoryPath?.length ? entry.categoryPath : [entry.category].filter(Boolean);
    const row = {entry, name, key, id:entry.id, catalogId:entry.id, path, rankName:'Novice',
      search:[name, ...path, entry.summary, entry.description, entry.sections?.Overview,
        entry.metadata?.primaryStat, entry.metadata?.secondaryStat].join(' ').toLowerCase()};
    rows.push(row);
    byId.set(row.id, row);
    for (const alias of [name, entry.slug, entry.asteriaIdIndexCode, entry.metadata?.asteriaIdIndexCode]) {
      if (alias) lookup.set(slug(alias), row);
    }
  }
  const resolve = value => {
    const id = identity(value);
    if (!id || typeof id !== 'string') return null;
    return byId.get(id) || lookup.get(slug(id)) || null;
  };
  return {rows, byId, resolve};
}

export function filter(rows, category, search) {
  const query = String(search || '').trim().toLowerCase();
  const matches=rows.filter(row => (!category || row.path.join(' / ') === category ||
    row.path.join(' / ').startsWith(category+' / ')) && (!query || row.search.includes(query)));
  // A description mentioning Stealth must not outrank the Stealth card.
  const priority=row=>row.name.toLowerCase()===query ? 0 : row.name.toLowerCase().startsWith(query) ? 1 :
    row.name.toLowerCase().includes(query) ? 2 : 3;
  return query ? matches.sort((a,b)=>priority(a)-priority(b)) : matches;
}

// Neither descriptive traits nor class recommendations are grants.
export function racialSkills(race, index) {
  const fields = ['automaticRacialSkills','automaticSkills','automatic_skills','racialSkills','racial_skills',
    'grantedSkills','granted_skills','bonusSkills','bonus_skills'];
  const m = race?.metadata;
  const values = [m, m?.raceInfo, race, race?.raceInfo].flatMap(obj =>
    fields.filter(key => obj?.[key] != null).map(key => obj[key]));
  const found = new Map(), missing = new Set();
  for (const group of values) {
    for (const value of typeof group === 'string' ? group.split(/[,;\n]/) : list(group)) {
      const row = index.resolve(value);
      if (row) found.set(row.id, row);
      else if (!/^(none|no skills)$/i.test(String(value).trim())) missing.add(identity(value) || 'Unnamed skill');
    }
  }
  return {published:values.length>0, rows:[...found.values()], missing:[...missing].map(String)};
}

export function selection(draft, race, index, sheet) {
  const racial = racialSkills(race, index);
  if (sheet) {
    const owned = sheet.skills ?? sheet.selectedSkills ?? sheet.character?.skills ?? [];
    const names = Array.isArray(owned) ? owned.map(identity) : Object.keys(owned);
    const learned = names.filter(Boolean).map(name => {
      const row = index.resolve(name);
      const rank = earnedSkillRank(sheet, row?.name || name);
      return {...(row || {id:name, name, key:slug(name), path:[], search:name.toLowerCase()}),
        rankName:rank.rankName, requiresReview:rank.requiresReview};
    });
    return {learned, selected:[], racial:{...racial, rows:learned.filter(r=>sheet.startingSkills?.racial?.includes(r.id))},
      issue:'', locked:true};
  }
  const selected = [], used = new Set(racial.rows.map(row => row.id));
  let invalid = false;
  for (const value of draft.skills) {
    const row = index.resolve(value);
    if (!row || used.has(row.id) || selected.length >= limit) { invalid = true; continue; }
    used.add(row.id);
    selected.push(row);
  }
  const issue = !race ? 'Choose a race first.' :
    !index.rows.length ? 'The Skill Compendium is unavailable.' :
    racial.missing.length ? 'Unresolved racial skills: '+racial.missing.join(', ')+'.' :
    invalid ? 'Remove invalid or duplicate skill choices before continuing.' :
    selected.length < limit ? 'Choose '+(limit-selected.length)+' more starting '+(selected.length===5?'skill.':'skills.') : '';
  return {selected, racial, issue, invalid, locked:false};
}

export function affinityItems(snapshot) {
  const rows = snapshot.learned || [...snapshot.selected, ...snapshot.racial.rows];
  return rows.map(row => ({
    kind:'skills', key:row.key, title:row.name, catalogId:row.id, type:row.entry?.category || 'Skill',
    source:snapshot.racial.rows.some(r=>r.id===row.id) ? 'racial' : snapshot.locked ? 'learned' : 'selected'
  }));
}

export function initialSkills(snapshot) {
  if (snapshot.locked || snapshot.issue) throw Error(snapshot.issue || 'Cannot initialise an existing character.');
  const sheet = {};
  for (const row of [...snapshot.selected, ...snapshot.racial.rows]) grantNoviceSkill(sheet,row.entry);
  return {
    startingSkills:{selected:snapshot.selected.map(row=>row.id), racial:snapshot.racial.rows.map(row=>row.id)},
    skills:Object.fromEntries(sheet.skills.map(row=>[row.name,row.rank])),
    skillProgress:sheet.skillProgress
  };
}

export * as affinity from './forgeAffinity.mjs';
