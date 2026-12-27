import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import canonical from '../data/compendium.js';
import * as talentSystem from '../src/state/talentModel.mjs';
import {talentTierUnlocked} from '../src/state/liveWorkspaceModel.mjs';
import {dualPatronSheet,startClasses} from './character-forge-runtime.mjs';

const plain=value=>JSON.parse(JSON.stringify(value));
test('every playable class, filter and all five read-only tiers use the dashboard catalogue',()=>{
  const {api,click,writes,window}=startClasses(talentSystem);
  const classes=canonical.entries.filter(e=>e.domain==='class' && e.metadata.playable && !e.gmOnly);
  const d=api.draft();
  assert.equal((api.renderClassSelection(d).match(/data-phase3-class="/g)||[]).length,classes.length);
  api.handleInput({target:{dataset:{forgeClassCategory:''},value:'Religious Classes'}});
  const matches=classes.filter(e=>e.metadata.classCategory==='Religious Classes');
  assert.equal((api.renderClassSelection(d).match(/data-phase3-class="/g)||[]).length,matches.length);
  api.handleInput({target:{dataset:{phase3ForgeSearch:'class'},value:'cleri'}});
  assert.equal((api.renderClassSelection(d).match(/data-phase3-class="/g)||[]).length,1);
  let examined=0;
  for(const entry of classes){
    click({phase3Class:entry.slug});
    assert.equal(api.religiousClassSelections(d).length,Number(matches.includes(entry)));
    const talents=talentSystem.buildTalentCatalog({classSlug:entry.slug},canonical.entries);
    for(let tier=1;tier<=5;tier++){
      click({forgeTier:String(tier)});
      const html=api.renderClassSelection(d);
      assert.ok(html.includes('aria-labelledby="forge-tier-'+tier+'"'));
      const expected=talents.filter(t=>t.tier===tier);
      examined+=expected.length;
      for(const row of expected) assert.ok(html.includes('data-forge-codex="'+row.sourceId+'"'),row.id);
      assert.equal((html.match(/aria-label="Inspect /g)||[]).length,expected.length);
      assert.doesNotMatch(html,/data-(purchase|buy)|data-phase3-talent=/);
    }
  }
  assert.ok(examined>0);
  assert.equal(writes.length,0);
  assert.deepEqual(window.chars,{});
  assert.equal(talentTierUnlocked(0,1),false);
  assert.equal(talentTierUnlocked(1,1),true);
});

test('both slots change independently and invalid class lists fail even on direct save',async()=>{
  const {api,click,writes}=startClasses();
  const d=api.draft();
  api.navigateForge('Review');
  assert.equal(api.stage(),'Class');
  click({phase3Class:'fighter'});
  click({phase3ClassMode:'multi'});
  click({phase3Class:'fighter'});
  assert.ok(api.classSelectionIssue(d));
  click({phase3Class:'cleric'});
  click({forgeChange:'0'});
  click({phase3Class:'rogue'});
  assert.deepEqual([d.classSlug,...d.extraClassSlugs],['rogue','cleric']);
  click({forgeChange:'1'});
  click({phase3Class:'ranger'});
  assert.deepEqual([d.classSlug,...d.extraClassSlugs],['rogue','ranger']);
  click({phase3ClassMode:'single'});
  api.goForgeTab(1);
  assert.equal(api.stage(),'Appearance');
  assert.equal(d.extraClassSlugs.length,0);
  for(const [primary,extras] of [['',[]],['rogue',['rogue']],['rogue',['stale']],['rogue',['cleric','fighter']]]){
    Object.assign(d,{classSlug:primary,classMode:'multi',extraClassSlugs:extras});
    assert.ok(api.classSelectionIssue(d));
    await api.saveCharacterFromDraft();
    assert.equal(api.stage(),'Class');
    assert.equal(writes.length,0);
  }
});

test('pantheons are groups, gods are candidates, and GM gates apply on confirmation and restore',()=>{
  const catalogue=structuredClone(canonical);
  const gods=catalogue.entries.filter(e=>e.domain==='religion' && e.tags.includes('deity'));
  const [a,b,c,h]=gods.filter(e=>e.category===gods[0].category);
  a.metadata.restricted=true;
  b.metadata.allowedClasses=['paladin'];
  h.gmOnly=true;
  const {api,click}=startClasses(undefined,catalogue);
  click({phase3Class:'cleric'});
  api.goForgeTab(1);
  const d=api.draft(),item=api.activePatronClass(d);
  const groups=api.patronGroups();
  const all=groups.flatMap(g=>g.deities);
  assert.ok(all.some(e=>e.slug==='veloria-the-forge-saint'));
  assert.ok(!all.some(e=>e.slug==='old-iron-saints'||e.slug===h.slug));
  assert.equal(new Set(all.map(e=>e.id)).size,all.length);
  click({forgePantheon:a.category});
  for(const entry of [a,b,h,{slug:'unknown'}]){
    click({phase3ClassPatronCard:entry.slug});
    click({forgeConfirm:'cleric'});
    assert.equal(d.classPatrons.cleric,undefined);
    assert.equal(api.validPatron(item,entry.slug,d),false);
  }
  click({phase3ClassPatronCard:c.slug});
  assert.equal(api.religiousPatronIssues(d).length,1);
  click({forgeConfirm:'cleric'});
  assert.equal(api.religiousPatronIssues(d).length,0);
  d.classPatrons.cleric='stale';
  assert.ok(api.religiousPatronIssues(d).length);
});

test('shared and different patrons, staged review, switching, stale assignments and device drafts',()=>{
  const {api,click,window,writes}=startClasses();
  click({phase3Class:'cleric'});
  click({phase3ClassMode:'multi'});
  click({phase3Class:'paladin'});
  const group=api.patronGroups().find(g=>g.deities.length>2);
  const [a,b]=group.deities;
  api.goForgeTab(1);
  assert.equal(api.stage(),'Patron');
  assert.equal(api.religiousPatronIssues().length,2);
  click({phase3PatronClass:'cleric'});
  click({forgePantheon:group.name});
  click({phase3ClassPatronCard:a.slug});
  api.navigateForge('Appearance');
  api.goForgeTab(1);
  assert.equal(api.stage(),'Patron');
  assert.ok(api.persistForgeDraft());
  api.openCharacterForgeHub();
  api.startNewCharacterForge();
  const d=api.draft();
  assert.equal(api.stage(),'Patron');
  assert.equal(d.patronChoices.cleric.candidate,a.slug);
  assert.equal(d.classPatrons.cleric,undefined);
  click({forgeConfirm:'paladin'});
  assert.equal(d.classPatrons.paladin,undefined);
  click({forgeConfirm:'cleric'});
  assert.equal(api.activePatronClass(d).slug,'paladin');
  assert.equal(api.religiousPatronIssues(d).length,1);
  click({forgePantheon:group.name});
  click({phase3ClassPatronCard:a.slug});
  click({forgeConfirm:'paladin'});
  assert.deepEqual(plain(d.classPatrons),{cleric:a.slug,paladin:a.slug});
  assert.equal(api.religiousPatronIssues(d).length,0);
  click({phase3ClassPatronCard:b.slug});
  assert.equal(api.religiousPatronIssues(d).length,1);
  click({forgeConfirm:'paladin'});
  const before=JSON.stringify(d);
  const html=api.renderForgeLivePreview(d);
  assert.equal(JSON.stringify(d),before);
  assert.ok(html.includes(a.title) && html.includes(b.title));
  assert.ok(api.renderCharacterReview(true).includes(b.title));
  api.goForgeTab(1);
  assert.equal(api.stage(),'Appearance');
  api.navigateForge('Class');
  click({forgeChange:'1'});
  click({phase3Class:'sentinel'});
  assert.deepEqual(plain(d.classPatrons),{cleric:a.slug,sentinel:b.slug});
  click({phase3ClassMode:'single'});
  assert.deepEqual(plain(d.classPatrons),{cleric:a.slug});
  click({phase3Class:'fighter'});
  assert.deepEqual(plain(d.classPatrons),{});
  assert.ok(!api.forgeTabsForDraft(d).includes('Patron'));
  assert.equal(writes.length,0);
  assert.deepEqual(window.chars,{});
});

test('new sheets have zero purchases and retain both classes and patron records on edit',async()=>{
  const sheet=await dualPatronSheet(talentSystem);
  assert.equal(sheet.level,0);
  assert.ok(!Object.hasOwn(sheet.character.class.metadata,'talents'));
  assert.equal(sheet.character.class.metadata.role,'Healer and divine caster');
  assert.ok(Buffer.byteLength(JSON.stringify(sheet)) < 1024*1024);
  assert.deepEqual(talentSystem.characterClasses(sheet),['Cleric','Paladin']);
  assert.equal(sheet.classPatrons.length,2);
  assert.deepEqual(sheet.talents,{});
  assert.deepEqual(sheet.classTalents,[]);
  assert.deepEqual(sheet.spells,[]);
  assert.deepEqual(talentSystem.ownedTalents(sheet,talentSystem.buildTalentCatalog(sheet,canonical.entries)),[]);
  const {api,click,window,writes}=startClasses(talentSystem);
  Object.assign(sheet,{level:19,spells:[{name:'Historical spell'}],talents:{legacy:{rank:4}},classTalents:['legacy']});
  sheet.classPatrons[0].history=['GM event'];
  window.chars[sheet.id]=structuredClone(sheet);
  api.editForgedCharacter(sheet.id);
  api.navigateForge('Class');
  click({phase3ClassMode:'single'});
  click({phase3Class:'fighter'});
  api.navigateForge('Patron');
  click({forgeConfirm:'cleric'});
  const d=api.draft();
  assert.equal(d.classSlug,'cleric');
  assert.deepEqual([...d.extraClassSlugs],['paladin']);
  d.extraClassSlugs=['fighter'];
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,0);
  d.extraClassSlugs=['paladin'];
  d.details.name='Edited Vela';
  await api.saveCharacterFromDraft();
  assert.equal(writes.length,1);
  const result=plain(writes[0][1]);
  for(const key of ['classSlugs','secondaryClassSlugs','classPatrons','classInfo','talentClasses','talents','spells','classTalents','level'])
    assert.deepEqual(result[key],sheet[key],key);
  assert.deepEqual(result.character.class,sheet.character.class);
  assert.deepEqual(result.character.magic.classPatrons,sheet.character.magic.classPatrons);
});

test('an affinity type never populates the active spell list of a new character',()=>{
  const source=readFileSync('js/app.js','utf8');
  const sheet={forgeClassVersion:2,spells:[]};
  const context={v1721Actor:()=>sheet,v1722CurrentMagicAccess:()=>['fire'],asteriaSpellTabV1722:'all',
    v1722MagicDef:()=>({spells:[['Spark','5 MP','Fire']]})};
  runInNewContext(source.slice(source.indexOf('function v1722SpellCards('),source.indexOf('function v1722RenderSpellPanel(')),context);
  assert.equal(context.v1722SpellCards().length,0);
  sheet.spells=[{name:'Spark'}];
  assert.equal(context.v1722SpellCards().length,1);
  delete sheet.forgeClassVersion;
  sheet.spells=[];
  assert.equal(context.v1722SpellCards().length,1);
});
