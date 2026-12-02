// Run against an existing static server: DEMO_URL=http://127.0.0.1:8099/ node tests/learning-animations-browser.mjs
import {spawn} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
const profile = await mkdtemp('/tmp/demo-animation-browser-');
const browser = spawn(process.env.CHROME || '/opt/google/chrome/chrome', [
  '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  '--remote-debugging-port=0', '--remote-allow-origins=*', '--autoplay-policy=no-user-gesture-required',
  '--window-size=1440,1100', '--user-data-dir=' + profile, 'about:blank'
], {stdio: 'ignore'});
let ws;
try {
  let port;
  for (let i = 0; i < 60; i++) {
    try {port = (await readFile(profile + '/DevToolsActivePort', 'utf8')).split('\n')[0]; break;} catch {await sleep(100);}
  }
  assert.ok(port, 'Chrome did not start');
  const tabs = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
  ws = new WebSocket(tabs.find(tab => tab.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {ws.onopen = resolve; ws.onerror = reject;});
  let id = 0;
  const pending = new Map(), errors = [];
  ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails);
    if (msg.id) {
      const request = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) request.reject(Error(JSON.stringify(msg.error))); else request.resolve(msg.result);
    }
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const next = ++id; pending.set(next, {resolve, reject}); ws.send(JSON.stringify({id: next, method, params}));
  });
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
    if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const state = () => evaluate('window.WalleCanvas.walkthrough');
  const wait = async expression => {
    for (let i = 0; i < 60; i++) {if (await evaluate(expression)) return; await sleep(100);}
    throw Error('Timed out: ' + expression);
  };
  await call('Runtime.enable'); await call('Page.enable');
  await call('Page.navigate', {url: process.env.DEMO_URL || 'http://127.0.0.1:8099/'});
  await wait('Boolean(window.WalleCanvas && document.querySelector("#phase-graph"))');
  assert.equal((await state()).status, 'waiting');
  for (const task of ['unzip', 'buckle', 'coin']) {
    await evaluate(`WalleTaskStore.select('${task}');document.querySelector('#parsing-module').scrollIntoView({behavior:'instant',block:'start'})`);
    await wait('WalleCanvas.walkthrough.status === "playing"');
    const start = await state(), y = await evaluate('scrollY');
    const phaseIds = await evaluate(`[...document.querySelectorAll('#semantic-phases [data-phase]')].map(b=>b.dataset.phase)`);
    const expectedIds = await evaluate(`(()=>{const t=WalleTaskStore.current,p=t.graph.paths[0];return [...new Set(t.graph.nodes.filter(n=>n.kind==='action'&&n.paths.includes(p.id)).sort((a,b)=>Number(a.level??a.phase)-Number(b.level??b.phase)).map(n=>String(n.phase)))]})()`);
    assert.deepEqual(phaseIds, expectedIds, task + ': phases not in demonstrated order');
    assert.equal(await evaluate(`document.querySelector('#semantic-phases [aria-pressed=true]').dataset.phase`), phaseIds[0]);
    await evaluate(`window.retainedSemanticButton=document.querySelector('#semantic-phases [data-phase]')`);

    const timeline = await evaluate(`(()=>{
      const events=[...document.querySelectorAll('[data-timeline-phase]')];
      const columns=[...new Set(events.map(e=>Number(e.dataset.timelineColumn)))].sort((a,b)=>a-b);
      const active=Number(document.querySelector('.graph-timeline-chart').dataset.activeColumn);
      const same=events.filter(e=>Number(e.dataset.timelineColumn)===active).map(e=>e.getAnimations()[0]);
      const current=events.find(e=>Number(e.dataset.timelineColumn)===active);
      const tick=document.querySelector('.graph-timeline-axis [data-timeline-column="'+active+'"]');
      const a=current.getBoundingClientRect(),b=tick.getBoundingClientRect();
      return {columns,active,synchronized:same.every(a=>a.effect.getTiming().duration===500&&a.effect.getTiming().delay===0),
        aligned:Math.abs(a.left+a.width/2-b.left-b.width/2)<2};
    })()`);
    assert.deepEqual(timeline.columns, timeline.columns.map((_,i)=>i+1), task+': timeline has empty state-only slots');
    assert.equal(timeline.active, timeline.columns[0]);
    assert.ok(timeline.synchronized && timeline.aligned, task+': shared time point not aligned '+JSON.stringify(timeline));

    const cuts = await evaluate(`(()=>{
      const clips=[...document.querySelectorAll('#coarse-clips button')];
      const current=document.querySelector('#coarse-clips [aria-pressed=true]');
      const upper=current?.getAnimations()[0];
      const panel=document.querySelector('#semantic-preview [data-preview-panel]:not([hidden])');
      const lower=panel.getAnimations()[0];
      return {count:clips.length,animated:upper?.effect.getKeyframes()[0].transform==='scaleX(0)',
        synchronized:upper?.startTime===lower?.startTime,
        futureHidden:clips.slice(1).every(c=>Number(getComputedStyle(c).opacity)===0),
        origins:clips.every(c=>getComputedStyle(c).transformOrigin.startsWith('0px'))};
    })()`);
    assert.ok(cuts.count && cuts.animated && cuts.synchronized && cuts.futureHidden && cuts.origins, task+': synchronized event reveal regression '+JSON.stringify(cuts));
    assert.ok(!('segmentation' in start.modules), 'UNDERSTAND must use one clock');

    assert.ok(Object.values(start.modules).every(m => m.playing), task + ': modules did not start together');
    await wait('[...document.querySelectorAll("#mini-episodes video")].every(v => !v.paused)');
    await sleep(6300);
    const after = await state();
    const graphStep = (after.modules.graph.cycle - 1) % (timeline.columns.length + 2);
    const graphTab = graphStep < timeline.columns.length ? 'timeline' : graphStep === timeline.columns.length ? 'merge' : 'branch';
    assert.equal(await evaluate(`Number(document.querySelector('.graph-timeline-chart').dataset.activeColumn)`), timeline.columns[Math.min(graphStep, timeline.columns.length - 1)], task+': timeline did not advance by column');
    assert.equal(await evaluate(`document.querySelector('[data-graph-tab][aria-selected=true]').dataset.graphTab`), graphTab, task+': timeline ended before all columns');
    const columnVisibility=await evaluate(`(()=>{const active=Number(document.querySelector('.graph-timeline-chart').dataset.activeColumn);return [...document.querySelectorAll('[data-timeline-phase]')].every(e=>{const column=Number(e.dataset.timelineColumn),alpha=Number(getComputedStyle(e).opacity);return column<active?alpha>.7:column>active?alpha<.2:alpha>.3})})()`);
    if (graphTab === 'timeline') assert.ok(columnVisibility, task+': timeline did not retain earlier and dim later events');

    assert.equal(await evaluate(`document.querySelector('#semantic-preview [data-preview-panel]:not([hidden])').dataset.previewPanel`), await evaluate(`document.querySelector('#semantic-phases [aria-pressed=true]').dataset.phase`), task + ': preview did not follow phase');
    assert.equal(await evaluate(`document.querySelector('#semantic-phases [aria-pressed=true] .semantic-phase-progress').getAnimations()[0].effect.getTiming().duration`), 1000);
    if(task==='unzip') {
      const timelineClip=await evaluate(`(()=>{const r=document.querySelector('#learning-graph-preview').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}})()`);
      const timelineShot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:timelineClip});
      await writeFile('/tmp/demo-timeline-columns.png',Buffer.from(timelineShot.data,'base64'));
      const clip=await evaluate(`(()=>{const r=document.querySelector('#refinement-module').getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}})()`);
      const shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip});
      await writeFile('/tmp/demo-semantic-phase-playback.png',Buffer.from(shot.data,'base64'));
    }

    assert.ok(Object.keys(start.modules).every(id => after.modules[id].cycle > start.modules[id].cycle), task + ': loops waited on each other');
    assert.ok(Math.abs(await evaluate('scrollY') - y) < 2, task + ': automatic animation scrolled the page');
    await evaluate(`document.querySelector('[data-graph-tab=branch]').click();document.querySelectorAll('[data-localization-step]')[document.querySelectorAll('[data-localization-step]').length-1].click()`);
    const controlPhase = await evaluate('document.querySelector("#learning-graph-result .selected").dataset.phaseKey');
    await evaluate(`[...document.querySelectorAll('#semantic-phases [data-phase]')].at(-1).click()`);
    assert.equal(await evaluate('document.querySelector("#learning-graph-result .selected").dataset.phaseKey'), controlPhase, task + ': analysis changed localization');
    const analysisPhase = await evaluate('document.querySelector("#semantic-phases [aria-pressed=true]").dataset.phase');
    await evaluate(`document.querySelectorAll('#learning-graph-result [data-graph-node]')[1].dispatchEvent(new MouseEvent('click',{bubbles:true}));`);
    assert.equal(await evaluate('document.querySelector("#semantic-phases [aria-pressed=true]").dataset.phase'), analysisPhase, task + ': localization changed analysis');
    // Pin the learning step after choosing a different phase.
    await evaluate(`document.querySelectorAll('[data-localization-step]')[document.querySelectorAll('[data-localization-step]').length-1].click()`);
    const pinned = await evaluate('document.querySelector("[data-localization-step][aria-selected=true]").dataset.localizationStep');
    await sleep(6200);
    assert.equal(await evaluate('document.querySelector("[data-graph-tab][aria-selected=true]").dataset.graphTab'), 'branch');
    assert.equal(await evaluate('document.querySelector("[data-localization-step][aria-selected=true]").dataset.localizationStep'), pinned);
    assert.equal((await state()).status, 'playing');
    // Finish the current sequence, then advance to the next (including wraparound).
    const pathCount = await evaluate('document.querySelectorAll("#sequence-switcher [data-path-index]").length');
    for (let i = 0; i < pathCount; i++) {
      await evaluate(`WalleCanvas.setPlaying(false);document.querySelectorAll('#sequence-switcher [data-path-index]')[${i}].click();[...document.querySelectorAll('#semantic-phases [data-phase]')].at(-1).click()`);
      await sleep(600);
      assert.equal(await evaluate('Number(document.querySelector("#sequence-switcher [aria-selected=true]").dataset.pathIndex)'), i, 'paused sequence advanced');
      await evaluate('WalleCanvas.setPlaying(true)');
      if (pathCount > 1) {
        await wait(`Number(document.querySelector('#sequence-switcher [aria-selected=true]').dataset.pathIndex) === ${(i + 1) % pathCount}`);
      } else {
        await wait(`document.querySelector('#semantic-phases [aria-pressed=true]')===document.querySelector('#semantic-phases [data-phase]')`);
      }
      await evaluate('WalleCanvas.setPlaying(false)');
      assert.equal(await evaluate(`document.querySelector('#semantic-preview [data-preview-panel]:not([hidden])').dataset.previewPanel`), await evaluate(`document.querySelector('#semantic-phases [data-phase]').dataset.phase`), 'next sequence did not start at its first phase');
    }
    await evaluate('WalleCanvas.setPlaying(true)');
    console.log(task + ': concurrent loops, videos, independent selections, pinned tabs and stable page PASS');
  }
  // Scroll inside the section must not pause; scrolling fully outside must freeze every loop.
  await evaluate(`window.dispatchEvent(new WheelEvent('wheel',{deltaY:80}));`);
  assert.equal((await state()).status, 'playing');
  await evaluate('window.scrollTo({top:0,behavior:"instant"})');
  await wait('WalleCanvas.walkthrough.status === "waiting"');
  const offscreen = await state();
  await sleep(6500);
  assert.deepEqual((await state()).modules, offscreen.modules);
  assert.ok(await evaluate('[...document.querySelectorAll("#mini-episodes video")].every(v=>v.paused)'));
  await evaluate(`document.querySelector('#skills-module').scrollIntoView({behavior:'instant'})`);
  await wait('WalleCanvas.walkthrough.status === "playing"');
  await evaluate('WalleCanvas.setPlaying(false)');
  assert.equal((await state()).status, 'paused');
  await evaluate('window.scrollTo(0,0)'); await sleep(100);
  await evaluate(`document.querySelector('#skills-module').scrollIntoView({behavior:'instant'})`); await sleep(100);
  assert.equal((await state()).status, 'paused');
  await evaluate('WalleCanvas.setPlaying(true);document.querySelector("#motion").click()');
  assert.equal((await state()).status, 'waiting');
  assert.ok(await evaluate(`[...document.querySelectorAll('#coarse-clips button')].every(c=>getComputedStyle(c).transform==='none'&&Number(getComputedStyle(c).opacity)===1)`), 'Motion off hid gripper events');
  await evaluate('document.querySelector("#motion").click()');
  assert.equal((await state()).status, 'playing');
  await call('Emulation.setEmulatedMedia', {features: [{name:'prefers-reduced-motion',value:'reduce'}]});
  await wait('WalleCanvas.walkthrough.status !== "playing"');
  await call('Emulation.setEmulatedMedia', {features: [{name:'prefers-reduced-motion',value:'no-preference'}]});
  await wait('WalleCanvas.walkthrough.status === "playing"');
  await evaluate('WalleCanvas.setPlaying(false);document.querySelector("#control-overview").scrollIntoView({behavior:"instant",block:"start"})');
  await sleep(800);
  const shot = await call('Page.captureScreenshot', {format:'png'});
  await writeFile('/tmp/demo-independent-learning-desktop.png', Buffer.from(shot.data, 'base64'));
  await call('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true});
  await evaluate('document.querySelector("#control-overview").scrollIntoView({behavior:"instant",block:"start"})');
  await sleep(300);
  assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Mobile overflow');
  const mobile = await call('Page.captureScreenshot', {format:'png'});
  await writeFile('/tmp/demo-independent-learning-mobile.png', Buffer.from(mobile.data, 'base64'));
  await evaluate('document.querySelector("[data-graph-tab=branch]").click()');
  assert.ok(await evaluate(`(()=>{const tabs=[...document.querySelectorAll('[data-graph-tab]')].map(t=>t.getBoundingClientRect());return tabs.every((r,i)=>!i||r.left>=tabs[i-1].right)})()`), 'Mobile graph tabs overlap');
  assert.deepEqual(errors, []);
  console.log('Section exit/re-entry, manual pause, motion preference, mobile layout and no browser errors PASS');
} finally {
  ws?.close(); browser.kill('SIGTERM');
  if (browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(3000)]);
  if (browser.exitCode === null) {browser.kill('SIGKILL'); await new Promise(resolve => browser.once('exit', resolve));}
  await rm(profile, {recursive:true,force:true});
}
