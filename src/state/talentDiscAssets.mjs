// Presentation-only assets. Missing manifests or artwork preserve the existing CSS disc.
const ROOT='/assets/talent-trees/classes/';
export function talentAssetSlug(name) {
  return String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
}
export function talentAssetBase(name) {
  const slug=talentAssetSlug(name);
  const mancers=new Set(['aeromancer','geomancer','pyromancer','aquamancer','biomancer','necromancer','auramancer','noctomancer','caelomancer','infernomancer','sangramancer','anarcomancer','endomancer','glamomancer','destimancer','astromancer','psychomancer','chronomancer','nihilomancer','arcanomancer']);
  return ROOT+(mancers.has(slug)?'mancer/':'')+slug+'/';
}
export function talentAssetUrl(base,path) {
  if(typeof path!=='string'||!path||path.startsWith('/')||path.includes('..')||/[:\\?#]/.test(path)||! /^[a-zA-Z0-9_./-]+$/.test(path))return null;
  return base+path;
}
export function talentDiskAssetStyles(manifest,base,tier) {
  const assets=manifest?.assets || {};
  const background=talentAssetUrl(base,assets.tiers?.['tier-'+String(tier).padStart(2,'0')] || assets.background);
  const frame=talentAssetUrl(base,assets.discFrame);
  return {
    ...(background?{'--disk-art-background':`url("${background}")`}:{}),
    ...(frame?{'--disk-art-frame':`url("${frame}")`}:{})
  };
}
export function talentNodeAssetStyles(manifest,base,talent,rank=0) {
  const assets=manifest?.assets || {};
  // Prefer stable canonical talent IDs; never derive or assign gameplay IDs from artwork.
  const record=assets.talents?.[talent.sourceId] || assets.talents?.[talent.id] || null;
  const file=typeof record==='string'?record:record?.image;
  const image=talentAssetUrl(base,file);
  const rankFrame=rank>0?talentAssetUrl(base,assets.rankFrames?.['rank-'+String(rank).padStart(2,'0')]):null;
  return {
    ...(image?{'--disk-art-talent':`url("${image}")`}:{}),
    ...(rankFrame?{'--disk-art-rank':`url("${rankFrame}")`}:{})
  };
}
export async function loadTalentAssetManifest(name,signal) {
  const base=talentAssetBase(name);
  const response=await fetch(base+'manifest.json',{signal});
  if(!response.ok)return null;
  const manifest=await response.json();
  return manifest && typeof manifest==='object' && manifest.assets && typeof manifest.assets==='object'?{manifest,base}:null;
}
