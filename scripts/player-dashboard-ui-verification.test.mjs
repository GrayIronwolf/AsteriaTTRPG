import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeCombatWorkspace} from '../src/dashboards/combat/combatWorkspaceLayoutModel.mjs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('canvas appearance options preserve the selected custom colour',()=>{
  for(const name of ['midnight','obsidian','slate','navy','black','custom']){
    const result=normalizeCombatWorkspace({canvasBackground:name,canvasCustomColor:'#29425D'});
    assert.equal(result.canvasBackground,name);
    assert.equal(result.canvasCustomColor,'#29425D');
  }
  assert.equal(normalizeCombatWorkspace({canvasBackground:'custom',canvasCustomColor:'invalid'}).canvasCustomColor,'#060D15');
});

test('player HUD characteristics use three columns, shared across menu routes',()=>{
  const css=read('src/styles/asteria-react.css');
  assert.match(css,/react-character-dashboard \.react-player-hud-information \.react-player-characteristic-grid\{\s*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css,/react-character-dashboard \.react-player-topbar\.react-player-cinematic-hud/);
  assert.match(css,/grid-template-rows:minmax\(190px,auto\)/);
  assert.match(css,/background-color:#060D15/);
});

test('player toolbar uses transparent vertical icon controls and quiet resize handles',()=>{
  const css=read('src/dashboards/combat/CombatCommandCentre.module.css');
  assert.match(css,/site-player-main-canvas.*?\.canvasActions\{[\s\S]*?flex-direction:column/);
  assert.match(css,/site-player-main-canvas.*?\.resizeHandle\{[\s\S]*?opacity:0/);
  assert.match(css,/data-background='custom'/);
});

test('canvas settings and add window have separate drawer modes',()=>{
  const jsx=read('src/dashboards/combat/CombatCommandCentre.jsx');
  assert.match(jsx,/setSidebarMode\('settings'\)/);
  assert.match(jsx,/setSidebarMode\('windows'\)/);
  assert.match(jsx,/sidebarMode==='settings'\?<details/);
  assert.match(jsx,/sidebarMode==='windows'\?<>/);
});

import {FRAME_THEMES, HIGHLIGHT_STYLES, normalizeWindowAppearance,
  parseColour, colourToHsv, hsvToColour, appearanceTokens} from '../src/dashboards/combat/windowAppearance.mjs';
import {defaultDashboardLayout, normalizeDashboardLayout} from '../src/state/dashboardLayoutModel.mjs';

test('window appearance upgrades old layouts and rejects invalid or unscoped data',()=>{
  const expected={theme:'gold',colour:'#9B4DFF',style:'Normal',intensity:50,swatches:[]};
  assert.deepEqual(normalizeCombatWorkspace().windowAppearance,expected);
  assert.deepEqual(normalizeWindowAppearance({theme:'bad',colour:'red',intensity:NaN,
    style:'url()',windowId:'armour',hidden:true}),expected);
  const next=normalizeCombatWorkspace({windowAppearance:{colour:'abf',swatches:['#123','#112233','red',null],
    intensity:-1},pinned:['controls','controls','invented']});
  assert.deepEqual(next.windowAppearance,{...expected,colour:'#AABBFF',swatches:['#112233'],intensity:0});
  assert.deepEqual(next.pinned,['controls']);
  assert.equal(normalizeWindowAppearance({intensity:120}).intensity,100);
  assert.equal(normalizeWindowAppearance({intensity:1.7}).intensity,2);
  assert.equal(normalizeWindowAppearance({swatches:FRAME_THEMES.map(t=>t.steel)}).swatches.length,8);
  for(const bad of ['0','#00aa','1234567','#ffffff00','##FFF','url(icon)','',undefined,[]])
    assert.equal(parseColour(bad),null);
});

test('RGB conversion preserves round trips, including greys, and never quantises to the palette',()=>{
  for(const r of [0,1,42,94,128,208,255]) for(const g of [0,1,125,252,255]) for(let b=0;b<=255;b++){
    const rgb='#'+[r,g,b].map(c=>c.toString(16).padStart(2,'0')).join('').toUpperCase();
    assert.equal(hsvToColour(colourToHsv(rgb)),rgb);
  }
  assert.equal(colourToHsv('#000000',73).h,73);
});

test('ten independently shaded materials, three effects and every intensity retain colour and layout',()=>{
  assert.equal(FRAME_THEMES.length,10);
  assert.equal(new Set(FRAME_THEMES.map(row=>row.metal)).size,10);
  assert.deepEqual(HIGHLIGHT_STYLES,['Normal','Pastel','Chrome']);
  for(const role of ['gm','player']){
    const previous=defaultDashboardLayout(role);
    const key=role+'Canvas',canvas=previous[key];
    canvas.canvasBackground='custom';canvas.canvasCustomColor='#0a3f47';canvas.focusMode=false;
    canvas.locked=[role==='gm'?'gmResources':'armour'];
    canvas.pinned=canvas.locked.slice();
    const original=structuredClone(previous);
    for(const {id:theme,metal} of FRAME_THEMES)for(const style of HIGHLIGHT_STYLES){
      const windowAppearance={theme,colour:'#126789',style,intensity:0,swatches:['#456789']};
      const candidate={...previous,[key]:{...canvas,windowAppearance}};
      const restored=normalizeDashboardLayout(JSON.parse(JSON.stringify(candidate)),role);
      assert.deepEqual(restored[key],candidate[key]);
      assert.deepEqual(previous,original);
      for(let intensity=0;intensity<=100;intensity++){
        const tokens=appearanceTokens(normalizeWindowAppearance({...windowAppearance,intensity}));
        assert.equal(tokens['--aw-metal'],metal);
        assert.equal(tokens['--aw-colour'],'#126789');
        assert.equal(tokens['--aw-power'],intensity/100);
      }
    }
  }
});
