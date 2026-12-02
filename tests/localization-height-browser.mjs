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

  await evaluate("WalleCanvas.setPlaying(false);document.body.classList.add('motion-off')");
  for(const width of [1440,1024,390]){
    await call('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:false});
    const heights=[];
    for(const task of ['unzip','buckle','coin']){
      await evaluate(`WalleTaskStore.select('${task}')`);
      const phases=await evaluate('WalleTaskStore.current.situation?.phases||WalleTaskStore.current.phases');
      for(const phase of phases){
        const steps=await evaluate(`WalleLocalization.steps(WalleTaskStore.current,${JSON.stringify(phase)}).steps`);
        for(const [step] of steps){
          await evaluate(`WalleLocalization.render(WalleTaskStore.current,${JSON.stringify(phase)},{step:'${step}',animate:false})`);
          const r=await evaluate(`(()=>{const h=document.querySelector('#control-overview'),b=document.querySelector('.localization-result-body'),a=b.querySelector('aside');return{height:h.getBoundingClientRect().height,body:b.getBoundingClientRect().height,bodyOverflow:b.scrollHeight-b.clientHeight,asideOverflow:a.scrollHeight-a.clientHeight,pageOverflow:document.documentElement.scrollWidth-innerWidth}})()`);
          assert.ok(r.bodyOverflow<2,task+' P'+phase.id+' '+step+' body overflow '+width+': '+JSON.stringify(r));
          assert.ok(r.asideOverflow<2,task+' P'+phase.id+' '+step+' aside overflow '+width+': '+JSON.stringify(r));
          assert.ok(r.pageOverflow<=0);
          heights.push(r.height);
        }
      }
    }
    assert.ok(Math.max(...heights)-Math.min(...heights)<2,'height differs at '+width+': '+Math.min(...heights)+' .. '+Math.max(...heights));
    console.log(width+': all phases and routes same height '+heights[0]+'px; no clipped content PASS');
  }
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
  await evaluate("WalleTaskStore.select('buckle');document.querySelector('[data-localization-step=training]').click();document.querySelector('#control-overview').scrollIntoView({behavior:'instant',block:'start'})");
  await sleep(300);
  const shot=await call('Page.captureScreenshot',{format:'png'});
  await writeFile('/tmp/localization-equal-height.png',Buffer.from(shot.data,'base64'));
  assert.deepEqual(errors,[]);
} finally {
  ws?.close(); browser.kill('SIGTERM');
  if (browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(3000)]);
  if (browser.exitCode === null) {browser.kill('SIGKILL'); await new Promise(resolve => browser.once('exit', resolve));}
  await rm(profile, {recursive:true,force:true});
}
