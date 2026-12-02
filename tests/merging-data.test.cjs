const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const context = {window:{},document:{addEventListener(){}}};
vm.createContext(context);
for (const file of ['data.js','merging-data.js']) vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context);
const tasks = JSON.parse(JSON.stringify(context.window.WALLE_TASKS));
const bundles = JSON.parse(JSON.stringify(context.window.WALLE_MERGING));
for (const task of tasks) test(task.id + ': published mappings and portable, source-specific images', () => {
  const data=bundles[task.id];
  assert.equal(data.revision,task.revision);
  const visible=task.graph.nodes.filter(n=>n.kind==='action');
  assert.deepEqual(data.groups.map(g=>g.phase).sort((a,b)=>a-b),[...new Set(visible.map(n=>n.phase))].sort((a,b)=>a-b));
  const occurrences=new Set();
  for(const group of data.groups) {
    assert.equal(group.source_id,task.phases.find(p=>p.id===group.phase).sourceId);
    assert.ok(group.sources.length>0,'sources must not be silently dropped');
    const expectedPaths=[...new Set(visible.filter(n=>n.phase===group.phase).flatMap(n=>n.paths))].sort();
    assert.deepEqual([...new Set(group.sources.map(s=>s.path_id))].sort(),expectedPaths);
    assert.equal(group.status,expectedPaths.length>1?'shared':'retained');
    for(const source of group.sources) {
      assert.ok(!occurrences.has(source.event_id),'source event duplicated into different results');
      occurrences.add(source.event_id);
      for(const image of source.images) {
        assert.equal(image.episode,source.episode,'evidence belongs to this source episode');
        assert.ok(!path.isAbsolute(image.src) && !image.src.includes('..'));
        assert.ok(fs.statSync(path.join(root,image.src)).size>0,'image bundled for offline development');
        assert.ok(Number.isInteger(image.frame));
      }
      if(source.images.length===2) {
        assert.equal(source.images[0].label,'Start');assert.equal(source.images[1].label,'End');
        assert.ok(source.images[0].frame<source.images[1].frame,'distinct chronological endpoints');
      }
    }
  }
});

for (const task of tasks) test(task.id + ': only recorded comparison attempts enter playback', () => {
  const data = bundles[task.id];
  assert.equal(data.steps.length, {unzip:2,buckle:0,coin:2}[task.id]);
  const sources = new Map(data.groups.flatMap(g=>g.sources.map(s=>[s.event_id,{...s,phase:g.phase}])));
  for (const step of data.steps) {
    assert.equal(step.kind,'comparison');
    assert.ok(['merged','not_merged'].includes(step.decision));
    assert.ok(step.record && !path.isAbsolute(step.record));
    assert.ok(step.reason && step.left.length && step.right.length);
    assert.deepEqual(step.sources,[...step.left,...step.right]);
    assert.ok(step.sources.every(id=>sources.has(id)));
    assert.deepEqual(step.results,[...new Set(step.sources.map(id=>sources.get(id).phase))].sort((a,b)=>a-b));
    for (const preview of step.previews) {
      assert.ok(!path.isAbsolute(preview) && !preview.includes('..'));
      assert.ok(fs.statSync(path.join(root,preview)).size>0);
    }
  }
});
