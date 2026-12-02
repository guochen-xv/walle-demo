// Chapter navigation for the overview film. Native controls work without JavaScript.
(() => {
  const player = document.querySelector('#demo-video .demo-video-player');
  const film = player.querySelector('video');
  const controls = player.querySelector('.film-controls');
  const seek = controls.querySelector('.film-seek');
  const marker = controls.querySelector('.film-marker');
  const play = controls.querySelector('[data-film-play]');
  const mute = controls.querySelector('[data-film-mute]');
  const volume = controls.querySelector('.film-volume');
  const speed = controls.querySelector('.film-speed');
  const fullscreen = controls.querySelector('[data-film-fullscreen]');
  const clock = controls.querySelector('.film-clock');
  const chapter = Number(marker.dataset.start);
  let idleTimer, localCopy, seekVersion = 0, dragging = false;
  const time = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  function sync() {
    const duration = Number.isFinite(film.duration) ? film.duration : Number(seek.max);
    seek.max = duration;
    if (!dragging) seek.value = film.currentTime;
    player.style.setProperty('--played', (100 * seek.value / duration) + '%');
    player.style.setProperty('--chapter', (100 * chapter / duration) + '%');
    seek.setAttribute('aria-valuetext', time(seek.value));
    clock.textContent = time(seek.value) + ' / ' + time(duration);
  }
  function showControls() {
    delete player.dataset.idle;
    clearTimeout(idleTimer);
    if (!film.paused) idleTimer = setTimeout(() => { player.dataset.idle = ''; }, 2400);
  }
  const start = () => film.play().catch(showControls);
  function togglePlayback() {
    if (film.paused) start();
    else film.pause();
  }
  const metadata = () => film.readyState >= 1 ? Promise.resolve() : new Promise((resolve, reject) => {
    const done = event => {
      film.removeEventListener('loadedmetadata', done);
      film.removeEventListener('error', done);
      if (event.type === 'error') reject(film.error);
      else resolve();
    };
    film.addEventListener('loadedmetadata', done);
    film.addEventListener('error', done);
  });
  async function seekTo(seconds, resume) {
    const version = ++seekVersion;
    try {
      if (!film.readyState) {
        const ready = metadata();
        film.preload = 'auto';
        await ready;
      }
      if (version !== seekVersion) return;
      // Some static servers serve MP4s without HTTP byte ranges.
      if (seconds > 0 && !film.src.startsWith('blob:') && (!film.seekable.length || film.seekable.end(film.seekable.length - 1) < seconds)) {
        localCopy ??= fetch(film.currentSrc || film.src).then(async response => {
          if (!response.ok) throw Error('Film unavailable');
          return URL.createObjectURL(await response.blob());
        }).catch(error => { localCopy = null; throw error; });
        const url = await localCopy;
        if (version !== seekVersion) return;
        film.src = url;
        film.load();
        await metadata();
      }
      if (version !== seekVersion) return;
      film.currentTime = seconds;
      film.playbackRate = Number(speed.value);
      if (resume) start();
    } catch { showControls(); }
  }
  play.addEventListener('click', togglePlayback);
  film.addEventListener('click', togglePlayback);
  marker.addEventListener('click', () => seekTo(chapter, true));
  seek.addEventListener('input', () => { dragging = true; sync(); });
  seek.addEventListener('change', () => { dragging = false; seekTo(Number(seek.value), !film.paused); });
  for (const event of ['pointerup', 'pointercancel', 'blur']) seek.addEventListener(event, () => { dragging = false; });
  for (const event of ['loadedmetadata', 'timeupdate', 'seeked']) film.addEventListener(event, sync);
  for (const event of ['play', 'pause', 'ended']) film.addEventListener(event, () => {
    play.setAttribute('aria-label', film.paused ? 'Play' : 'Pause');
    play.querySelector('path').setAttribute('d', film.paused ? 'M7 4l14 8-14 8z' : 'M6 4h4v16H6zm8 0h4v16h-4z');
    showControls();
  });
  mute.addEventListener('click', () => {
    if (film.volume === 0) { film.volume = 1; film.muted = false; }
    else film.muted = !film.muted;
  });
  volume.addEventListener('input', () => { film.volume = Number(volume.value); film.muted = false; });
  film.addEventListener('volumechange', () => {
    const silent = film.muted || !film.volume;
    mute.toggleAttribute('data-muted', silent);
    mute.setAttribute('aria-label', silent ? 'Unmute' : 'Mute');
    volume.value = film.muted ? 0 : film.volume;
  });
  speed.addEventListener('change', () => { film.playbackRate = Number(speed.value); });
  fullscreen.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (player.requestFullscreen) player.requestFullscreen();
    else film.webkitEnterFullscreen?.();
  });
  document.addEventListener('fullscreenchange', () => {
    fullscreen.setAttribute('aria-label', document.fullscreenElement ? 'Exit full screen' : 'Full screen');
    showControls();
  });
  for (const event of ['pointermove', 'pointerdown', 'focusin']) player.addEventListener(event, showControls);
  sync();
  controls.hidden = false;
  film.controls = false;
})();
