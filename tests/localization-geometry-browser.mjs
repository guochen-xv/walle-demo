// Run against an existing static server: DEMO_URL=http://127.0.0.1:8099/ node tests/localization-browser.mjs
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

  const click=async selector=>{
    const point=await evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});b.scrollIntoView({block:'center',behavior:'instant'});const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});
    await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point});
  };
  await evaluate("WalleCanvas.setPlaying(false);WalleTaskStore.select('unzip');document.body.classList.add('motion-off')");
  const show = async (id, task='unzip', step='geometry') => {
    await evaluate(`WalleTaskStore.select('${task}')`);
    const node=await evaluate(`WalleTaskStore.current.graph.nodes.find(n=>n.kind==='action' && String(n.phase)==='${id}').id`);
    await click(`#learning-graph-result [data-graph-node="${node}"]`);
    await click(`[data-localization-step="${step}"]`);
  };
  for (const id of [5,7]) {
    await show(id);
    for (let sample=0; sample<3; sample++) {
      await click(`[data-localization-sample="${sample}"]`);
      for (const mode of ['detail','full']) {
        await click(`[data-localization-image="${mode}"]`);
        await wait("[...document.querySelectorAll('.geometry-views img')].every(i=>i.complete && i.naturalWidth>0)");
        assert.equal(await evaluate("document.querySelectorAll('.geometry-views img').length"),3);
        assert.equal(await evaluate("document.querySelector('.geometry-gallery').dataset.imageMode"),mode);
        assert.deepEqual(await evaluate("[...document.querySelectorAll('.geometry-views img')].map(i=>i.getAttribute('src'))"),await evaluate(`WALLE_LOCALIZATION.unzip.phases['${id}'].samples.filter(s=>s.gate==='geometry')[${sample}].camera_views.map(v=>v['${mode}'])`));
      }
    }
  }
  for(const [task,id,count] of [['unzip',0,2],['coin',1,2]]) {
    await show(id,task,'validation');
    assert.equal(await evaluate("document.querySelectorAll('.geometry-views img').length"),count);
    assert.equal(await evaluate("document.querySelectorAll('.validation-gallery').length"),1);
    await wait("[...document.querySelectorAll('.validation-gallery img')].every(i=>i.complete && i.naturalWidth>0)");
    await evaluate("document.querySelector('#control-overview').scrollIntoView({behavior:'instant',block:'start'})");
    const validationShot=await call('Page.captureScreenshot',{format:'png'});
    await writeFile('/tmp/localization-validation-'+task+'.png',Buffer.from(validationShot.data,'base64'));
    assert.equal(await evaluate("document.querySelectorAll('.validation-gallery [data-localization-image]').length"),0);
    await show(id,task,'rgb');
    assert.equal(await evaluate("document.querySelectorAll('.segmentation-gallery img').length"),2);
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.segmentation-gallery figcaption')].map(n=>n.textContent)"),['Input image','SAM segmentation']);
    await click('[data-localization-image=full]');
    await click('[data-localization-image=detail]');
  }
  await show(5);
  await click('[data-localization-sample="0"]');
  await click('[data-localization-image="detail"]');
  await click('.geometry-views [data-localization-preview]');
  await wait('Boolean(document.querySelector(".localization-preview[open]"))');
  await evaluate('document.querySelector(".localization-preview button").click()');
  assert.equal(await evaluate('document.querySelectorAll(".localization-preview[open]").length'),0);
  for(const width of [1440,1024,800,390]) {
    await call('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:false});
    const bounds=await evaluate(`(()=>{const b=document.querySelector('.localization-result-body'),g=document.querySelector('.geometry-gallery');return{overflow:document.documentElement.scrollWidth-innerWidth,body:b.scrollHeight-b.clientHeight,gallery:g.scrollWidth-g.clientWidth}})()`);
    assert.ok(bounds.overflow<=0 && bounds.body<2 && bounds.gallery<2,JSON.stringify({width,...bounds}));
  }
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
  await evaluate("document.querySelector('#control-overview').scrollIntoView({behavior:'instant',block:'start'})");
  await sleep(250);
  const shot=await call('Page.captureScreenshot',{format:'png'});
  await writeFile('/tmp/localization-geometry.png',Buffer.from(shot.data,'base64'));
  assert.deepEqual(errors,[]);
  console.log('Geometry: active stereo samples, both framing modes, preview dialog, and responsive layout PASS');

} finally {
  ws?.close(); browser.kill('SIGTERM');
  if (browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(3000)]);
  if (browser.exitCode === null) {browser.kill('SIGKILL'); await new Promise(resolve => browser.once('exit', resolve));}
  await rm(profile, {recursive:true,force:true});
}
