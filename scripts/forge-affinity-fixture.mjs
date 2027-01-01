// In-memory Firestore adapter for the real action in browser and VM tests.
// No test endpoint or client-side dice generator is bundled with the website.
import {randomUUID} from 'node:crypto';
import {forgeAffinity} from '../functions/forgeAffinity.mjs';
import canonical from '../data/compendium.js';
export function fixtureAffinity(entries=canonical.entries,uid='owner',die=()=>73){
  const store=new Map();
  const doc=path=>({path,collection:name=>({doc:key=>doc(path+'/'+name+'/'+key)})});
  const db={doc,runTransaction:run=>run({
    get:async ref=>({ref,exists:store.has(ref.path),data:()=>structuredClone(store.get(ref.path))}),
    set:(ref,data)=>store.set(ref.path,structuredClone(data))
  })};
  return (...args)=>forgeAffinity(db,uid,args,randomUUID(),entries,()=>Date.now(),die);
}

export async function bindTestAffinity(page,entries){
  const api=fixtureAffinity(entries,'player-demo');
  await page.exposeFunction('fixtureAffinity',(...args)=>api(...args));
  await page.evaluate(()=>{window.AsteriaFirebase.forgeAffinity=window.fixtureAffinity;});
}
