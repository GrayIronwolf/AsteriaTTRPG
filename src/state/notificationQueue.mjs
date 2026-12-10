// FIFO notifications: a stable identity prevents duplicate delivery.
export function enqueueNotifications(queue,entries){
  const ids=new Set(queue.map(entry=>entry.id));
  return [...queue,...entries.filter(entry=>{
    if(!entry?.id||ids.has(entry.id))return false;
    ids.add(entry.id);return true;
  })];
}
export function dismissNotification(queue,id){
  return queue[0]?.id===id?queue.slice(1):queue;
}
export function skillRankNotifications(skillId,skillName,fromRank,toRank,hasTechnique){
  const base=JSON.stringify([skillId,toRank]);
  return [{id:'rank:'+base,type:'skill-rank',skillId,skillName,fromRank,toRank},
    ...(hasTechnique?[{id:'technique:'+base,type:'skill-technique',skillId,skillName,toRank}]:[])];
}

export const notificationStorageKey=scope=>'asteria:notifications:v1:'+scope;
export function readNotifications(storage,scope){
  try{
    const value=JSON.parse(storage.getItem(notificationStorageKey(scope))||'[]');
    return enqueueNotifications([],Array.isArray(value)?value.filter(entry=>entry&&typeof entry.id==='string'&&typeof entry.type==='string'):[]);
  }catch{return [];}
}
export function saveNotifications(storage,scope,queue){
  try{storage.setItem(notificationStorageKey(scope),JSON.stringify(queue));return true;}catch{return false;}
}
// Recover mandatory choices from the authoritative character, not local storage.
export function recoverSkillTechniques(queue,skills){
  const pending=skills.filter(skill=>skill.pendingTechnique?.rank===skill.rankName&&skill.pendingTechnique?.options?.length)
    .map(skill=>skillRankNotifications(skill.id,skill.name,null,skill.rankName,true)[1]);
  const ids=new Set(pending.map(entry=>entry.id));
  return enqueueNotifications(queue.filter(entry=>entry.type!=='skill-technique'||ids.has(entry.id)),pending);
}
