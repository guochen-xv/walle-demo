const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');

function fixture({reduced = false, motionOff = false} = {}) {
  let now = 0, nextId = 0, observerCallback;
  const timers = new Map(), calls = [], animations = [], listeners = {};
  const media = {matches: reduced, addEventListener(_, fn) {this.changed = fn;}, removeEventListener() {}};
  const document = {hidden: false, body: {classList: {contains: () => motionOff}},
    addEventListener(type, fn) {listeners[type] = fn;}, removeEventListener(type) {delete listeners[type];}};
  const context = {window: {}, document, matchMedia: () => media, performance: {now: () => now},
    IntersectionObserver: class {constructor(fn) {observerCallback = fn;} observe() {} disconnect() {}},
    setTimeout(fn, delay) {const id = ++nextId; timers.set(id, {fn, due: now + delay}); return id;},
    clearTimeout(id) {timers.delete(id);}};
  vm.runInNewContext(readFileSync(require.resolve('../learning-walkthrough.js'), 'utf8'), context);
  const element = {animate() {
    const animation = {state: 'playing', cancel() {this.state = 'cancelled';}, pause() {this.state = 'paused';}, play() {this.state = 'playing';}};
    animations.push(animation); return animation;
  }};
  const controller = context.window.WalleLearningWalkthrough.create({root: element});
  const definitions = () => ['analysis', 'graph', 'localization'].map((id, i) => ({id, element, duration: (i + 1) * 1000,
    run({animate}) {calls.push(id); animate(element, []);}}));
  controller.configure(definitions());
  function advance(ms) {
    const end = now + ms;
    while (true) {
      const entry = [...timers].filter(([, item]) => item.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
      if (!entry) break;
      const [id, item] = entry; timers.delete(id); now = item.due; item.fn();
    }
    now = end;
  }
  return {controller, calls, animations, timers, document, media, advance, definitions,
    visible(value) {observerCallback([{isIntersecting: value}]);},
    hidden(value) {document.hidden = value; listeners.visibilitychange();},
    motion(value) {motionOff = value; controller.sync();}};
}

test('entering the section starts every module concurrently without clicking Play', () => {
  const f = fixture();
  assert.equal(f.controller.state.status, 'waiting'); assert.equal(f.timers.size, 0);
  f.visible(true);
  assert.deepEqual(f.calls, ['analysis', 'graph', 'localization']);
  assert.equal(f.timers.size, 3);
  f.advance(3000);
  assert.deepEqual(f.calls, ['analysis', 'graph', 'localization', 'analysis', 'graph', 'analysis', 'localization', 'analysis']);
  assert.equal(f.controller.state.status, 'playing');
});

test('leaving freezes all clocks and animations; re-entry resumes remaining time', () => {
  const f = fixture(); f.visible(true); f.advance(400); f.visible(false);
  assert.equal(f.timers.size, 0); assert.ok(f.animations.every(a => a.state === 'paused'));
  f.advance(5000); assert.equal(f.calls.length, 3);
  f.visible(true); assert.equal(f.calls.length, 3);
  f.advance(599); assert.equal(f.calls.length, 3);
  f.advance(1); assert.equal(f.calls.at(-1), 'analysis'); assert.equal(f.calls.length, 4);
});

test('restarting a selected module does not reset or pause its neighbors', () => {
  const f = fixture(); f.visible(true); f.advance(800); f.controller.restart('graph');
  assert.deepEqual(f.calls, ['analysis', 'graph', 'localization', 'graph']);
  f.advance(200); assert.equal(f.calls.at(-1), 'analysis');
  f.advance(1800); assert.equal(f.calls.at(-1), 'graph');
  f.advance(200); assert.ok(f.calls.includes('localization', 3));
  assert.equal(f.timers.size, 3);
});

test('task changes dispose previous timers and animations', () => {
  const f = fixture(); f.visible(true); f.advance(600);
  const oldAnimations = [...f.animations];
  f.controller.configure(f.definitions());
  assert.ok(oldAnimations.every(a => a.state === 'cancelled'));
  assert.equal(f.timers.size, 3); const count = f.calls.length;
  f.advance(400); assert.equal(f.calls.length, count);
  f.advance(600); assert.equal(f.calls.length, count + 1);
});

test('explicit pause persists through leaving, returning, and task changes', () => {
  const f = fixture(); f.visible(true); f.controller.pause(); f.visible(false); f.visible(true);
  f.controller.configure(f.definitions()); f.advance(10000);
  assert.equal(f.controller.state.status, 'paused'); assert.equal(f.timers.size, 0);
  f.controller.play(); assert.equal(f.timers.size, 3);
});

test('hidden tabs suspend and resume without losing explicit pause', () => {
  const f = fixture(); f.visible(true); f.advance(500); f.hidden(true); f.advance(4000);
  assert.equal(f.timers.size, 0); assert.equal(f.calls.length, 3);
  f.hidden(false); f.advance(500); assert.equal(f.calls.length, 4);
  f.controller.pause(); f.hidden(true); f.hidden(false); assert.equal(f.timers.size, 0);
});

test('motion off and reduced-motion disable automatic progress and effects', () => {
  const f = fixture({reduced: true}); f.visible(true); f.advance(10000);
  assert.equal(f.timers.size, 0); assert.equal(f.animations.length, 0);
  f.media.matches = false; f.media.changed(); assert.equal(f.timers.size, 3);
  f.motion(true); f.advance(5000); assert.equal(f.timers.size, 0); assert.equal(f.calls.length, 3);
  f.motion(false); assert.equal(f.timers.size, 3);
});

test('repeated visibility and Play events do not duplicate loops; destroy clears all work', () => {
  const f = fixture(); f.visible(true); f.visible(true); f.controller.play(); f.controller.play();
  assert.equal(f.calls.length, 3); assert.equal(f.timers.size, 3);
  f.controller.destroy(); f.advance(10000); assert.equal(f.calls.length, 3); assert.equal(f.timers.size, 0);
  assert.ok(f.animations.every(a => a.state === 'cancelled'));
});

test('navigation suspension blocks entry and resumes without changing the user pause setting', () => {
  const f = fixture();
  f.controller.suspend(true);
  f.visible(true);
  f.advance(3000);
  assert.equal(f.calls.length, 0);
  assert.equal(f.controller.state.enabled, true);
  f.controller.suspend(false);
  assert.deepEqual(f.calls, ['analysis', 'graph', 'localization']);
  f.advance(400);
  f.controller.suspend(true);
  f.advance(3000);
  assert.equal(f.calls.length, 3);
  f.controller.suspend(false);
  f.advance(600);
  assert.equal(f.calls.at(-1), 'analysis');
  f.controller.pause();
  f.controller.suspend(true);
  f.controller.suspend(false);
  assert.equal(f.controller.state.enabled, false);
  assert.equal(f.timers.size, 0);
});
