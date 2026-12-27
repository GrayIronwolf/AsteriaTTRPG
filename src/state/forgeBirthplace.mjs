import {WEATHER_CONTINENTS} from './weatherEnvironmentModel.mjs';

export const TIERS=['realm','continent','territory','settlement'];
export const LABELS=['Realm','Continent','Kingdom or territory','Settlement'];
const text=value=>String(value || '').trim();
const key=value=>text(value).toLowerCase().replace(/[^a-z0-9]+/g,'-');
const tier=value=>{
  const id=key(value);
  if(/^(realm|plane|world)s?$/.test(id))return 0;
  if(/^continents?$/.test(id))return 1;
  if(/^(kingdom|territory|region|province|nation|district|empire)s?$/.test(id))return 2;
  if(/^(city|settlement|village|town|hamlet|capital|port|market|location)s?$/.test(id))return 3;
  return -1;
};

// Public reference names from Astria's calendar, the Compendium (Pixies,
// Light Court, Nethyros), and the project's realm index. A location entry
// supplies its own identifier and takes precedence over a path label.
export function worldCatalogue(entries=[],regions=[]){
  const rows=[];
  const add=(level,title,parent='',id='',description='')=>{
    title=text(title);
    if(!title || level<0)return '';
    const same=rows.find(node=>node.level===level && node.parent===parent && (node.id===id || key(node.title)===key(title)));
    if(same){
      if(description && !same.description)same.description=description;
      return same.id;
    }
    const node={level,title,parent,id:id || (parent?parent+'/':'')+TIERS[level]+'-'+key(title),description};
    rows.push(node);
    return node.id;
  };
  const registry=entries.filter(row=>row && !row.gmOnly && row.public!==false && row.metadata?.visibility!=='gm'
    && row.metadata?.gmOnly!==true && row.visibility!=='private' && row.visibility!=='gm');
  const records=registry.map(row=>{
    const meta=row.metadata||{};
    const level=tier(meta.locationType || meta.kind || meta.settlementType && 'settlement' || (row.type!=='location'?row.type:''));
    return {row,meta,level};
  }).filter(v=>v.level>=0).sort((a,b)=>a.level-b.level);
  const resolve=(value,level,parent)=>{
    if(Array.isArray(value))value=value[0];
    const label=typeof value==='object'?value?.title||value?.name||value?.id:value;
    const match=rows.find(node=>node.level===level && (node.id===label || node.parent===parent && key(node.title)===key(label)));
    return match?.id || add(level,label,parent,value?.id);
  };
  for(const {row,meta,level} of records){
    const path=row.categoryPath || [];
    const pathRealm=tier(path[0])===0?path[1]:'';
    const ancestry=[meta.realmId||meta.realm||pathRealm,meta.continentId||meta.continent,
      meta.kingdomId||meta.kingdom||meta.territoryId||meta.territory||meta.region];
    let parent='';
    for(let i=0;i<level;i++){
      const value=ancestry[i];
      if(!value || !text(value) || rows.some(node=>node.level<i && (node.id===parent || node.level===0) && key(node.title)===key(value)))continue;
      parent=resolve(value,i,parent);
    }
    const explicitParent=meta.parentId || row.parentId;
    if(explicitParent){
      if(!rows.some(r=>r.id===explicitParent && r.level<level))continue;
      parent=explicitParent;
    }
    add(level,row.title||row.name,parent,row.asteriaId||meta.asteriaId||row.id||row.slug,text(row.summary||meta.description));
  }
  const astria=add(0,'Astria');
  for(const realm of ['Empyrean','Nethyros','Avalon','Shadow Plane','The Gloom'])add(0,realm);
  for(const name of WEATHER_CONTINENTS)add(1,name,astria);
  // The static public trade atlas is deliberately separate from the GM's
  // mutable economy. Only use documented paths, never infer missing tiers.
  for(const r of regions){
    const [continent,territory]=text(r.region).split(/\s*\/\s*/);
    const found=rows.find(node=>node.level===1 && node.parent===astria && node.title===continent);
    if(!found)continue;
    const parent=territory?add(2,territory,found.id):found.id;
    add(3,r.name,parent,r.id);
  }
  return rows;
}

export function choices(nodes,place,level){
  const parents=TIERS.slice(0,level).map(key=>place[key]).filter(Boolean);
  const parent=parents.at(-1)||'';
  return nodes.filter(n=>n.level===level && n.parent===parent).sort((a,b)=>a.title.localeCompare(b.title));
}
export function setBirthplace(data,nodes,field,value){
  const current=data.birthplacePath||{};
  const index=TIERS.indexOf(field);
  if(field==='mode'){
    if(!['catalogue','custom','unknown',''].includes(value))return false;
    if(value==='custom' && !current.mode)data.customBirthplace=data.birthplace||'';
    data.birthplacePath={mode:value,realm:'',continent:'',territory:'',settlement:''};
  }else if(field==='custom'){
    if((current.mode|| (data.birthplace?'custom':''))!=='custom')return false;
    data.birthplacePath={...current,mode:'custom'};
    data.customBirthplace=value;
  }else{
    if(current.mode!=='catalogue' || index<0 || (value && !choices(nodes,current,index).some(n=>n.id===value)))return false;
    if(current[field]===value)return true;
    const next={...current,[field]:value};
    for(const key of TIERS.slice(index+1))next[key]='';
    data.birthplacePath=next;
  }
  const path=data.birthplacePath;
  data.birthplace=path.mode==='unknown'?'Unknown':path.mode==='custom'?data.customBirthplace||'':
    TIERS.map(k=>nodes.find(n=>n.id===path[k])?.title).filter(Boolean).reverse().join(', ');
  return true;
}
