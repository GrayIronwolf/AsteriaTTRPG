import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync('js/asteria-gameplay-systems.js','utf8');
const start=source.indexOf('  function setCharacterCardColour(');
const end=source.indexOf('  function editForgedCharacter(',start);
function fixture(owned=true){
  const character={id:'hero',ownerUid:'owner',name:'Tharrnak',level:12,cardColour:'#79bce9',hp:[52,70],inventory:[{id:'sword',qty:1}],skills:{Survival:{rank:'Adept',affinityRoll:82}},character:{cardColour:'#79bce9',campaign:{id:'camp'},history:['earned advancement']}};
  const calls=[];
  const context={window:{chars:{hero:character},saveAccountState:()=>calls.push('account'),saveAsteriaState:()=>calls.push('state'),toast:()=>{}},accountCharacterIds:()=>owned?['hero']:[],safeCardColour:value=>/^#[0-9a-f]{6}$/i.test(value)?value:'#79bce9',saveState:reason=>calls.push(reason),render:()=>calls.push('render')};
  vm.createContext(context);vm.runInContext(source.slice(start,end),context);
  return {character,calls,change:context.setCharacterCardColour};
}
test('card colour change persists and re-renders without altering character or campaign data',()=>{
  const f=fixture();const original=structuredClone(f.character);
  assert.equal(f.change('hero','#cc9933'),true);
  assert.deepEqual(f.character,{...original,cardColour:'#cc9933',character:{...original.character,cardColour:'#cc9933'}});
  assert.deepEqual(f.calls,['account','state','character-card-colour','render']);
});
test('card colour controls cannot mutate a foreign character',()=>{
  const f=fixture(false);const original=structuredClone(f.character);
  assert.equal(f.change('hero','#cc9933'),false);
  assert.deepEqual(f.character,original);assert.deepEqual(f.calls,[]);
});
test('colour selector rules are in the loaded authoritative Forge stylesheet',()=>{
  const html=fs.readFileSync('index.html','utf8');
  const href=html.match(/href="(css\/asteria-forge-pages\.css)[^"]*"/);
  assert.ok(href,'Forge stylesheet is linked');
  const css=fs.readFileSync(href[1],'utf8');
  for(const selector of ['.forge-card-colour-settings','.forge-colour-settings','.forge-colour-preview','.forge-colour-wheel-label','.forge-colour-presets','.forge-colour-actions'])assert.ok(css.includes(selector),selector);
  assert.match(css,/border:3px solid color-mix\(in srgb,var\(--character-card-colour/);
  for(const file of ['css/styles.css','css/clean-compendium.css','css/asteria-modern-ui.css'])assert.doesNotMatch(fs.readFileSync(file,'utf8'),/\.forge-colour-settings\{|--forge-card-width:/);
});
