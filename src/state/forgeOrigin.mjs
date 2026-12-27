import {gmRewardCurrencyLabel} from './gmRewardModel.mjs';

// The denomination is the existing inventory key. Only the server and the
// atomic initial save may turn this offer into spendable coins.
export const SOCIAL_CLASSES=Object.freeze([
  ['impoverished','Impoverished','copper',20,false,'Food and shelter were never certain.',['Beggar','Orphan','Refugee','Outcast','Street Urchin']],
  ['working','Working Class','silver',1,false,'Your household lived by daily labour.',['Farmhand','Labourer','Fisherman','Servant','Miner']],
  ['common','Common Class','silver',10,false,'Everyday trade and community shaped you.',['Farmer','Townsfolk','Sailor','Guard','Shopkeeper','Wanderer']],
  ['skilled','Skilled Class','silver',30,false,'A workshop, guild or school shaped your early life.',['Artisan','Scholar','Merchant','Physician','Guild Member','Guild Apprentice']],
  ['wealthy','Wealthy Class','gold',1,true,'Property or trade gave your family influence.',['Guildmaster','Landowner','Wealthy Merchant','Aristocrat']],
  ['upper','Upper Class','gold',20,true,'You grew up among court duties and family obligations.',['Noble','Royal Heir','High Aristocrat','Royal Household']]
].map(([id,name,key,amount,approval,description,backgrounds],art)=>Object.freeze({
  id,name,key,amount,approval,description,art,backgrounds:Object.freeze(backgrounds)
})));

export const STATUS=Object.freeze({
  'not-required':'Not Required','pending-campaign':'Pending Campaign Assignment',
  'pending-gm':'Pending GM Approval',approved:'Approved',declined:'Declined'
});
export const socialClass=id=>SOCIAL_CLASSES.find(row=>row.id===id);
export const coinArt={copper:'penny-copper',silver:'mark-silver',gold:'crown-gold'};
export function wealthLabel(offer){
  if(!offer)return 'Unselected';
  const name=gmRewardCurrencyLabel(offer.key);
  return offer.amount+' '+(offer.amount===1?name:name.replace(/Penny$/,'Pennies').replace(/(Crown|Mark)$/,'$1s'));
}
const slug=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
export function backgrounds(id,entries=[]){
  const group=socialClass(id);
  if(!group)return [];
  const publicRows=entries.filter(e=>!e.gmOnly && e.metadata?.visibility!=='gm' && (!e.domain || e.domain==='origin'));
  const options=group.backgrounds.map(title=>{
    const row=publicRows.find(e=>e.slug===slug(title) || e.title===title);
    return {slug:row?.slug||slug(title),title:row?.title||title,id:row?.id||'',description:row?.summary||''};
  });
  for(const row of publicRows){
    const key=slug(row.metadata?.socialClass||row.metadata?.social_class).replace(/-class$/,'');
    if(key===id && row.slug && !options.some(e=>e.slug===row.slug) && row.slug!=='custom'){
      options.push({slug:row.slug,title:row.title,id:row.id||'',description:row.summary||''});
    }
  }
  return [...options,{slug:'custom',title:'Custom Background',description:'',id:''}];
}
export function selectedBackground(d,entries){
  const opt=backgrounds(d.socialClass,entries).find(row=>row.slug===d.originSlug);
  return opt?.slug==='custom' ? {...opt,title:String(d.origin.customName||'').trim(),description:d.origin.customDescription||''} : opt;
}
export function chooseSocialClass(d,id,entries){
  if((d.editCharacterId && !d.pendingCreation) || !socialClass(id))return false;
  if(id!==d.socialClass && !backgrounds(id,entries).some(row=>row.slug===d.originSlug)){
    d.originSlug=d.backgroundSlug='';
  }
  d.socialClass=id;
  return true;
}
export function chooseBackground(d,key,entries){
  if((d.editCharacterId && !d.pendingCreation) || !backgrounds(d.socialClass,entries).some(row=>row.slug===key))return false;
  d.originSlug=d.backgroundSlug=key;
  return true;
}
export function originIssue(d,entries){
  if(d.editCharacterId && !d.pendingCreation)return '';
  if(!socialClass(d.socialClass))return 'Choose a social class.';
  const bg=selectedBackground(d,entries);
  if(!bg)return 'Choose a background for this social class.';
  if(!bg.title || bg.title.length>100)return 'Enter a background name of up to 100 characters.';
  return '';
}

export function offerFor(id){
  const group=socialClass(id);
  if(!group)return null;
  const {key,amount,approval}=group;
  return {version:1,socialClass:id,key,amount,status:approval?'pending-campaign':'not-required',granted:!approval};
}
export function initialWallet(id){
  const offer=offerFor(id);
  if(!offer)throw Error('Unknown starting wealth.');
  return offer.granted?{[offer.key]:offer.amount}:{};
}
export function displayWealth(record){
  const group=socialClass(record?.socialClass);
  if(!group || record.version!==1)return null;
  return {group,value:wealthLabel(group),status:STATUS[record.status]||'Unavailable',
    locked:!record.granted,available:record.granted?wealthLabel(group):'None'};
}
export function storyFields(d,entries){
  const bg=selectedBackground(d,entries);
  const data={...d.origin};
  if(!d.editCharacterId || d.pendingCreation){
    if(bg?.slug!=='custom'){
      delete data.customName;
      delete data.customDescription;
      delete data.customNotes;
    }
    if(bg?.id)data.backgroundId=bg.id;
    if(bg?.description)data.backgroundDescription=bg.description;
  }
  return data;
}

export const FAMILY=Object.freeze({
  mother:'Mother',father:'Father',siblings:'Siblings',partner:'Partner or spouse',
  children:'Children',guardians:'Guardians',additional:'Additional family members'
});
export const HISTORY=Object.freeze({
  upbringing:'Childhood and upbringing',history:'Significant life events',motivation:'Reason for adventuring',
  goals:'Personal goals',backstory:'Backstory',notes:'Additional background notes',
  personality:'Personality',ideals:'Ideals',flaws:'Flaws'
});
export function familyMembers(value){
  const rows=Array.isArray(value)?value:(value?[value]:[]);
  return rows.map(member=>member && typeof member==='object'?{...member}:{name:String(member||'')});
}
export function familySummary(value){
  return familyMembers(value).map(person=>[person.name,person.relationship,person.description].filter(Boolean).join(' · ')).filter(Boolean).join('\n');
}
export function storyFrom(sheet){
  const value=sheet?.backstory,sub=sheet?.character;
  const asStory=obj=>typeof obj==='string'?{backstory:obj}:obj||{};
  return {...asStory(sub?.backstory),...asStory(sub?.origin?.data),...asStory(value)};
}
