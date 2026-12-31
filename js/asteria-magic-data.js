(function(){
  'use strict';

  const CLASS_MAGIC_CATEGORY_SLOTS = {
    'rogue-classes':1,
    'religious-classes':2,
    'ranger-classes':1,
    'martial-classes':1,
    'magical-classes':4,
    'dark-classes':2
  };
  const CLASS_MAGIC_REQUIRED = {
    druid:['Earth Magic'],
    bloodhunter:['Blood Magic'],
    primal:['Chaos Magic'],
    reaper:['Death Magic']
  };
  const spellSamples = {
    air:[['Gale Thread','3 MP','Air Magic'],['Feather Step','2 MP','Air Magic']],
    earth:[['Stoneguard','4 MP','Earth Magic'],['Root Grip','5 MP','Earth Magic']],
    water:[['Ripple Mend','4 MP','Water Magic'],['Tide Push','5 MP','Water Magic']],
    fire:[['Ember Bolt','4 MP','Fire Magic'],['Cinder Ward','3 MP','Fire Magic']],
    life:[['Heal — Weak','45 MP','Life Magic'],['Heal — Minor','70 MP','Life Magic']],
    death:[['Grave Whisper','5 MP','Death Magic']],
    light:[['Healing Light','6 MP','Light Magic'],['Radiant Mark','4 MP','Light Magic']],
    dark:[['Shadow Veil','4 MP','Dark Magic']],
    celestial:[['Starfall Sigil','8 MP','Celestial Magic']],
    infernal:[['Hellbrand','7 MP','Infernal Magic']],
    blood:[['Blood Rite','4 HP','Blood Magic'],['Vein Thread','3 HP','Blood Magic']],
    chaos:[['Fracture Pulse','7 MP','Chaos Magic']],
    eldritch:[['Void Needle','6 MP','Eldritch Magic']],
    fae:[['Glamour Flicker','5 MP','Fae Magic']],
    fate:[['Thread Tug','6 MP','Fate Magic']],
    space:[['Step Between','8 MP','Space Magic']],
    spirit:[['Soul Echo','5 MP','Spirit Magic']],
    time:[['Moment Slip','7 MP','Time Magic']],
    abyssal:[['Deep Call','8 MP','Abyssal Magic']]
  };

  const basic = [
    ['Fire Magic','fire','#d12e23','Red','Bright ember red, occasionally flickers gold at edges.','Pyromancer'],
    ['Water Magic','water','#1e7fff','Blue','Oceanic blue, fluid and reflective with ripple-like shimmer.','Aquamancer'],
    ['Earth Magic','earth','#2f8b4a','Green','Deep moss green with earthy undertones.','Geomancer'],
    ['Air Magic','air','#9fdcff','Pale Blue','Soft sky hue; faint wisps of light trail movement.','Areomancer'],
    ['Life Magic','life','#ffd84d','Yellow','Vibrant sun-glow, pulses rhythmically like a heartbeat.','Biomancer'],
    ['Death Magic','death','#5b2c89','Purple','Dark purple with smoky black undertones.','Necromancer'],
    ['Light Magic','light','#fff7de','White','Radiant, glows softly even in daylight.','Auramancer'],
    ['Dark Magic','dark','#08080d','Black','Absorbs nearby light, faint violet sheen in the dark.','Noctomancer']
  ];

  const higher = [
    ['Celestial Magic','celestial','#ffd86b','Luminous Gold','Shimmering gold with starlit flecks; divine radiance.','Caelemancer'],
    ['Infernal Magic','infernal','#a30f16','Crimson Red','Deep red with black smoke veins; faint heat distortion.','Infernamancer'],
    ['Blood Magic','blood','#7b0000','Deep Red','Viscous red with subtle pulsation; darkens with age.','Sangramancer'],
    ['Chaos Magic','chaos','#8c8b86','Ashen Grey','Constantly shifting hue; static flickers like distortion.','Anarcomancer'],
    ['Eldritch Magic','eldritch','#00543d','Dark Emerald','Blackened green that swirls inward like a vortex.','Eldomancer'],
    ['Fae Magic','fae','#ff8fc7','Rose Pink','Warm pink, with shifting iridescence under light.','Glamomancer'],
    ['Fate Magic','fate','#7b1635','Wine Red','Deep maroon with streaks of metallic copper; unpredictable shimmer.','Destimancer'],
    ['Space Magic','space','#061a48','Midnight Blue','Dark blue with silver-white star-specks scattered through.','Astromancer'],
    ['Spirit Magic','spirit','#dfefff','Silver White','Ethereal glow, faintly translucent, leaves mist trails.','Psychomancer'],
    ['Time Magic','time','#b98b35','Bronze Gold','Flickers like sand in an hourglass, faint ticking shimmer.','Chronomancer'],
    ['Abyssal Magic','abyssal','#020713','Obsidian Blue','Deep black with abyssal blue undertones, pulses faintly like a heartbeat.','Nyhlomancer']
  ];

  const symbolSlugs = new Set(['air','blood','celestial','chaos','dark','death','earth','eldritch','fae','fate','fire','infernal','life','light','space','spirit','time','water']);

  function entry(tuple, group){
    const [name, slug, color, colourName, description, mancer] = tuple;
    return {
      name,
      slug,
      label:name.replace(/\s+Magic$/i, ''),
      group,
      color,
      cssColor:color,
      colourName,
      mancer,
      cls:`magic-${slug}`,
      image:symbolSlugs.has(slug) ? `assets/magic-elements/${slug}-spells.png` : 'assets/magic-elements/abyssal-spells.svg',
      desc:colourName,
      description,
      spells:spellSamples[slug] || []
    };
  }

  const groups = [
    { label:'Basic Elements', elements:basic.map(item => entry(item, 'Basic Elements')) },
    { label:'Higher Elements', elements:higher.map(item => entry(item, 'Higher Elements')) }
  ];
  const all = groups.flatMap(group => group.elements);
  all.filter(e=>e.image.endsWith('.png')).sort((a,b)=>a.slug.localeCompare(b.slug))
    .forEach((entry,tile)=>{entry.tile=tile;});
  const bySlug = Object.fromEntries(all.map(item => [item.slug, item]));

  function slugFor(value){
    const text = String(value || '').trim().toLowerCase();
    if(!text) return '';
    if(Object.hasOwn(bySlug,text)) return text;
    const clean = text.replace(/\s+magic$/i, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return Object.hasOwn(bySlug, clean) ? clean : '';
  }

  // The browser and the Compendium rules compiler read the same definitions.
  function names(values){
    return [...new Set([values].flat().flatMap(v=>String(v || '').split(/[,;\n]/))
      .map(value=>bySlug[slugFor(value.replace(/\s+\d+%.*$/, ''))]?.name).filter(Boolean))];
  }

  function raceProfile(entry){
    const meta=entry?.metadata || {};
    const profile=meta.affinityProfile || meta.affinity_profile || {};
    const innate=names(meta.racialMagicTypes || meta.racial_magic_types || meta.innateMagicTypes || meta.innate_magic_types);
    const fixed={};
    function setFixed(element,percent){
      const name=bySlug[slugFor(element)]?.name;
      if(name && percent!=null && Number.isInteger(Number(percent)) && percent>=0 && percent<=100)fixed[name]=Number(percent);
    }
    setFixed(profile.primary,profile.primaryPercent);
    setFixed(profile.opposite,profile.oppositePercent);
    const hints=[meta.magicAffinity || meta.magic_affinity || []].flat();
    for(const hint of hints){
      const match=String(hint).match(/^(.+?)\s+(\d+)\s*%$/);
      if(match)setFixed(match[1],match[2]);
    }
    // A descriptive affinity alone (e.g. Polaris Ursa) is not an access grant.
    const race=String(entry?.slug || entry?.title || '').toLowerCase();
    if(/\bundien\b/.test(race)){
      innate.push('Water Magic');
      if(/\bGain\s+100%\s+Water Magic Affinity\b/i.test((entry.body || '').replace(/\*/g,''))) setFixed('Water',100);
    }
    if(/\bpixie\b/.test(race)){
      const primary=profile.primary || Object.keys(fixed).find(k=>fixed[k]===100) || race.split(/[- ]/)[0];
      innate.push(...names(primary));
    }
    return {innate:[...new Set(innate)],fixed,hints};
  }

  function patronProfile(entry){
    const m=entry?.metadata || {};
    const essence=String(m.divineDomain || m.deityTitle || '').match(/^Essence of (.+)$/i)?.[1];
    const required=m.requiredMagicTypes || m.requiredMagicType || m.allowedMagicTypes || m.allowedElements;
    const allowed=names(required);
    return {associated:names([essence,m.associatedMagic,m.magicalElements,m.elements,m.magicType,allowed].flat()),
      restricted:required!=null,allowed};
  }

  const library = { groups, basic:groups[0].elements, higher:groups[1].elements, all, bySlug, slugFor,
    CLASS_MAGIC_CATEGORY_SLOTS, CLASS_MAGIC_REQUIRED, raceProfile, patronProfile,
    secondarySlots:category=>category==='magical-classes' ? 2 : 1 };
  if(typeof window!=='undefined')window.ASTERIA_MAGIC_LIBRARY=library;
  else if(typeof module!=='undefined')module.exports=library;
})();
