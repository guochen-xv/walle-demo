/* Inspect saved branch decisions against the published Situation graph. */
(() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const code = phase => 'P' + String(phase.id).padStart(2, '0');
  const actionName = phase => phase.kind === 'home' ? 'Return home' :
    ({acquisition:'Grasp',placement:'Place',execution:'Execute',move:'Move'}[phase.operation] || phase.operation || 'Action') + (phase.target ? ' · ' + phase.target : '');

  // Follow recorded edges for each alternative's paths, including intermediate Home.
  function routeFor(task, decision, alternative) {
    const nodes = new Map(task.graph.nodes.map(node => [node.id, node]));
    const routes = [], seen = new Set();
    for (const pathId of alternative.path_ids || []) {
      const edges = task.graph.edges.filter(edge => (Array.isArray(edge.path) ? edge.path : [edge.path]).includes(pathId));
      const starts = decision.source_id ? [decision.source_id] :
        [...new Set(edges.map(edge => edge.source))].filter(id => !edges.some(edge => edge.target === id));
      const queue = starts.map(id => [id]);
      let found;
      const visited = new Set();
      while (queue.length) {
        const route = queue.shift(), current = route.at(-1);
        if (current === alternative.target_id) {found = route; break;}
        if (visited.has(current)) continue;
        visited.add(current);
        for (const edge of edges.filter(edge => edge.source === current)) queue.push([...route, edge.target]);
      }
      if (!found) continue;
      const actionIds = found.filter(id => id !== decision.source_id && nodes.get(id)?.kind === 'action');
      const key = actionIds.join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      routes.push({nodeIds:found, actionIds, pathId});
    }
    return routes;
  }

  function model(task, details) {
    if (details?.revision !== task.revision) return [];
    return (details.decisions || []).filter(d => d.alternatives.length > 1).map(decision => ({
      ...decision,
      alternatives:decision.alternatives.map(alternative => ({...alternative, routes:routeFor(task, decision, alternative)}))
    }));
  }

  function create(host, task, onManual) {
    const decisions = model(task, window.WALLE_SITUATION_DETAILS?.[task.id]);
    if (window.WALLE_SITUATION_DETAILS?.[task.id]?.revision !== task.revision) {
      host.innerHTML = '<div class="graph-tab-empty">Saved branch evidence is unavailable for this revision.</div>';
      return {count:1,run(){},destroy(){}};
    }
    const phases = task.situation?.phases || task.phases;
    const bySource = new Map(phases.map(phase => [phase.sourceId, phase]));
    const readable = text => phases.reduce((value, phase) => value.replaceAll(phase.sourceId, code(phase)), String(text || ''))
      .replace(/\bevidence_[a-f0-9]+\b/g, 'saved evidence');
    if (!decisions.length) {
      host.innerHTML = '<div class="branch-single"><h4>No branch decision needed</h4><p>This task follows a single demonstrated route.</p></div>';
      return {count:1, run(){}, destroy(){}};
    }
    const steps = decisions.flatMap((decision,d) => decision.alternatives.map((_,a) => [d,a]));
    let selectedDecision = 0, selectedCase = 0, cursor = 0, held = false;
    const decisionName = decision => decision.source_id && bySource.has(decision.source_id) ? 'After ' + code(bySource.get(decision.source_id)) : 'Task entry';
    host.innerHTML = '<div class="branch-toolbar"><div class="branch-decision-picker" aria-label="Branch points">' + decisions.map((d,i) => '<button type="button" data-branch-decision="' + i + '">' + esc(decisionName(d)) + '</button>').join('') + '</div><button type="button" data-branch-play>Pause</button></div>' +
      '<div class="branch-decision-panels">' + decisions.map((decision,index) => {
        const source = bySource.get(decision.source_id);
        return '<section class="branch-decision" data-branch-panel="' + index + '" hidden aria-label="' + esc(decisionName(decision)) + '"><div class="branch-context">' + (source ? '<span>Classify the scene after</span><b>' + code(source) + '</b><strong>' + esc(actionName(source)) + '</strong>' : '<span>Classify the scene at task entry</span>') + '</div><div class="branch-evidence-grid" style="--branch-count:' + decision.alternatives.length + '">' + decision.alternatives.map((alternative,a) => {
          const target = bySource.get(alternative.target_id);
          const sequenceLabels = task.graph.paths.filter(p => alternative.path_ids?.includes(p.id)).map(p => 'Sequence ' + (task.graph.paths.indexOf(p)+1)).join(' · ');
          return '<article class="branch-case-evidence" data-branch-evidence="' + a + '"><button type="button" class="branch-case-heading" data-branch-case="' + a + '"><b>Case ' + String.fromCharCode(65+a) + '</b><span>' + esc(sequenceLabels) + '</span></button><p class="branch-condition">' + esc(alternative.condition) + '</p>' +
            (alternative.image ? '<figure><a href="' + esc(alternative.image) + '" target="_blank" rel="noopener" aria-label="Open Case ' + String.fromCharCode(65+a) + ' evidence"><img src="' + esc(alternative.image) + '" alt="Case ' + String.fromCharCode(65+a) + ': ' + esc(alternative.condition) + '" width="640" height="480"></a><figcaption>' + (alternative.episodes != null ? esc(alternative.episodes) + ' demonstrations' : 'Saved branch evidence') + '</figcaption></figure>' : '<p class="branch-missing">No branch evidence image saved.</p>') +
            (target ? '<div class="branch-next"><span class="module-kicker">NEXT STEPS</span>' + [...new Set(alternative.routes.flatMap(route => route.actionIds))].map(id => {
              const phase=bySource.get(id);
              return phase ? '<button type="button" data-branch-case="' + a + '"><b>' + code(phase) + '</b><span>' + esc(actionName(phase)) + '</span></button>' : '';
            }).join('') + '<p>' + esc(target.prompt || '') + '</p></div>' : '') + '</article>';
        }).join('') + '</div>' + (decision.reason ? '<div class="branch-saved-reason"><span class="module-kicker">CLASSIFICATION BASIS</span><p>' + esc(readable(decision.reason)) + '</p></div>' : '') + '</section>';
      }).join('') + '</div>';

    const activePanel = () => host.querySelector('[data-branch-panel="' + selectedDecision + '"]');
    function show(d,a) {
      selectedDecision=d; selectedCase=a;
      host.dataset.decision=decisions[d].id;host.dataset.case=String(a);
      host.querySelectorAll('[data-branch-panel]').forEach(panel => {panel.hidden=Number(panel.dataset.branchPanel)!==d;});
      host.querySelectorAll('[data-branch-decision]').forEach(button => button.setAttribute('aria-pressed',String(Number(button.dataset.branchDecision)===d)));
      const panel=activePanel();
      panel.querySelectorAll('[data-branch-case]').forEach(button => button.setAttribute('aria-pressed',String(Number(button.dataset.branchCase)===a)));
      panel.querySelectorAll('[data-branch-evidence]').forEach(element => element.classList.toggle('is-selected',Number(element.dataset.branchEvidence)===a));
      host.querySelector('[data-branch-play]').textContent=held?'Continue':'Pause';
    }
    host.addEventListener('click',event => {
      const button=event.target.closest('button');
      if(!button || !host.contains(button)) {
        if(event.target.closest('a'))return;
        const card=event.target.closest('[data-branch-evidence]');
        if(!card)return;
        held=true;show(selectedDecision,Number(card.dataset.branchEvidence));
        cursor=(steps.findIndex(([d,a])=>d===selectedDecision&&a===selectedCase)+1)%steps.length;
        onManual({held, index: steps.findIndex(([d,a])=>d===selectedDecision&&a===selectedCase)});return;
      }
      if(button.hasAttribute('data-branch-play'))held=!held;
      else {
        held=true;
        show(Number(button.dataset.branchDecision ?? selectedDecision),Number(button.dataset.branchCase ?? 0));
      }
      cursor=(steps.findIndex(([d,a])=>d===selectedDecision&&a===selectedCase)+1)%steps.length;
      host.querySelector('[data-branch-play]').textContent=held?'Continue':'Pause';
      onManual({held, index: steps.findIndex(([d,a])=>d===selectedDecision&&a===selectedCase) + (held ? 0 : 1)});
    });
    show(0,0);
    return {
      count:steps.length,
      start() {held=false;cursor=0;show(0,0);},
      run({animate,index}) {
        if(held)return;
        const [d,a]=steps[index ?? cursor];show(d,a);
        cursor=(steps.findIndex(([di,ai])=>di===d&&ai===a)+1)%steps.length;
        const panel=activePanel();
        animate(panel.querySelector('.branch-case-evidence.is-selected'),[{opacity:.75,transform:'translateY(3px)'},{opacity:1,transform:'translateY(0)'}],{duration:600,delay:500,fill:'backwards'});
      },
      destroy(){}
    };
  }
  window.WalleBranching={model,create};
})();
