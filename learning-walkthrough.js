/* Independent loops, gated by the visible Situated Learning section. */
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  function create({root, onState = () => {}}) {
    let enabled = true, visible = false, suspended = false;
    const modules = new Map();
    const active = () => enabled && !suspended && visible && !document.hidden && !reduced.matches && !document.body.classList.contains('motion-off');
    const snapshot = () => ({
      status: active() ? 'playing' : !enabled ? 'paused' : 'waiting',
      enabled, visible, suspended,
      modules: Object.fromEntries([...modules].map(([id, item]) => [id, {cycle: item.cycle, playing: item.playing}]))
    });
    const publish = () => onState(snapshot());

    function createModule({id, element, duration = 4500, run}) {
      const item = {id, element, cycle: 0, playing: false};
      const animations = new Set();
      let timer = null, remaining = duration, started = 0, initialized = false;
      const clearAnimations = () => {animations.forEach(animation => animation.cancel()); animations.clear();};
      const animate = (target, frames, options = {}) => {
        if (!active() || !target?.animate) return;
        const animation = target.animate(frames, {duration: 650, easing: 'cubic-bezier(.2,.7,.2,1)', ...options});
        animations.add(animation);
        animation.onfinish = () => animations.delete(animation);
        return animation;
      };
      const schedule = () => {
        started = performance.now();
        timer = setTimeout(() => {timer = null; tick();}, remaining);
      };
      const tick = () => {
        if (!item.playing) return;
        clearAnimations();
        remaining = run({element, cycle: item.cycle++, animate}) || duration;
        initialized = true;
        schedule();
        publish();
      };
      item.pause = () => {
        if (!item.playing) return;
        item.playing = false;
        remaining = Math.max(0, remaining - (performance.now() - started));
        clearTimeout(timer); timer = null;
        animations.forEach(animation => animation.pause());
      };
      item.play = () => {
        if (item.playing) return;
        item.playing = true;
        if (!initialized) tick();
        else {animations.forEach(animation => animation.play()); schedule();}
      };
      item.clearEffects = clearAnimations;
      item.reset = () => {
        item.pause(); clearAnimations();
        initialized = false; item.cycle = 0; remaining = duration;
      };
      return item;
    }
    function sync() {
      modules.forEach(item => {
        if (active()) item.play();
        else {
          item.pause();
          // Reduced/static mode should leave all recorded events readable.
          if (reduced.matches || document.body.classList.contains('motion-off')) item.clearEffects();
        }
      });
      publish();
    }
    const observer = new IntersectionObserver(entries => {
      visible = entries[entries.length - 1].isIntersecting;
      sync();
    }, {threshold: 0});
    observer.observe(root);
    document.addEventListener('visibilitychange', sync);
    reduced.addEventListener('change', sync);
    const api = {
      configure(definitions) {
        modules.forEach(item => item.reset());
        modules.clear();
        definitions.forEach(definition => modules.set(definition.id, createModule(definition)));
        sync();
      },
      restart(id) {
        const item = modules.get(id);
        if (!item) return;
        item.reset();
        if (active()) item.play();
        publish();
      },
      suspend(value) {suspended = Boolean(value); sync();},
      play() {enabled = true; sync();},
      pause() {enabled = false; sync();},
      reset() {modules.forEach(item => item.reset()); sync();},
      sync,
      destroy() {
        modules.forEach(item => item.reset()); modules.clear(); observer.disconnect();
        document.removeEventListener('visibilitychange', sync);
        reduced.removeEventListener('change', sync);
      },
      get state() {return snapshot();}
    };
    publish();
    return api;
  }
  window.WalleLearningWalkthrough = {create};
})();
