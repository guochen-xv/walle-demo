// Run against an existing static server: DEMO_URL=http://127.0.0.1:8099/ node tests/merging-browser.mjs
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
  for (const task of ['unzip','buckle','coin']) {
    await evaluate(`WalleCanvas.setPlaying(false);WalleTaskStore.select('${task}');document.querySelector('#learning-graph-preview').scrollIntoView({behavior:'instant'});document.querySelector('[data-graph-tab=merge]').click()`);
    await sleep(80);
    const data = await evaluate(`WALLE_MERGING['${task}']`), steps = data.steps;
    assert.equal(await evaluate('document.querySelectorAll(".merge-step-picker [data-merge-step]").length'),steps.length);
    if (!steps.length) {
      assert.ok(await evaluate('document.querySelector(".merge-view .merge-single").textContent.includes("No merge comparisons")'));
      assert.equal(await evaluate('document.querySelectorAll(".merge-source").length'),data.groups.flatMap(g=>g.sources).length);
      assert.equal(await evaluate('document.querySelectorAll(".merge-source.merge-resolved").length'),0);
      console.log(task+': no comparisons; full neutral timeline retained PASS');
      continue;
    }
    const compared = data.groups.flatMap(g=>g.sources.map(s=>s.event_id)).sort();
    assert.deepEqual(await evaluate('[...document.querySelectorAll(".merge-source")].map(e=>e.dataset.sourceId).sort()'),compared);
    for (let index=0;index<steps.length;index++) {
      await evaluate(`document.querySelector('.merge-step-picker [data-merge-step="${index}"]').click()`);
      const shown=await evaluate(`(()=>{const h=document.querySelector('.merge-view');return {index:Number(h.dataset.mergeStep),outcome:h.querySelector('.merge-outcome').textContent,reason:h.querySelector('.merge-reason').textContent,sources:[...h.querySelectorAll('.merge-source[aria-pressed=true]')].map(e=>e.dataset.sourceId).sort(),results:[...h.querySelectorAll('[data-result-phase]')].map(e=>Number(e.dataset.resultPhase)),images:h.querySelectorAll('.merge-comparison img').length,lines:h.querySelectorAll('.merge-connections path').length}})()`);
      assert.equal(shown.index,index);
      assert.equal(shown.outcome,steps[index].decision==='merged'?'Merge':'Do not merge');
      assert.equal(shown.reason,steps[index].reason);
      assert.deepEqual(shown.sources,[...steps[index].sources].sort());
      assert.deepEqual(shown.results,steps[index].results);
      assert.equal(shown.lines,steps[index].sources.length);
      const colors=await evaluate(`(()=>{const result={};document.querySelectorAll('.merge-source').forEach(e=>result[e.dataset.sourceId]={group:e.dataset.mergeColorGroup||'',color:e.classList.contains('merge-resolved')?e.style.getPropertyValue('--merge-color'):''});return result})()`);
      const done = new Set(steps.slice(0,index+1).flatMap(s=>s.sources));
      assert.ok(Object.entries(colors).every(([id,value])=>Boolean(value.group)===done.has(id)), 'only completed comparisons get result colors');
      const phaseBySource = Object.fromEntries(data.groups.flatMap(g=>g.sources.map(s=>[s.event_id,g.phase])));
      for (const a of steps[index].sources) for (const b of steps[index].sources) {
        if (steps[index].decision==='merged' && phaseBySource[a]===phaseBySource[b]) assert.equal(colors[a].color,colors[b].color);
        if (steps[index].decision==='merged' && phaseBySource[a]!==phaseBySource[b]) assert.notEqual(colors[a].color,colors[b].color);
      }

      const held=await evaluate('document.querySelector(".merge-view").dataset.mergeStep');
      await sleep(100);
      assert.equal(await evaluate('document.querySelector(".merge-view").dataset.mergeStep'),held);
      for (const width of [1440,390]) {
        await call('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:false});
        assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'),task+': page overflow');
        assert.ok(await evaluate('(()=>{const p=document.querySelector(".graph-tab-panels"),a=p.querySelector(".graph-tab-panel:not([hidden])");return Math.abs(p.getBoundingClientRect().height-a.getBoundingClientRect().height)<2&&a.scrollHeight-a.clientHeight<2})()'),task+': natural height lost');
      }
    }
    await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
    await evaluate(`document.querySelector('.merge-step-picker [data-merge-step="0"]').click();document.querySelector('.merge-recorded-input').open=true;document.querySelector('#graph-tab-merge').scrollIntoView({behavior:'instant'})`);
    await sleep(400);
    const shot=await call('Page.captureScreenshot',{format:'png'});
    await writeFile('/tmp/merging-decisions-'+task+'.png',Buffer.from(shot.data,'base64'));
    await evaluate('WalleCanvas.setPlaying(true);document.querySelector("[data-graph-tab=merge]").click()');
    assert.equal(await evaluate('document.querySelectorAll(".merge-source.merge-resolved").length'),0,'comparison begins without precolored results');
    await wait('document.querySelectorAll(".merge-source.merge-resolved").length>0');
    await wait('document.querySelector(".merge-view").dataset.mergeStep==="1"');
    await evaluate('document.querySelector("[data-merge-play]").click()');
    const held=await evaluate('document.querySelector(".merge-view").dataset.mergeStep');
    await sleep(3200);
    assert.equal(await evaluate('document.querySelector(".merge-view").dataset.mergeStep'),held,'manual pause must hold');
    await evaluate('WalleCanvas.setPlaying(false)');
    console.log(task+': full timeline, cumulative phase colors, recorded attempts, evidence, outcomes, natural height and playback PASS');
  }
  // Isolated rejected-attempt fixture: production datasets contain accepted attempts only.
  await evaluate(`(()=>{const base=WALLE_MERGING.unzip,original=base.steps[0],ids=[original.left[0],original.right[0]],rows=ids.map(id=>base.groups.flatMap(g=>g.sources).find(s=>s.event_id===id));window.rejectionHost=document.createElement('div');rejectionHost.className='merge-view';document.body.append(rejectionHost);WALLE_MERGING.rejectionFixture={...base,groups:rows.map((s,i)=>({...base.groups[0],phase:i,sources:[s]})),steps:[{...original,sources:ids,left:[ids[0]],right:[ids[1]],decision:'not_merged',reason:'Fixture: different execution methods.',results:[0,1]}]};window.rejectionView=WalleMerging.create(rejectionHost,{id:'rejectionFixture',revision:base.revision},()=>{});})()`);
  assert.equal(await evaluate('rejectionHost.querySelector(".merge-outcome").textContent'),'Do not merge');
  assert.equal(await evaluate('rejectionHost.querySelectorAll(".merge-result").length'),2);
  assert.equal(await evaluate('rejectionHost.querySelectorAll(".merge-connections path").length'),2);
  await evaluate('rejectionHost.querySelector("[data-merge-step]").click()');
  const rejectedColors=await evaluate('[...rejectionHost.querySelectorAll(".merge-resolved")].map(e=>e.style.getPropertyValue("--merge-color"))');
  assert.equal(rejectedColors.length,2);
  assert.notEqual(rejectedColors[0],rejectedColors[1]);
  await evaluate('rejectionView.destroy();rejectionHost.remove()');
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await evaluate('document.querySelectorAll(".merge-step-picker [data-merge-step]")[0].click()');
  assert.deepEqual(errors, []);
  console.log('Rejected comparison keeps distinct results; reduced motion and no browser errors PASS');

} finally {
  ws?.close(); browser.kill('SIGTERM');
  if (browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(3000)]);
  if (browser.exitCode === null) {browser.kill('SIGKILL'); await new Promise(resolve => browser.once('exit', resolve));}
  await rm(profile, {recursive:true,force:true});
}
