import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SELF_TRAINING_DC, TEACHER_TRAINING_TABLE, ADVANCEMENT_RANKS,
  trainingRequirements, trainingRollStep
} from '../src/state/skillTrainingModel.mjs';

const targets=['Initiate','Apprentice','Journeyman','Adept','Expert','Master','Grandmaster'];

test('Milestone 2.1: all seven Self Training target DCs are approved',()=>{
  const expected=[9,10,11,12,14,16,18];
  for(let i=0;i<targets.length;i++){
    const current=ADVANCEMENT_RANKS[i];
    const rule=trainingRequirements(current,'self');
    assert.equal(SELF_TRAINING_DC[targets[i]],expected[i]);
    assert.deepEqual(rule,{mode:'self',next:targets[i],attempts:6,required:3,dc:expected[i]});
    assert.equal(trainingRollStep(current,'self',{},expected[i]-1).success,false);
    assert.equal(trainingRollStep(current,'self',{},expected[i]).success,true);
  }
  assert.equal(trainingRequirements('Grandmaster','self'),null);
});

test('Milestone 2.1: all seven Teacher Training gaps and attempt limits',()=>{
  const expected=[[3,5],[3,5],[4,4],[4,4],[5,3],[5,2],[6,1]];
  for(let i=0;i<targets.length;i++){
    const [attempts,gap]=expected[i];
    const rule=trainingRequirements(ADVANCEMENT_RANKS[i],'teacher');
    assert.deepEqual(TEACHER_TRAINING_TABLE[targets[i]],{attempts,gap});
    assert.deepEqual(rule,{mode:'teacher',next:targets[i],attempts,required:3,gap});
    assert.equal(trainingRollStep(ADVANCEMENT_RANKS[i],'teacher',{},8,8+gap).success,true);
    assert.equal(trainingRollStep(ADVANCEMENT_RANKS[i],'teacher',{},8,8+gap+1).success,false);
  }
  assert.equal(trainingRequirements('Grandmaster','teacher'),null);
});

test('Milestone 2.1: Self Training needs 3 consecutive successes and failure resets streak',()=>{
  let state={};
  for(const roll of [9,9,1,9,9,9]){
    state=trainingRollStep('Novice','self',state,roll);
  }
  assert.equal(state.attempts,6);
  assert.equal(state.successes,3);
  assert.equal(state.streak,3);
  assert.equal(state.completed,true);
  assert.equal(state.exhausted,false);
});

test('Milestone 2.1: failed Self Training cycles exhaust after six checks and restart cleanly',()=>{
  let state={};
  for(const roll of [9,9,1,9,9,1])state=trainingRollStep('Novice','self',state,roll);
  assert.equal(state.completed,false);
  assert.equal(state.exhausted,true);
  assert.equal(state.successes,0);
  assert.throws(()=>trainingRollStep('Novice','self',state,9),/cycle ended/);
  const reset=trainingRollStep('Novice','self',{},9);
  assert.equal(reset.attempts,1);
  assert.equal(reset.successes,1);
});

test('Milestone 2.1: Teacher Training counts non-consecutive successes',()=>{
  let state={};
  for(const [student,teacher] of [[8,12],[1,20],[8,12],[7,11]])
    state=trainingRollStep('Apprentice','teacher',state,student,teacher);
  assert.equal(state.attempts,4);
  assert.equal(state.successes,3);
  assert.equal(state.completed,true);
});

test('Milestone 2.1: failed teacher cycle resets all attempts and successes',()=>{
  let state={};
  for(const pair of [[1,20],[8,12],[1,20],[1,20]])
    state=trainingRollStep('Apprentice','teacher',state,...pair);
  assert.equal(state.exhausted,true);
  assert.equal(state.successes,1);
  const restarted=trainingRollStep('Apprentice','teacher',{},8,12);
  assert.equal(restarted.attempts,1);
  assert.equal(restarted.successes,1);
});

test('Milestone 2.1: Teacher Training never uses characteristic bonuses',()=>{
  const raw=trainingRollStep('Adept','teacher',{},8,12);
  assert.equal(raw.studentTotal,8);
  assert.equal(raw.teacherTotal,12);
  assert.equal(raw.success,false);
});

test('Milestone 2.1: training rejects invalid D20 rolls',()=>{
  for(const value of [0,21,2.5,NaN])
    assert.throws(()=>trainingRollStep('Novice','self',{},value),/Invalid student D20/);
  for(const value of [0,21,-1,NaN])
    assert.throws(()=>trainingRollStep('Novice','teacher',{},10,value),/Invalid teacher D20/);
});
