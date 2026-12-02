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
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {const original=window.setTimeout;window.setTimeout=(callback,delay,...args)=>original(callback,[500,3000,4000].includes(delay)?delay/10:delay,...args);})()`});
  await call('Page.navigate', {url: process.env.DEMO_URL || 'http://127.0.0.1:8099/'});
  await wait('Boolean(window.WalleCanvas && document.querySelector("#phase-graph"))');
  assert.equal((await state()).status, 'waiting');
  const tab=()=>evaluate(`document.querySelector('[data-graph-tab][aria-selected=true]').dataset.graphTab`);
  const clickTab=async key=>{
    const point=await evaluate(`(() => {const button=document.querySelector('[data-graph-tab=${key}]');button.scrollIntoView({block:'center',behavior:'instant'});const r=button.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
  };
  await evaluate(`document.querySelector('#learning-graph-preview').scrollIntoView({behavior:'instant'})`);
  await wait('WalleCanvas.walkthrough.status === "playing"');
  for(const task of ['unzip','buckle','coin']) {
    await evaluate(`WalleTaskStore.select('${task}');document.querySelector('#learning-graph-preview').scrollIntoView({behavior:'instant'})`);
    await clickTab('merge');
    assert.equal(await tab(),'merge');
    const mergeSteps=await evaluate(`WALLE_MERGING['${task}'].steps.length`);
    if(mergeSteps) {
      assert.equal(await evaluate(`document.querySelector('.merge-view').dataset.mergeStep`),'0');
      const seen=[];
      while(await tab()==='merge') {
        const step=await evaluate(`document.querySelector('.merge-view').dataset.mergeStep`);
        if(seen.at(-1)!==step)seen.push(step);
        await sleep(40);
      }
      assert.deepEqual(seen,await evaluate(`WALLE_MERGING['${task}'].steps.map((_,i)=>String(i))`));
    } else await wait(`document.querySelector('[data-graph-tab=branch]').getAttribute('aria-selected')==='true'`);
    assert.equal(await tab(),'branch','merging must continue into branches');
    await clickTab('timeline');
    assert.equal(await evaluate(`document.querySelector('.graph-timeline-chart').dataset.activeColumn`),'1');
    await wait(`Number(document.querySelector('.graph-timeline-chart').dataset.activeColumn)>1`);
    await clickTab('branch');
    assert.equal(await tab(),'branch');
    if(task!=='buckle') {
      assert.equal(await evaluate(`document.querySelector('.branch-view').dataset.case`),'0');
      const branchSeen=[];
      while(await tab()==='branch') {
        const step=await evaluate(`document.querySelector('.branch-view').dataset.decision+':'+document.querySelector('.branch-view').dataset.case`);
        if(branchSeen.at(-1)!==step)branchSeen.push(step);
        await sleep(40);
      }
      const expected=await evaluate(`WALLE_SITUATION_DETAILS['${task}'].decisions.flatMap(d=>d.alternatives.map((_,i)=>d.id+':'+i))`);
      assert.deepEqual(branchSeen,expected,'visit every decision/case, then loop');
    } else await wait(`document.querySelector('[data-graph-tab=timeline]').getAttribute('aria-selected')==='true'`);
    assert.equal(await tab(),'timeline');
    if(mergeSteps) {
      await clickTab('merge');
      await evaluate(`document.querySelector('.merge-step-picker button:last-child').click()`);
      await sleep(700);
      assert.equal(await tab(),'merge','manual inspection holds graph stage');
      await evaluate(`document.querySelector('[data-merge-play]').click()`);
      assert.equal(await tab(),'branch','Continue after final comparison advances');
      await clickTab('merge');
      assert.equal(await evaluate(`document.querySelector('[data-merge-play]').textContent`),'Pause','tab selection releases manual hold');
    }
    console.log(task+': tab seeking, ordered stage continuation, manual inspection and Continue PASS');
  }
  await evaluate('WalleCanvas.setPlaying(false)');
  const before=await evaluate('WalleCanvas.walkthrough.modules.analysis.cycle');
  await clickTab('branch');
  await sleep(600);
  assert.equal(await tab(),'branch');assert.equal((await state()).status,'paused');
  assert.equal(await evaluate('WalleCanvas.walkthrough.modules.analysis.cycle'),before);
  await evaluate('WalleCanvas.setPlaying(true)');
  await wait(`document.querySelector('.branch-view').dataset.case==='1'`);
  console.log('Global pause retained across selection; resume starts selected stage PASS');
  assert.deepEqual(errors, []);
} finally {
  ws?.close(); browser.kill('SIGTERM');
  if (browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(3000)]);
  if (browser.exitCode === null) {browser.kill('SIGKILL'); await new Promise(resolve => browser.once('exit', resolve));}
  await rm(profile, {recursive:true,force:true});
}
