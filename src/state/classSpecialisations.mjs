import { characterClasses } from './characterClasses.mjs';

const key=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const slug=value=>String(value||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const allowed=record=>Array.isArray(record)?record.filter(row=>row && typeof row==='object' && (row.name||row.title) && (row.id||row.slug)):[];

export function classSpecialisationChoices(className,entries=[]) {
  const entry=entries.find(row=>String(row.type || row.metadata?.type).toLowerCase()==='class' &&
    [row.className,row.title,row.name,row.slug].some(value=>key(value)===key(className)));
  const values=entry?.metadata?.specialisations || entry?.metadata?.specializations ||
    entry?.specialisations || entry?.specializations || [];
  return allowed(values).map(row=>({id:String(row.id || row.slug),name:String(row.name || row.title),className}));
}
export function chosenSpecialisation(character,className) {
  const selected=character?.classSpecialisations || character?.classSpecializations || {};
  return selected[slug(className)] || null;
}
export function assertSpecialisationChoice(character,className,specialisationId,entries=[]) {
  if(!characterClasses(character).some(value=>key(value)===key(className))) throw new Error('This character does not have that class.');
  if(Number(character.level || 0)<50) throw new Error('Specialisations unlock at Level 50.');
  const existing=chosenSpecialisation(character,className);
  if(existing) throw new Error('This class already has a selected specialisation.');
  const choice=classSpecialisationChoices(className,entries).find(row=>row.id===specialisationId);
  if(!choice) throw new Error('That specialisation is not offered by the class definition.');
  return choice;
}
export function specialisationTalentAllowed(character,talent) {
  if(Number(talent?.tier || 1)<=5)return true;
  const chosen=chosenSpecialisation(character,talent.className);
  const required=talent?.specialisationId || talent?.metadata?.specialisationId || talent?.metadata?.specialisation ||
    talent?.metadata?.specializationId || talent?.metadata?.specialization;
  return Boolean(chosen && required && (key(required)===key(chosen.id) || key(required)===key(chosen.name)));
}
export function specialisationRewardMilestones(level) {
  return [50,60,70,80,90,100].filter(required=>Number(level||0)>=required);
}
