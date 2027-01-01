/* Character Forge cosmetics. No gameplay or account writes. */
(function(){
  'use strict';
  const list = value => Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.trim()) : [];
  const unique = values => [...new Set(values.filter(Boolean))];
  const clean = text => String(text ?? '').replace(/[*_`]/g,'').trim();
  const colours = {
    skin:['Pale','Rose','Sand','Tan','Brown','Umber','Deep Brown'],
    eye:['Blue','Teal','Green','Gold','Violet','Brown','Grey'],
    hair:['Black','Brown','Auburn','Blonde','Silver','White'],
    fur:['Black','Brown','Grey','White','Russet'],
    feather:['Black','White','Brown','Grey','Iridescent','Gold-tipped'],
    scale:['Emerald','Obsidian','Sand','Copper','Blue-black'],
    wing:[],chitin:[]
  };
  // Display approximations only. Store the exact authored colour name.
  const swatches = {
    pale:'#fae1cb',rose:'#d69e94',sand:'#dea981',tan:'#c17d55',brown:'#895539',umber:'#5b3827',
    'deep brown':'#35211d',black:'#1a1720',white:'#f5f5fb',green:'#65935c',gold:'#dfa637',
    blue:'#64b3eb',grey:'#9a9ea6',silver:'#c5cedb',teal:'#3c939f',auburn:'#98462e',
    blonde:'#e5c37a',violet:'#9862be',indigo:'#45408d',cyan:'#71f4ff',purple:'#88489a',
    charcoal:'#454551',ash:'#a29a92',emerald:'#258260',russet:'#9c4122',obsidian:'#27243b',
    copper:'#be7446',cream:'#f4e4c0',iridescent:'linear-gradient(120deg,#65d7d0,#b374bd,#f3c171)'
  };
  function paint(value){
    const key = value.toLowerCase();
    if(/^#[\da-f]{6}$/.test(key)) return key;
    const base = swatches[key] || swatches[key.split(/[\s-]+/).pop()];
    if(!base) return 'linear-gradient(130deg,#a3d5de,#8278b2,#f3d79a)';
    if(/dark|deep|midnight/.test(key)) return `color-mix(in srgb,${base},black 38%)`;
    if(/pale|light|ice/.test(key)) return `color-mix(in srgb,${base},white 36%)`;
    return base;
  }

  // Public Racial Features are also authored as nested Markdown lists.
  function featureBlocks(entry){
    const text = entry?.metadata?.racialFeaturesMarkdown || entry?.sections?.['Racial Features'] || '';
    const blocks = new Map();
    let current;
    for(const line of String(text).split(/\r?\n/)){
      const header = /^- ([^:]+):\s*$/.exec(line.replace(/[*_`]/g,''));
      if(header){
        current = {notes:[],colours:[],palette:false};
        blocks.set(header[1].trim().toLowerCase(),current);
      }else if(current && /^ {2}- /.test(line)){
        const value = clean(line.slice(4));
        current.palette = /^colou?r range:$/i.test(value);
        if(value && !current.palette && !value.endsWith(':')) current.notes.push(value);
      }else if(current?.palette && /^ {4}- /.test(line)){
        const value = clean(line.slice(6));
        if(!/^(often |some |may |can |sometimes )/i.test(value)) current.colours.push(...value.split(/\s*→\s*/));
      }
    }
    return blocks;
  }

  function range(source,unit,gender){
    if(Array.isArray(source) && source.length===2 && source.every(Number.isFinite)) source={min:source[0],max:source[1]};
    if(source && typeof source === 'object' && !Array.isArray(source)){
      if(source.min != null && source.max != null) source=`${source.min}–${source.max} ${unit}`;
      else source=source[gender] || source[String(gender).toLowerCase()] || Object.values(source);
    }
    const lines = (Array.isArray(source) ? source : [source]).map(clean).filter(Boolean);
    const selected = ['Male','Female'].includes(gender) && lines.filter(line=>line.toLowerCase().startsWith(gender.toLowerCase()+':'));
    const ranges = (selected?.length ? selected : lines).map(line=>{
      const match = line.match(/(\d+(?:\.\d+)?)\s*(cm|kg|m)?\s*(?:to|[-–—])\s*(\d+(?:\.\d+)?)\s*(cm|kg|m)?\b/i);
      if(!match) return null;
      const measure = (match[4] || match[2] || unit).toLowerCase();
      if(measure !== unit && !(measure==='m' && unit==='cm')) return null;
      const factor = measure==='m' ? 100 : 1;
      const min = Number(match[1])*factor, max = Number(match[3])*factor;
      return min>0 && max>=min ? {min,max} : null;
    }).filter(Boolean);
    if(!ranges.length) return null;
    return {min:Math.min(...ranges.map(v=>v.min)),max:Math.max(...ranges.map(v=>v.max)),unit};
  }

  const featureNames = {ears:'Ear shape',wings:'Wings',horns:'Horns',tail:'Tail',beak:'Beak',
    fins:'Fins',gills:'Gills',antennae:'Antennae',crest:'Crest',carapace:'Carapace',hands:'Hands',
    claws:'Claws',decay:'Decay',spectral:'Spectral details'};
  function options(race,gender=''){
    const meta = race?.metadata || {};
    const m = {...meta.familyAppearance,...meta,...meta.appearance};
    const blocks = featureBlocks(race);
    const family = [...(race?.categoryPath || []),m.secondaryCategory,m.racialFamily].filter(Boolean);
    const inFamily = pattern => family.some(value => pattern.test(value));
    const fur = m.hasFur ?? (blocks.has('fur') || inFamily(/^(?:ursa|canine|dog|fox|feline|hyena) races$/i));
    const feather = m.hasFeathers ?? (blocks.has('feathers') || inFamily(/^(?:bird|avian) races$/i));
    const scale = m.hasScales ?? (blocks.has('scales') || inFamily(/^reptilian races$/i));
    const hair = m.hasHair ?? (blocks.has('hair') || !(fur || feather || scale || m.hasChitin));
    const palettes = {};
    const permitted = {skin:m.hasSkin ?? (blocks.has('skin') || !(fur || scale || feather || m.hasChitin)),
      eye:m.hasEyes!==false,hair,fur,scale,feather,chitin:m.hasChitin,wing:m.hasWings};
    for(const key of Object.keys(colours)){
      const authored = m[key+'Colours'] ?? m[key+'_colours'] ?? m[key+'Colors'];
      const block = blocks.get(key) || blocks.get(key+'s');
      if(authored===false || permitted[key]===false && !authored && !block?.colours.length) continue;
      if(key==='hair' && !hair || key==='eye' && m.hasEyes===false || key==='skin' && m.hasSkin===false) continue;
      const choices = authored!==undefined ? list(authored) : block?.colours.length ? block.colours : permitted[key] ? colours[key] : [];
      if(choices.length) palettes[key+'_colour'] = unique(choices.map(clean));
    }
    const fields = {};
    const choices = (key,label,values) => {
      if(values!==false) fields[key] = {label,values:unique(list(values))};
    };
    choices('body_type','Body type',m.bodyTypes ?? m.body_types ?? (blocks.get('body')?.notes.length ? blocks.get('body').notes.slice(0,1) : ['Lean','Balanced','Broad','Athletic']));
    if(hair){
      choices('hair_style','Hair style',m.hairStyles ?? m.hair_styles ?? ['Loose','Braided','Cropped','Shaved','Tied back']);
      if(m.hasFacialHair!==false) choices('facial_hair','Facial hair',m.facialHairStyles ?? m.facial_hair_styles ?? ['None','Stubble','Moustache','Short beard','Long beard']);
    }
    choices('facial_features','Facial features',m.facialFeatures ?? m.facial_features ?? blocks.get('face')?.notes ?? ['Soft','Sharp','Weathered']);
    choices('markings','Markings',m.markings ?? blocks.get('markings')?.notes ?? []);
    // Keep the existing Forge's shared cosmetic controls. Use exact catalogue
    // families, never a match in arbitrary lore or GM notes.
    const familyFeatures = {};
    if(feather) Object.assign(familyFeatures,{beak:true,wings:true,claws:true});
    if(fur || scale) Object.assign(familyFeatures,{tail:true,claws:true});
    if(inFamily(/^fae races$/i)) familyFeatures.wings=true;
    if(inFamily(/^undead races$/i)) Object.assign(familyFeatures,{decay:true,spectral:true});
    const specials=m.specialFeatures || m.special_features || {};
    for(const [key,label] of Object.entries(featureNames)){
      if(specials[key]===false) continue;
      const flag=m['has'+key[0].toUpperCase()+key.slice(1)];
      if(flag===false) continue;
      const values = m[key+'Options'] ?? specials[key] ?? blocks.get(key)?.notes ?? flag ?? familyFeatures[key];
      if(values) choices('feature_'+key,label,values);
    }
    const lifespan = m.lifespan || m.lifeSpan || m.raceInfo?.stats?.Lifespan ||
      clean(String(race?.body || '').split(/^## GM Notes/m)[0]).match(/^lifespan:\s*([^\n]+)/im)?.[1]?.trim() || '';
    return {fields,palettes,lifespan,features:blocks.size>0 || Boolean(m.appearance || m.familyAppearance),
      height:range(m.heightRange || m.height_range || blocks.get('height range')?.notes,'cm',gender),
      weight:range(m.weightRange || m.weight_range || blocks.get('weight range')?.notes,'kg',gender)};
  }

  function artwork(race){
    const images = race?.images || race?.metadata?.images || {};
    return unique([race?.imagePath,race?.image,images.female,images.male,images.portrait,images.artwork,images.image,
      ...list(images.portraits),...list(race?.metadata?.portraits)].filter(value=>typeof value==='string' && /^(?:\.?\/?assets\/|https:\/\/)/i.test(value)));
  }

  function reconcile(d,next,previous){
    if((d.appearanceRace || d.raceSlug)===next.slug) return;
    d.appearanceRace=next.slug;
    const a=d.appearance, config=options(next,d.details.gender);
    const prior=previous && options(previous,d.details.gender);
    for(const key of Object.keys(a)){
      const value=a[key];
      if(key.endsWith('_colour') && Object.hasOwn(colours,key.slice(0,-7))){
        if(!config.palettes[key] || (!/^#[a-f\d]{6}$/i.test(value) && !config.palettes[key].includes(value))) delete a[key];
      }else if(key.startsWith('feature_') || ['body_type','hair_style','facial_hair','facial_features','markings'].includes(key)){
        const field = config.fields[key];
        const custom=prior?.fields[key] && !prior.fields[key].values.includes(value);
        if(!field || (!custom && field.values.length && !field.values.includes(value))) delete a[key];
      }
    }
    for(const key of ['height','weight']){
      const n=Number(a[key]), bounds=config[key];
      if(a[key] && (!n || bounds && (n<bounds.min || n>bounds.max))) delete a[key];
    }
    if(a.special_features){
      a.special_features = Object.fromEntries(Object.entries(a.special_features).filter(([name])=>config.fields['feature_'+name]));
    }
    // Implicit race art can be cropped without selecting a thumbnail first.
    if((a.portraitSource==='race' && !artwork(next).includes(a.portrait)) ||
      (!a.portrait && !d.editCharacterId)){
      for(const key of ['portrait','portraitSource','portraitCrop','portraitPosition']) delete a[key];
    }
  }

  function randomise(d,race){
    const config=options(race,d.details.gender), a=d.appearance;
    const pick=values=>values[Math.floor(Math.random()*values.length)];
    for(const [key,values] of Object.entries(config.palettes)) a[key]=pick(values);
    for(const [key,field] of Object.entries(config.fields)){
      if(field.values.length && !(a[key] && !field.values.includes(a[key]))) a[key]=pick(field.values);
    }
    for(const key of ['height','weight']){
      const bounds=config[key];
      if(bounds) a[key]=bounds.min+Math.floor(Math.random()*(Math.floor(bounds.max-bounds.min)+1));
    }
    a.scars=pick(['None','Minor','Notable']);
  }

  // Normalised focal point plus a non-destructive scale. Align the transform
  // origin with object-position so the crop cannot expose an empty edge.
  function crop(value){
    function limit(key,min,max,initial){
      const n=Number(value?.[key]);
      return Number.isFinite(n) ? Math.max(min,Math.min(max,Math.round(n))) : initial;
    }
    return {x:limit('x',0,100,50),y:limit('y',0,100,0),zoom:limit('zoom',100,300,100)};
  }
  function cropStyle(value){
    if(!value) return '';
    const {x,y,zoom}=crop(value), position=`${x}% ${y}%`;
    return `object-position:${position};transform-origin:${position};transform:scale(${zoom/100})`;
  }
  function frame(a,value){
    a.portraitCrop=crop(value);
    a.portraitPosition=`${a.portraitCrop.x}% ${a.portraitCrop.y}%`;
  }
  function setPortrait(a,url,source){
    a.portrait=url;
    a.portraitSource=source;
    frame(a);
  }

  const imageLimit=8*1024*1024;
  async function prepare(file){
    if(!file?.size || file.size>imageLimit) throw Error('Choose a non-empty portrait up to 8 MB.');
    const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
    const header=String.fromCharCode(...bytes);
    const type=header.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png' : header.startsWith('\xff\xd8\xff') ? 'image/jpeg' :
      header.startsWith('RIFF') && header.slice(8)==='WEBP' ? 'image/webp' : '';
    if(!type || type!==file.type) throw Error('Choose a valid PNG, JPEG or WebP image.');
    let image;
    try{ image=await createImageBitmap(file); }
    catch{ throw Error('The portrait could not be decoded. Choose another image.'); }
    try{
      if(!image.width || !image.height || image.width*image.height>40000000) throw Error('Choose a portrait of up to 40 megapixels.');
      const canvas=document.createElement('canvas');
      const ratio=Math.min(1,1600/Math.max(image.width,image.height));
      canvas.width=Math.max(1,Math.round(image.width*ratio));
      canvas.height=Math.max(1,Math.round(image.height*ratio));
      const ctx=canvas.getContext('2d');
      if(!ctx) throw Error('Image editing is unavailable in this browser.');
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.88));
      if(!blob?.size || blob.size>imageLimit || !['image/webp','image/png'].includes(blob.type)) throw Error('The portrait could not be optimised. Try a smaller file.');
      return blob;
    }finally{ image.close?.(); }
  }

  function imperial(key,value){
    const n=Number(value);
    if(!Number.isFinite(n)||n<=0) return '';
    if(key==='weight') return `${Math.round(n*2.20462)} lb`;
    const inches=Math.round(n/2.54);
    return `${Math.floor(inches/12)}′ ${inches%12}″`;
  }

  function description(a){
    return [a.height && `${a.height}${Number(a.height)?' cm':''}`,a.weight && `${a.weight}${Number(a.weight)?' kg':''}`,
      a.body_type, ...Object.keys(colours).map(key=>a[key+'_colour'] && `${a[key+'_colour']} ${key==='eye'?'eyes':key}`),
      a.hair_style,a.facial_hair && `Facial hair · ${a.facial_hair}`,a.facial_features,a.markings,a.scars && `Scars · ${a.scars}`,a.tattoos,
      ...Object.entries(a).filter(([key])=>key.startsWith('feature_')).map(([,value])=>value),a.distinguishing_features].filter(Boolean).join(' · ');
  }

  const icons={
    identity:'M12 2a5 5 0 1 1 0 10 5 5 0 1 1 0-10M3 22v-2c0-4 4-7 9-7s9 3 9 7v2Z',
    physical:'M1 12Q12 -3 23 12Q12 27 1 12ZM7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
    racial:'M12 0l2 8 7-5-5 7 8 2-8 2 5 7-7-5-2 6-2-6-7 5 5-7-8-2 8-2-5-7 7 5Z',
    portrait:'M1 3H23V21H1ZM3 5V19L9 11L13 15L16 12L21 19V5ZM13 9a2 2 0 1 0 4 0a2 2 0 1 0-4 0'
  };
  function heading(icon,title){
    return `<h3><svg aria-hidden="true" viewBox="0 0 24 24"><path fill-rule="evenodd" d="${icons[icon]}"/></svg>${title}</h3>`;
  }

  function render(d,race,{esc,portrait,card,busy,message}){
    const config=options(race,d.details.gender);
    const a=d.appearance, info=d.details;
    const art=artwork(race);
    const input=(key,label,placeholder='Optional')=>`<label class="identity-field">${label}<input data-phase3-appearance="${key}" maxlength="240" value="${esc(a[key])}" placeholder="${placeholder}"></label>`;
    const select=(key,label,values,identity=false)=>{
      const value=(identity ? info : a)[key] || '';
      const custom=value && !values.includes(value);
      if(!values.length) return input(key,label);
      return `<div class="identity-field"><label for="forge-${key}">${label}</label>
        <select id="forge-${key}" data-identity-select="${key}" data-scope="${identity?'details':'appearance'}">
          <option value="">Unset</option>${values.map(item=>`<option ${item===value?'selected':''} value="${esc(item)}">${esc(item)}</option>`).join('')}
          <option value="@custom" ${custom?'selected':''}>Custom…</option>
        </select>
        <input data-identity-custom="${key}" data-scope="${identity?'details':'appearance'}" aria-label="Custom ${label}" placeholder="${label}" value="${custom?esc(value):''}" maxlength="160" ${custom?'':'hidden'}>
        ${!custom && value.length>25 ? `<small>${esc(value)}</small>`:''}</div>`;
    };
    const option=key=>{
      const field=config.fields[key];
      return field ? select(key,field.label,field.values) : '';
    };
    const palette=([key,choices])=>{
      const label=key[0].toUpperCase()+key.slice(1,-7)+' colour';
      const value=a[key] || '';
      const hex=/^#[a-f\d]{6}$/i.test(value);
      return `<div class="identity-field identity-palette" role="group" aria-label="${label}">
        <span>${label}</span><div>
          ${choices.map(name=>`<button type="button" style="--paint:${paint(name)}" aria-label="${esc(name)}" title="${esc(name)}" aria-pressed="${value===name}" data-forge-swatch="${key}" data-value="${esc(name)}"></button>`).join('')}
          <label class="identity-picker" title="Custom ${label}" style="--paint:${hex?value:'transparent'}">${hex?'✓':'+'}<input type="color" aria-label="Custom ${label}" data-forge-colour="${key}" value="${hex?value:'#929baa'}"></label>
          <button type="button" data-forge-swatch="${key}" data-value="" aria-label="Clear ${label}" title="Clear ${label}">×</button>
        </div>
        <small data-forge-colour-name="${key}">${esc(value)}</small>
      </div>`;
    };
    const measure=(key,title,unit)=>{
      const value=a[key] ?? '';
      const numeric=String(value).match(/^\s*(\d+(?:\.\d+)?)\s*(?:cm|kg)?\s*$/i)?.[1] || '';
      return `<label>${title} (${unit})<input type="number" inputmode="decimal" min="0.01" step="any" placeholder="Optional" data-phase3-appearance="${key}" value="${numeric}">
        <span><small data-forge-range="${key}">${rangeLabel(config[key])}</small>
        <small data-forge-imperial="${key}">${esc(numeric ? imperial(key,numeric) : value)}</small></span></label>`;
    };
    const cropOptions=crop(a.portraitCrop);
    const control=(key,title)=>`<label><span>${title}</span>
      <input data-forge-frame="${key}" type="range" aria-label="${title}" min="${key==='zoom'?100:0}" max="${key==='zoom'?300:100}" value="${cropOptions[key]}" ${portrait?'':'disabled'}>
      <output>${cropOptions[key]}%</output></label>`;
    const alt=portrait ? `<img data-forge-framed src="${esc(portrait)}" style="${cropStyle(cropOptions)}" alt="Current portrait crop">` : '<span>No portrait selected</span>';
    const palettes=Object.entries(config.palettes);
    const primary=key=>['skin_colour','eye_colour','hair_colour'].includes(key);
    const raceArt=art.map((url,index)=>{
      const caption=url===race.images?.female?'Female':url===race.images?.male?'Male':`Artwork ${index+1}`;
      return `<button type="button" data-forge-art="${index}" aria-label="${caption} race portrait" aria-pressed="${portrait===url}" ${busy?'disabled':''}><img src="${esc(url)}" alt="">${caption}</button>`;
    }).join('');
    return `<section class="forge-appearance">
      <section class="identity-box identity-basics">${heading('identity','Character Identity')}
        <label class="identity-field"><span>Character name&nbsp;<b aria-hidden="true">*</b></span>
          <input required maxlength="80" autocomplete="off" data-phase3-detail="name" aria-label="Character name" value="${esc(info.name)}" placeholder="Required"></label>
        <label class="identity-field">Title or nickname<input data-phase3-detail="nickname" maxlength="80" value="${esc(info.nickname)}" placeholder="Optional"></label>
        <div class="identity-trio">
          <label>Age<input data-phase3-detail="age" maxlength="32" inputmode="numeric" value="${esc(info.age)}" placeholder="Years"></label>
          ${select('gender','Gender',['Female','Male','Non-binary','Unspecified'],true)}
          ${select('pronouns','Pronouns',['She / Her','He / Him','They / Them'],true)}
        </div>
        <small>Racial lifespan · ${esc(config.lifespan || 'Unavailable')}</small>
      </section>
      <section class="identity-box identity-physical">${heading('physical','Physical Appearance')}
        <div class="identity-measures">${measure('height','Height','cm')}${measure('weight','Weight','kg')}</div>
        ${option('body_type')}
        ${palettes.filter(([key])=>primary(key)).map(palette).join('')}
        ${option('hair_style')}${option('facial_hair')}
        ${select('scars','Scars',['None','Minor','Notable'])}
        ${input('tattoos','Tattoos / markings')}
        <label class="identity-field">Distinguishing features<textarea maxlength="1200" rows="2" data-phase3-appearance="distinguishing_features" placeholder="Optional">${esc(a.distinguishing_features)}</textarea></label>
      </section>
      <section class="identity-box identity-racial">${heading('racial','Race-Specific Features')}
        <small>${esc(race?.title || 'Race')} · ${config.features?'Traits and appearance':'General options · racial details unavailable'}</small>
        ${palettes.filter(([key])=>!primary(key)).map(palette).join('')}
        ${Object.keys(config.fields).filter(key=>key.startsWith('feature_')).map(option).join('')}
        ${option('facial_features')}${option('markings')}
        <details data-identity-notes><summary>Additional details</summary>
          ${input('clothing_style','Clothing style')}${input('voice_notes','Voice / accent')}
        </details>
      </section>
      <section class="identity-box identity-portrait">
        ${heading('portrait','Character Portrait')}
        <div class="identity-portrait-layout">
          <div class="identity-image">
            <div class="identity-frame"><div class="identity-crop-art">${alt}</div></div>
            ${art.length>1 ? `<div class="identity-art">${raceArt}</div>`:''}
          </div>
          <div class="identity-actions">
            <input hidden type="file" accept="image/jpeg,image/png,image/webp" data-forge-file aria-label="Choose portrait">
            <button type="button" class="forge-secondary" data-forge-upload ${busy?'disabled':''}>${a.portraitSource==='upload'?'Replace':'Upload'} Portrait</button>
            <button type="button" class="forge-secondary" data-forge-art="0" ${art.length && !busy?'':'disabled'}>${art.length?'Use Race Artwork':'Race art unavailable'}</button>
            <button type="button" class="forge-secondary" data-forge-reset-frame ${portrait?'':'disabled'}>Reset Crop &amp; Zoom</button>
            <button type="button" class="forge-secondary" data-phase3-random-appearance>Randomise Appearance</button>
            <small>PNG, JPEG or WebP · up to 8 MB</small>
          </div>
          <div class="identity-zoom">
            <h4>Crop &amp; Zoom</h4>${control('zoom','Zoom')}${control('x','Horizontal')}${control('y','Vertical')}
            <small>Drag the portrait or use the sliders. Appearance changes do not redraw the image.</small>
          </div>
          <div class="identity-sample"><h4>Character Card Preview</h4><div data-identity-card>${card}</div></div>
        </div>
        <progress data-forge-upload-progress aria-label="Portrait upload" max="100" ${busy?'':'hidden'}></progress>
        <p data-forge-upload-message role="status">${esc(message)}</p>
      </section>
    </section>`;
  }
  function rangeLabel(b){
    return b ? `${b.min}–${b.max} ${b.unit}` : 'Range unavailable';
  }
  function issue(race,details,art,portrait,uid,emulator=false){
    const name=details?.name;
    if(typeof name!=='string' || !name.trim() || name.trim().length>80)return 'Enter a character name of up to 80 characters.';
    for(const [field,max] of [['nickname',80],['gender',160],['pronouns',160],['age',32]]){
      const value=details[field] ?? '';
      if((typeof value!=='string' && !(field==='age' && Number.isFinite(value))) || String(value).length>max)
        return 'Check your '+field+'.';
    }
    if(!art || typeof art!=='object' || Array.isArray(art))return 'Check your appearance.';
    for(const key of ['height','weight']){
      if(art[key]!=='' && art[key]!=null && !(Number.isFinite(Number(art[key])) && Number(art[key])>0))
        return 'Height and weight must be positive or empty.';
    }
    const fields=options(race,details.gender).fields;
    if(Object.keys(art).some(key=>key.startsWith('feature_') && !fields[key]))
      return 'Check the appearance features for this race.';
    if(!portrait && !art.portrait)return '';
    const invalid='Choose race artwork or upload a portrait to your account.';
    if(typeof portrait!=='string' || art.portrait && art.portrait!==portrait)return invalid;
    if(artwork(race).includes(portrait) || race?.images?.symbol===portrait)return '';
    try{
      const url=new URL(portrait);
      const path=decodeURIComponent(url.pathname);
      const hosted=url.origin==='https://firebasestorage.googleapis.com' &&
        path.startsWith('/v0/b/asteria-ttrpg.firebasestorage.app/o/');
      const local=emulator && url.origin==='http://127.0.0.1:9199' &&
        path.startsWith('/v0/b/demo-asteria.appspot.com/o/');
      if((hosted || local) && uid &&
         path.split('/o/')[1]?.startsWith('users/'+uid+'/characters/draft-') &&
         /^\/v0\/b\/[^/]+\/o\/users\/[^/]+\/characters\/draft-[\w-]+\/gallery\/portrait-[\w-]+\.(png|webp)$/.test(path))
        return '';
    }catch{ /* Invalid portrait URL. */ }
    return invalid;
  }
  if(typeof module!=='undefined' && module.exports)module.exports={issue,artwork};
  if(typeof window!=='undefined')window.AsteriaForgeIdentity = Object.freeze({issue,options,artwork,reconcile,randomise,crop,cropStyle,frame,setPortrait,
    prepare,imperial,description,rangeLabel,render});

})();
