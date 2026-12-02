/* Replay only saved merge comparisons; do not infer decisions from final groups. */
(() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const phaseLabel = group => 'P' + String(group.phase).padStart(2, '0');
  const actionLabel = group => group.home ? 'Return home' : ({acquisition:'Grasp',placement:'Place',execution:'Execute',move:'Move'}[group.operation] || group.operation || 'Action');
  const sourceLabel = source => 'S' + source.sequence + ' · ' + source.label;
  const outcomeLabel = step => step.decision === 'merged' ? 'Merge' : 'Do not merge';
  const kindLabel = () => 'Visual comparison';
  const timeLabel = step => step.columns.map(c => 'T' + String(c).padStart(2, '0')).join('–');

  function create(host, task, onManual) {
    const data = window.WALLE_MERGING?.[task.id];
    if (!data || data.revision !== task.revision || !Array.isArray(data.steps)) {
      host.innerHTML = '<div class="graph-tab-empty">Saved comparison records are unavailable for this revision.</div>';
      return {count:1, run(){}, destroy(){}};
    }
    const steps = data.steps, groups = data.groups;
    const sources = new Map(groups.flatMap(group => group.sources.map(source => [source.event_id, {...source, group}])));
    const byPhase = new Map(groups.map(group => [group.phase, group]));
    const pages = steps.flatMap((step, stepIndex) =>
      [...new Set(step.sources.map(id => sources.get(id).group.column))].sort((a,b) => a-b)
        .map(column => ({stepIndex, column})));
    let selected = 0, cursor = 0, held = false, generation = 0;
    if (!steps.length) {
      host.innerHTML = '<p class="merge-single">No merge comparisons are recorded for these sequences.</p>';
      return {count:0, run(){}, destroy(){}};
    }
    host.innerHTML = '<div class="merge-toolbar"><span class="merge-position"></span><div><button type="button" data-merge-prev aria-label="Previous comparison">←</button><button type="button" data-merge-next aria-label="Next comparison">→</button><button type="button" data-merge-play>Pause</button></div></div>' +
      '<div class="merge-step-picker" role="group" aria-label="All recorded merge comparisons">' + steps.map((step,i) => {
        const sequences = [...new Set(step.sources.map(id => sources.get(id).sequence))];
        return '<button type="button" data-merge-step="' + i + '" title="' + esc('Compare ' + timeLabel(step) + ' · Sequences ' + sequences.join(', ')) + '"><b>' + esc(timeLabel(step)) + '</b><span>' + esc(sequences.map(n => 'S' + n).join(' ↔ ')) + '</span></button>';
      }).join('') + '</div>' +
      '<section class="merge-decision" aria-label="Current comparison"><div class="merge-decision-heading"><div><small class="module-kicker merge-kind"></small><h5 class="merge-question"></h5></div><div class="merge-verdict"><span class="merge-comparing">Comparing…</span><strong class="merge-outcome" role="status"></strong></div></div><div class="merge-flow"><div class="merge-origin-chips"></div><svg class="merge-connections" aria-hidden="true"></svg><div class="merge-results"></div></div><p class="merge-reason"></p><div class="merge-evidence-picker" role="group" aria-label="Comparison time points"></div><div class="merge-comparison"></div><details class="merge-recorded-input"><summary>View the recorded comparison images</summary><div class="merge-recorded-sheets"></div></details></section>';
    const flow = host.querySelector('.merge-flow'), svg = host.querySelector('.merge-connections');
    const outcome = host.querySelector('.merge-outcome');
    function draw() {
      const box = flow.getBoundingClientRect();
      if (!box.width) return;
      svg.setAttribute('viewBox', '0 0 ' + box.width + ' ' + box.height);
      svg.innerHTML = [...flow.querySelectorAll('.merge-origin-chip')].map(chip => {
        const target = flow.querySelector('[data-result-phase="' + sources.get(chip.dataset.sourceId).group.phase + '"]');
        if (!target) return '';
        const r = chip.getBoundingClientRect(), end = target.getBoundingClientRect();
        const x = r.x + r.width / 2 - box.x, y = r.bottom - box.y;
        const x2 = end.x + end.width / 2 - box.x, y2 = end.y - box.y;
        return '<path d="M' + x + ',' + y + ' C' + x + ',' + (y + 20) + ' ' + x2 + ',' + (y2 - 20) + ' ' + x2 + ',' + y2 + '"/>';
      }).join('');
    }
    function sourceCard(source) {
      return '<article class="merge-evidence-source"><header><strong>' + esc(sourceLabel(source)) + '</strong><span>Episode ' + esc(source.episode) + '</span></header><p class="merge-source-summary">' + esc(source.summary) + '</p><div class="merge-image-pair">' + (source.images.length ? source.images.map(image => '<figure><a href="' + esc(image.src) + '" target="_blank" rel="noopener"><img src="' + esc(image.src) + '" alt="' + esc(sourceLabel(source) + ' · ' + image.label) + '" width="640" height="480" loading="lazy"></a><figcaption>' + esc(image.label) + '</figcaption></figure>').join('') : '<p class="merge-no-images">' + (source.derived ? 'Derived Home action · no separate comparison images saved.' : 'No separate comparison images saved.') + '</p>') + '</div></article>';
    }
    // Color the current source chips only after the saved comparison completes.
    function paintTimeline(completed) {
      const parents = new Map([...sources.keys()].map(id => [id, id]));
      const resolved = new Set();
      const find = id => {
        while (parents.get(id) !== id) id = parents.get(id);
        return id;
      };
      steps.slice(0, completed).forEach(step => {
        step.sources.forEach(id => resolved.add(id));
        if (step.decision !== 'merged') return;
        const byResult = new Map();
        step.sources.forEach(id => {
          const phase = sources.get(id).group.phase;
          if (!byResult.has(phase)) byResult.set(phase, id);
          else parents.set(find(id), find(byResult.get(phase)));
        });
      });
      const order = [...sources.keys()];
      host.querySelectorAll('.merge-source').forEach(button => {
        const id = button.dataset.sourceId, root = find(id), known = resolved.has(id);
        button.classList.toggle('merge-resolved', known);
        button.dataset.mergeColorGroup = known ? root : '';
        const hue = (207 + order.indexOf(root) * 137.508) % 360;
        button.style.setProperty('--merge-color', 'hsl(' + hue + ' 40% 44%)');
        button.style.setProperty('--merge-edge', 'hsl(' + hue + ' 35% 69%)');
        button.style.setProperty('--merge-wash', 'hsl(' + hue + ' 45% 95%)');
        button.querySelector('.merge-phase-mark').textContent = known ? phaseLabel(sources.get(id).group) : '';
      });
    }
    function show(index, complete = true) {
      generation++;
      selected = (index + pages.length) % pages.length;
      const {stepIndex, column} = pages[selected];
      const step = steps[stepIndex], involved = step.sources.map(id => sources.get(id));
      const visible = involved.filter(s => s.group.column === column);
      host.dataset.mergeStep = String(stepIndex);
      host.dataset.mergeColumn = String(column);
      host.dataset.mergeOutcome = step.decision;
      host.querySelector('.merge-position').textContent = 'Decision ' + (stepIndex + 1) + ' / ' + steps.length;
      host.querySelector('[data-merge-play]').textContent = held ? 'Continue' : 'Pause';
      host.querySelectorAll('[data-merge-step]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.mergeStep) === stepIndex)));
      host.querySelector('.merge-kind').textContent = kindLabel(step) + ' · T' + String(column).padStart(2, '0');
      host.querySelector('.merge-question').textContent = 'Do these action segments use the same method?';
      outcome.textContent = outcomeLabel(step);
      host.querySelector('.merge-comparing').textContent = 'Comparing…';
      host.querySelector('.merge-origin-chips').innerHTML = [...visible].sort((a,b) => a.group.column - b.group.column || a.sequence - b.sequence).map(s => '<span class="merge-origin-chip merge-source" data-source-id="' + esc(s.event_id) + '">' + '<span>' + esc(sourceLabel(s)) + '</span><em class="merge-phase-mark"></em></span>').join('');
      host.querySelector('.merge-results').innerHTML = step.results.filter(phase => visible.some(s => s.group.phase === phase)).map(phase => {
        const group = byPhase.get(phase), ids = visible.filter(s => s.group.phase === phase);
        return '<div class="merge-result" data-result-phase="' + phase + '"><b>' + phaseLabel(group) + '</b><strong>' + esc(actionLabel(group)) + (group.target && !group.home ? ' · ' + esc(group.target) : '') + '</strong><small>' + (step.decision === 'merged' && ids.length > 1 ? ids.length + ' sources → one phase' : 'Separate phase') + '</small></div>';
      }).join('');
      host.querySelector('.merge-reason').textContent = step.reason;
      const sequences = [...new Set(visible.map(s => s.sequence))];
      const picker = host.querySelector('.merge-evidence-picker');
      picker.hidden = pages.filter(page => page.stepIndex === stepIndex).length < 2;
      picker.innerHTML = pages.map((page, i) => page.stepIndex === stepIndex
        ? '<button type="button" data-merge-page="' + i + '" aria-pressed="' + (i === selected) + '">T' + String(page.column).padStart(2, '0') + '</button>' : '').join('');
      host.querySelector('.merge-comparison').innerHTML = sequences.map(sequence => '<section class="merge-sequence-evidence"><h6>Sequence ' + sequence + (step.left.some(id => sources.get(id).sequence === sequence) ? ' · Existing method' : ' · Candidate') + '</h6>' + visible.filter(s => s.sequence === sequence).map(sourceCard).join('') + '</section>').join('');
      const recorded = host.querySelector('.merge-recorded-input');
      recorded.hidden = !step.previews.length;
      recorded.open = false;
      host.querySelector('.merge-recorded-sheets').innerHTML = step.previews.map(src => '<a href="' + esc(src) + '" target="_blank" rel="noopener"><img src="' + esc(src) + '" alt="Recorded visual comparison input" loading="lazy"></a>').join('');
      paintTimeline(stepIndex + (complete ? 1 : 0));
      draw();
    }
    host.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || !host.contains(button)) return;
      if (button.hasAttribute('data-merge-play')) {
        held = !held;
        cursor = (selected + 1) % pages.length;
      } else {
        held = true;
        const next = button.hasAttribute('data-merge-prev') ? selected - 1
          : button.hasAttribute('data-merge-next') ? selected + 1
          : button.hasAttribute('data-merge-page') ? Number(button.dataset.mergePage)
          : button.hasAttribute('data-merge-step') ? pages.findIndex(page => page.stepIndex === Number(button.dataset.mergeStep))
          : selected;
        show(next);
      }
      host.querySelector('[data-merge-play]').textContent = held ? 'Continue' : 'Pause';
      onManual({held, index: held ? selected : selected + 1});
    });
    show(0, false);
    const observer = new ResizeObserver(draw);
    observer.observe(flow);
    return {
      count: pages.length,
      start() {held = false; cursor = 0; show(0, false);},
      run({animate, index}) {
        if (held) return;
        show(index ?? cursor, false);
        const currentGeneration = generation;
        cursor = (selected + 1) % pages.length;
        animate(host.querySelector('.merge-comparing'), [{opacity:1}, {opacity:1,offset:.25}, {opacity:0,offset:.3}, {opacity:0}], {duration:3000});
        const reveal = animate(outcome, [{opacity:0,transform:'translateY(3px)'},{opacity:1,transform:'translateY(0)'}], {duration:350,delay:900,fill:'backwards'});
        const finish = () => {if (generation === currentGeneration) paintTimeline(pages[selected].stepIndex + 1);};
        if (reveal) reveal.addEventListener('finish', finish, {once:true});
        else finish();
        svg.querySelectorAll('path').forEach(path => {
          const length = path.getTotalLength();
          animate(path, [{strokeDasharray:length,strokeDashoffset:length},{strokeDasharray:length,strokeDashoffset:0}], {duration:650,delay:400,fill:'backwards'});
        });
        animate(host.querySelector('.merge-comparison'), [{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}], {duration:350});
        animate(host.querySelector('.merge-results'), [{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}], {duration:450,delay:900,fill:'backwards'});
      },
      destroy() {generation++; observer.disconnect();}
    };
  }
  window.WalleMerging = {create};
})();
