// Milestone 7.2.9: verify the final skill mastery implementation and
// the actual shipped Vite asset graph. Run this AFTER npm run build.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {skillEmblems,skillEmblemArtwork,temporarySkillEmblem} from '../src/art/skillEmblems.mjs';
import {MASTERY_RANKS,emblemPresentation} from '../src/art/skillEmblemRanks.mjs';
import {earnedSkillRank,skillAffinityCap} from '../src/state/skillProgressionModel.mjs';
import {recordTechniqueUsage,resetTechniqueRest,techniqueTargetRequirements,
  techniqueUsageRules,validateTechniqueTargets} from '../src/state/skillTechniqueModel.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const dist=join(root,'react-dist');
const fromRepo=path=>readFileSync(join(root,path),'utf8');

test('M7.2.9: all 154 canonical skill emblems and 1232 earned-rank presentations survive release',()=>{
  const file=fromRepo('data/compendium.js');
  const ids=[...new Set([...file.matchAll(/"id":"(skill:[^"]+)","title":/g)].map(hit=>hit[1]))].sort();
  assert.equal(ids.length,154,'canonical skill catalog changed unexpectedly');
  assert.deepEqual(Object.keys(skillEmblems).sort(),ids);
  assert.equal(MASTERY_RANKS.length,8);
  let variants=0;
  for(const id of ids)for(const [rankName,,modifier] of MASTERY_RANKS){
    const presentation=emblemPresentation({catalogId:id,rankName,maximumRank:1});
    assert.equal(presentation.rank[0],rankName);
    assert.equal(presentation.rank[2],modifier);
    assert.equal(skillEmblemArtwork(id),skillEmblems[id]);
    assert.notEqual(skillEmblemArtwork(id),temporarySkillEmblem);
    variants++;
  }
  assert.equal(variants,1232);
});

test('M7.2.9: earned ranks, affinity caps, recorded progress and technique selections remain unchanged',()=>{
  const character={
    skills:[{id:'skill:stealth',name:'Stealth',rankName:'Expert',rank:6}],
    skillProgress:{stealth:{rankName:'Expert',training:{successes:2,attempts:3},
      techniquesByRank:{Initiate:{id:'shadow-step',name:'Shadow Step'}}}},
    affinityRolls:{skills:{stealth:{locked:true,value:50,rank:'Journeyman'}}}
  };
  const before=structuredClone(character);
  assert.equal(earnedSkillRank(character,'Stealth').rankName,'Expert');
  assert.equal(earnedSkillRank(character,'Stealth').modifier,3);
  assert.equal(skillAffinityCap(character,'Stealth'),4);
  assert.deepEqual(character,before,'skill presentation must never mutate character history');
});

test('M7.2.9: technique targeting, cooldowns and long-rest recovery retain server-safe invariants',()=>{
  const rules=techniqueUsageRules({uses:1,reset:'short-rest',cooldownMs:1000});
  const clock={now:1000,sessionId:'session-1'};
  const usage=recordTechniqueUsage({},rules,clock);
  assert.equal(usage.count,1);
  assert.throws(()=>recordTechniqueUsage(usage,rules,{...clock,now:1100}),/uses remaining|cooling down/);
  const character={techniqueUsage:{'technique:stealth:shadow-step':usage}};
  const rested=resetTechniqueRest(character,'long');
  assert.equal(rested.techniqueUsage['technique:stealth:shadow-step'].count,0);
  assert.equal(rested.techniqueUsage['technique:stealth:shadow-step'].readyAt,0);
  assert.equal(character.techniqueUsage['technique:stealth:shadow-step'].count,1);
  const targetRule=techniqueTargetRequirements({targetMode:'self',requiredActorConditions:['focused']});
  const context={actorId:'a',targetIds:['a'],actorConditions:[{name:'Focused'}],
    targets:[{id:'a',conditions:[]}]};
  validateTechniqueTargets(targetRule,context);
  assert.throws(()=>validateTechniqueTargets(targetRule,{...context,targetIds:['b'],
    targets:[{id:'b',conditions:[]}]}),/only the user/);
  assert.throws(()=>validateTechniqueTargets(targetRule,{...context,actorConditions:[]}),/Required technique condition/);
});

test('M7.2.9: skill activation is connected in player, GM and server paths',()=>{
  const sources=[
    fromRepo('src/dashboards/SkillMasteryUI.jsx'),
    fromRepo('src/dashboards/CharacterWorkspaceTabs.jsx'),
    fromRepo('src/dashboards/UniversalCheckWorkspace.jsx'),
    fromRepo('functions/universalCheckCommands.mjs'),
    fromRepo('functions/nonCombatTechniqueActivation.mjs')
  ];
  assert.match(sources[0],/request-technique/);
  assert.match(sources[1],/requestContext=/);
  assert.match(sources[2],/approve-technique/);
  assert.match(sources[2],/resolve-technique/);
  assert.match(sources[3],/requestNonCombatTechnique/);
  assert.match(sources[4],/resolveOwnedTechnique/);
  assert.match(sources[4],/applyResourceChanges/);
  assert.match(fromRepo('src/styles/skill-mastery.css'),/prefers-reduced-motion/);
});

// Follow only assets reachable from the stable entry. Stale, intentionally
// preserved hashed chunks are allowed for already-running cached clients.
function currentAssetGraph(){
  assert.ok(existsSync(dist),'frontend assets have not been built');
  const entry='asteria-react-content-v2.js',visited=new Set(),javascript=[],styles=[];
  const visit=relative=>{
    assert.match(relative,/^(?:asteria-react-[a-zA-Z0-9_.-]+|assets\/[a-zA-Z0-9_.-]+)\.(?:js|css)$/);
    if(visited.has(relative))return;
    visited.add(relative);
    const path=join(dist,relative);
    assert.ok(existsSync(path),'Missing published Vite chunk or stylesheet: '+relative);
    const content=readFileSync(path,'utf8');
    assert.ok(content.length>0,'Empty published asset: '+relative);
    if(relative.endsWith('.css')){styles.push(content);return;}
    javascript.push(content);
    const references=[...content.matchAll(/["']\.\/([a-zA-Z0-9_./-]+\.(?:js|css))["']/g)];
    for(const match of references){
      if(/^(?:asteria-react-|assets\/)/.test(match[1]))visit(match[1]);
    }
  };
  visit(entry);
  return {visited,javascript,styles};
}
test('M7.2.9: built frontend has no missing referenced chunks and includes current activation screens',()=>{
  const {visited,javascript,styles}=currentAssetGraph();
  assert.ok(visited.size>=4,'Expected code-split player/GM frontend chunks');
  const code=javascript.join('\n');
  for(const marker of [
    'Request Technique Use','Approve technique use','Technique Request Approved',
    'Request Skill Use','Skill Rank Up','asteria-mastery-card'
  ])assert.ok(code.includes(marker),'Current published frontend is missing '+marker);
  assert.ok(styles.some(css=>css.includes('.asteria-mastery-gallery')),
    'Current published CSS is missing the mastery gallery');
});


test('M7.2.10: final acceptance gates cover keyboard, touch, reduced motion and shared dashboard cards',()=>{
  const cards=fromRepo('src/dashboards/SkillMasteryUI.jsx');
  const css=fromRepo('src/styles/skill-mastery.css');
  const player=fromRepo('src/dashboards/CharacterWorkspaceTabs.jsx');
  const gm=fromRepo('src/dashboards/GMDashboard.jsx');
  const layout=fromRepo('src/dashboards/CharacterDashboard.jsx');
  assert.match(cards,/role="button"/);
  assert.match(cards,/onDoubleClick=/);
  assert.match(cards,/onPointerUp=/);
  assert.match(cards,/onPointerCancel=/);
  assert.match(cards,/onKeyDown=/);
  assert.match(cards,/aria-label=/);
  assert.match(cards,/aria-pressed=/);
  assert.match(cards,/aria-busy=/);
  assert.match(cards,/rankAnimating\?/);
  assert.match(css,/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
  assert.match(css, /@container|@media\s*\(\s*max-width:/);
  assert.match(player,/MasterySkillCard/);
  assert.match(player,/MasterySkillWindow/);
  assert.match(gm,/SkillsSummary/);
  assert.match(gm,/skillInspector/);
  assert.match(layout,/SkillTechniqueOffers/);
});
test('M7.2.10: final server acceptance retains canonical ownership, GM adjudication and once-only usage',()=>{
  const command=fromRepo('functions/universalCheckCommands.mjs');
  const technique=fromRepo('functions/nonCombatTechniqueActivation.mjs');
  const combat=fromRepo('functions/combatCommands.mjs');
  const rest=fromRepo('src/state/characterSystems.mjs');
  const core=fromRepo('functions/coreCommands.mjs');
  assert.match(command,/attemptReceipt/);
  assert.match(command,/isCampaignGM/);
  assert.match(command,/isCampaignMember/);
  assert.match(command,/approveNonCombatTechnique/);
  assert.match(command,/resolveTechniqueOutcome/);
  assert.match(technique,/resolveOwnedTechnique/);
  assert.match(technique,/techniqueUsageState/);
  assert.match(technique,/recordTechniqueUsage/);
  assert.match(technique,/applyResourceChanges/);
  assert.match(technique,/tx\.update\(privateRef,patch\)/);
  assert.match(technique,/tx\.update\(actorRef,patch\)/);
  assert.match(combat,/validateTechniqueSelection/);
  assert.match(combat,/requireTechniqueEligibility/);
  assert.match(rest,/resetTechniqueRest\(next,type\)/);
  assert.match(core,/\'techniqueUsage\'/);
  assert.match(core,/processCharacterRest\(character,'short'/);
  assert.match(core,/processCharacterRest\(character,'long'/);
});
