// Skill techniques are sourced from the trusted canonical skill markdown.
// Nothing from the client may define, grant or replace technique effects.
export const SKILL_TECHNIQUE_RANKS=Object.freeze(['Novice','Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster']);
export function rankTechniqueOptions(body='',rank=''){
  if(!SKILL_TECHNIQUE_RANKS.includes(rank)||rank==='Novice')return [];
  const lines=String(body||'').split(/\r?\n/);
  const heading='### '+rank+' Techniques';
  const start=lines.findIndex(line=>line.trim().toLowerCase()===heading.toLowerCase());
  if(start<0)return [];
  const end=lines.findIndex((line,index)=>index>start&&/^#{1,3}\s/.test(line));
  const block=lines.slice(start+1,end<0?undefined:end);
  const choices=[];
  for(const line of block){
    const m=line.match(/^####\s+(.+)$/);
    if(m){
      const name=m[1].trim();
      if(!name||choices.some(x=>x.name===name))continue;
      choices.push({id:name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''),name,description:''});
    }else if(choices.length){
      const choice=choices[choices.length-1];
      choice.description+=(choice.description?'\n':'')+line;
    }
  }
  return choices.map(row=>({...row,description:row.description.trim()}));
}
export function randomTechniqueOffer(options=[],random=Math.random){
  if(!Array.isArray(options)||!options.length)return [];
  const pool=options.map(x=>({...x}));
  for(let i=pool.length-1;i>0;i--){
    const j=Math.floor(Math.max(0,Math.min(0.999999999,random()))*(i+1));
    [pool[i],pool[j]]=[pool[j],pool[i]];
  }
  const count=Math.min(pool.length,pool.length>=4?(random()<.5?3:4):pool.length);
  return pool.slice(0,count);
}
