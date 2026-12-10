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
