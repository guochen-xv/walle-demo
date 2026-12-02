/* Complete Situated Learning walkthrough for the static demo. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const store = window.WalleTaskStore;
  if (!store) return;

  let selectedPhase = 0;
  const phaseDuration = 1000;
  let selectedControlPhase = 0;
  let selectedPathIndex = 0;
  let selectedEventIndex = 0;
  let playing = false;
  let walkthrough, activateGraphTab, mergeView, branchView;
  let graphStep = 0, graphHeld = false;
  let localizationCursor = 0, localizationAdvance = false, localizationHeld = false;
  let syncDemoPlayback = () => {};
  let segmentationEvents = [];
  const taskRecordings = {
    unzip: {
      videos: {main: 'dataset-assets/unzip-2026-11-12_114008/main.mp4', left: 'dataset-assets/unzip-2026-11-12_114008/left.mp4', right: 'dataset-assets/unzip-2026-11-12_114008/right.mp4'},
      posters: {main: 'dataset-assets/unzip-2026-11-12_114008/main.jpg', left: 'dataset-assets/unzip-2026-11-12_114008/left.jpg', right: 'dataset-assets/unzip-2026-11-12_114008/right.jpg'}, pathAssets: {1: 'dataset-assets/unzip-2026-11-12_114008-ep1', 6: 'dataset-assets/unzip-2026-11-12_114008-ep6'}, dataset: '2026-11-12_114008', episodeId: 1, signalKey: 'unzip'
    },
    buckle: {
      videos: {main: 'dataset-assets/buckle-2026-10-26_142449/main.mp4', left: 'dataset-assets/buckle-2026-10-26_142449/left.mp4', right: 'dataset-assets/buckle-2026-10-26_142449/right.mp4'},
      posters: {main: 'dataset-assets/buckle-2026-10-26_142449/main.jpg', left: 'dataset-assets/buckle-2026-10-26_142449/left.jpg', right: 'dataset-assets/buckle-2026-10-26_142449/right.jpg'}, dataset: '2026-10-26_142449', episodeId: 27, signalKey: 'buckle'
    },
    coin: {
      videos: {main: 'dataset-assets/coin-robodojo-depth-deposit-coin/main.mp4', left: 'dataset-assets/coin-robodojo-depth-deposit-coin/left.mp4', right: 'dataset-assets/coin-robodojo-depth-deposit-coin/right.mp4'},
      posters: {main: 'dataset-assets/coin-robodojo-depth-deposit-coin/main.jpg', left: 'dataset-assets/coin-robodojo-depth-deposit-coin/left.jpg', right: 'dataset-assets/coin-robodojo-depth-deposit-coin/right.jpg'}, pathAssets: {2: 'dataset-assets/coin-robodojo-depth-deposit-coin-ep2', 18: 'dataset-assets/coin-robodojo-depth-deposit-coin-ep18', 28: 'dataset-assets/coin-robodojo-depth-deposit-coin-ep28', 78: 'dataset-assets/coin-robodojo-depth-deposit-coin-ep78'}, dataset: 'robodojo_depth_deposit_coin', episodeId: 78, signalKey: 'coin'
    }
  };

  const blackBagEventSpecs = [
    [0, 32, 'L_close', 'close', ['left']],
    [33, 411, 'L_move', 'move', ['left']],
    [412, 541, 'L_open', 'open', ['left']],
    [542, 562, 'R_close', 'close', ['right']],
    [563, 778, 'R_move', 'move', ['right']],
    [779, 906, 'R_open', 'open', ['right']],
    [907, 1374, 'L_move + R_move', 'move', ['left', 'right']],
    [1375, 1695, 'L_close + R_close', 'combined', ['left', 'right']],
    [1696, 2103, 'R_move', 'move', ['right']],
    [2104, 2658, 'L_move + R_move', 'move', ['left', 'right']],
    [2659, 2854, 'L_open + R_open', 'open', ['left', 'right']]
  ];

  const allPhases = task => task.situation && task.situation.phases || task.phases || [];
  const taskPaths = task => task && task.graph && Array.isArray(task.graph.paths) ? task.graph.paths : [];
  const selectedPath = task => taskPaths(task)[selectedPathIndex] || null;
  const pathLabel = (task, index = selectedPathIndex) => {
    const path = taskPaths(task)[index];
    if (!path) return 'All demonstrated sequences';
    return 'Path ' + (index + 1) + (path.episode != null ? ' · Ep. ' + path.episode : '');
  };
  const phases = task => {
    const all = allPhases(task);
    const path = selectedPath(task);
    if (!path || !task.graph || !Array.isArray(task.graph.nodes)) return all;
    const orderedIds = [...new Set(task.graph.nodes
      .filter(node => node.kind === 'action' && node.paths?.includes(path.id))
      .sort((a, b) => Number(a.level ?? a.phase) - Number(b.level ?? b.phase))
      .map(node => Number(node.phase)))];
    return orderedIds.map(id => all.find(phase => Number(phase.id) === id)).filter(Boolean);
  };
  const analysisPhases = task => phases(task).filter(phase => phase.kind !== 'home');
  const recordingForTask = task => {
    const recording = taskRecordings[task.id];
    const path = selectedPath(task);
    const episode = path && path.episode != null ? path.episode : recording && recording.episodeId;
    const base = recording && recording.pathAssets && recording.pathAssets[episode];
    if (!base) return recording;
    return {
      ...recording,
      videos: {main: base + '/main.mp4', left: base + '/left.mp4', right: base + '/right.mp4'},
      posters: {main: base + '/main.jpg', left: base + '/left.jpg', right: base + '/right.jpg'},
      episodeId: episode
    };
  };
  const datasetSignalForTask = task => {
    const recording = taskRecordings[task.id];
    const bundle = recording && window.WALLE_DATASET_SIGNALS && window.WALLE_DATASET_SIGNALS[recording.signalKey];
    if (!bundle) return null;
    const path = selectedPath(task);
    return path && Array.isArray(bundle.paths) ? bundle.paths.find(item => Number(item.episodeId) === Number(path.episode)) || bundle : bundle;
  };
  const phaseName = phase => phase.kind === 'home'
    ? 'Return home'
    : (phase.target ? (phase.operation || 'Operation') + ' · ' + phase.target : phase.operation || 'Prepared phase');
  const method = phase => phase.kind === 'home' ? 'Home' : phase.capability && (phase.capability.learning_skill || phase.capability.primary) || 'Control';
  const image = phase => phase.media && (phase.media.reference || phase.media.main || phase.media.poster) || '';
  const temporalMainFrames = phase => {
    const video = phase.media && phase.media.video;
    if (video && /\.mp4(?:\?|$)/i.test(video)) {
      const stem = video.replace(/\.mp4(?:\?.*)?$/i, '');
      return [
        {label: 'Start', src: stem + '-start.jpg'},
        {label: 'Process', src: stem + '-process.jpg'},
        {label: 'End', src: stem + '-end.jpg'}
      ];
    }
    const main = phase.media && (phase.media.main || phase.media.reference || phase.media.poster) || '';
    return [{label: 'Reference', src: main}, {label: 'Reference', src: main}, {label: 'Reference', src: main}];
  };
  const phaseAt = task => allPhases(task).find(phase => Number(phase.id) === Number(selectedControlPhase)) || phases(task)[0] || allPhases(task)[0];
  function graphStageStart(key) {
    if (key === 'timeline') return 0;
    const columns = new Set([...document.querySelectorAll('#graph-tab-timeline [data-timeline-phase]')].map(event => event.dataset.timelineColumn)).size;
    return columns + (key === 'branch' ? mergeView?.count || 1 : 0);
  }

  function seekGraphStage(key, {held, index}) {
    graphStep = graphStageStart(key) + index;
    graphHeld = held;
    walkthrough.restart('graph');
  }

  function renderGraphModules(task) {
    mergeView?.destroy();
    branchView?.destroy();
    document.querySelectorAll('#learning-graph-preview,#learning-graph-result').forEach(node => node.remove());
    renderGraphPreview(task);
  }

  function renderGraphPreview(task) {
    const board = $('#offline-view');
    if (!board) return;
    const graph = task.graph || {};
    const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
    const paths = Array.isArray(graph.paths) ? graph.paths : [];
    const states = nodes.filter(node => node.kind === 'state');
    const actions = nodes.filter(node => node.kind === 'action');
    const phases = allPhases(task);
    const phaseCount = phases.length;
    const decisions = (window.WALLE_SITUATION_DETAILS?.[task.id]?.decisions || []).filter(d => d.alternatives.length > 1);
    const branchCount = decisions.reduce((total, decision) => total + decision.alternatives.length, 0);
    const phaseById = new Map(phases.map(phase => [Number(phase.id), phase]));
    const pathActions = path => actions.filter(node => Array.isArray(node.paths) && node.paths.includes(path.id)).sort((a, b) => Number(a.level ?? a.phase ?? 0) - Number(b.level ?? b.phase ?? 0) || Number(a.phase ?? 0) - Number(b.phase ?? 0));
    const timelineLevels = [...new Set(actions.map(node => Number(node.level ?? node.phase ?? 0)))].sort((a, b) => a - b);
    const timelineColumns = Math.max(1, timelineLevels.length);
    const timelineAxis = timelineLevels.map((_, index) => '<span data-timeline-column="' + (index + 1) + '">T' + String(index + 1).padStart(2, '0') + '</span>').join('');
    const timelineRows = paths.map((path, index) => {
      const events = pathActions(path).map((node, eventIndex) => {
        const column = timelineLevels.indexOf(Number(node.level ?? node.phase ?? 0)) + 1;
        const phase = phaseById.get(Number(node.phase));
        const label = phase?.kind === 'home' ? 'Return home' : ({acquisition: 'Grasp', placement: 'Place', execution: 'Execute', move: 'Move'}[phase?.operation] || phase?.operation || 'Action');
        const target = phase?.kind === 'home' ? '' : phase?.target || node.label || '';
        const description = 'P' + String(node.phase ?? '').padStart(2, '0') + ' · ' + label + (target ? ' · ' + target : '') + (phase?.prompt ? ' — ' + phase.prompt : '');
        return '<article class="graph-timeline-event' + (phase?.kind === 'home' ? ' kind-home' : '') + '" tabindex="0" data-timeline-phase="' + node.phase + '" data-timeline-index="' + eventIndex + '" data-timeline-column="' + column + '" style="--timeline-column:' + column + '" title="' + esc(description) + '" aria-label="' + esc(description) + '"><b>P' + String(node.phase ?? '').padStart(2, '0') + '</b><strong>' + esc(label) + '</strong><small>' + esc(target) + '</small></article>';
      }).join('');
      return '<article class="graph-timeline-row"><header>Sequence ' + (index + 1) + '</header><div class="graph-timeline-track">' + events + '</div></article>';
    }).join('');

    const empty = text => '<div class="graph-tab-empty">' + esc(text) + '</div>';
    const graphPanel = document.createElement('section');
    graphPanel.id = 'learning-graph-preview';
    graphPanel.className = 'learning-graph-preview';
    graphPanel.setAttribute('aria-label', 'Situation graph construction preview');
    graphPanel.innerHTML =
      '<div class="learning-graph-heading"><div><span class="module-kicker">03 / SITUATION GRAPH</span><h3>Situation graph construction</h3></div></div>' +
      '<div class="learning-graph-body">' +
      '<div class="graph-tabs" role="tablist" aria-label="Situation graph construction stages"><button type="button" role="tab" aria-selected="true" aria-controls="graph-tab-timeline" data-graph-tab="timeline"><b>01</b><span>Timeline alignment</span><small>Align demonstrated paths</small></button><button type="button" role="tab" aria-selected="false" aria-controls="graph-tab-merge" data-graph-tab="merge"><b>02</b><span>Phase merging</span><small>Build shared phases</small></button><button type="button" role="tab" aria-selected="false" aria-controls="graph-tab-branch" data-graph-tab="branch"><b>03</b><span>Branch classification</span><small>Observe and choose a route</small></button></div>' +
      '<div class="graph-tab-panels"><section id="graph-tab-timeline" class="graph-tab-panel" data-graph-panel="timeline" role="tabpanel"><span class="timeline-playback-position"></span><div class="graph-timeline-viewport" tabindex="0" role="region" aria-label="Aligned sequences; scroll horizontally"><div class="graph-timeline-chart" style="--timeline-columns:' + timelineColumns + '"><div class="graph-timeline-axis">' + timelineAxis + '</div>' + (timelineRows || empty('No demonstrated paths')) + '</div></div></section>' +
      '<section id="graph-tab-merge" class="graph-tab-panel" data-graph-panel="merge" role="tabpanel" hidden><div class="merge-view"></div></section>' +
      '<section id="graph-tab-branch" class="graph-tab-panel" data-graph-panel="branch" role="tabpanel" hidden><div class="branch-view"></div></section></div>' +
      '<div class="graph-processing-output"><div><span class="module-kicker">OUTPUT → 04</span><strong>Situation graph</strong><small>Used below to learn localization and bind skills.</small></div><div class="graph-processing-output-stats"><span><strong>' + phaseCount + '</strong><small>phases</small></span><span><strong>' + states.length + '</strong><small>states</small></span><span><strong>' + branchCount + '</strong><small>branches</small></span></div></div></div>';
    const skillsModule = $('#skills-module');
    if (skillsModule && skillsModule.parentElement === board) board.insertBefore(graphPanel, skillsModule);
    else board.appendChild(graphPanel);
    mergeView = window.WalleMerging.create(graphPanel.querySelector('.merge-view'), task, selection => seekGraphStage('merge', selection));
    branchView = window.WalleBranching.create(graphPanel.querySelector('.branch-view'), task, selection => seekGraphStage('branch', selection));
    const resultPanel = document.createElement('section');
    resultPanel.id = 'learning-graph-result';
    resultPanel.className = 'learning-graph-result';
    resultPanel.setAttribute('aria-label', 'Clickable Situation graph result');
    skillsModule.querySelector('.control-section-meta .localization-phase-count').textContent = actions.length + ' actions';
    resultPanel.innerHTML = '<div class="graph-svg-scroll" tabindex="0" role="region" aria-label="Phase graph"><div class="graph-svg-host">' + situationGraphSvg(task, phaseById) + '</div></div><p class="localization-graph-note">Choose an action to explore its learning evidence.</p>';
    let workspace = skillsModule.querySelector('.localization-workspace');
    if (!workspace) {
      workspace = document.createElement('div');
      workspace.className = 'localization-workspace';
      skillsModule.appendChild(workspace);
      workspace.appendChild($('#control-overview'));
    }
    workspace.prepend(resultPanel);
    const tabs = graphPanel.querySelectorAll('[data-graph-tab]');
    const panels = graphPanel.querySelectorAll('[data-graph-panel]');
    const activateTab = (key, {animate = true} = {}) => {
      const changed = graphPanel.querySelector('[data-graph-tab][aria-selected=true]')?.dataset.graphTab !== key;
      tabs.forEach(tab => {
        const active = tab.dataset.graphTab === key;
        tab.setAttribute('aria-selected', String(active));
        tab.tabIndex = active ? 0 : -1;
      });
      panels.forEach(panel => { panel.hidden = panel.dataset.graphPanel !== key; });
      const activeTab = graphPanel.querySelector('[data-graph-tab][aria-selected=true]');
      const tabBar = activeTab.parentElement;
      const a = activeTab.getBoundingClientRect(), b = tabBar.getBoundingClientRect();
      if (a.left < b.left || a.right > b.right) tabBar.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
      if (changed) window.WalleMotion.enter(animate ? graphPanel.querySelector('[data-graph-panel="' + key + '"]') : null, graphPanel);
    };
    const selectTab = key => {
      activateTab(key);
      graphStep = graphStageStart(key);
      graphHeld = false;
      mergeView?.start?.();
      branchView?.start?.();
      walkthrough.restart('graph');
    };
    tabs.forEach(tab => {
      tab.addEventListener('click', () => selectTab(tab.dataset.graphTab));
      tab.addEventListener('keydown', event => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const list = [...tabs], index = list.indexOf(tab), next = event.key === 'ArrowRight' ? (index + 1) % list.length : (index - 1 + list.length) % list.length;
        list[next].focus({preventScroll: true});
        selectTab(list[next].dataset.graphTab);
      });
    });
    activateGraphTab = activateTab;
    activateTab('timeline');
    resultPanel.querySelectorAll('[data-graph-node]').forEach(node => {
      node.addEventListener('click', () => selectGraphNode(task, node.dataset.graphNode));
      node.addEventListener('keydown', event => {if (['Enter', ' '].includes(event.key)) {event.preventDefault();selectGraphNode(task, node.dataset.graphNode);}});
    });
    updateGraphSelection();
  }

  function svgText(value, max = 31) {
    const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
    return text.length > max ? text.slice(0, Math.max(1, max - 1)) + '…' : text;
  }

  function situationGraphSvg(task, phaseById) {
    const nodes = task.graph?.nodes || [], edges = task.graph?.edges || [];
    if (!nodes.length) return '<div class="graph-empty">No Situation graph available</div>';
    const levels = [...new Set(nodes.map(n => Number(n.level || 0)))].sort((a,b) => a-b);
    const rows = levels.map(level => nodes.filter(n => Number(n.level || 0) === level));
    const lanes = Math.max(...rows.map(row => row.length));
    const height = Math.max(144, lanes * 80 + 48), positions = new Map();
    let x = 24;
    rows.forEach((row, column) => {
      const width = row.some(n => n.kind === 'action') ? 132 : 28;
      row.forEach((node,i) => {
        const cy = height/2 + (i-(row.length-1)/2)*80;
        const h = node.kind === 'action' ? 54 : 28;
        positions.set(node.id, {x, width, cx:x+width/2, y:cy-h/2, cy, column});
      });
      x += width + 28;
    });
    const width = x;
    const connections = edges.map(edge => {
      const a = positions.get(edge.source), b = positions.get(edge.target);
      if (!a || !b) return '';
      const start = a.x+a.width, end = b.x-4, mid = (start+end)/2;
      const lane = a.cy < height/2 ? 10 : height-10;
      const path = b.column-a.column > 1
        ? 'M' + start + ',' + a.cy + ' C' + (start+16) + ',' + a.cy + ' ' + (start+16) + ',' + lane + ' ' + (start+28) + ',' + lane + ' L' + (end-20) + ',' + lane + ' Q' + (end-8) + ',' + lane + ' ' + (end-8) + ',' + b.cy + ' L' + end + ',' + b.cy
        : 'M' + start + ',' + a.cy + ' C' + mid + ',' + a.cy + ' ' + mid + ',' + b.cy + ' ' + end + ',' + b.cy;
      return '<path class="graph-svg-edge" data-edge-source="' + esc(edge.source) + '" data-edge-target="' + esc(edge.target) + '" d="' + path + '"/>';
    }).join('');
    const markup = nodes.map(node => {
      const pos = positions.get(node.id), phase = phaseById.get(Number(node.phase));
      if (node.kind === 'state') return '<g class="graph-svg-node state" data-state-node="' + esc(node.id) + '"><title>' + esc(node.label || 'Observed state') + '</title><circle cx="' + pos.cx + '" cy="' + pos.cy + '" r="14"/><circle class="state-center" cx="' + pos.cx + '" cy="' + pos.cy + '" r="3"/></g>';
      const name = phase?.kind === 'home' ? 'Return home' : ({acquisition:'Grasp',placement:'Place',execution:'Execute',move:'Move'}[phase?.operation] || phase?.operation || 'Action');
      const title = phase?.kind === 'home' ? name : name + (phase?.target ? ' · ' + phase.target : '');
      return '<g class="graph-svg-node action' + (phase?.kind === 'home' ? ' home' : '') + '" data-graph-node="' + esc(node.id) + '" data-phase-key="' + node.phase + '" tabindex="0" role="button" aria-label="P' + String(node.phase).padStart(2,'0') + ' ' + esc(title) + '"><title>' + esc(title + ' — ' + (phase?.prompt || node.label || '')) + '</title><rect x="' + (pos.cx-66) + '" y="' + pos.y + '" width="132" height="54" rx="8"/><text class="graph-svg-phase" text-anchor="middle" x="' + pos.cx + '" y="' + (pos.y+19) + '">P' + String(node.phase).padStart(2,'0') + '</text><text class="graph-svg-title" text-anchor="middle" x="' + pos.cx + '" y="' + (pos.y+38) + '">' + esc(svgText(title,21)) + '</text></g>';
    }).join('');
    return '<svg class="situation-graph-svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '" role="group" aria-label="Learning phase graph"><defs><marker id="learning-phase-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4L0 8Z" fill="#a4b7c6"/></marker></defs>' + connections + markup + '</svg>';
  }

  function localizationPages(task) {
    const byId = new Map(allPhases(task).map(phase => [Number(phase.id), phase]));
    const seen = new Set();
    return (task.graph?.nodes || []).filter(n => n.kind === 'action')
      .slice().sort((a,b) => Number(a.level || 0) - Number(b.level || 0))
      .flatMap(node => {
        const phase = byId.get(Number(node.phase));
        if (!phase || seen.has(phase.id)) return [];
        seen.add(phase.id);
        return window.WalleLocalization.steps(task, phase).steps.map(([step]) => ({phase, step}));
      });
  }

  function seekLocalization(step) {
    const pages = localizationPages(store.current);
    const index = pages.findIndex(page => Number(page.phase.id) === selectedControlPhase && (!step || page.step === step));
    localizationCursor = Math.max(0, index);
    localizationAdvance = false;
    walkthrough.restart('localization');
  }

  function selectGraphNode(task, nodeId) {
    const node = task.graph && Array.isArray(task.graph.nodes) ? task.graph.nodes.find(item => item.id === nodeId) : null;
    if (!node || node.phase == null) return;
    selectedControlPhase = Number(node.phase);
    localizationHeld = false;
    renderSkills(task);
    updateGraphSelection();
    seekLocalization();
  }

  function updateGraphSelection() {
    document.querySelectorAll('#learning-graph-result [data-graph-node]').forEach(node => {
      const phase = Number(node.dataset.phaseKey);
      const selected = Number.isFinite(phase) && phase === Number(selectedControlPhase);
      node.classList.toggle('selected', selected);
      node.setAttribute('aria-pressed', String(selected));
      if (selected) {
        const scroller = node.closest('.graph-svg-scroll');
        const a = node.getBoundingClientRect(), b = scroller.getBoundingClientRect();
        if (a.left < b.left + 20 || a.right > b.right - 20) scroller.scrollLeft += a.left - b.left - b.width/2 + a.width/2;
      }
    });
  }

  function renderDemonstrations(task) {
    const host = $('#mini-episodes');
    if (!host) return;
    const demos = task.demos || [];
    const selected = Math.max(0, store.list.findIndex(item => item.id === task.id));
    const mediaMarkup = (src, alt, active, poster) => {
      if (!src) return '<div class="demo-inline-video demo-media-empty" aria-hidden="true"></div>';
      const video = /\.(mp4|webm|mov)(\?|$)/i.test(src);
      const cacheSrc = video ? src + (src.includes('?') ? '&' : '?') + 'v=3x-20261124' : src;
      if (video && !active) return '<img class="demo-inline-video" src="' + esc(poster || '') + '" alt="' + esc(alt) + '" loading="lazy">';
      return video
        ? '<video class="demo-inline-video" src="' + esc(cacheSrc) + '" ' +
          (active ? 'data-demo-playing="true" loop ' : '') +
          'muted playsinline preload="' + (active ? 'auto' : 'none') + '" poster="' + esc(poster || '') + '" aria-label="' + esc(alt) + '"></video>'
        : '<img class="demo-inline-video" src="' + esc(src) + '" alt="' + esc(alt) + '" loading="lazy">';
    };
    const syncPlayback = () => {
      host.querySelectorAll('.mini-episode').forEach(card => {
        const shouldPlay = playing && card.classList.contains('focus');
        card.querySelectorAll('video[data-demo-playing]').forEach(video => {
          video.muted = true;
          video.loop = true;
          video.playbackRate = 1;
          if (shouldPlay) video.play().catch(() => {});
          else video.pause();
        });
      });
    };
    syncDemoPlayback = syncPlayback;
    const existing = [...host.querySelectorAll('.mini-episode[data-task-id]')];
    const sameCards = existing.length === store.list.length && existing.every(card => store.list.some(item => item.id === card.dataset.taskId));
    if (sameCards) {
      existing.forEach((card, index) => {
        const item = store.list.find(entry => entry.id === card.dataset.taskId);
        if (!item) return;
        const active = item.id === task.id;
        const relative = (index - selected + store.list.length) % store.list.length;
        const position = active ? 'center' : relative === 1 ? 'right' : 'left';
        const demo = (item.demos || [])[0] || {};
        const recording = item.id === task.id ? recordingForTask(task) : taskRecordings[item.id];
        const views = recording ? recording.videos : (demo.views || {});
        const posters = recording ? recording.posters : {};
        const poster = posters.main || demo.poster || '';
        card.dataset.position = position;
        card.classList.toggle('focus', active);
        card.setAttribute('aria-current', String(active));
        const viewsHost=card.querySelector('.episode-views');
        const template=document.createElement('template');
        template.innerHTML = [
          [views.left || poster, 'Left wrist demonstration', posters.left || poster],
          [views.main || demo.video || poster, 'Main camera demonstration', posters.main || poster],
          [views.right || poster, 'Right wrist demonstration', posters.right || poster]
        ].map(([src, alt, mediaPoster]) => '<figure>' + mediaMarkup(src, alt, active, mediaPoster) + '</figure>').join('');
        // Replaying a task must retain its loaded video elements and buffers.
        if(viewsHost.innerHTML!==template.innerHTML)viewsHost.replaceChildren(template.content);
        const meta = card.querySelector('.learning-demo-meta');
        if (meta) meta.textContent = (item.demos && item.demos.length || 0) + ' representative phase views · ' + allPhases(item).length + ' phases';
      });
      syncPlayback();
      return;
    }
    host.innerHTML = '<div class="learning-carousel-note">Select a demonstration to change the complete workflow.</div>' +
      store.list.map((item, index) => {
        const demo = (item.demos || [])[0] || {};
        const recording = item.id === task.id ? recordingForTask(task) : taskRecordings[item.id];
        const views = recording ? recording.videos : (demo.views || {});
        const posters = recording ? recording.posters : {};
        const poster = posters.main || demo.poster || '';
        const active = item.id === task.id;
        const relative = (index - selected + store.list.length) % store.list.length;
        const position = active ? 'center' : relative === 1 ? 'right' : 'left';
        const left = views.left || poster || '';
        const main = views.main || demo.video || poster || '';
        const right = views.right || poster || '';
        return '<article class="mini-episode ' + (position === 'center' ? 'focus' : '') +
          '" data-task-id="' + esc(item.id) + '" data-position="' + position +
          '" tabindex="0" role="button" aria-current="' + (position === 'center') + '">' +
          '<p class="demo-task">Task: <strong>' + esc(item.name.replace(/\.$/, '')) +
          '</strong></p><div class="episode-views"><figure>' + mediaMarkup(left, 'Left wrist demonstration', active, posters.left || poster) +
          '</figure><figure>' + mediaMarkup(main, 'Main camera demonstration', active, posters.main || poster) +
          '</figure><figure>' + mediaMarkup(right, 'Right wrist demonstration', active, posters.right || poster) + '</figure></div>' +
          '<small class="learning-demo-meta">' + (item.demos && item.demos.length || 0) +
          ' representative phase views · ' + allPhases(item).length + ' phases</small></article>';
      }).join('');
    host.querySelectorAll('[data-task-id]').forEach(card => {
      const select = () => store.select(card.dataset.taskId);
      card.addEventListener('click', select);
      card.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(); }
      });
    });
    host.classList.toggle('empty', !demos.length);
    syncPlayback();
  }

  function phaseEventLabel(phase) {
    const arm = String(phase.arm || '').toLowerCase();
    const hands = arm === 'both' ? ['L', 'R'] : arm === 'left' ? ['L'] : arm === 'right' ? ['R'] : ['L', 'R'];
    const prompt = String(phase.prompt || '').toLowerCase();
    let kind = phase.kind === 'home' ? 'move' : phase.operation === 'acquisition' ? 'close' : 'move';
    if (/release|open|withdraw/.test(prompt)) kind = 'open';
    if (hands.length === 1) return {label: hands[0] + '_' + kind, kind, hands: arm ? [arm] : ['left']};
    if (kind === 'open') return {label: 'L_move + R_open', kind: 'combined', hands: ['left', 'right']};
    if (phase.operation === 'acquisition') return {label: 'L_close + R_close', kind: 'combined', hands: ['left', 'right']};
    return {label: 'L_move + R_move', kind: 'move', hands: ['left', 'right']};
  }

  function signalAction(start, end, hand, signal = window.WALLE_SIGNALS) {
    const values = signal && signal[hand] || [];
    if (!values.length) return {kind: 'move', label: (hand === 'left' ? 'L' : 'R') + '_move'};
    const span = Math.max(1, Math.min(8, Math.floor((end - start + 1) / 5)));
    const before = values.slice(start, start + span).reduce((sum, value) => sum + value, 0) / span;
    const after = values.slice(Math.max(start, end - span + 1), end + 1).reduce((sum, value) => sum + value, 0) / span;
    const delta = after - before;
    const kind = Math.abs(delta) > .12 ? (delta < 0 ? 'close' : 'open') : 'move';
    return {kind, label: (hand === 'left' ? 'L' : 'R') + '_' + kind};
  }

  function combineSignalActions(actions) {
    const label = actions.map(action => action.label).join(' + ');
    const kinds = new Set(actions.map(action => action.kind));
    return {label, kind: actions.length > 1 || kinds.size > 1 ? 'combined' : actions[0].kind};
  }

  function buildSequence(task) {
    const recording = recordingForTask(task);
    const datasetSignal = datasetSignalForTask(task);
    if (datasetSignal) {
      return datasetSignal.events.map((event, index) => ({
        id: index, start: event.start, end: event.end - 1, label: event.label, kind: event.kind, hands: event.hands,
        source: 'Recorded dataset signal', phase: null
      }));
    }
    if (task.id === 'unzip' && window.WALLE_SIGNALS) {
      return blackBagEventSpecs.map(([start, end, fallbackLabel, fallbackKind, hands], index) => {
        const actions = hands.map(hand => signalAction(start, end, hand));
        const combined = actions.length ? combineSignalActions(actions) : {label: fallbackLabel, kind: fallbackKind};
        return {
        id: index, start, end, label: combined.label || fallbackLabel, kind: combined.kind || fallbackKind, hands, source: 'Recorded gripper signal',
        phase: index < 7 ? phases(task)[Math.min(phaseIndexForFrame(start), phases(task).length - 1)] : phases(task)[3]
        };
      });
    }
    const length = 1000;
    const ps = phases(task);
    return ps.filter(phase => phase.kind !== 'home' || ps.length < 2).map((phase, index, visible) => {
      const event = phaseEventLabel(phase);
      const start = Math.round(index * length / Math.max(1, visible.length));
      const end = Math.round((index + 1) * length / Math.max(1, visible.length)) - 1;
      return {id: index, start, end, label: event.label, kind: event.kind, hands: event.hands,
        source: 'Recorded phase evidence', phase};
    });
  }

  function phaseIndexForFrame(frame) {
    const cuts = [0, 1374, 1695, 2103, 2658, 2854];
    return Math.max(0, cuts.findIndex((cut, index) => frame >= cut && frame < (cuts[index + 1] || Infinity)));
  }

  function phaseForSequenceEvent(task, event, index) {
    const eventPhase = event && event.phase;
    if (eventPhase && eventPhase.id != null) return Number(eventPhase.id);
    const candidates = phases(task).filter(phase => phase.kind !== 'home');
    if (!candidates.length) return 0;
    return Number(candidates[Math.min(index, candidates.length - 1)].id);
  }

  function selectSequenceEvent(task, index) {
    const event = segmentationEvents[index];
    if (!event) return;
    selectedEventIndex = index;
    selectedPhase = phaseForSequenceEvent(task, event, index);
    updateSequenceSwitcher();
    document.querySelectorAll('#coarse-clips [data-coarse]').forEach((button, buttonIndex) => {
      const selected = buttonIndex === index;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    renderSemantic(task, {selectionOnly: true});
  }

  function selectActionPath(task, index) {
    if (!taskPaths(task).length || index === selectedPathIndex) return;
    selectedPathIndex = index;
    selectedEventIndex = 0;
    selectedPhase = 0;
    renderDemonstrations(task);
    renderSegmentation(task);
    renderSemantic(task);
  }

  function eventIndexForPhase(task, phaseId) {
    const index = segmentationEvents.findIndex((event, eventIndex) => phaseForSequenceEvent(task, event, eventIndex) === Number(phaseId));
    if (index >= 0) return index;
    const phase = phases(task).find(item => Number(item.id) === Number(phaseId));
    return phase && phase.kind === 'home' ? -1 : selectedEventIndex;
  }

  function renderSegmentation(task) {
    segmentationEvents = buildSequence(task);
    const length = segmentationEvents.length ? segmentationEvents[segmentationEvents.length - 1].end + 1 : 1;
    selectedEventIndex = 0;
    const recording = recordingForTask(task);
    const datasetSignal = datasetSignalForTask(task);
    const hasSignal = Boolean(datasetSignal || (task.id === 'unzip' && window.WALLE_SIGNALS));
    const count = $('#coarse-count');
    if (count) count.textContent = segmentationEvents.length + ' recorded events · ' + (hasSignal ? 'recorded gripper signal · ' + ((datasetSignal && datasetSignal.fps) || 30) + ' fps' : 'phase-aligned event view');
    const tracks = $('#coarse-tracks');
    const signal = datasetSignal || (task.id === 'unzip' && window.WALLE_SIGNALS) || null;
    const signalPath = side => {
      if (!signal) return 'M0 16 L' + segmentationEvents.map(event => event.start + ' ' + (event.hands.includes(side) ? 8 : 22)).join(' L') + ' L' + length + ' 16';
      const values = signal[side];
      const stride = Math.max(1, Math.ceil(values.length / 650));
      return values.filter((_, index) => index % stride === 0).map((value, index) => (index ? 'L' : 'M') + (index * stride) + ' ' + (24 - value * 20).toFixed(2)).join(' ');
    };
    if (tracks) tracks.innerHTML = ['left', 'right'].map(side =>
      '<div><span>' + (side === 'left' ? 'L' : 'R') + '</span><svg viewBox="0 0 ' + length + ' 28" preserveAspectRatio="none" aria-label="Recorded ' + side + ' gripper"><path d="' + signalPath(side) + '"/>' +
      segmentationEvents.slice(1).map(event => '<line x1="' + event.start + '" x2="' + event.start + '" y1="0" y2="28"/>').join('') + '</svg></div>').join('');
    const clips = $('#coarse-clips');
    if (clips) clips.innerHTML = segmentationEvents.map((event, index) =>
      '<button type="button" data-coarse="' + index + '" data-event-kind="' + event.kind + '" style="left:' + (event.start / length * 100) + '%;width:' + ((event.end - event.start + 1) / length * 100) + '%" title="' + esc(event.label + ' · frames ' + event.start + '–' + event.end) + '"><span>' + esc(event.label) + '</span></button>').join('');
    const axis = document.querySelector('.coarse-frame-axis');
    if (axis) axis.innerHTML = '<span>Frame 0</span><span>' + (hasSignal ? 'Frame ' + Math.max(0, length - 1) : 'Phase-aligned event view') + '</span>';
    const switcher = $('#sequence-switcher');
    if (switcher) switcher.innerHTML = taskPaths(task).map((path, index) =>
      '<button type="button" role="tab" data-path-index="' + index + '" aria-selected="' + (index === selectedPathIndex) + '" title="' + esc(path.sequenceKey || 'Sequence ' + (index + 1)) + '"><small>Sequence ' + (index + 1) + '</small><strong>' + esc((path.sequenceKey || 'Recorded actions').replace(/13_/g, 'R_').replace(/6_/g, 'L_').replace(/>/g, ' → ')) + '</strong></button>').join('');
    if (clips) clips.querySelectorAll('[data-coarse]').forEach((button, index) => {
      button.setAttribute('aria-pressed', String(index === selectedEventIndex));
      button.addEventListener('click', () => selectSequenceEvent(task, index));
    });
    if (switcher) switcher.querySelectorAll('[data-path-index]').forEach((button, index) => {
      button.addEventListener('click', () => selectActionPath(task, index));
    });
  }

  function updateSequenceSwitcher() {
    document.querySelectorAll('#sequence-switcher [data-path-index]').forEach((button, index) => {
      const selected = index === selectedPathIndex;
      button.classList.toggle('selected', selected);
      button.setAttribute('aria-selected', String(selected));
    });
  }

  function routeChip(phase) {
    const target = [phase.target, phase.part].filter(Boolean).join(' · ') || phaseName(phase);
    return '<button type="button" data-phase="' + phase.id + '" class="routed-phase ' +
      String(method(phase)).toLowerCase() + '" aria-pressed="' + (Number(phase.id) === Number(selectedPhase)) +
      '"><img src="' + esc(image(phase)) + '" alt=""><span><small>P' +
      String(phase.id).padStart(2, '0') + '</small>' + esc(target) + '</span></button>';
  }

  function renderSemantic(task, {selectionOnly = false} = {}) {
    const ps = analysisPhases(task);
    if (ps.length && !ps.some(phase => Number(phase.id) === Number(selectedPhase))) selectedPhase = Number(ps[0].id);
    const buttons = $('#semantic-phases');
    if (buttons && !selectionOnly) buttons.innerHTML = ps.map(phase => {
      const eventIndex = segmentationEvents.findIndex((event, index) => phaseForSequenceEvent(task, event, index) === Number(phase.id));
      const event = eventIndex >= 0 ? segmentationEvents[eventIndex] : null;
      const eventLabel = event ? event.label : 'phase evidence';
      const eventKind = event ? event.kind : 'move';
      const kindLabel = eventKind === 'combined' ? 'BIMANUAL' : String(eventKind || 'move').toUpperCase();
      const timelineLabel = event ? 'T' + String(eventIndex + 1).padStart(2, '0') : 'PHASE';
      return '<button type="button" class="phase-map-card phase-map-' + esc(eventKind) + '" data-phase="' + phase.id + '" data-event-index="' + eventIndex + '" aria-pressed="' +
      (Number(phase.id) === Number(selectedPhase)) + '"><span class="phase-map-head"><small>P' +
      String(phase.id).padStart(2, '0') + '</small><span class="phase-map-kind">' + kindLabel + '</span></span><strong class="phase-map-title">' +
      esc(phaseName(phase)) + '</strong><span class="phase-map-action"><b>' + timelineLabel + '</b><span>' + esc(eventLabel) +
      '</span></span><i class="semantic-phase-progress" aria-hidden="true"></i></button>';}).join('');
    const preview = $('#semantic-preview');
    if (preview && !selectionOnly) preview.innerHTML = ps.map(phase =>
      '<article class="semantic-video-card" data-preview-panel="' + phase.id + '" ' +
      (Number(phase.id) !== Number(selectedPhase) ? 'hidden' : '') +
      '><div class="phase-analysis-heading"><div><small>PHASE SUMMARY</small><h4>' + esc(phaseName(phase)) + '</h4></div><span>' + esc(method(phase)) + '</span></div><div class="phase-preview-prompt"><small>DETAILED ANALYSIS</small><p>' +
      esc(phase.prompt || phaseName(phase)) + '</p></div><div class="phase-evidence-heading"><small>MAIN CAMERA · TEMPORAL EVIDENCE</small><span>Start → Process → End</span></div><div class="phase-three-views phase-temporal-views">' +
      temporalMainFrames(phase).map(frame => '<figure><img class="phase-preview-video" src="' +
        esc(frame.src) + '" alt="' + esc(phaseName(phase) + ' · ' + frame.label) +
        '" loading="lazy"><figcaption>' + esc(frame.label) + '</figcaption></figure>').join('') +
      '</div><dl class="phase-analysis-facts"><div><dt>Target</dt><dd>' + esc([phase.target, phase.part].filter(Boolean).join(' · ') || 'Recorded task state') + '</dd></div><div><dt>Goal</dt><dd>' + esc(phase.goal || 'Completion evidence recorded in the phase contract') + '</dd></div><div><dt>Handoff</dt><dd>' + esc(Array.isArray(phase.handoff) ? phase.handoff.join(' · ') : phase.handoff || 'Next phase state') + '</dd></div></dl></article>').join('');
    buttons?.querySelectorAll('[data-phase]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.phase) === selectedPhase)));
    preview?.querySelectorAll('[data-preview-panel]').forEach(panel => {panel.hidden = Number(panel.dataset.previewPanel) !== selectedPhase;});
    document.querySelectorAll('#coarse-clips [data-coarse]').forEach(button => {
      const index = Number(button.dataset.coarse);
      button.classList.toggle('selected', index === selectedEventIndex);
      button.setAttribute('aria-pressed', String(index === selectedEventIndex));
    });
    updateSequenceSwitcher();
    if (!selectionOnly) document.querySelectorAll('#semantic-phases [data-phase]').forEach(button => button.addEventListener('click', () => {
      selectedPhase = Number(button.dataset.phase);
      selectedEventIndex = eventIndexForPhase(task, selectedPhase);
      renderSemantic(task, {selectionOnly: true});
    }));
  }

  function renderSkills(task) {
    const phase = phaseAt(task);
    const first = window.WalleLocalization.steps(task, phase).steps[0]?.[0];
    window.WalleLocalization.render(task, phase, {step:first});
    const button = $('#skills-module [data-localization-play]');
    if (button) {button.textContent = 'Pause'; button.setAttribute('aria-pressed', 'false');}
  }

  // Independent loops share only the section's visibility, not a playback queue.
  function independentAnimationModules() {
    const pulse = (animate, element, delay = 0) => animate(element,
      [{boxShadow: 'inset 0 0 0 0 #48759900'}, {boxShadow: 'inset 0 0 0 2px #48759977'}, {boxShadow: 'inset 0 0 0 0 #48759900'}],
      {duration: 1700, delay, easing: 'ease-in-out'});
    return [
      {
        id: 'analysis', element: $('#parsing-module'),
        run({element, cycle, animate}) {
          const task = store.current;
          // One clock owns the event reveal and its corresponding task-action analysis.
          const buildSteps = () => analysisPhases(task).flatMap(phase => {
            const events = segmentationEvents.flatMap((event, index) =>
              phaseForSequenceEvent(task, event, index) === Number(phase.id) ? [index] : []);
            return (events.length ? events : [-1]).map(eventIndex => ({phase: Number(phase.id), eventIndex}));
          });
          let steps = buildSteps();
          if (!steps.length) return phaseDuration;
          let current = steps.findIndex(step => step.phase === selectedPhase && step.eventIndex === selectedEventIndex);
          if (current < 0) current = Math.max(0, steps.findIndex(step => step.phase === selectedPhase));
          if (cycle > 0) {
            if (current === steps.length - 1) {
              const paths = taskPaths(task);
              if (paths.length > 1) {
                selectActionPath(task, (selectedPathIndex + 1) % paths.length);
                steps = buildSteps();
              }
              current = 0;
            } else current++;
          }
          if (!steps.length) return phaseDuration;
          selectedPhase = steps[current].phase;
          selectedEventIndex = steps[current].eventIndex;
          renderSemantic(task, {selectionOnly: true});
          const duration = phaseDuration;
          const revealDuration = duration * .45;
          const revealEvent = (target, eventIndex, axis) => {
            const position = steps.findIndex(step => step.eventIndex === eventIndex);
            if (position === current) {
              animate(target, [{transform: 'scale' + axis + '(0)', opacity: 0},
                {transform: 'scale' + axis + '(1)', opacity: 1}], {duration: revealDuration});
            } else if (position > current) {
              // Hold unrevealed events until the next shared tick, including pause/resume.
              animate(target, [{opacity: 0}, {opacity: 0}], {duration: duration + 50});
            }
          };
          element.querySelectorAll('#coarse-clips button').forEach((clip, index) => revealEvent(clip, index, 'X'));
          element.querySelectorAll('#coarse-tracks svg').forEach(svg => {
            svg.querySelectorAll('line').forEach((line, index) => revealEvent(line, index + 1, 'Y'));
          });
          const panel = element.querySelector('[data-preview-panel]:not([hidden])');
          animate(panel, [{opacity: .3, transform: 'translateY(7px)'}, {opacity: 1, transform: 'translateY(0)'}], {duration: revealDuration});
          animate(element.querySelector('[aria-pressed=true] .semantic-phase-progress'),
            [{transform: 'scaleX(0)', opacity: 1}, {transform: 'scaleX(1)', opacity: 1}], {duration, easing: 'linear'});
          return duration;
        }
      },
      {
        id: 'graph', element: $('#learning-graph-preview'), duration: 6000,
        run({element, animate}) {
          const timeline = element.querySelector('[data-graph-panel="timeline"]');
          const events = [...timeline.querySelectorAll('[data-timeline-phase]')];
          const columns = [...new Set(events.map(event => Number(event.dataset.timelineColumn)))].sort((a, b) => a - b);
          const mergeCount = mergeView?.count || 1;
          const branchCount = branchView?.count || 1;
          const total = columns.length + mergeCount + branchCount;
          const step = graphStep % total;
          const tab = step < columns.length ? 'timeline' : step < columns.length + mergeCount ? 'merge' : 'branch';
          activateGraphTab(tab, {animate: false});
          const panel = element.querySelector('[data-graph-panel="' + tab + '"]');
          if (graphHeld) return tab === 'merge' ? 3000 : 4000;
          graphStep = (step + 1) % total;
          if (tab === 'timeline') {
            const duration = 500;
            if (!columns.length) return duration;
            const column = columns[step];
            const chart = panel.querySelector('.graph-timeline-chart');
            chart.dataset.activeColumn = String(column);
            panel.querySelector('.timeline-playback-position').textContent = 'T' + String(column).padStart(2, '0') + ' / T' + String(columns.length).padStart(2, '0');
            chart.querySelectorAll('[data-timeline-column]').forEach(item => {
              const active = Number(item.dataset.timelineColumn) === column;
              item.classList.toggle('is-current', active);
              item.classList.toggle('is-upcoming', Number(item.dataset.timelineColumn) > column);
              if (item.parentElement.classList.contains('graph-timeline-axis')) {
                if (active) item.setAttribute('aria-current', 'step');
                else item.removeAttribute('aria-current');
              }
            });
            return duration;
          } else if (tab === 'merge') {
            mergeView?.run({animate, index: step - columns.length});
            return 3000;
          } else {
            branchView?.run({animate, index: step - columns.length - mergeCount});
            return 4000;
          }
        }
      },
      {
        id: 'localization', element: $('#skills-module'), duration: 2000,
        run({element, animate}) {
          if (localizationHeld) return 2000;
          const pages = localizationPages(store.current);
          if (!pages.length) return 2000;
          if (localizationAdvance) localizationCursor = (localizationCursor + 1) % pages.length;
          const page = pages[localizationCursor % pages.length];
          localizationAdvance = true;
          selectedControlPhase = Number(page.phase.id);
          const current = window.WalleLocalization.selection;
          if (current.phaseKey !== store.current.id + ':' + page.phase.id || current.step !== page.step)
            window.WalleLocalization.render(store.current, page.phase, {step:page.step, animate:false});
          updateGraphSelection();
          const result = element.querySelector('.localization-result-body');
          animate(result, [{opacity:.5,transform:'translateY(4px)'},{opacity:1,transform:'translateY(0)'}], {duration:400});
          return 2000;
        }
      }
    ];
  }

  function updateLabels(task) {
    const header = $('#learning-card') && $('#learning-card').querySelector('.method-header p');
    if (header) header.textContent = 'Inspect the evidence produced at each learning stage · ' + task.name;
    const title = $('#demo-module .module-title');
    if (title) title.textContent = 'Robot demonstrations';
    const parsing = $('#parsing-module h3');
    if (parsing) parsing.textContent = 'Action sequence + phase analysis';
    const skills = $('#skills-module h3');
    if (skills) skills.textContent = 'Learning Localization and Binding Skills';
    const skillsKicker = $('#skills-module .module-kicker');
    if (skillsKicker) skillsKicker.textContent = '04 / CONTROL';
    const coarseKicker = $('#parsing-module .module-kicker');
    if (coarseKicker) coarseKicker.textContent = '02 / UNDERSTAND';
    const reasoning = $('#reasoning-module');
    if (reasoning) {
      reasoning.hidden = true;
      reasoning.previousElementSibling?.setAttribute('hidden', '');
      reasoning.nextElementSibling?.setAttribute('hidden', '');
    }
  }

  function connect() {
    window.WalleBridges && window.WalleBridges.connect && window.WalleBridges.connect();
  }

  function render(task, {preservePath = false} = {}) {
    task = task || store.current;
    if (!task) return;
    if (!preservePath) selectedPathIndex = 0;
    selectedEventIndex = 0;
    selectedPhase = Number(analysisPhases(task)[0]?.id || 0);
    selectedControlPhase = Number(allPhases(task)[0]?.id || 0);
    graphStep = 0;
    graphHeld = false;
    localizationCursor = 0; localizationAdvance = false; localizationHeld = false;
    updateLabels(task);
    renderGraphModules(task);
    renderDemonstrations(task);
    renderSegmentation(task);
    renderSemantic(task);
    renderSkills(task);
    connect();
    walkthrough.configure(independentAnimationModules());
  }

  const play = $('#play'), motion = $('#motion');
  function updatePlaybackControls(state = walkthrough?.state) {
    if (!state) return;
    playing = state.status === 'playing';
    const root = $('#learning-card');
    root.dataset.walkthroughState = state.status;
    document.body.classList.toggle('learning-paused', !playing);
    if (play) {
      play.textContent = state.enabled ? '❚❚ Pause animations' : '▶ Resume animations';
      play.setAttribute('aria-label', state.enabled ? 'Pause learning animations' : 'Resume learning animations');
      play.setAttribute('aria-pressed', String(state.enabled));
    }
    if (motion) {
      const enabled = !document.body.classList.contains('motion-off');
      motion.setAttribute('aria-pressed', String(enabled));
      motion.textContent = enabled ? 'Motion on' : 'Motion off';
    }
    const status = $('#play-status');
    if (status) status.textContent = playing ? 'Independent loops · explore at your own pace' : !state.enabled ? 'Animations paused' : 'Animations play while learning is in view';
    syncDemoPlayback();
  }
  walkthrough = window.WalleLearningWalkthrough.create({root: $('#learning-card'), onState: updatePlaybackControls});
  function setPlaying(value) {if (value) walkthrough.play(); else walkthrough.pause();}
  function replay({autoplay=true}={}) {
    walkthrough.pause();
    render(store.current, {preservePath: true});
    $('#mini-episodes').querySelectorAll('video').forEach(video=>{video.currentTime=0;});
    if(autoplay)walkthrough.play();
  }
  if (play) play.onclick = () => setPlaying(!walkthrough.state.enabled);
  if (motion) motion.onclick = () => {
    document.body.classList.toggle('motion-off');
    walkthrough.sync();
  };
  $('#replay')?.addEventListener('click', replay);

  // Graph tabs seek in their own handlers after selection; these controls restart their module.
  const manualSelector = '[data-path-index],[data-coarse],[data-phase],[data-graph-node],[data-localization-step],[data-localization-sample]';
  function selectModule(event) {
    if (event.type === 'keydown' && !['ArrowRight', 'ArrowLeft', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
    const control = event.target.closest(manualSelector);
    if (!control || !$('#learning-card').contains(control)) return;
    if (control.closest('#skills-module')) return;
    queueMicrotask(() => walkthrough.restart('analysis'));
  }
  $('#learning-card').addEventListener('click', selectModule, true);
  $('#learning-card').addEventListener('keydown', selectModule, true);
  $('#skills-module').addEventListener('localization-select', event => {
    localizationHeld = event.detail.held || false;
    const button = $('#skills-module [data-localization-play]');
    if (button) {button.textContent = localizationHeld ? 'Continue' : 'Pause'; button.setAttribute('aria-pressed', String(localizationHeld));}
    seekLocalization(event.detail.step);
  });
  store.on(task => render(task));
  render(store.current);
  window.addEventListener('resize', connect);
  window.WalleCanvas = {render, connect, replay, setPlaying, setNavigationActive(value) {walkthrough.suspend(value);}, get walkthrough() {return walkthrough.state;}};
})();
