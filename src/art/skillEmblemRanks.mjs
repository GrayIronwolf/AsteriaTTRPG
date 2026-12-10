// Presentation only: earned rank selects ornamentation, never affinity.
export const MASTERY_RANKS=Object.freeze([
  ['Novice','#92999E',-2],['Initiate','#B38C70',-1],
  ['Apprentice','#69A8A2',0],['Journeyman','#628FC8',1],
  ['Adept','#65BCA4',2],['Expert','#A68CCE',3],
  ['Master','#C9A65E',4],['Grandmaster','#E0D7B0',5]
].map(Object.freeze));
export const EMBLEM_EVOLUTION=Object.freeze([
  {rings:1,accents:0,runes:0,glow:0},
  {rings:1,accents:2,runes:0,glow:0},
  {rings:2,accents:4,runes:0,glow:0},
  {rings:2,accents:4,runes:4,glow:2},
  {rings:2,accents:6,runes:6,glow:3},
  {rings:3,accents:8,runes:8,glow:5},
  {rings:3,accents:12,runes:8,glow:7},
  {rings:4,accents:12,runes:12,glow:10}
].map(Object.freeze));
export const rankIndex=rank=>Math.max(0,MASTERY_RANKS.findIndex(r=>r[0].toLowerCase()===String(rank||'').toLowerCase()));
export function emblemPresentation(skill){
  const index=rankIndex(skill?.rankName);
  return {index,rank:MASTERY_RANKS[index],...EMBLEM_EVOLUTION[index]};
}
