// Shared by the creator and the authenticated finalisation transaction.
import {slug} from './liveWorkspaceModel.mjs';

// Public, enabled entries in 24. Languages/Asteria-Languages.json (1.0.0).
// The rest of the published vocabulary comes from Compendium race metadata.
const packs = [
  {id:'dragmirian',title:'Dragmirian',nativeName:'Dragmirski Govor',
    description:'The everyday language of Dragmir.',writingSystem:'25-letter script'}
];
export const beliefs = {
  beliefs:'Personal Beliefs', traditions:'Traditions', ideals:'Ideals',
  oaths:'Oaths & Vows', moralCode:'Moral Code', superstitions:'Superstitions'
};
// Older character sheets may keep narrative strings outside the biography.
// The biography takes priority even if the player has cleared a field.
export function legacyBeliefs(sheet){
  const fields={};
  for(const key of Object.keys(beliefs)){
    const prior=sheet?.[key] ?? sheet?.character?.[key];
    if(typeof prior==='string')fields[key]=prior;
  }
  return fields;
}
export const relationships = {none:'None',worshipper:'Worshipper',devotee:'Devotee'};
const list = v => v == null ? [] : Array.isArray(v) ? v : [v];
const hidden = v => v?.gmOnly || /gm|private|hidden/i.test(v?.visibility || '');
function restricted(v){
  return hidden(v) || v?.restricted || v?.requiresGMApproval || v?.gmApprovalRequired ||
    v?.banished || [v?.available,v?.enabled,v?.playable].some(x=>/^(false|no|0)$/i.test(String(x))) ||
    /gm|hidden|private|restricted|unavailable|disabled|banished|archived|npc|draft/i.test([v?.status,v?.availability].join(' '));
}
function grantRows(race){
  // Some imported multi-language fields contain a single "Ursan - Common" row.
  return list(race?.metadata?.languages).flatMap(r=>typeof r==='string'?r.split(/\s+-\s+/):[r])
    .map(value=>{
      const title=String(typeof value==='string'?value:value?.title || value?.label || value?.name || '').trim();
      return {id:value?.id || slug(title),title};
    });
}
export function catalogue(races,records=packs){
  const rows=new Map(),excluded=new Set();
  for(const entry of records){
    if(!entry?.id)continue;
    if(restricted(entry) || restricted(entry.metadata)){
      excluded.add(entry.id);
      continue;
    }
    const title=entry.title || entry.label;
    if(title)rows.set(entry.id,{...entry,title,races:[]});
  }
  for(const race of races){
    if(hidden(race) || hidden(race.metadata) || race.metadata?.playable===false)continue;
    for(const {id,title} of grantRows(race)){
      if(!id || excluded.has(id) || (!title && !rows.has(id)))continue;
      const row=rows.get(id) || {id,title,races:[]};
      if(!row.races.includes(race.title))row.races.push(race.title);
      rows.set(id,row);
    }
  }
  return rows;
}
export function racialIds(race){
  return [...new Set(grantRows(race).map(r=>r.id))];
}
export function starting(race,additional='',index){
  const racial=racialIds(race);
  if(!race || racial.some(id=>!index.has(id)))throw Error('Check the racial language grant in the Compendium.');
  if(typeof additional!=='string' || (additional && (!index.has(additional) || racial.includes(additional))))
    throw Error('Choose one available language you do not already know, or clear the selection.');
  return {startingLanguages:{racial,additional},languages:additional?[...racial,additional]:racial.slice()};
}

// Read historical arrays, maps and grant records without rewriting, pruning or
// assigning a racial source to an already learned language.
export function recorded(sheet){
  const result=new Map();
  for(const source of [sheet,sheet?.character]){
    if(!source)continue;
    const start=source.startingLanguages;
    for(const value of [start?.racial,start?.additional,source.languages,source.knownLanguages,source.racialLanguages,source.gmGrantedLanguages]){
      const items=value && typeof value==='object' && !Array.isArray(value) && !value.id && !value.name && !value.title ?
        Object.keys(value).filter(key=>value[key]!==false) : list(value);
      for(const item of items){
        const name=typeof item==='string'?item:item?.title || item?.name || item?.languageId || item?.id;
        if(typeof name!=='string' || !name)continue;
        for(const text of name.split(/\s+-\s+/)){
          const key=slug(text);
          if(key && !result.has(key))result.set(key,text);
        }
      }
    }
  }
  return result;
}

export function worshipIssue(worship,groups,classes,patrons=[]){
  if(worship===undefined)return '';
  const message='Choose an available deity and relationship, or select No Religious Affiliation.';
  if(!worship || typeof worship.relationship!=='string' || !Object.hasOwn(relationships,worship.relationship) ||
    Object.keys(worship).some(key=>!['relationship','deityId','deityName','pantheon'].includes(key)))return message;
  if(worship.relationship==='none')return worship.deityId || worship.pantheon || worship.deityName ? message : '';
  const group=groups.find(g=>g.name===worship.pantheon);
  const deity=group?.deities.find(e=>e.id===worship.deityId);
  if(!deity || (worship.deityName!==undefined && worship.deityName!==deity.title))return message;
  for(const row of [group.page,deity]){
    if(!row)continue;
    const meta=row.metadata || {};
    if(restricted(row) || restricted(meta))return message;
    if(meta.allowedClasses?.length && !classes.some(c=>list(meta.allowedClasses).map(slug).includes(c.slug)))return message;
  }
  const conflicts=e=>list(e?.metadata?.incompatiblePatrons || e?.metadata?.incompatibleDeities).map(slug);
  if(patrons.some(e=>e && (conflicts(e).includes(deity.slug) || conflicts(deity).includes(e.slug))))return message;
  return '';
}

// Same public Theology sources as Stage 2. Never treat a pantheon overview
// as a deity. Keeping this grouping shared also covers future courts.
export function pantheons(entries){
  const pages=new Map(),groups=new Map();
  for(const entry of entries){
    const m=entry.metadata || {};
    if(entry.domain!=='religion' || !/^content\/theology\//i.test(String(entry.sourcePath).replace(/\\/g,'/')) ||
       hidden(entry) || hidden(m) || /gm|hidden/i.test(m.status || m.availability || ''))continue;
    const overview=['pantheon','court'].includes(m.type) || list(entry.tags || m.tags).includes('pantheon') || /^pantheons$/i.test(entry.category);
    const name=m.pantheon || m.court || (overview?entry.title:entry.category);
    if(overview){pages.set(name,entry);continue;}
    if(!name || (!['theology','god','deity'].includes(m.type) && !list(entry.tags).some(tag=>['god','deity'].includes(tag))))continue;
    if(!groups.has(name))groups.set(name,{name,deities:[]});
    groups.get(name).deities.push(entry);
  }
  return [...groups.values()].map(g=>({...g,page:pages.get(g.name)}));
}
export function verifyStarting(entries,build,additional,worship){
  const races=entries.filter(row=>row.domain==='race');
  const race=races.find(row=>row.slug===build.race);
  const grants=starting(race,additional,catalogue(races));
  if(worship!==undefined){
    const classes=entries.filter(row=>row.domain==='class' && build.classes.includes(row.slug));
    const issue=worshipIssue(worship,pantheons(entries),classes);
    if(issue)throw Error(issue);
  }
  return grants;
}
