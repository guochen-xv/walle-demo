// Run against an existing static server: DEMO_URL=http://127.0.0.1:8099/ node tests/branching-browser.mjs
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
  for(const task of ['unzip','buckle','coin']) {
    await evaluate(`WalleTaskStore.select('${task}');document.querySelector('#learning-graph-preview').scrollIntoView({behavior:'instant'});document.querySelector('[data-graph-tab=branch]').click()`);
    await wait('WalleCanvas.walkthrough.status === "playing"');
    const count=await evaluate(`document.querySelectorAll('[data-branch-decision]').length`);
    assert.equal(count,{unzip:1,buckle:0,coin:3}[task]);
    if(!count){
      assert.equal(await evaluate(`document.querySelectorAll('.branch-state').length`),0);
      assert.ok(await evaluate(`document.querySelector('.branch-single').textContent.includes('No branch decision needed')`));
      assert.equal(await evaluate(`document.querySelectorAll('.branch-local-graph,.branch-single-route').length`),0);
      console.log(task+': single saved route PASS');continue;
    }
    for(let d=0;d<count;d++) {
      await evaluate(`document.querySelector('[data-branch-decision="${d}"]').click()`);
      const alternatives=await evaluate(`WALLE_SITUATION_DETAILS['${task}'].decisions[${d}].alternatives`);
      for(let a=0;a<alternatives.length;a++) {
        await evaluate(`document.querySelector('.branch-decision:not([hidden]) .branch-case-heading[data-branch-case="${a}"]').click()`);
        await sleep(80);
        const shown=await evaluate(`(() => {const panel=document.querySelector('.branch-decision:not([hidden])'),a=${a},card=panel.querySelector('[data-branch-evidence="'+a+'"]');return {
          choice:Number(document.querySelector('.branch-view').dataset.case),
          state:panel.querySelector('.branch-case-heading[aria-pressed=true]').dataset.branchCase,
          context:panel.querySelector('.branch-context').textContent,
          contextHeight:panel.querySelector('.branch-context').getBoundingClientRect().height,
          graphs:panel.querySelectorAll('.branch-local-graph,.branch-state,.branch-connectors').length,
          selected:card.classList.contains('is-selected'),condition:card.querySelector('.branch-condition').textContent,
          image:card.querySelector('img').getAttribute('src'),
          routes:[...card.querySelectorAll('.branch-next button b')].map(b=>b.textContent)
        }})()`);
        assert.equal(shown.choice,a);assert.equal(shown.state,String(a));assert.ok(shown.selected);
        assert.equal(shown.condition,alternatives[a].condition);assert.equal(shown.image,alternatives[a].image);
        assert.equal(shown.graphs,0);
        assert.ok(shown.contextHeight<80);
        const expected=await evaluate(`(()=>{const t=WalleTaskStore.current,d=WALLE_SITUATION_DETAILS['${task}'].decisions[${d}],p=t.phases.find(p=>p.sourceId===d.source_id);return p?'Classify the scene afterP'+String(p.id).padStart(2,'0'):'Classify the scene at task entry'})()`);
        assert.ok(shown.context.startsWith(expected),shown.context);
        if(task==='unzip'&&a===1)assert.deepEqual(shown.routes,await evaluate(`WalleTaskStore.current.phases.filter(p=>[6,7].includes(p.id)).map(p=>'P'+String(p.id).padStart(2,'0'))`));
        await evaluate(`document.querySelector('.branch-decision:not([hidden]) .branch-case-evidence.is-selected .branch-next p').click()`);
        assert.equal(await evaluate(`document.querySelector('[data-branch-play]').textContent`),'Continue');
      }
    }
    const held=await evaluate(`document.querySelector('.branch-view').dataset.case`);
    const analysisBefore=await evaluate(`WalleCanvas.walkthrough.modules.analysis.cycle`);
    await sleep(4200);
    assert.equal(await evaluate(`document.querySelector('.branch-view').dataset.case`),held);
    assert.ok(await evaluate(`WalleCanvas.walkthrough.modules.analysis.cycle>${analysisBefore}`),'other modules keep playing');
    await evaluate(`document.querySelector('[data-branch-play]').click()`);
    await wait(`document.querySelector('[data-graph-tab=timeline]').getAttribute('aria-selected')==='true'`);
    await evaluate(`document.querySelector('[data-graph-tab=branch]').click()`);
    await evaluate(`document.querySelector('[data-branch-decision="0"]').click()`);
    for(const width of [1440,1024,390]) {
      await call('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:false});await sleep(100);
      const layout=await evaluate(`(() => {const host=document.querySelector('.branch-view'),p=document.querySelector('#graph-tab-branch'),e=host.querySelector('.branch-decision:not([hidden]) .branch-saved-reason');return {overflow:host.scrollWidth-host.clientWidth,vertical:p.scrollHeight-p.clientHeight,bottom:e.getBoundingClientRect().bottom,panelBottom:p.getBoundingClientRect().bottom}})()`);
      assert.ok(layout.overflow<=1,JSON.stringify(layout));assert.ok(layout.vertical<=1,JSON.stringify(layout));assert.ok(layout.bottom<=layout.panelBottom+1);
    }
    await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1400,deviceScaleFactor:1,mobile:false});
    await evaluate(`document.querySelector('#learning-graph-preview').scrollIntoView({behavior:'instant'})`);
    await wait(`[...document.querySelectorAll('.branch-decision:not([hidden]) img')].every(i=>i.complete&&i.naturalWidth>0)`);
    const shot=await call('Page.captureScreenshot',{format:'png'});await writeFile('/tmp/branching-'+task+'.png',Buffer.from(shot.data,'base64'));
    console.log(task+': compact predecessor context, conditions/images, next steps, pause/resume and responsive natural height PASS');
  }
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await sleep(150);
  assert.notEqual((await state()).status,'playing');
  await evaluate(`document.querySelector('[data-branch-decision="1"]').click();document.querySelector('.branch-decision:not([hidden]) .branch-case-heading[data-branch-case="1"]').click()`);
  assert.equal(await evaluate(`document.querySelector('.branch-view').dataset.case`),'1');
  assert.equal(await evaluate(`document.querySelector('.branch-view').getAnimations({subtree:true}).length`),0);
  assert.deepEqual(errors, []);
} finally {
  ws?.close(); browser.kill('SIGTERM');
  if (browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(3000)]);
  if (browser.exitCode === null) {browser.kill('SIGKILL'); await new Promise(resolve => browser.once('exit', resolve));}
  await rm(profile, {recursive:true,force:true});
}
