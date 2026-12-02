/* Read-only localization evidence from the selected Situation revision. */
(() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const names = {pure_sam: 'Direct SAM', full_point: 'Full-image point', full_text: 'Full-image text', text_box_reference: 'Text box + point', local_text_small: 'Small crop + text', local_text_large: 'Large crop + text', local_text_reseed: 'Crop + reseed'};
  const statusName = value => ({validated: 'Passed', passed: 'Passed', completed: 'Completed', accepted: 'Accepted', skipped: 'Skipped', not_needed: 'Not needed', not_passed: 'Not passed', inputs_ready: 'Materials ready', not_applicable: 'Not applicable'})[value] || 'Not recorded';
  const percent = value => typeof value === 'number' ? (100 * value).toFixed(1).replace(/\.0$/, '') + '%' : '—';
  const hand = value => ({left: 'Left hand', right: 'Right hand', both: 'Both hands'})[value] || value || 'Recorded execution';
  const method = phase => phase.kind === 'home' ? 'home' : phase.capability?.learning_skill || phase.capability?.primary;
  const sourceLabel = gate => ({rgb: 'Saved RGB review', geometry: 'Saved geometry review', baseline_test: 'Saved test review', baseline_final: 'Saved representative review'})[gate] || 'Saved review';
  const reference = phase => phase.media?.reference || phase.media?.main || phase.media?.poster;
  let phaseKey = '', selectedStep = '', selectedSample = 0, selectedImageMode = 'segmentation';
  const dataFor = (task, phase) => {
    const exported = window.WALLE_LOCALIZATION?.[task.id];
    return exported?.revision === task.revision ? exported.phases[phase.id] || {} : {};
  };

  function routeFor(phase, data) {
    const skill = method(phase);
    if (['vla', 'home', 'fixed_move'].includes(skill)) return skill;
    return data.route === 'fixed_relative_pose_v1' ? 'relative' : 'visual';
  }

  function skillName(phase, route) {
    if (route === 'relative') return 'Relative grasp';
    return ({vla: 'VLA policy', home: 'Return home', fixed_move: 'Fixed move', placement: 'Placement', demonstration_grasp: 'Visual grasp'})[method(phase)] || 'Recorded skill';
  }

  function stepsFor(route, data) {
    if (route === 'relative') return [['binding', 'Relative grasp', statusName(data.cooperative?.material_status)]];
    if (route === 'fixed_move') return [['reference', 'Move screening', statusName(data.move?.status)], ['binding', 'Skill binding', 'Fixed move']];
    if (route === 'home') return [['reference', 'Recorded target', 'Demonstration pose'], ['binding', 'Skill binding', 'Return home']];
    if (route === 'vla') return [['reference', 'Demonstration', 'Phase evidence'], ['binding', 'Skill binding', 'VLA policy']];
    if (!Object.keys(data).length) return [['missing', 'Saved materials', 'Unavailable']];
    return [['rgb', 'Segmentation', percent(data.rgb_metrics?.coverage)],
      ['geometry', data.geometry_backend === 'rgbd' ? 'Depth & geometry' : 'IR & geometry', data.geometry_backend === 'rgbd' ? 'Skipped' : statusName(data.geometry?.status)],
      ['training', 'YOLO training', statusName(data.training?.status)],
      ['validation', 'Validation & binding', statusName(data.localization_status)]]
      .filter(([id]) => !(id === 'geometry' && (data.geometry_backend === 'rgbd' || data.geometry?.status === 'skipped')) &&
        !(id === 'training' && (data.training?.status === 'skipped' || data.training?.status === 'not_applicable')));
  }

  function facts(rows) {
    return '<dl class="localization-facts">' + rows.filter(([, value]) => value != null && value !== '').map(([label, value]) => '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('') + '</dl>';
  }

  function metric(label, value, compact = false) {
    if (!value) return '';
    const evaluation = value.evaluation || {};
    const rate = value.complete_rate ?? value.coverage ?? value.pass_rate;
    const successful = value.valid_masks ?? value.passed ?? evaluation.successful;
    const total = value.total ?? evaluation.total;
    return '<div class="localization-metric"><small>' + esc(label) + '</small><strong>' + percent(rate) + '</strong><span>' +
      esc(successful != null && total != null ? successful + ' / ' + total + (compact ? ' demonstrations' : ' Episodes') : '') +
      (!compact && typeof value.threshold === 'number' ? ' · required ' + percent(value.threshold) : '') + '</span></div>';
  }

  function figure(src, label, className = '') {
    return src ? '<figure class="localization-figure ' + className + '"><a href="' + esc(src) + '" data-localization-preview aria-haspopup="dialog" aria-label="Open ' + esc(label) + '"><img src="' + esc(src) + '" alt="' + esc(label) + '" loading="lazy"></a><figcaption>' + esc(label) + '</figcaption></figure>' : '';
  }

  let previewDialog;
  function openPreview(link, onClose) {
    if (!previewDialog) {
      previewDialog = document.createElement('dialog');
      previewDialog.className = 'localization-preview';
      previewDialog.setAttribute('aria-labelledby', 'localization-preview-title');
      previewDialog.innerHTML = '<header><h2 id="localization-preview-title"></h2><button type="button" aria-label="Close image preview" autofocus>Close ×</button></header><img>';
      document.body.append(previewDialog);
      previewDialog.querySelector('button').onclick = () => previewDialog.close();
      previewDialog.addEventListener('click', event => {
        const bounds = previewDialog.getBoundingClientRect();
        if (event.target === previewDialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) previewDialog.close();
      });
    }
    const img = link.querySelector('img');
    previewDialog.querySelector('h2').textContent = img.alt;
    const enlarged = previewDialog.querySelector('img');
    enlarged.src = link.href;
    enlarged.alt = img.alt;
    previewDialog.onclose = () => {
      onClose();
      if (link.isConnected) link.focus({preventScroll:true});
    };
    previewDialog.showModal();
  }

  function samplesFor(step, data) {
    const samples = data.samples || [];
    const preferred = step === 'rgb' ? ['rgb', 'geometry', 'baseline_test', 'baseline_final'] : step === 'geometry' ? ['geometry', 'baseline_test', 'baseline_final'] : ['baseline_test', 'baseline_final', 'rgb', 'geometry'];
    const gate = preferred.find(gate => samples.some(s => s.gate === gate));
    return samples.filter(s => s.gate === gate).slice(0, 3);
  }

  function gallery(step, data) {
    const samples = samplesFor(step, data);
    if (!samples.length) return '<div class="localization-empty">No saved preview for this step.</div>';
    selectedSample = Math.min(selectedSample, samples.length - 1);
    const sample = samples[selectedSample];
    const rgbCamera = sample.camera_views?.find(view => view.id === 'rgb');
    if (rgbCamera) {
      const mode = selectedImageMode === 'full' ? 'full' : 'detail';
      const validation = step === 'validation';
      let pictures;
      if (step === 'geometry') {
        pictures = sample.camera_views.map(view => ({src:view[mode], label:view.label}));
      } else if (step === 'rgb') {
        pictures = [{src:rgbCamera['original_' + mode], label:'Input image'},
          {src:rgbCamera['mask_' + mode], label:'SAM segmentation'}];
      } else {
        pictures = [{src:rgbCamera.full, label:sample.gate === 'baseline_test' ? 'Held-out test · full result' : 'Saved localization result'},
          {src:rgbCamera.detail, label:rgbCamera.has_prediction ? 'Predicted point · target detail' : 'Localized region · target detail'}];
      }
      return '<div class="localization-gallery geometry-gallery ' + (validation ? 'validation-gallery' : step === 'rgb' ? 'segmentation-gallery' : '') + '" data-sample="' + selectedSample + '" data-image-mode="' + (validation ? 'result' : mode) + '">' +
        '<div class="geometry-toolbar"><div class="localization-samples" role="group" aria-label="Representative samples">' +
        samples.map((s, i) => '<button type="button" data-localization-sample="' + i + '" aria-pressed="' + (selectedSample === i) + '">Sample ' + (i + 1) + '</button>').join('') +
        '</div>' + (validation ? '<span class="localization-evidence-key">' + (rgbCamera.has_prediction ? 'Red: predicted point · Green: target mask' : 'Green: localized target') + '</span>' : '<div class="localization-image-switch" role="group" aria-label="Camera framing">' +
        [['detail', 'Close-up'], ['full', 'Full view']].map(([id, label]) => '<button type="button" data-localization-image="' + id + '" aria-pressed="' + (mode === id) + '">' + label + '</button>').join('') + '</div>') +
        '</div><div class="geometry-views" style="--camera-count:' + pictures.length + '">' + pictures.map(view => figure(view.src, view.label)).join('') + '</div></div>';
    }
    const views = step === 'rgb' ? [
      sample.original && {id:'original', label:'Original', src:sample.original},
      sample.rgb && {id:'rgb', label:'RGB review', src:sample.rgb},
      sample.detail && {id:'segmentation', label:'Segmentation', src:sample.detail},
      !sample.detail && sample.image && {id:'review', label:'Saved review', src:sample.image}
    ].filter(Boolean) : [{id:'review', label:sourceLabel(sample.gate), src:sample.image}].filter(v => v.src);
    const view = views.find(v => v.id === selectedImageMode) || views.find(v => v.id === 'segmentation') || views[0];
    if (!view) return '<div class="localization-empty">No saved preview for this step.</div>';
    const rgb = views.find(v => v.id === 'original') || views.find(v => v.id === 'rgb');
    const segmentation = views.find(v => v.id === 'segmentation');
    const pair = rgb && segmentation ? [rgb, segmentation] : null;
    return '<div class="localization-gallery' + (pair ? ' has-image-pair' : '') + '" data-sample="' + selectedSample + '" data-image-mode="' + (pair ? 'pair' : view.id) + '">' +
      (pair ? '<div class="localization-image-pair">' + pair.map(v => figure(v.src, v.label)).join('') + '</div>' :
      '<div class="localization-image-switch" role="group" aria-label="Image view"' + (views.length < 2 ? ' hidden' : '') + '>' +
      views.map(v => '<button type="button" data-localization-image="' + v.id + '" aria-pressed="' + (v.id === view.id) + '">' + esc(v.label) + '</button>').join('') + '</div>' +
      figure(view.src, view.label, 'localization-main-image')) +
      '<div class="localization-samples" role="group" aria-label="Representative samples">' + samples.map((s, i) => '<button type="button" data-localization-sample="' + i + '" aria-pressed="' + (i === selectedSample) + '">Sample ' + (i + 1) + '</button>').join('') + '<span>' + esc(sourceLabel(sample.gate)) + '</span></div></div>';
  }

  function trainingCurves(training) {
    const history = training.history;
    if (!history) return '<div class="localization-empty"><strong>Training completed</strong><p>Epoch curves for this saved model are unavailable.</p></div>';
    const colors = ['#487599', '#4c93a0'];
    function chart(title, keys, labels, unit = '') {
      const available = keys.map((key,i) => ({key, label:labels[i], color:colors[i], values:history.series[key]})).filter(s => s.values?.some(Number.isFinite));
      if (!available.length) return '<figure class="training-chart"><figcaption>' + esc(title) + '</figcaption><div></div><div class="localization-empty">No saved epoch metrics.</div></figure>';
      const epochs = history.epochs, minX = Math.min(...epochs), maxX = Math.max(...epochs);
      const maxY = Math.max(.001, ...available.flatMap(s => s.values.filter(Number.isFinite))) * 1.05;
      const x = value => 52 + (value-minX) / Math.max(1,maxX-minX) * 490;
      const y = value => 170 - value/maxY*140;
      const ticks = [0,.5,1].map(r => {
        const value = maxY*r, py = y(value);
        return '<line x1="52" x2="542" y1="' + py + '" y2="' + py + '" class="training-grid"/><text x="43" y="' + (py+4) + '" text-anchor="end">' + Number(value.toPrecision(3)) + '</text>';
      }).join('');
      const lines = available.map(series => {
        let pen = false;
        const path = series.values.map((value,i) => {
          if (!Number.isFinite(value)) {pen=false; return '';}
          const cmd = pen ? ' L' : ' M'; pen=true;
          return cmd + x(epochs[i]).toFixed(2) + ',' + y(value).toFixed(2);
        }).join('');
        return '<path d="' + path + '" stroke="' + series.color + '" class="training-line"/>' +
          series.values.map((value,i) => Number.isFinite(value) ? '<circle class="training-point" cx="' + x(epochs[i]) + '" cy="' + y(value) + '" r="4" fill="' + series.color + '"><title>Epoch ' + epochs[i] + ' · ' + esc(series.label) + ': ' + value + esc(unit) + '</title></circle>' : '').join('');
      }).join('');
      return '<figure class="training-chart"><figcaption>' + esc(title) + '</figcaption><div class="training-legend">' + available.map(s => '<span><i style="background:' + s.color + '"></i>' + esc(s.label) + '</span>').join('') + '</div><svg viewBox="0 0 570 205" role="img" aria-label="' + esc(title) + '">' + ticks + lines +
        '<text x="52" y="190">' + minX + '</text><text x="542" y="190" text-anchor="end">' + maxX + '</text><text x="297" y="198" text-anchor="middle">Epoch</text></svg></figure>';
    }
    return '<div class="training-curves">' +
      chart('Keypoint loss', ['train/pose_loss','val/pose_loss'], ['Training','Validation']) +
      chart('Validation · point error', ['metrics/point_mean_px640'], ['Mean distance · px (640px long side)'], ' px') +
      '<p class="training-caption">Lower is better · Missed predictions count as 905 px · <a href="' + esc(history.csv) + '" download>Download CSV</a></p></div>';
  }

  function recordedFrames(phase) {
    const stem = phase.media?.video?.replace(/\.mp4$/, '');
    if (!stem) return figure(reference(phase), 'Demonstration reference', 'localization-main-image');
    return '<div class="localization-frame-row" aria-label="Demonstration frames">' +
      ['start','process','end'].map(frame => figure(stem + '-' + frame + '.jpg', frame[0].toUpperCase() + frame.slice(1))).join('') + '</div>';
  }

  function visualPanel(phase, data, step) {
    const training = data.training || {};
    const rgbd = data.geometry_backend === 'rgbd';
    let title, visual, info;
    if (step === 'missing') {
      return {title:'Saved materials unavailable', visual:'<div class="localization-empty">No localization materials are available for this revision.</div>', info:''};
    }
    if (step === 'rgb') {
      title = 'Target segmentation';
      visual = gallery(step, data);
      info = metric('RGB mask coverage · all Episodes', data.rgb_metrics) + facts([
        ['SAM prompt', data.term], ['Selected method', data.route === 'sam' ? 'Direct SAM' : names[data.method] || data.method], ['Active arm', hand(phase.arm)]
      ]);

    } else if (step === 'geometry') {
      title = rgbd ? 'Depth & geometry skipped' : 'Cross-camera correspondence';
      visual = rgbd ? '<div class="localization-empty"><strong>RGB-D route</strong><p>This saved workflow skips the depth and geometry review and generates labels from the selected RGB masks.</p></div>' : gallery(step, data);
      info = (rgbd ? '' : metric('Geometry coverage', data.geometry?.metrics, true)) + facts([
        ['IR route', rgbd ? null : data.geometry?.ir_mode === 'fast' ? 'Fast mapping' : data.geometry?.ir_mode === 'native' ? 'Native IR SAM' : 'Saved stereo correspondence']
      ]);
    } else if (step === 'training') {
      title = training.status === 'skipped' ? 'Direct SAM · training skipped' : training.status === 'completed' ? 'Shared phase keypoint model' : 'YOLO training record';
      visual = training.status === 'completed' ? trainingCurves(training) : '<div class="localization-empty">No saved training record for this phase.</div>';
      info = facts([['Epochs recorded', training.history?.epochs.length], ['Training Episodes', training.train_count], ['Validation Episodes', training.val_count],
        ['Model output', training.status === 'completed' ? 'Keypoint prediction' : null],
        ['Training', statusName(training.status)], ['Models trained', training.runs]]);

    } else {
      title = 'Validation & skill binding';
      visual = gallery(step, data);
      info = metric(data.test ? 'Held-out localization test' : 'Accepted RGB mask coverage', data.test || data.rgb_metrics, true) + facts([
        ['Bound skill', skillName(phase, routeFor(phase, data))], ['Localization method', data.route === 'sam' ? 'Direct SAM' : names[data.method] || data.method],
        ['Execution', phase.capability?.execution_status === 'offline_only' ? 'Offline materials' : null]
      ]);

    }
    return {title, visual, info};
  }

  function specialPanel(phase, data, step, route) {
    const binding = step === 'binding';
    let title = binding ? 'Skill binding' : 'Demonstration evidence';
    let visual = recordedFrames(phase), info = '';
    if (route === 'relative') {
      const cooperative = data.cooperative || {};
      title = binding ? 'Measured relative action' : 'Supporting-hand wrist review';
      const evidence = figure(cooperative.image, 'Saved nine-demonstration review') +
        figure(cooperative.wrist, 'Selected supporting-hand reference');
      visual = evidence ? '<div class="relative-image-pair">' + evidence + '</div>' : '<div class="localization-empty">No saved wrist preview.</div>';
      info = facts([['Suitability', cooperative.suitable === 'yes' ? 'Suitable for relative grasp' : 'Not recorded'], ['Acquire', hand(cooperative.acquire_hand)], ['Support', hand(cooperative.anchor_hand)],
        [binding ? 'Measured motion frames' : 'Reviewed demonstrations', binding ? cooperative.motion_frames : cooperative.sample_count],
        ['Action materials', statusName(cooperative.material_status)]]);
    } else if (route === 'fixed_move') {
      const screen = data.move || {}, bounds = Object.values(screen.endpoint_bounds || {});
      const thresholds = screen.thresholds || {};
      title = binding ? 'Fixed-move binding' : 'Measured endpoint consistency';
      info = facts([['Screening', statusName(screen.status)], ['Demonstrations', screen.episode_count || data.episode_count],
        ['Maximum endpoint spread', bounds.length ? (Math.max(...bounds.map(b => b.position_m)) * 1000).toFixed(1) + ' mm' : null],
        ['Position threshold', thresholds.position_m != null ? thresholds.position_m * 1000 + ' mm' : null],
        ['Active arm', hand(phase.arm)]]);
    } else if (route === 'home') {
      title = binding ? 'Return-home binding' : 'Recorded home target';
      info = facts([['Target', 'Demonstrated home pose'], ['Arms', data.home?.arms?.map(hand).join(' · ') || 'Recorded arms'], ['Gripper policy', data.home?.gripper_policy], ['Demonstrations', data.episode_count || null]]);
    } else {
      title = binding ? 'Phase-conditioned VLA binding' : 'Demonstrated action';
      info = facts([['Phase instruction', phase.prompt], ['Active arm', hand(phase.arm)], ['Demonstrations', data.episode_count || null]]);
    }
    return {title, visual, info};
  }

  function render(task, phase, {step = null, animate = true} = {}) {
    const host = document.querySelector('#control-phase-detail');
    if (!host || !phase) return;
    const data = dataFor(task, phase);
    const route = routeFor(phase, data), steps = stepsFor(route, data);
    const showTabs = steps.length > 1;
    const key = task.id + ':' + phase.id;
    const changedPhase = phaseKey !== key;
    const hadContent = Boolean(host.firstElementChild);
    if (changedPhase) {selectedImageMode = 'segmentation'; phaseKey = key; selectedStep = steps[0][0]; selectedSample = 0;}
    if (step && steps.some(([id]) => id === step)) {selectedStep = step; selectedSample = 0;}
    if (!steps.some(([id]) => id === selectedStep)) selectedStep = steps[0][0];
    const panel = route === 'visual' ? visualPanel(phase, data, selectedStep) : specialPanel(phase, data, selectedStep, route);
    const code = 'P' + String(phase.id).padStart(2, '0');
    const heading = phase.kind === 'home' ? 'Return home' : [({acquisition:'Grasp',placement:'Place',execution:'Execute',move:'Move'}[phase.operation] || phase.operation), phase.target].filter(Boolean).join(' · ');
    const template = document.createElement('template');
    template.innerHTML = '<div class="localization-phase-heading"><div><span class="module-kicker">' + code + '</span><h4>' + esc(heading) + '</h4></div><div class="localization-heading-actions"><span class="localization-skill">' + esc(skillName(phase, route)) + '</span><button type="button" data-localization-play>Pause</button></div></div>' +
      (showTabs ? '<nav class="localization-tabs" role="tablist" aria-label="Localization steps">' + steps.map(([id, label, status], i) => '<button type="button" role="tab" id="localization-tab-' + id + '" aria-controls="localization-result-panel" data-localization-step="' + id + '" aria-selected="' + (id === selectedStep) + '" tabindex="' + (id === selectedStep ? 0 : -1) + '"><b>' + String(i + 1).padStart(2, '0') + '</b><span>' + esc(label) + '</span><small>' + esc(status) + '</small></button>').join('') + '</nav>' : '') +
      '<section class="localization-result-panel" id="localization-result-panel" data-localization-current-step="' + selectedStep + '"' + (showTabs ? ' role="tabpanel" aria-labelledby="localization-tab-' + selectedStep + '"' : ' aria-label="' + esc(panel.title) + '"') + '><div class="localization-result-body' + (selectedStep === 'training' && data.training?.history ? ' is-training' : '') + (panel.visual.includes('geometry-gallery') ? ' is-geometry' : '') + '"><div>' + panel.visual + '</div><aside>' + panel.info + '</aside></div></section>';
    // Keep the learning result focused on three primary metrics.
    const info = template.content.querySelector('.localization-result-body>aside');
    const fields = [...info.querySelectorAll('.localization-facts>div')];
    const limit = info.querySelector('.localization-metric') ? 2 : 3;
    fields.slice(limit).forEach(field => field.remove());
    const next = template.content;
    let animated = null;
    const currentStep = host.querySelector('.localization-result-panel')?.dataset.localizationCurrentStep;
    if (changedPhase || !hadContent) {
      host.replaceChildren(next);
      if (hadContent) animated = host;
    } else if (currentStep !== selectedStep) {
      const panel = next.querySelector('.localization-result-panel');
      host.querySelector('.localization-result-panel').replaceWith(panel);
      host.querySelectorAll('[data-localization-step]').forEach(button => {
        const active = button.dataset.localizationStep === selectedStep;
        button.setAttribute('aria-selected', String(active));
        button.tabIndex = active ? 0 : -1;
      });
      animated = panel;
    } else {
      const gallery = host.querySelector('.localization-gallery');
      const nextGallery = next.querySelector('.localization-gallery');
      if (gallery && nextGallery && (gallery.dataset.sample !== nextGallery.dataset.sample || gallery.dataset.imageMode !== nextGallery.dataset.imageMode)) {
        gallery.replaceWith(nextGallery);
        animated = nextGallery.querySelector('.geometry-views, .localization-main-image');
      }
    }
    if (animated || changedPhase) window.WalleMotion.enter(animate ? animated : null, host);
    const tabBar = host.querySelector('.localization-tabs');
    const activeTab = tabBar?.querySelector('[aria-selected=true]');
    if (activeTab) tabBar.scrollLeft = activeTab.offsetLeft - (tabBar.clientWidth - activeTab.offsetWidth) / 2;
    const notify = held => host.dispatchEvent(new CustomEvent('localization-select', {bubbles:true, detail:{step:selectedStep, held}}));
    const activate = id => {selectedStep = id; selectedSample = 0; render(task, phase); notify(false);};
    host.onclick = event => {
      const preview = event.target.closest('[data-localization-preview]');
      if (preview && host.contains(preview)) {
        event.preventDefault();
        const wasHeld = host.querySelector('[data-localization-play]').textContent === 'Continue';
        notify(true);
        openPreview(preview, () => notify(wasHeld));
        return;
      }
      const step = event.target.closest('[data-localization-step]');
      if (step && host.contains(step)) activate(step.dataset.localizationStep);
      const sample = event.target.closest('[data-localization-sample]');
      if (sample && host.contains(sample)) {selectedSample = Number(sample.dataset.localizationSample); render(task, phase); notify(false);}
      const image = event.target.closest('[data-localization-image]');
      if (image && host.contains(image)) {selectedImageMode = image.dataset.localizationImage; render(task, phase); notify(false);}
      if (event.target.closest('[data-localization-play]')) {
        const hold = host.querySelector('[data-localization-play]').textContent !== 'Continue';
        notify(hold);
      }
    };
    host.onkeydown = event => {
      const button = event.target.closest('[data-localization-step]');
      if (!button || !host.contains(button)) return;
      const i = steps.findIndex(([id]) => id === button.dataset.localizationStep);
      const index = event.key === 'ArrowRight' ? (i + 1) % steps.length : event.key === 'ArrowLeft' ? (i + steps.length - 1) % steps.length : event.key === 'Home' ? 0 : event.key === 'End' ? steps.length - 1 : -1;
      if (index < 0) return;
      event.preventDefault(); activate(steps[index][0]);
      host.querySelector('[data-localization-step="' + steps[index][0] + '"]').focus({preventScroll: true});
    };

  }
  window.WalleLocalization = {render, get selection() {return {phaseKey, step:selectedStep};}, steps(task, phase) {
    const data = dataFor(task, phase);
    return {route: routeFor(phase, data), steps: stepsFor(routeFor(phase, data), data)};
  }, skillName(task, phase) {
    const data = dataFor(task, phase);
    return skillName(phase, routeFor(phase, data));
  }};
})();
