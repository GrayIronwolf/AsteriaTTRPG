import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {requestNewSkill,reviewNewSkill,closePendingSkillRequests} from '../src/state/skillAcquisitionModel.mjs';
import {grantNoviceSkill} from '../src/state/skillProgressionModel.mjs';

const skill={domain:'skill',id:'skill-athletics',title:'Athletics'};
const character=()=>({skills:[],skillProgress:{},skillAcquisitionRequests:[]});

test('Milestone 3: player can request a canonical unowned skill exactly once while pending',()=>{
  const c=character();
  const first=requestNewSkill(c,skill,'request-1','player-uid');
  assert.equal(first.skillName,'Athletics');
  assert.equal(first.status,'pending');
  assert.equal(first.requestedBy,'player-uid');
  assert.equal(c.skills.length,0);
  assert.throws(()=>requestNewSkill(c,skill,'request-2','player-uid'),/already pending/);
  assert.throws(()=>requestNewSkill(c,{domain:'item',title:'Athletics'},'request-3','player-uid'),/Invalid/);
});

test('Milestone 3: GM can approve and automatically grant Novice without a D20',()=>{
  const c=character();
  requestNewSkill(c,skill,'req-a','player-uid');
  const result=grantNoviceSkill(c,skill);
  const approved=reviewNewSkill(c,'req-a','approved','gm-uid');
  assert.equal(result.rankName,'Novice');
  assert.equal(c.skillProgress.athletics.rank,1);
  assert.equal(approved.status,'approved');
  assert.equal(approved.reviewedBy,'gm-uid');
  assert.throws(()=>reviewNewSkill(c,'req-a','approved','gm-uid'),/already been reviewed/);
});

test('Milestone 3: declined skill requests do not add skills',()=>{
  const c=character();
  requestNewSkill(c,skill,'req-a','player-uid');
  const declined=reviewNewSkill(c,'req-a','declined','gm-uid');
  assert.equal(declined.status,'declined');
  assert.equal(c.skills.length,0);
  assert.equal(c.skillProgress.athletics,undefined);
  requestNewSkill(c,skill,'req-b','player-uid');
  assert.equal(c.skillAcquisitionRequests.at(-1).status,'pending');
});

test('Milestone 3: direct GM grant closes duplicate pending requests without another rank',()=>{
  const c=character();
  requestNewSkill(c,skill,'req-a','player-uid');
  const learned=grantNoviceSkill(c,skill);
  closePendingSkillRequests(c,'athletics','gm-uid');
  assert.equal(learned.rank,1);
  assert.equal(c.skills.length,1);
  assert.equal(c.skillAcquisitionRequests[0].status,'approved');
  assert.equal(c.skillAcquisitionRequests[0].source,'gm-direct-grant');
  assert.throws(()=>grantNoviceSkill(c,skill),/already knows/);
});

test('Milestone 3: invalid request decisions and nonexistent requests fail',()=>{
  const c=character();
  assert.throws(()=>reviewNewSkill(c,'nonexistent','approved','gm'),/not found/);
  requestNewSkill(c,skill,'req-a','player-uid');
  assert.throws(()=>reviewNewSkill(c,'req-a','maybe','gm'),/Invalid/);
});

test('Milestone 3: server commands use authenticated GM permission and mirrored transaction',()=>{
  const code=readFileSync(new URL('../functions/commands.mjs',import.meta.url),'utf8');
  const permissions=readFileSync(new URL('../functions/characterPermissions.mjs',import.meta.url),'utf8');
  const start=code.indexOf('async function gmSkillAction');
  const end=code.indexOf('function trustedCustomItem',start);
  assert.ok(start>=0&&end>start);
  const body=code.slice(start,end);
  assert.match(body,/requireCampaignGM/);
  assert.match(body,/verifyOwnedLiveCharacter\(transaction,campaignId,characterId,character,refs,true\)/);
  assert.match(body,/writeLiveCharacter/);
  for(const action of ['reviewNewSkill','grantNewSkill']){
    assert.match(permissions,new RegExp('\\x27'+action+'\\x27'));
    assert.match(code,new RegExp(action+': \\(campaignId,characterId,'));
  }
});

test('Milestone 3: player and GM skill actions are connected through trusted service methods',()=>{
  const bridge=readFileSync(new URL('../js/firebase-auth.js',import.meta.url),'utf8');
  const service=readFileSync(new URL('../src/firebase/asteriaFirebaseService.js',import.meta.url),'utf8');
  const player=readFileSync(new URL('../src/dashboards/CharacterWorkspaceTabs.jsx',import.meta.url),'utf8');
  const gm=readFileSync(new URL('../src/dashboards/GMDashboard.jsx',import.meta.url),'utf8');
  for(const action of ['requestNewSkill','reviewNewSkill','grantNewSkill']){
    assert.match(bridge,new RegExp(action+': \\(\\.\\.\\.args\\) => callTrustedAction'));
    assert.match(service,new RegExp(action+': \\(campaignId,characterId,'));
  }
  assert.match(player,/Send Request to GM/);
  assert.match(gm,/Skill request approved/);
  assert.match(gm,/GM Skill Grant/);
});
