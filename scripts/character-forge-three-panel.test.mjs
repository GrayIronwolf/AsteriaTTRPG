import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const js=readFileSync(new URL('../js/asteria-gameplay-systems.js',import.meta.url),'utf8');
const css=readFileSync(new URL('../css/asteria-forge-pages.css',import.meta.url),'utf8');
test('creation shell is separate from gallery and includes shared regions',()=>{
  assert.match(js,/forgeMode !== 'hub' \? renderCharacterCreator\(\)/);
  for(const marker of ['forge-creation-nav','forge-creation-main','forge-creation-preview','forge-creation-footer','data-forge-live-preview','data-forge-save-draft']) assert.ok(js.includes(marker),marker);
  assert.match(css,/grid-template-columns:minmax\(175px/);
  assert.match(css,/@media\(max-width:700px\)/);
});
test('race families group across size categories',()=>{
  const start=js.indexOf('  function forgeRaceFamily(entry)');
  const end=js.indexOf('  function forgeRaceArt(',start);
  const context={entryPath:e=>e.categoryPath||[],entryCategory:()=> 'Other Races'};
  vm.runInNewContext(js.slice(start,end)+';this.families=forgeRaceFamilies;',context);
  const entries=[{categoryPath:['Medium Races','Elf Races'],title:'Ice Elf'},{categoryPath:['Small Races','Elf Races'],title:'Example'},{categoryPath:['Large Races','Ursa Races'],title:'Ursa'}];
  const groups=context.families(entries);
  assert.equal(groups.length,2);
  assert.equal(groups[0][0],'Elf Races');
  assert.equal(groups[0][1].length,2);
});
test('race continuation is guarded and resource formula reused',()=>{
  assert.match(js,/activeTab === 'Race' && delta > 0 && !forgeRaceFamilyReady\(d\)/);
  assert.match(js,/function renderForgeLivePreview/);
  assert.match(js,/window\.asteriaResourceMaxFromCharacteristic/);
});
