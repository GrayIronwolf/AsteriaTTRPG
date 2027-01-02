// Run after npm run build with the normal Playwright browser dependency.
// Use the application fixture and real production chunks, with no external requests.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
require('./local-static-server.js');
const origin='http://127.0.0.1:'+(process.argv[2]||8123);
const button=(node,name)=>node.getByRole('button',{name,exact:true});
const geometry=stage=>stage.locator('[data-canvas-window]').evaluateAll(nodes=>nodes.map(node=>[
  node.dataset.canvasWindow,...['x','y','w','h'].map(key=>node.style.getPropertyValue('--combat-'+key))
]));
const css=(node,key)=>node.evaluate((el,key)=>getComputedStyle(el).getPropertyValue(key).trim(),key);
const at=(node,key)=>node.getAttribute('data-'+key);

(async()=>{
  const {FRAME_THEMES}=await import('../src/dashboards/combat/windowAppearance.mjs');
  const browser=await chromium.launch({headless:true,args:['--no-sandbox'],
    ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH}:{})});
  for(const role of ['player','gm','combat']){
    const page=await browser.newPage({viewport:{width:1536,height:1024},hasTouch:true,reducedMotion:'reduce'});
    page.setDefaultTimeout(15000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const root=page.getByTestId(role==='combat'?'site-gm-combat-command-centre':'site-'+role+'-main-canvas');
    const stage=root.locator('[data-stage="combat-canvas-stage"]');
    const open=async()=>{
      await page.goto(origin+'/?reactFixture=1',{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>window.AsteriaReactMigration?.available);
      if(role==='player')await page.evaluate(()=>window.AsteriaReactMigration.openCharacter('demo-campaign','kael'));
      else await page.evaluate(()=>window.AsteriaReactMigration.openGM('demo-campaign'));
      if(role==='combat')await button(page,'Combat Command Centre').click();
      await stage.waitFor();
      await page.evaluate(()=>document.fonts.ready);
    };
    await open();
    // Record only layout save invocations. Leave fixture normalisation and subscribers intact.
    await page.evaluate(()=>{
      window.appearanceSaves=[];
      for(const name of ['updateCharacterDashboardPreferences','saveUserDashboardLayout']){
        const original=window.AsteriaFirebase[name];
        window.AsteriaFirebase[name]=function(...args){
          window.appearanceSaves.push(name);
          return original.apply(this,args);
        };
      }
    });
    const writes=()=>page.evaluate(()=>window.appearanceSaves.length);
    const initial=await geometry(stage);
    const streams=()=>page.evaluate(()=>window.AsteriaFirebase.getCanvasFixtureMetrics().streams.sort());
    const before=await streams();
    const launcher=button(root,'Window Appearance');
    const dialog=page.getByRole('dialog',{name:'Window Appearance'});
    const preview=dialog.getByRole('complementary',{name:'Live Preview'});
    const hex=dialog.getByLabel('Hex colour');
    const apply=button(dialog,'Apply Changes');
    const intensity=dialog.getByRole('slider',{name:'Highlight intensity'});
    const tools=root.getByTestId('site-combat-tools-toggle');
    const settings=async()=>{
      if(!await launcher.isVisible())await tools.click();
      await launcher.click();await dialog.waitFor();
    };
    assert.equal(await at(stage,'window-theme'),'gold');
    await settings();
    assert.equal(await hex.inputValue(),'#9B4DFF');
    assert.equal(await intensity.inputValue(),'50');
    assert.equal(await preview.locator('[data-sample]').count(),5);
    const materials=new Set();
    for(const theme of FRAME_THEMES){
      const choice=button(dialog,theme.name);
      await choice.click();
      assert.equal(await choice.getAttribute('aria-pressed'),'true');
      assert.equal(await at(preview,'window-theme'),theme.id);
      materials.add(await css(preview,'--aw-metal'));
      assert.equal(await at(stage,'window-theme'),'gold');
    }
    assert.equal(materials.size,10);
    const ring=dialog.locator('[class*="_ring_"]'), square=dialog.locator('[class*="_square_"]');
    await ring.tap({position:{x:82,y:7}});
    await square.tap({position:{x:45,y:37}});
    assert.notEqual(await hex.inputValue(),'#9B4DFF');
    for(const label of ['Hue','Saturation','Brightness']){
      const input=dialog.getByRole('slider',{name:label,exact:true});
      await input.press('Home');await input.press('ArrowRight');
      assert.equal(await input.inputValue(),'1');
    }
    const chip=button(dialog,'Choose #00B8A2');
    await chip.click();
    assert.equal(await hex.inputValue(),'#00B8A2');
    assert.equal(await css(chip,'background-color'),'rgb(0, 184, 162)');
    await hex.fill('#12FZ');
    assert.ok(await apply.isDisabled());
    await hex.fill('#129bc0');
    await button(dialog,'Save custom swatch').click();
    await button(dialog,'Reset highlight colour').click();
    assert.equal(await hex.inputValue(),'#9B4DFF');
    await button(dialog,'Choose #129BC0').click();
    for(const style of ['Pastel','Normal','Chrome']){
      await button(dialog,style).click();
      assert.equal(await at(preview,'highlight-style'),style);
      assert.equal(await css(preview,'--aw-colour'),'#129BC0');
    }
    await intensity.press('End');
    assert.equal(await css(preview,'--aw-power'),'1');
    await intensity.press('Home');
    assert.equal(await css(preview,'--aw-opacity'),'0');
    await intensity.press('ArrowRight');
    assert.equal(await intensity.inputValue(),'1');
    assert.equal(await writes(),0);
    await button(dialog,'Cancel').click();
    await dialog.waitFor({state:'detached'});
    await settings();
    assert.equal(await hex.inputValue(),'#9B4DFF');
    assert.equal(await at(preview,'window-theme'),'gold');
    await button(dialog,'Verdant Fae').click();
    await button(dialog,'Chrome').click();
    await hex.fill('#E631A8');
    await button(dialog,'Save custom swatch').click();
    await intensity.press('End');await intensity.press('ArrowLeft');
    for(const [width,height] of [[360,800],[390,844],[768,1024],[1024,768],[1440,900],[1920,1080],[1536,1024]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.offsetHeight<=innerHeight
        && el.querySelector('nav').parentElement.scrollWidth<=el.querySelector('nav').parentElement.clientWidth+1),
        'dialog overflow at '+width);
      assert.ok(await apply.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight));
      assert.equal(await intensity.inputValue(),'99');
      assert.equal(await hex.inputValue(),'#E631A8');
      if(width===390)await button(dialog,'Oceanic Sapphire').tap();
    }
    await button(dialog,'Verdant Fae').click();
    await apply.press('Enter');await dialog.waitFor({state:'detached'});
    assert.equal(await writes(),role==='combat'?0:1);
    await button(root,role==='combat'?'Close Combat Tools menu':'Close Dashboard Windows menu').click();
    assert.equal(await at(stage,'window-theme'),'fae');
    assert.equal(await at(stage,'highlight-style'),'Chrome');
    assert.equal(await css(stage,'--aw-power'),'0.99');
    assert.deepEqual(await geometry(stage),initial);
    assert.deepEqual(await streams(),before);
    const panels=stage.locator('[data-canvas-window]');
    const all=await panels.evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).getPropertyValue('--aw-metal')));
    assert.ok(all.length>1 && all.every(v=>v===all[0] && v!==''));
    const first=panels.first(),second=panels.nth(1);
    await first.locator('header strong').first().focus();
    assert.equal(await at(first,'window-active'),'true');
    const pin=first.locator('button[data-control="pin"]');
    await pin.click();assert.equal(await at(first,'pinned'),'true');
    await second.locator('header strong').first().focus();
    assert.equal(await at(second,'window-active'),'true');
    assert.equal(await at(first,'window-active'),'false');
    assert.ok(Number(await css(first,'z-index'))>Number(await css(second,'z-index')));
    await first.locator('button[data-control="unlock"]').click();
    assert.equal(await at(first,'locked'),'true');
    assert.equal(await first.locator('[data-resize-edge]').count(),0);
    assert.ok(await first.locator('[data-control="close"]').isDisabled());
    await first.locator('[data-control="lock"]').click();
    await first.locator('[data-control="minimise"]').click();
    assert.equal(await first.locator('[data-combat-scroll]').getAttribute('aria-hidden'),'true');
    await first.locator('[data-control="restore"]').first().click();
    await first.locator('[data-control="unpin"]').click();
    assert.deepEqual(await geometry(stage),initial);
    if(role==='combat')await open();
    await settings();
    assert.equal(await hex.inputValue(),'#E631A8');
    assert.equal(await intensity.inputValue(),'99');
    await button(dialog,'Remove selected swatch').click();
    await button(dialog,'Reset to Defaults').click();
    assert.equal(await at(preview,'window-theme'),'gold');
    await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
    assert.equal(await at(stage,'window-theme'),'fae');
    await settings();
    await button(dialog,'Reset to Defaults').click();await apply.click();await dialog.waitFor({state:'detached'});
    assert.equal(await at(stage,'window-theme'),'gold');
    assert.deepEqual(await geometry(stage),initial);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS',role,'appearance, controls, responsive layouts, saved geometry');
  }
  await browser.close();process.exit(0);
})().catch(error=>{console.error(error);process.exit(1);});
