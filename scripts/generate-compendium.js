const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { slugify, stripFrontmatter, parseFrontmatter, sectionsFromMarkdown, headingName } = require('./lib/content-utils.cjs');
const { parseTraits, parseCharacteristicRows } = require('./lib/race-fields.cjs');
const schema = require('./lib/compendium-schema.cjs');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'data/compendium.js');
const handbookOutput = path.join(root, 'data/compendium-handbook.js');
const folders = { races:'race', classes:'class', creatures:'creature', items:'item', spells:'spell', talents:'talent', professions:'profession', skills:'skill', origins:'origin', locations:'location', theology:'religion', factions:'faction', lore:'lore', handbook:'handbook' };
const list = value => Array.isArray(value) ? value : value == null || value === '' ? [] : [value];
const web = value => value.split(path.sep).join('/');
const first = (record, keys) => keys.map(key => record[key]).find(value => value !== undefined && value !== null && value !== '');

// Keep prose once in the generated file; all consumers receive the same hydrated shape.
function hydrate(data) {
  const raceSections = new Set(['Overview','Racial Features','Racial Characteristics','Racial Traits','Lore','Culture','Historical Figures','Settlements','Relations','Traits & Biology','Gallery','GM Notes']);
  for (const entry of data.entries) {
    const sections = {};
    let heading = 'Overview';
    for (const line of entry.body.split(/\r?\n/)) {
      const match = line.match(/^##\s+(.+)$/);
      if (match && (entry.domain !== 'race' || raceSections.has(headingName(match[1])))) { heading=headingName(match[1]); continue; }
      sections[heading]=(sections[heading] || '')+line+'\n';
    }
    entry.sections=Object.fromEntries(Object.entries(sections).map(([key,value]) => [key,value.trim()]));
    entry.content=entry.body;
    entry.name=entry.title;
    entry.tabs=data.tabTemplates[entry.domain];
    entry.description=entry.summary;
    entry.searchTerms=[entry.title,entry.domain,entry.categoryPath.join(' '),entry.tags.join(' '),entry.body,JSON.stringify(entry.filters)].join(' ').toLowerCase();
    if(entry.domain==='race') {
      const fields={overviewMarkdown:'Overview',racialFeaturesMarkdown:'Racial Features',racialCharacteristicsMarkdown:'Racial Characteristics',racialTraitsMarkdown:'Racial Traits',loreMarkdown:'Lore',cultureMarkdown:'Culture',historicalFiguresMarkdown:'Historical Figures',settlementsMarkdown:'Settlements',relationsMarkdown:'Relations',racialMovementMarkdown:'Traits & Biology',galleryMarkdown:'Gallery',gmNotesMarkdown:'GM Notes'};
      for(const [field,section] of Object.entries(fields))entry.metadata[field]=entry.sections[section] || '';
    }
    if(entry.domain==='talent')entry.metadata.rankDetails=[1,2,3,4,5].map(rank => entry.sections[`Rank ${rank}`] || '');
  }
  return data;
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes:true }).sort((a,b) => a.name.localeCompare(b.name)).flatMap(entry => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
}
function asset(value, directory) {
  if (!value || typeof value !== 'string') return '';
  if (/^https?:\/\//i.test(value)) return value;
  if (!/\.(png|jpe?g|webp|gif|svg)(?:[?#].*)?$/i.test(value)) return '';
  const clean = decodeURI(value).replace(/^\//, '').split(/[?#]/)[0];
  for (const file of [path.join(root, clean), path.resolve(directory, clean)]) {
    if (file.startsWith(root + path.sep) && fs.existsSync(file)) return web(path.relative(root, file));
  }
  return '';
}
function makeEntry(file) {
  const content = fs.readFileSync(file, 'utf8');
  const metadata = parseFrontmatter(content);
  const domain = metadata.domain || folders[path.relative(path.join(root,'content'), file).split(path.sep)[0]];
  if (!schema.domainLabels[domain]) throw new Error(`Unknown domain: ${file}`);
  const title = metadata.title || metadata.name || stripFrontmatter(content).match(/^#\s+(.+)$/m)?.[1];
  if (!title || !metadata.id) throw new Error(`Missing title or stable id: ${file}`);
  const slug = metadata.slug || slugify(title);
  const sections = sectionsFromMarkdown(content,domain);
  const categoryPath = list(metadata.categoryPath || metadata.category || metadata.classCategory || metadata.raceCategory).filter(Boolean);
  const sourcePath = web(path.relative(root,file));
  const imageReferences = {};
  for (const match of content.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]|!\[[^\]]*\]\(([^)]+)\)/g)) {
    const reference = match[1] || match[2];
    imageReferences[reference] = asset(reference,path.dirname(file));
  }
  const images = {};
  const requestedImages = { ...metadata.images, image:metadata.image || metadata.images?.image, symbol:metadata.symbol };
  for (const [key,value] of Object.entries(requestedImages)) {
    const resolved = asset(value, path.dirname(file));
    if (resolved) images[key] = resolved;
  }
  if (!Object.keys(images).length) {
    const local = fs.readdirSync(path.dirname(file)).find(name => /\.(png|jpe?g|webp|gif|svg)$/i.test(name));
    if (local) images.image = web(path.relative(root,path.join(path.dirname(file),local)));
  }
  if (domain === 'spell' && !images.image && !images.symbol) {
    const element = slugify(first(metadata,['magicalElement','element','magicType']) || '').replace(/-magic$/, '');
    images.symbol = asset(`assets/magic-elements/${element}-spells.png`,path.dirname(file));
  }
  const filters = {};
  if (metadata.collection) filters.collection = metadata.collection;
  for (const [key, aliases] of Object.entries(schema.filterAliases)) {
    const value = first(metadata, aliases);
    if (value !== undefined) filters[key] = list(value).join(', ');
  }
  const visibility = metadata.visibility || 'public';
  const entry = {
    id:metadata.id, title, name:title, slug, domain, type:domain,
    section:schema.workspaceSections[domain], workspaceSection:schema.workspaceSections[domain],
    compendium:schema.domainLabels[domain], categoryPath, path:categoryPath,
    pathId:categoryPath.map(slugify).join('/'), category:categoryPath.at(-1) || schema.domainLabels[domain],
    route:`/compendium/${domain}/${path.basename(path.dirname(file))}`,
    aliases:list(metadata.aliases), sourcePath, sourceFolder:web(path.relative(root,path.dirname(file))),
    body:stripFrontmatter(content), sections, metadata, tags:list(metadata.tags), visibility,
    gmOnly:visibility === 'gm-only' || metadata.gmOnly === true,
    images, imageReferences, imagePath:images.image || images.female || images.male || images.symbol || '',
    summary:metadata.summary || metadata.description || (sections.Overview || '').split(/\n\s*\n/).find(text => text && !text.startsWith('#'))?.slice(0,230) || '',
    tabs:schema.tabTemplates[domain], related:list(metadata.related), filters:{ ...filters, category:categoryPath.at(-1) || '' },
    rarity:metadata.itemClass || metadata.rarity || '',
    marketValue:metadata.marketValue ?? null, marketPrice:metadata.marketPrice ?? null,
    pricingStatus:metadata.pricingStatus || '',
    content
  };
  if (domain === 'race') {
    const characteristicRows = parseCharacteristicRows(sections['Racial Characteristics']);
    Object.assign(metadata, {
      characteristicRows, rollModifiers:Object.fromEntries(characteristicRows.map(row => [row.key,row.modifier])),
      statRolls:Object.fromEntries(characteristicRows.map(row => [row.key,row.statRoll])),
      tierCaps:Object.fromEntries(characteristicRows.map(row => [row.key,row.tierCap])),
      racialTraits:parseTraits(sections['Racial Traits']), traitSlots:metadata.traitSlots || 5
    });
    const fields = { overviewMarkdown:'Overview',racialFeaturesMarkdown:'Racial Features',racialCharacteristicsMarkdown:'Racial Characteristics',racialTraitsMarkdown:'Racial Traits',loreMarkdown:'Lore',cultureMarkdown:'Culture',historicalFiguresMarkdown:'Historical Figures',settlementsMarkdown:'Settlements',relationsMarkdown:'Relations',racialMovementMarkdown:'Traits & Biology',galleryMarkdown:'Gallery',gmNotesMarkdown:'GM Notes' };
    for (const [field, section] of Object.entries(fields)) metadata[field] = sections[section] || '';
  }
  if (domain === 'talent') Object.assign(metadata, { rankDetails:[1,2,3,4,5].map(rank => sections[`Rank ${rank}`] || ''), ranks:metadata.ranks || 5 });
  entry.searchTerms = [title, domain, categoryPath.join(' '), entry.tags.join(' '), entry.body, JSON.stringify(filters)].join(' ').toLowerCase();
  return entry;
}
// Firestore cannot load the JS registry. Compile the public Forge allowlists
// from the very same inputs and check them when validating content in CI.
// Compile the same per-race limits used by the browser. Group identical
// profiles so a rules evaluation reads just one table for the selected race.
function forgeStatProfiles(entries){
  const {raceRules,keys}=require('../src/state/forgeCharacteristics.mjs');
  const groups=new Map();
  const slugs=new Set();
  for(const entry of entries.filter(e=>e.domain==='race' && e.metadata.playable!==false && !e.gmOnly && e.visibility!=='private')){
    if(!/^[a-z0-9_-]+$/.test(entry.slug) || slugs.has(entry.slug) ||
      entry.title.toLowerCase().replace(/[^a-z0-9]+/g,'-')!==entry.slug)throw Error('Check Forge race identifier '+entry.slug);
    slugs.add(entry.slug);
    const {modifiers,tierCaps,statRolls,limits}=raceRules(entry);
    const profile=JSON.stringify(keys.map(k=>[
      limits[k].min,limits[k].max,modifiers[k],tierCaps[k].maxScore,statRolls[k]
    ]));
    if(!groups.has(profile))groups.set(profile,[]);
    groups.get(profile).push(entry.slug);
  }
  if(!groups.size)throw Error('Missing Forge race profiles.');
  // Compile literal comparisons rather than indexing several tables for each
  // field. Firestore charges every index operation to its expression budget.
  const list=field=>'['+keys.map(k=>field.replace('@',k)).join(',')+']';
  const cases=[...groups].sort((a,b)=>b[1].length-a[1].length).map(([profile,ids])=>{
    const limits=JSON.parse(profile);
    const values=index=>JSON.stringify(limits.map(row=>row[index]));
    const checks=keys.map((key,i)=>{
      const [min,max,mod,cap]=limits[i];
      return 'validForgeRoll(r.'+key+'.value,s.'+key+','+[min,max,mod,cap].join(',')+')';
    });
    return 'id.matches("^('+ids.join('|')+')$") ? (\n          '+
      ['mods == '+values(2),'caps == '+values(3),'dice == '+values(4),...checks].join(' &&\n          ')+') :';
  });
  return [
    '    function validForgeProfile(id, r, s, rules) {',
    '      let mods = '+list('rules.modifiers.@')+';',
    '      let caps = '+list('rules.tierCaps.@.maxScore')+';',
    '      let dice = '+list('r.@.formula')+';',
    '      return '+cases.join('\n        ')+' false;',
    '    }'
  ].join('\n');
}

// Compile the same canonical IDs and automatic grants used by the UI. A
// bounded set of anchored RE2 checks stays below the 4,096 character
// pattern limit without evaluating a catalogue map for each pick.
function forgeSkillRules(entries) {
  const model = require('../src/state/forgeSkills.mjs');
  const index = model.catalogue(entries);
  const pairs = index.rows.map(row=>{
    if(!/^[a-z0-9:_-]+$/.test(row.id) || row.name.includes('/')) throw Error('Unsupported Forge skill identity.');
    return (row.id+'/'+row.name).replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&');
  });
  if(!pairs.length || new Set(index.rows.map(r=>r.key)).size!==pairs.length)throw Error('Missing or conflicting skill records.');
  const patterns = [];
  for(const pair of pairs) {
    if(pair.length > 3800) throw Error('Forge skill identity exceeds the rules pattern limit.');
    if(!patterns.length || patterns.at(-1).length+1+pair.length>3800) patterns.push(pair);
    else patterns[patterns.length-1]+='|'+pair;
  }
  const grants = {};
  let extra = 0;
  for(const race of entries.filter(e=>e.domain==='race')) {
    const racial = model.racialSkills(race,index);
    if(racial.missing.length) throw Error('Unresolved racial grant for '+race.slug+': '+racial.missing.join(', '));
    if(racial.rows.length) grants[race.slug]=racial.rows.map(row=>row.id);
    extra=Math.max(extra,racial.rows.length);
  }
  const checks=Array.from({length:model.limit+extra},(_,i)=>{
    const check='validForgePick(ids['+i+'],names['+i+'],progress,novice)';
    return i<model.limit ? check : '(ids.size() <= '+i+' || '+check+')';
  });
  return [
    '    function validForgePick(id,name,progress,novice) {',
    "      let pair = id + '/' + name;",
    "      return id is string && name is string && id.matches('^[a-z0-9:_-]+$') &&",
    '        ('+patterns.map(pattern=>'pair.matches('+JSON.stringify('^('+pattern+')$')+')').join(' ||\n         ')+') &&',
    "        progress[name.lower().replace('&',' and ').replace('[^a-z0-9]+','-').replace('^-|-$','')] == novice;",
    '    }',
    '    function validForgeSkills(sheet) {',
    '      let picks = sheet.startingSkills;',
    '      let ids = picks.selected.concat(picks.racial);',
    '      let names = sheet.character.skills;',
    '      let progress = sheet.skillProgress;',
    "      let novice = {'rank':1,'rankName':'Novice','successes':0,'target':3,'training':null,'techniquesByRank':{},'pendingTechnique':null};",
    "      return picks.keys().hasOnly(['selected','racial']) && picks.selected is list && picks.selected.size() == "+model.limit+' &&',
    '        picks.racial == '+(extra ? JSON.stringify(grants)+'.get(sheet.character.race.slug,[])' : '[]')+' &&',
    '        ids.toSet().size() == ids.size() && names is list && names.size() == ids.size() &&',
    '        sheet.skills is map && sheet.skills.size() == ids.size() && sheet.skills.keys().hasAll(names) &&',
    '        sheet.skills.values().hasOnly([1]) && progress is map && progress.size() == ids.size() &&',
    "        sheet.get('professions',[]) == [] && !sheet.keys().hasAny(['selectedSkills','techniques','learnedTechniques','pendingTechniques','skillTraining']) &&",
    "        !sheet.character.keys().hasAny(['selectedSkills','skillProgress','techniques','learnedTechniques','professions','startingSkills']) &&",
    '        '+checks.join(' &&\n        ')+';',
    '    }'
  ].join('\n');
}


// Compile the public library rather than maintaining a second list in Rules.
function forgeMagicRules(entries,classes,deities) {
  const library=require('../js/asteria-magic-data.js');
  const allowances={}, required=library.CLASS_MAGIC_REQUIRED, races={}, links={};
  for(const c of classes){
    const category=slugify(c.metadata.classCategory || c.category);
    const primary=library.CLASS_MAGIC_CATEGORY_SLOTS[category];
    if(!primary)throw Error('Unknown magic category for '+c.slug);
    allowances[c.slug]=[primary,library.secondarySlots(category)];
  }
  for(const race of entries.filter(e=>e.domain==='race' && !e.gmOnly && e.metadata.playable!==false)){
    const {innate,fixed}=library.raceProfile(race);
    if(innate.length || Object.keys(fixed).length)races[race.slug]=[innate,fixed];
  }
  for(const deity of deities){
    const {restricted,allowed}=library.patronProfile(deity);
    if(restricted)links[deity.slug]=allowed;
  }
  const ids=Object.fromEntries(library.all.map(e=>[e.name,e.slug]));
  const max=Math.max(...Object.values(allowances).map(x=>x[0]))+Math.max(...Object.values(allowances).map(x=>x[1]));
  const racialMax=Math.max(0,...Object.values(races).map(row=>row[0].length));
  const check=(list,n)=>Array.from({length:n},(_,i)=>
    `(${list}.size() <= ${i} || validElementRoll(${list}[${i}],ids,rolls,m))`).join(' &&\n        ');
  return `    function forgeMagicQuota(classes) {
      let slots = ${JSON.stringify(allowances)};
      return slots[classes[0]][0] + (classes.size() == 2 ? slots[classes[1]][1] : 0);
    }
    function forgeRequiredElements(classes) {
      let required = ${JSON.stringify(required)};
      return required.get(classes[0],[]).concat(classes.size() == 2 ? required.get(classes[1],[]) : []);
    }
    function validInnateMagic(m,race) {
      let profiles = ${JSON.stringify(races)};
      let data = profiles.get(race,[[],{}]);
      return m.racial == data[0] && m.fixed == data[1];
    }
    function validPatronElement(link,m) {
      let limits = ${JSON.stringify(links)};
      let chosen = m.links[link.classSlug];
      return chosen in m.selected && chosen in limits.get(link.patronSlug,m.selected);
    }
    function validElementAffinities(s) {
      let m = s.startingMagic;
      let ids = ${JSON.stringify(ids)};
      let picked = m.selected;
      let racial = m.racial;
      let rolls = s.magicAffinities;
      return request.resource.data == rolls && ids.keys().hasAll(picked) && rolls is map && rolls.size() == picked.concat(racial).toSet().size() &&
        rolls == s.affinityRolls.magic && rolls == s.character.magic.affinities &&
        rolls == s.character.magicAffinities && rolls == s.character.affinityRolls.magic &&
        ${check('picked',max)} &&
        ${check('racial',racialMax) || 'racial.size() == 0'};
    }`;
}


function forgeRules(entries) {
  const pathToRules = path.join(root,'firestore.rules');
  const source = fs.readFileSync(pathToRules,'utf8');
  const usable = ({visibility,gmOnly,metadata:m}) => !gmOnly && visibility !== 'private' && m.playable !== false &&
    m.available !== false && !/gm|hidden|unavailable|disabled|npc|restricted/i.test([visibility,m.availability,m.status].join(' '));
  const classes = entries.filter(e => e.domain === 'class' && usable(e));
  const deities = entries.filter(e => e.domain === 'religion' && usable(e) && e.sourcePath.startsWith('content/theology/') &&
    (['theology','god','deity'].includes(e.metadata.type) || e.tags.includes('deity') || e.tags.includes('god')) &&
    !e.tags.includes('pantheon') && !e.metadata.restricted && !e.metadata.requiresGMApproval && !e.metadata.gmApprovalRequired);
  // A literal array spends one Rules expression per deity at runtime. The
  // anchored RE2 alternation has exactly the same membership semantics.
  if(!deities.length || deities.some(e=>!/^[a-z0-9_-]+$/.test(e.slug)))throw Error('Invalid Forge deity slug.');
  const lists = {
    forgeClassNames:Object.fromEntries(classes.map(e => [e.slug,e.title])),
    forgeReligiousClasses:classes.filter(e => (e.metadata.classCategory || e.category) === 'Religious Classes').map(e => e.slug),
    forgeDivinities:'^('+deities.map(e => e.slug).join('|')+')$'
  };
  const block = Object.entries(lists).map(([key,data]) =>
    `    function ${key}() {\n      return ${JSON.stringify(data).replace(/,(?=")/g,',\n        ')};\n    }`).join('\n');
  const marker = / {4}\/\/ BEGIN generated Forge catalogue\n[\s\S]*? {4}\/\/ END generated Forge catalogue/;
  if(!marker.test(source)) throw new Error('Missing Firestore Forge catalogue.');
  return [pathToRules,source.replace(marker,()=>`    // BEGIN generated Forge catalogue\n${block}\n${forgeStatProfiles(entries)}\n${forgeSkillRules(entries)}\n${forgeMagicRules(entries,classes,deities)}\n    // END generated Forge catalogue`)];
}

function generate({ check = false } = {}) {
  const entries = Object.keys(folders).flatMap(folder => walk(path.join(root,'content',folder)).filter(file => path.basename(file) === 'index.md').map(makeEntry)).sort((a,b) => a.id.localeCompare(b.id));
  const ids = new Set(), routes = new Set(), aliases = {};
  for (const entry of entries) {
    if (ids.has(entry.id) || routes.has(entry.route)) throw new Error(`Duplicate id or route: ${entry.id}`);
    ids.add(entry.id); routes.add(entry.route);
    for (const alias of [entry.id,entry.sourcePath,entry.route,...entry.aliases]) {
      // Historical routes sometimes shared a title across classes. Keep all targets
      // so the UI can show a choice instead of silently opening the wrong talent.
      aliases[alias] = aliases[alias] && aliases[alias] !== entry.id
        ? [...new Set([...list(aliases[alias]),entry.id])] : entry.id;
    }
  }
  const compact = entries.map(entry => {
    const {content,sections,tabs,description,name,searchTerms,...record}=entry;
    record.metadata=Object.fromEntries(Object.entries(record.metadata).filter(([key]) => !key.endsWith('Markdown') && key!=='rankDetails'));
    return record;
  });
  function payloadFor(records) {
    const partAliases = {};
    for (const entry of records) for (const alias of [entry.id,entry.sourcePath,entry.route,...entry.aliases]) {
      partAliases[alias] = partAliases[alias] && partAliases[alias] !== entry.id
        ? [...new Set([...list(partAliases[alias]),entry.id])] : entry.id;
    }
    return { version:'asteria-compendium-v2', contentHash:crypto.createHash('sha256').update(JSON.stringify(records)).digest('hex'), domains:schema.domainLabels, databases:schema.databaseDefinitions, workspaceSections:schema.workspaceSections, tabTemplates:schema.tabTemplates, filterFields:schema.domainFilterFields, entries:records, aliases:partAliases };
  }
  const payload = payloadFor(compact);
  const base = payloadFor(compact.filter(entry => entry.domain !== 'handbook'));
  const handbook = payloadFor(compact.filter(entry => entry.domain === 'handbook'));
  handbook.tabTemplates = {...schema.tabTemplates, handbook:['Rules','Related','GM Notes']};
  const text = `/* Generated by npm run content:build from content/. Do not edit. */\n(function(root){\n  const headingName = ${headingName.toString()};\n  const data = (${hydrate.toString()})(${JSON.stringify(base)});\n  if(typeof module === 'object' && module.exports) module.exports = data;\n  else root.ASTERIA_UNIVERSAL_COMPENDIUM_INDEX = data;\n})(typeof window === 'object' ? window : globalThis);\n`;
  const handbookText = `/* Generated Handbook partition of the shared Compendium registry. Do not edit. */\n(function(root){\n  const headingName = ${headingName.toString()};\n  const part = (${hydrate.toString()})(${JSON.stringify(handbook)});\n  function extend(data) {\n    if(!data) throw new Error('Load the Compendium base before its Handbook partition.');\n    const ids = new Set(part.entries.map(entry => entry.id));\n    data.entries = [...data.entries.filter(entry => !ids.has(entry.id)), ...part.entries].sort((a,b) => a.id.localeCompare(b.id));\n    Object.assign(data.aliases, part.aliases);\n    data.tabTemplates.handbook = part.tabTemplates.handbook;\n    data.contentHash = ${JSON.stringify(payload.contentHash)};\n    return data;\n  }\n  if(typeof module === 'object' && module.exports) module.exports = extend;\n  else extend(root.ASTERIA_UNIVERSAL_COMPENDIUM_INDEX);\n})(typeof window === 'object' ? window : globalThis);\n`;
  for (const [file,content] of [[output,text],[handbookOutput,handbookText],forgeRules(entries)]) {
    if (check) {
      if (!fs.existsSync(file) || fs.readFileSync(file,'utf8') !== content) throw new Error('Compendium is stale. Run npm run content:build.');
    } else fs.writeFileSync(file,content);
  }
  require('./lib/compendium-delivery.cjs').writeDelivery({root,payload:hydrate(payload),hydrate,headingName},{check});
  console.log(`${check ? 'Verified' : 'Generated'} ${entries.length} canonical entries.`);
  return hydrate(payload);
}
if (require.main === module) generate({ check:process.argv.includes('--check') });
module.exports = { generate, makeEntry, folders, parseFrontmatter, stripFrontmatter, slugify };
