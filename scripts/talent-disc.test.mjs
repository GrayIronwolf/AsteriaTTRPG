import test from 'node:test';
import assert from 'node:assert/strict';
import { DISK_TIERS, diskClassOrder, diskTierKind, talentDiskLayout } from '../src/state/talentDisk.mjs';
import { TALENT_TIER_LEVELS, talentTierUnlocked } from '../src/state/liveWorkspaceModel.mjs';
import { talentAssetBase, talentAssetUrl, talentDiskAssetStyles, talentNodeAssetStyles } from '../src/state/talentDiscAssets.mjs';

test('ten class and specialisation tier labels and levels',()=>{
  assert.equal(DISK_TIERS.length,10);
  assert.deepEqual(DISK_TIERS,['I','II','III','IV','V','VI','VII','VIII','IX','X']);
  assert.deepEqual(Object.values(TALENT_TIER_LEVELS),[1,10,20,30,40,50,60,70,80,90]);
  assert.equal(diskTierKind(5),'Class');
  assert.equal(diskTierKind(6),'Specialisation');
  for(const [tier,level] of Object.entries(TALENT_TIER_LEVELS)){
    assert.equal(talentTierUnlocked(level,Number(tier)),true);
    assert.equal(talentTierUnlocked(level-1,Number(tier)),false);
  }
  assert.equal(talentTierUnlocked(100,11),false);
});
test('primary class is always first',()=>{
  assert.deepEqual(diskClassOrder(['Ranger','Paladin'],{primaryClass:'Paladin'}),['Paladin','Ranger']);
  assert.deepEqual(diskClassOrder(['Ranger','Paladin'],{primaryClass:'Ranger'}),['Ranger','Paladin']);
  assert.deepEqual(diskClassOrder(['Druid'],{}),['Druid']);
});
test('all classes use the same existing responsive layout',()=>{
  for(const orientation of ['top','bottom']){
    const layout=talentDiskLayout([{id:'t1',maxRank:5}],430,orientation);
    assert.equal(layout.nodes[0].ranks.length,5);
    assert.ok(layout.height>0);
  }
});
test('artwork manifests fall back safely',()=>{
  assert.match(talentAssetBase('Chronomancer'),/classes\/mancer\/chronomancer\/$/);
  assert.match(talentAssetBase('Paladin'),/classes\/paladin\/$/);
  assert.equal(talentAssetUrl('/base/','../escape.png'),null);
  assert.deepEqual(talentDiskAssetStyles({assets:{}},'/base/',1),{});
  assert.deepEqual(talentNodeAssetStyles({assets:{}},'/base/',{id:'test'},5),{});
  assert.equal(talentDiskAssetStyles({assets:{tiers:{'tier-10':'tier10.webp'}}},'/base/',10)['--disk-art-background'],'url("/base/tier10.webp")');
  assert.equal(talentNodeAssetStyles({assets:{rankFrames:{'rank-05':'rank5.png'},talents:{'id-1':'t.png'}}},'/base/',{sourceId:'id-1'},5)['--disk-art-rank'],'url("/base/rank5.png")');
});
