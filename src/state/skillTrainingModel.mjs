// Approved Asteria Skill Training rules. All dice are unmodified raw D20.
// Self Training requires three consecutive successes in a six-attempt cycle.
// Teacher Training requires three (not necessarily consecutive) successes
// within the target-rank attempt limit; an eligible trainer has at least
// the target rank, whether a player character or a supported NPC.
export const SELF_TRAINING_DC=Object.freeze({
  Initiate:9,Apprentice:10,Journeyman:11,Adept:12,
  Expert:14,Master:16,Grandmaster:18
});
export const TEACHER_TRAINING_TABLE=Object.freeze({
  Initiate:{attempts:3,gap:5},Apprentice:{attempts:3,gap:5},
  Journeyman:{attempts:4,gap:4},Adept:{attempts:4,gap:4},
  Expert:{attempts:5,gap:3},Master:{attempts:5,gap:2},
  Grandmaster:{attempts:6,gap:1}
});
export const ADVANCEMENT_RANKS=Object.freeze(['Novice','Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster']);
export const nextTrainingRank=rank=>ADVANCEMENT_RANKS[ADVANCEMENT_RANKS.indexOf(rank)+1]||null;

export function trainingRequirements(currentRank,mode){
  const next=nextTrainingRank(currentRank);
  if(!next)return null;
  if(mode==='self'){
    const dc=SELF_TRAINING_DC[next];
    return dc?{mode,next,attempts:6,required:3,dc}:null;
  }
  if(mode==='teacher'){
    const table=TEACHER_TRAINING_TABLE[next];
    return table?{mode,next,attempts:table.attempts,required:3,gap:table.gap}:null;
  }
  return null;
}

export function trainingRollStep(currentRank,mode,previous={},studentD20,teacherD20=0){
  const rule=trainingRequirements(currentRank,mode);
  if(!rule)throw new Error('Training is not available for this rank and method.');
  if(!Number.isInteger(studentD20)||studentD20<1||studentD20>20)
    throw new Error('Invalid student D20 roll.');
  if(mode==='teacher'&&(!Number.isInteger(teacherD20)||teacherD20<1||teacherD20>20))
    throw new Error('Invalid teacher D20 roll.');
  const attempts=Number(previous.attempts||0);
  const successes=Number(previous.successes||0);
  const streak=Number(previous.streak||0);
  if(attempts>=rule.attempts)throw new Error('Training cycle ended; begin a new training cycle.');
  const studentTotal=studentD20;
  const teacherTotal=mode==='teacher'?teacherD20:null;
  const success=mode==='self'?studentD20>=rule.dc:Math.abs(studentTotal-teacherTotal)<=rule.gap;
  const newStreak=mode==='self'?(success?streak+1:0):0;
  const newSuccesses=mode==='teacher'?successes+(success?1:0):newStreak;
  const completed=newSuccesses>=rule.required;
  const exhausted=!completed&&attempts+1>=rule.attempts;
  return {
    mode,currentRank,nextRank:rule.next,attempts:attempts+1,successes:newSuccesses,
    streak:newStreak,studentD20,teacherD20:mode==='teacher'?teacherD20:null,
    studentTotal,teacherTotal,success,completed,exhausted,rule
  };
}
