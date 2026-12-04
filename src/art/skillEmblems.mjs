import { combatEmblems } from './skillEmblemsCombat.mjs';
import { craftEmblems } from './skillEmblemsCraft.mjs';
import { worldEmblems } from './skillEmblemsWorld.mjs';

export const skillEmblems = Object.freeze({ ...combatEmblems, ...craftEmblems, ...worldEmblems });

// An uninscribed tablet identifies skills awaiting dedicated catalogue artwork.
export const temporarySkillEmblem = '<path d="M16 13h27l5 5v33H16zM21 20h13m-13 6h8m4 15v3m-4-9a5 5 0 1 1 8 4l-3 2"/>';

export function skillEmblemArtwork(skill) {
  const id = typeof skill === 'string' ? skill : skill?.catalogId || skill?.id;
  return Object.hasOwn(skillEmblems, id) ? skillEmblems[id] : temporarySkillEmblem;
}
