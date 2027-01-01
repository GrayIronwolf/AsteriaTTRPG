// Shared by the Forge, its loopback fixture and the authenticated action.
// Derive Option B directly from gameplay. The seven magic bands are independent.
import {skillAffinityFromRoll} from './skillProgressionModel.mjs';
import {SKILL_RANKS} from './liveWorkspaceModel.mjs';
import {diceResult} from './diceRollModel.mjs';

const pad = n=>String(n).padStart(2,'0');
function bands(labelAt, modifierAt){
  const rows=[];
  for(let n=1;n<=100;n++){
    const label=labelAt(n);
    if(rows.at(-1)?.label!==label)rows.push({min:n,label,modifier:modifierAt(label,rows.length)});
    const row=rows.at(-1);
    row.max=n;
    row.range=pad(row.min)+'-'+pad(n);
  }
  return Object.freeze(rows.map(Object.freeze));
}
const magicLabels=['Novice','Initiate','Apprentice','Journeyman','Adept','Master','Grandmaster'];
export const charts=Object.freeze({
  skills:bands(n=>skillAffinityFromRoll(n).rank,label=>SKILL_RANKS.indexOf(label)-2),
  magic:bands(n=>magicLabels[[9,24,44,69,84,97,100].findIndex(max=>n<=max)],(_,i)=>i-2)
});
export function d100(input){
  if(typeof input==='string' && !/^(?:0?[1-9]|[1-9][0-9]|100)$/.test(input))return '';
  if(typeof input!=='number' && typeof input!=='string')return '';
  const value=Number(input);
  return Number.isInteger(value) && value>=1 && value<=100 ? value : '';
}
export function resultFor(item,faces){
  if(item.fixed!=null)return item.fixed;
  const dice=Array.from({length:item.mode?2:1},(_,i)=>d100(faces?.[i]));
  if(dice.includes(''))return '';
  return item.mode==='advantage'?Math.max(...dice):Math.min(...dice);
}
export function project(item,raw={}){
  const fixed=item.fixed!=null;
  const dice=fixed?[]:raw.dice || [];
  const value=resultFor(item,dice);
  const rank=charts[item.kind].find(row=>row.min<=value && row.max>=value);
  const identity=item.kind==='skills'?{catalogId:item.catalogId}:{elementId:item.elementId,
    racial:!!item.racial,patronClasses:item.patrons||[],mode:item.mode||''};
  return {...identity,key:item.key,kind:item.kind,title:item.title,source:item.source,
    ...(fixed?{fixed:true,rollSource:'racial'}:raw),
    affinityVersion:item.kind==='skills'?2:1,dice,value,locked:fixed || (!!raw.locked && value!==''),
    rank:fixed && value===0?'No affinity':rank?.label || 'Unrolled',
    rankModifier:rank?.modifier ?? 0,affinityRange:fixed?value+'%':rank?.range || '-'};
}
export function validRecord(item,record){
  if(!record?.locked)return false;
  if(item.fixed!=null)return !!record.fixed && record.value===item.fixed;
  if(record.fixed || d100(record.value)==='')return false;
  if(!record.rollId)return true; // Legacy drafts are checked again by the trusted action.
  return record.value===resultFor(item,record.dice) &&
    (item.kind==='skills'?record.catalogId===item.catalogId:record.elementId===item.elementId) &&
    charts[item.kind].some(r=>r.label===record.rank && record.value>=r.min && record.value<=r.max);
}

// A pending digital draw is reserved before it is returned to the browser.
// Adding Mancer to an ordinary roll can only supply the missing second die.
export function reserve(item,prior,input,requestId,die,now=Date.now()){
  if(item.fixed!=null)throw Error('This affinity is fixed.');
  const count=item.mode?2:1;
  const dice=[...(prior?.dice||[])];
  if(dice.length>=count)return prior;
  const missing=count-dice.length;
  const digital=input.method==='digital';
  const roll=digital?diceResult({pool:[{sides:100,count:missing}],modifier:0,
    label:('Forge · '+item.title+' affinity').slice(0,80)},die,now,requestId):null;
  const faces=roll?.results[0].faces || input.faces;
  if(!Array.isArray(faces) || faces.length!==missing || faces.some(v=>!Number.isInteger(v)||d100(v)==='') ||
    (!digital && input.method!=='manual'))throw Error('Enter a whole result from 1 to 100 for each die.');
  const rollSource=digital?'server-digital':'manual';
  return {...prior,rollId:requestId,rollSource:prior && prior.rollSource!==rollSource?'mixed':rollSource,
    ...(roll?{roll}:{}),...(prior?{firstRollId:prior.rollId,firstSource:prior.rollSource}:{}),
    dice:dice.concat(faces),originalD100:dice[0]??faces[0],rolledAt:now,locked:false};
}
export function confirm(raw){
  if(!raw?.rollId)throw Error('Record the dice before confirming.');
  return raw.locked?raw:{...raw,locked:true,confirmedAt:Date.now()};
}
