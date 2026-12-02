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
  for(const task of ['unzip','buckle','coin']) {
    let previewChecked = false;
    await evaluate(`WalleCanvas.setPlaying(false);WalleTaskStore.select('${task}');document.querySelector('#skills-module').scrollIntoView({behavior:'instant'})`);
    const graph=await evaluate('WalleTaskStore.current.graph');
    assert.equal(await evaluate('document.querySelectorAll("#learning-graph-result [data-graph-node]").length'),graph.nodes.filter(n=>n.kind==='action').length);
    assert.equal(await evaluate('document.querySelectorAll("#learning-graph-result [data-state-node]").length'),graph.nodes.filter(n=>n.kind==='state').length);
    assert.deepEqual(await evaluate('[...document.querySelectorAll("#learning-graph-result .graph-svg-edge")].map(e=>[e.dataset.edgeSource,e.dataset.edgeTarget])'),graph.edges.map(e=>[e.source,e.target]));
    for(const node of graph.nodes.filter(n=>n.kind==='action')) {
      await click(`#learning-graph-result [data-graph-node="${node.id}"]`);
      assert.equal(await evaluate('WalleLocalization.selection.phaseKey'),task+':'+node.phase);
      const phases=await evaluate('WalleTaskStore.current.situation?.phases || WalleTaskStore.current.phases');
      const phase=phases.find(p=>p.id===node.phase);
      const steps=await evaluate(`WalleLocalization.steps(WalleTaskStore.current,${JSON.stringify(phase)}).steps`);
      const saved=await evaluate(`WALLE_LOCALIZATION['${task}'].phases[${node.phase}]`);
      if(saved.geometry_backend==='rgbd')assert.ok(!steps.some(([id])=>id==='geometry'));
      if(saved.training?.status==='skipped')assert.ok(!steps.some(([id])=>id==='training'));
      for(const [step] of steps) {
        await click(`[data-localization-step="${step}"]`);
        assert.equal(await evaluate('WalleLocalization.selection.step'),step);
        assert.ok(await evaluate('document.querySelectorAll(".localization-result-body>div img").length<=(document.querySelector(".localization-frame-row")?3:document.querySelector(".localization-image-pair")?2:1)'),'paired RGB and segmentation or single saved view');
        if(await evaluate('Boolean(document.querySelector(".localization-image-pair"))')){
          const check=await evaluate('(()=>{const pair=document.querySelector(".localization-image-pair"),r=[...pair.children].map(e=>e.getBoundingClientRect());return r.length===2&&Math.abs(r[0].top-r[1].top)<1&&r[0].right<=r[1].left})()');
          assert.ok(check,'images share one row');
        }
        assert.equal(await evaluate('document.querySelectorAll("#control-phase-detail details").length'),0,'no detail accordions');
        if(step==='training'){
          assert.equal(await evaluate('document.querySelectorAll(".localization-result-body img").length'),0,'training has no unrelated image');
          if(saved.training.history){
            assert.equal(await evaluate('document.querySelectorAll(".training-chart").length'),2);
            assert.ok(await evaluate('[...document.querySelectorAll(".training-line")].every(p=>p.getAttribute("d")&&!/NaN|Infinity/.test(p.getAttribute("d")))'));
            assert.equal(await evaluate('document.querySelector(".training-caption a").getAttribute("href")'),saved.training.history.csv);
            assert.equal(await evaluate('document.querySelectorAll(".training-chart figcaption")[1].textContent'),'Validation · point error');
            assert.ok(await evaluate('document.querySelectorAll(".training-chart")[1].textContent.includes(" px")'));
            const mean=saved.training.history.series['metrics/point_mean_px640'];
            assert.ok(mean?.some(Number.isFinite),'distance history exported');
            assert.equal(await evaluate('document.querySelectorAll(".training-chart")[1].querySelectorAll(".training-point").length'),mean.filter(Number.isFinite).length);
          } else assert.ok(await evaluate('document.querySelector(".localization-empty").textContent.includes("unavailable")'));
        }
        if(!previewChecked && await evaluate('Boolean(document.querySelector("[data-localization-preview]"))')){
          const src=await evaluate('document.querySelector("[data-localization-preview]").href');
          for(const close of ['button','escape','backdrop']){
            await click('[data-localization-preview]');
            assert.ok(await evaluate('document.querySelector(".localization-preview").open'));
            assert.equal(await evaluate('document.querySelector(".localization-preview>img").src'),src);
            await wait('document.querySelector(".localization-preview>img").naturalWidth>0');
            if(close==='button') await click('.localization-preview button');
            else if(close==='escape'){
              await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
              await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
            } else {
              await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x:1,y:1});
              await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:1,y:1});
            }
            await wait('!document.querySelector(".localization-preview").open');
            assert.ok(await evaluate('document.activeElement.matches("[data-localization-preview]")'),'focus returns to image');
          }
          previewChecked=true;
        }
        const modes=await evaluate('[...document.querySelectorAll("[data-localization-image]")].map(b=>b.dataset.localizationImage)');
        for(const mode of modes){
          await click(`[data-localization-image="${mode}"]`);
          assert.equal(await evaluate('document.querySelector(".localization-gallery").dataset.imageMode'),mode);
        }
        if(modes.includes('rgb') && await evaluate('document.querySelectorAll("[data-localization-sample]").length>1')){
          await click('[data-localization-image="rgb"]');
          await click('[data-localization-sample="1"]');
          assert.equal(await evaluate('document.querySelector(".localization-gallery").dataset.imageMode'),'rgb');
        }
        if(await evaluate('Boolean(document.querySelector(".localization-frame-row"))')){
          assert.deepEqual(await evaluate('[...document.querySelectorAll(".localization-frame-row figcaption")].map(e=>e.textContent)'),['Start','Process','End']);
          assert.ok(await evaluate('(()=>{const r=[...document.querySelectorAll(".localization-frame-row figure")].map(e=>e.getBoundingClientRect());return r.length===3&&r.every((v,i)=>Math.abs(v.top-r[0].top)<1&&(!i||r[i-1].right<=v.left))})()'),'three chronological frames share one row');
        }
        await sleep(260);
        assert.ok(await evaluate('(()=>{const p=document.querySelector(".localization-result-panel");return p.scrollHeight-p.clientHeight<2})()'),'result panel has natural height');
        assert.ok(await evaluate('document.querySelectorAll(".localization-result-body>aside .localization-facts>div").length+document.querySelectorAll(".localization-result-body>aside .localization-metric").length<=3'));
      }
    }
    for(const width of [1440,1024,390]) {
      await call('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:false});
      assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'),task+' page overflow '+width);
      assert.ok(await evaluate('(()=>{const e=document.querySelector("#learning-graph-result .graph-svg-scroll");return e.scrollHeight-e.clientHeight<2})()'),'graph has no vertical scrolling');
      assert.ok(await evaluate('document.querySelector("#learning-graph-result").getBoundingClientRect().bottom<=document.querySelector("#control-overview").getBoundingClientRect().top'),'graph above materials');
    }
    await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
    await click('#learning-graph-result [data-graph-node]');
    if(await evaluate('Boolean(document.querySelector("[data-localization-step=training]"))')) await click('[data-localization-step="training"]');
    await evaluate('document.querySelector("#control-overview").scrollIntoView({behavior:"instant",block:"start"})');
    await sleep(300);
    const shot=await call('Page.captureScreenshot',{format:'png'});
    await writeFile('/tmp/localization-'+task+'.png',Buffer.from(shot.data,'base64'));
    console.log(task+': authoritative graph, all routes/steps, 3-metric limit, responsive layout PASS');
  }
  await evaluate("WalleTaskStore.select('unzip');document.querySelector('#skills-module').scrollIntoView({behavior:'instant'});WalleCanvas.setPlaying(true)");
  const expected=await evaluate(`(()=>{const t=WalleTaskStore.current,phases=t.situation?.phases||t.phases,seen=new Set();return t.graph.nodes.filter(n=>n.kind==='action').sort((a,b)=>a.level-b.level).flatMap(n=>{if(seen.has(n.phase))return[];seen.add(n.phase);const p=phases.find(p=>p.id===n.phase);return WalleLocalization.steps(t,p).steps.map(([step])=>t.id+':'+p.id+'/'+step)})})()`);
  const seen=[];
  for(let i=0;i<550;i++) {
    const current=await evaluate("WalleLocalization.selection.phaseKey+'/'+WalleLocalization.selection.step");
    if(seen.at(-1)!==current)seen.push(current);
    if(seen.length>expected.length)break;
    await sleep(30);
  }
  assert.deepEqual(seen.slice(0,expected.length),expected);
  assert.equal(seen[expected.length],expected[0],'loops after all phases');
  await click('#learning-graph-result [data-phase-key="0"]');
  await click('[data-localization-step="geometry"]');
  assert.equal(await evaluate('WalleLocalization.selection.step'),'geometry');
  await wait('WalleLocalization.selection.step==="training"');
  await click('[data-localization-play]');
  const paused=await evaluate('WalleLocalization.selection');
  await sleep(600);
  assert.deepEqual(await evaluate('WalleLocalization.selection'),paused);
  await click('[data-localization-play]');
  await wait('WalleLocalization.selection.step==="validation"');
  console.log('All-phase loop, native click seeking and local pause PASS');
  await evaluate('WalleCanvas.setPlaying(false)');
  await click('[data-localization-step="training"]');
  await sleep(600);
  assert.equal(await evaluate('WalleLocalization.selection.step'),'training');
  assert.equal((await state()).status,'paused');
  console.log('Global pause retained after manual selection PASS');
  await click('#learning-graph-result [data-phase-key="0"]');
  assert.equal(await evaluate('WalleLocalization.selection.step'),'rgb','reselecting the same phase starts its first step while paused');

  const missing=await evaluate("WalleLocalization.steps({...WalleTaskStore.current,id:'absent'},WalleTaskStore.current.phases[0]).steps");
  assert.equal(missing[0][0],'missing');
  await evaluate("document.body.classList.add('motion-off');document.querySelector('#motion').setAttribute('aria-pressed','false');WalleCanvas.setPlaying(true)");
  const staticSelection=await evaluate('WalleLocalization.selection');
  await sleep(700);
  assert.deepEqual(await evaluate('WalleLocalization.selection'),staticSelection);
  await evaluate("document.body.classList.remove('motion-off');WalleCanvas.setPlaying(false)");
  await call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await evaluate('WalleCanvas.setPlaying(true)');
  await sleep(700);
  assert.deepEqual(await evaluate('WalleLocalization.selection'),staticSelection);
  console.log('Missing records, Motion off and reduced motion PASS');
  assert.deepEqual(errors,[]);
} finally {
  ws?.close(); browser.kill('SIGTERM');
  if (browser.exitCode === null) await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(3000)]);
  if (browser.exitCode === null) {browser.kill('SIGKILL'); await new Promise(resolve => browser.once('exit', resolve));}
  await rm(profile, {recursive:true,force:true});
}
