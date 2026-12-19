'use strict';

(() => {
  const api = globalThis.RattleImage;
  const byId = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const on = (id, event, handler) => byId(id).addEventListener(event, handler);
  const enable = (id, yes) => { byId(id).disabled = !yes; };
  const pressed = (el, value) => el.setAttribute('aria-pressed', String(value));
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const dims = (w, h) => w + ' × ' + h;
  const view = byId('viewport');
  const frame = byId('frame');
  const filters = {
    none: 'None', duotone: 'Duotone', mono: 'Mono', invert: 'Negative',
    dither: 'Dither', poster: 'Posterize', solarize: 'Solarize', threshold: 'Threshold',
  };
  const swatches = [
    ['Apricot', api.defaults.shadow, api.defaults.highlight],
    ['Cobalt', '#151D80', '#B7F5F9'],
    ['Acid', '#0E2423', '#DBFC6F'],
    ['Rose', '#330E3F', '#FFAEC9'],
    ['Clay', '#4A1711', '#F2EAC0'],
    ['Ink', '#161819', '#F5F3EE'],
  ];

  let image, thumbnail, activeName, activeSample;
  let options = { ...api.defaults, effect: 'duotone' };
  let past = [], future = [], startOptions;
  let previewMode = 'compare', panel = 'effects', zoom = 0, peeking = false;
  let draft, drag, previewSize, renderPending, timer, loadId = 0, exporting = false;
  const samples = globalThis.RattleSamples;

  function notify(text) {
    clearTimeout(timer);
    byId('message').textContent = text;
    timer = setTimeout(() => { byId('message').textContent = ''; }, 3900);
  }

  function updateHistory() {
    enable('undoBtn', panel !== 'crop' && past.length > 0);
    enable('redoBtn', panel !== 'crop' && future.length > 0);
  }

  function commit() {
    if (startOptions && JSON.stringify(startOptions) !== JSON.stringify(options)) {
      past.push(startOptions);
      if (past.length > 75) past.shift();
      future = [];
    }
    startOptions = null;
    updateHistory();
  }

  function change(patch, transient = false) {
    if (!image) return;
    startOptions ??= options;
    options = { ...options, ...patch };
    if (previewMode === 'original') setView('compare');
    if (!transient) commit();
    syncControls();
    schedule();
  }

  function travel(from, to) {
    if (panel === 'crop' || !from.length) return;
    to.push(options);
    options = from.pop();
    startOptions = null;
    updateHistory();
    syncControls();
    schedule();
  }

  on('undoBtn', 'click', () => travel(past, future));
  on('redoBtn', 'click', () => travel(future, past));
  on('resetBtn', 'click', () => change(api.defaults));

  function bitmap(canvas, data) {
    if (canvas.width !== data.width) canvas.width = data.width;
    if (canvas.height !== data.height) canvas.height = data.height;
    canvas.getContext('2d').putImageData(new ImageData(data.data, data.width, data.height), 0, 0);
  }

  function drawHistogram(image) {
    const bins = api.histogram(image);
    const canvas = byId('histogram');
    const ctx = canvas.getContext('2d');
    const max = Math.sqrt(Math.max(...bins));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#abb193';
    for (let i = 0; i < bins.length; i++) {
      const height = Math.round(Math.sqrt(bins[i]) / max * (canvas.height - 2));
      ctx.fillRect(i * 2, canvas.height - height, 2, height);
    }
    const peak = bins.indexOf(Math.max(...bins));
    canvas.setAttribute('aria-label', 'Output luma histogram, square-root scale. Peak at ' + peak + ' of 255.');
  }

  function layout(center = false) {
    if (!previewSize || !view.clientWidth || !view.clientHeight) return;
    const { width, height } = previewSize;
    const factor = Math.min(view.clientWidth / width, view.clientHeight / height) * (2 ** zoom);
    frame.style.width = Math.max(1, Math.floor(width * factor)) + 'px';
    frame.style.height = Math.max(1, Math.floor(height * factor)) + 'px';
    byId('zoomFit').textContent = zoom === 0 ? 'Fit' : (2 ** zoom) + '×';
    enable('zoomOut', zoom > 0);
    enable('zoomIn', zoom < 3);
    if (center) {
      view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2;
      view.scrollTop = (view.scrollHeight - view.clientHeight) / 2;
    }
  }

  function setZoom(level) {
    zoom = clamp(level, 0, 3);
    layout(true);
  }

  new ResizeObserver(() => layout()).observe(view);
  on('zoomIn', 'click', () => setZoom(zoom + 1));
  on('zoomOut', 'click', () => setZoom(zoom - 1));
  on('zoomFit', 'click', () => setZoom(0));

  function setView(mode) {
    previewMode = mode;
    frame.dataset.view = peeking || panel === 'crop' ? 'original' : mode;
    for (const button of all('[data-view]:not(#frame)')) {
      pressed(button, button.dataset.view === frame.dataset.view);
      button.disabled = panel === 'crop';
    }
  }

  for (const button of all('.views button')) {
    button.addEventListener('click', () => setView(button.dataset.view));
  }

  function splitAt(percent) {
    const divider = byId('dividerControl');
    divider.value = Math.round(percent);
    frame.style.setProperty('--split', divider.value + '%');
    divider.setAttribute('aria-valuetext', divider.value + '% original');
    frame.querySelector('.left').hidden = Number(divider.value) < 21;
    frame.querySelector('.right').hidden = Number(divider.value) > 79;
  }

  function trackSplit(event) {
    const box = frame.getBoundingClientRect();
    splitAt(100 * (event.clientX - box.left) / box.width);
  }

  on('dividerControl', 'input', event => splitAt(event.target.value));
  on('dividerControl', 'pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    trackSplit(event);
  });
  on('dividerControl', 'pointermove', event => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) trackSplit(event);
  });

  // Keep interaction quick on large images. Only display pixels are reduced.
  // PNG export always runs the pipeline at the requested output size.
  function render() {
    renderPending = false;
    if (!image) return;
    const editingCrop = panel === 'crop';
    const opts = editingCrop ? {} : options;
    const { width, height, crop } = api.plan(image, opts);
    const scale = Math.min(1, Math.sqrt(2500000 / (width * height)), 4096 / Math.max(width, height));
    const size = {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    };
    previewSize = { width, height };
    byId('previewNote').textContent = scale === 1 ? '' : 'Reduced preview';
    byId('dimensions').textContent = dims(width, height);
    byId('dimensions').title = scale === 1 ? 'Output size' : 'Output size. The preview is downsampled.';
    byId('resultLabel').textContent = options.effect === 'none' ? 'After' : filters[options.effect];
    bitmap(byId('before'), api.transform(image, { crop, size }));
    if (!editingCrop) {
      const result = api.transform(image, { ...opts, size });
      bitmap(byId('after'), result);
      drawHistogram(result);
    }
    setView(previewMode);
    layout();
  }

  function schedule() {
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(render);
  }

  function fitThumb(source) {
    const ratio = 1.25;
    const width = Math.max(1, Math.min(source.width, Math.floor(source.height * ratio)));
    const height = Math.max(1, Math.min(source.height, Math.floor(source.width / ratio)));
    const left = Math.floor((source.width - width) / 2);
    const top = Math.floor((source.height - height) / 2);
    return api.transform(source, {
      crop: { left, top, width, height },
      size: { width: 150, height: 120 },
    });
  }

  async function load(url, name, sample = -1) {
    const current = ++loadId;
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
      if (current !== loadId) return;
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      if (!width || !height || width * height > api.limits.pixels ||
          Math.max(width, height) > api.limits.side) {
        return notify('Choose an image within 24 MP and 16,384 pixels per side.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      image = ctx.getImageData(0, 0, width, height);
      canvas.width = 1;
    } catch {
      if (current === loadId) notify('The image could not be opened. Try a PNG, JPEG or WebP.');
      return;
    }
    point = null;
    activeName = name;
    activeSample = sample;
    thumbnail = fitThumb(image);
    past = [];
    future = [];
    startOptions = null;
    options = { ...options, crop: undefined, size: undefined };
    zoom = 0;
    byId('fileName').textContent = name;
    byId('fileName').title = name;
    byId('before').setAttribute('aria-label', sample === -1 ? name : samples[sample].alt);
    all('#samples button').forEach((button, i) => pressed(button, i === sample));
    openPanel('effects', false);
    syncControls();
    render();
    if (sample < 0) notify(name + ' · ' + dims(image.width, image.height));
  }

  samples.forEach(({ label, name, url }, index) => {
    const button = document.createElement('button');
    button.title = label;
    button.setAttribute('aria-label', 'Open sample ' + label);
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    button.append(img);
    byId('samples').append(button);
    button.addEventListener('click', () => {
      if (index !== activeSample) load(url, name, index);
    });
  });

  async function openFile(file) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      return notify('Choose a PNG, JPEG or WebP image.');
    }
    if (file.size > 75 * 1024 * 1024) return notify('Choose an image smaller than 75 MB.');
    const url = URL.createObjectURL(file);
    try { await load(url, file.name); } finally { URL.revokeObjectURL(url); }
  }

  on('openBtn', 'click', () => byId('file').click());
  on('file', 'change', event => {
    openFile(event.target.files[0]);
    event.target.value = '';
  });
  document.addEventListener('paste', event => {
    const file = [...event.clipboardData.files].find(item => item.type.startsWith('image/'));
    if (file) { event.preventDefault(); openFile(file); }
  });
  document.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    byId('drop').hidden = false;
  });
  document.addEventListener('dragleave', event => {
    if (!event.relatedTarget) byId('drop').hidden = true;
  });
  document.addEventListener('drop', event => {
    event.preventDefault();
    byId('drop').hidden = true;
    openFile(event.dataTransfer.files[0]);
  });

  async function exportPng() {
    if (exporting || !image || panel === 'crop') return;
    const name = activeName.replace(/\.[^.]*$/, '') + '-' + options.effect + '.png';
    exporting = true;
    enable('exportBtn', false);
    const canvas = document.createElement('canvas');
    try {
      notify('Preparing PNG…');
      const result = await api.transformAsync(image, options);
      bitmap(canvas, result);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('No PNG data');
      const link = document.createElement('a');
      link.download = name;
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      notify(name + ' · ' + dims(result.width, result.height));
    } catch {
      notify('Export failed. Try smaller output dimensions.');
    } finally {
      canvas.width = 1;
      exporting = false;
      enable('exportBtn', panel !== 'crop');
    }
  }
  on('exportBtn', 'click', exportPng);

  for (const [key, label] of Object.entries(filters)) {
    const button = document.createElement('button');
    button.dataset.effect = key;
    const preview = document.createElement('canvas');
    preview.setAttribute('aria-hidden', 'true');
    button.append(preview, label);
    button.addEventListener('click', () => change({ effect: key }));
    byId('effects').append(button);
  }

  for (const [name, shadow, highlight] of swatches) {
    const button = document.createElement('button');
    button.title = name;
    button.setAttribute('aria-label', name + ' palette');
    button.style.setProperty('--low', shadow);
    button.style.setProperty('--high', highlight);
    button.addEventListener('click', () => change({ shadow, highlight }));
    byId('swatches').append(button);
  }
  on('swapBtn', 'click', () => change({ shadow: options.highlight, highlight: options.shadow }));

  const controls = ['shadow', 'highlight', 'strength', 'brightness', 'cutoff'];
  for (const key of controls) {
    on(key, 'input', event => {
      const el = event.target;
      const value = el.type === 'color' ? el.value.toUpperCase() : el.valueAsNumber;
      change({ [key]: value }, true);
    });
    on(key, 'change', commit);
    on(key, 'blur', commit);
  }

  function syncControls() {
    const mode = options.effect;
    byId('palette').hidden = !['duotone', 'dither'].includes(mode);
    byId('cutoff').parentElement.hidden = !['solarize', 'threshold'].includes(mode);
    for (const key of controls) {
      const el = byId(key);
      el.value = options[key];
      if (el.type === 'range') {
        const suffix = key === 'strength' ? '%' : '';
        const plus = key === 'brightness' && options[key] > 0 ? '+' : '';
        el.previousElementSibling.textContent = plus + options[key] + suffix;
        el.style.setProperty('--value', (el.valueAsNumber - el.min) / (el.max - el.min) * 100 + '%');
      } else {
        byId(key + 'Value').textContent = options[key];
        el.parentElement.style.setProperty('--tone', options[key]);
      }
    }
    all('#swatches button').forEach((button, i) => {
      const [, a, b] = swatches[i];
      pressed(button, a === options.shadow && b === options.highlight);
    });
    for (const button of all('#effects button')) {
      const effect = button.dataset.effect;
      pressed(button, effect === mode);
      if (thumbnail) {
        const preview = api.transform(thumbnail, {
          effect, shadow: options.shadow, highlight: options.highlight,
        });
        bitmap(button.firstElementChild, preview);
      }
    }
    if (panel === 'code') updateCode();
  }

  function fullImage() {
    return { top: 0, left: 0, width: image.width, height: image.height };
  }

  function newDraft() {
    const { crop, width, height } = api.plan(image, options);
    draft = {
      crop, size: { width, height },
      linked: Math.abs(width * crop.height - height * crop.width) <= Math.max(crop.width, crop.height) / 2,
    };
    updateDraft();
  }

  function updateDraft() {
    const { crop, size, linked } = draft;
    const rect = byId('cropRect');
    const pct = (n, total) => 100 * n / total + '%';
    rect.style.left = pct(crop.left, image.width);
    rect.style.top = pct(crop.top, image.height);
    rect.style.width = pct(crop.width, image.width);
    rect.style.height = pct(crop.height, image.height);
    for (const [key, max] of [
      ['left', image.width - crop.width],
      ['top', image.height - crop.height],
      ['width', image.width - crop.left],
      ['height', image.height - crop.top],
    ]) {
      const el = byId('crop' + key[0].toUpperCase() + key.slice(1));
      el.max = max;
      el.value = crop[key];
    }
    for (const button of all('[data-ratio]')) {
      const ratio = button.dataset.ratio;
      const full = crop.width === image.width && crop.height === image.height;
      pressed(button, ratio === '0' ? full : !full && sameRatio(crop, ratio));
    }
    byId('outWidth').value = size.width;
    byId('outHeight').value = size.height;
    pressed(byId('aspect'), linked);
    byId('aspect').querySelector('use').setAttribute('href', linked ? '#link' : '#unlink');
    const error = byId('sizeError');
    try {
      api.plan(image, { crop, size });
      error.textContent = '';
      error.hidden = true;
      enable('applyCrop', true);
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
      enable('applyCrop', false);
    }
  }

  function fitCrop(crop) {
    draft.crop = crop;
    draft.size = { width: crop.width, height: crop.height };
    draft.linked = true;
    updateDraft();
  }

  function ratioValue(ratio) {
    const [w, h = 1] = ratio.split('/').map(Number);
    return w / h;
  }

  function sameRatio(crop, ratio) {
    return Math.abs(crop.width - crop.height * ratioValue(ratio)) < 1;
  }

  function preset(ratio) {
    if (ratio === '0') return fitCrop(fullImage());
    const r = ratioValue(ratio);
    const width = Math.max(1, Math.min(image.width, Math.round(image.height * r)));
    const height = Math.max(1, Math.min(image.height, Math.round(image.width / r)));
    const left = Math.floor((image.width - width) / 2);
    const top = Math.floor((image.height - height) / 2);
    fitCrop({ left, top, width, height });
  }

  for (const button of all('[data-ratio]')) {
    button.addEventListener('click', () => preset(button.dataset.ratio));
  }
  on('resetCrop', 'click', () => fitCrop(fullImage()));
  on('useCropSize', 'click', () => fitCrop(draft.crop));

  for (const key of ['left', 'top', 'width', 'height']) {
    const name = 'crop' + key[0].toUpperCase() + key.slice(1);
    on(name, 'change', event => {
      const el = event.target;
      if (!el.validity.valid || !Number.isInteger(el.valueAsNumber)) {
        notify('Enter a whole number from ' + el.min + ' to ' + el.max + '.');
        updateDraft();
        return;
      }
      draft.crop[key] = el.valueAsNumber;
      if (key === 'width' || key === 'height') fitCrop(draft.crop);
      else updateDraft();
    });
  }

  function linkSize(axis) {
    if (!draft.linked) return;
    const other = axis === 'width' ? 'height' : 'width';
    draft.size[other] = Math.max(1, Math.round(draft.size[axis] * draft.crop[other] / draft.crop[axis]));
  }

  on('aspect', 'click', () => {
    draft.linked = !draft.linked;
    linkSize('width');
    updateDraft();
  });
  for (const axis of ['width', 'height']) {
    on(axis === 'width' ? 'outWidth' : 'outHeight', 'change', event => {
      const n = event.target.valueAsNumber;
      draft.size[axis] = Number.isFinite(n) ? n : 0;
      linkSize(axis);
      updateDraft();
    });
  }

  function cropPosition(event) {
    const box = frame.getBoundingClientRect();
    return {
      x: clamp(Math.round((event.clientX - box.left) / box.width * image.width), 0, image.width),
      y: clamp(Math.round((event.clientY - box.top) / box.height * image.height), 0, image.height),
    };
  }

  on('cropMask', 'pointerdown', event => {
    if (event.button !== 0 || drag) return;
    const edge = event.target.dataset.edge;
    const kind = edge || (event.target.id === 'cropRect' ? 'move' : 'select');
    const { x, y } = cropPosition(event);
    drag = { kind, x, y, crop: { ...draft.crop }, id: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  });
  on('cropMask', 'pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    const { x, y } = cropPosition(event);
    const { crop, kind } = drag;
    if (kind === 'move') {
      draft.crop.left = clamp(crop.left + x - drag.x, 0, image.width - crop.width);
      draft.crop.top = clamp(crop.top + y - drag.y, 0, image.height - crop.height);
      updateDraft();
      return;
    }
    const anchorX = kind === 'select' ? drag.x : (kind.endsWith('w') ? crop.left + crop.width : crop.left);
    const anchorY = kind === 'select' ? drag.y : (kind.startsWith('n') ? crop.top + crop.height : crop.top);
    const left = Math.min(x, anchorX, image.width - 1);
    const top = Math.min(y, anchorY, image.height - 1);
    const width = Math.max(1, Math.abs(x - anchorX));
    const height = Math.max(1, Math.abs(y - anchorY));
    fitCrop({ left, top, width, height });
  });
  on('cropMask', 'lostpointercapture', () => { drag = null; });
  on('applyCrop', 'click', () => {
    const { crop, size } = draft;
    change({ crop, size });
    openPanel('effects', true);
  });
  on('cancelCrop', 'click', () => openPanel('effects', true));

  let point = null;
  function showPoint() {
    const { width, height } = api.plan(image, options);
    if (!point || point.x >= width || point.y >= height) {
      point = { x: Math.floor(width * .65), y: Math.floor(height * .45) };
    }
    byId('pixelX').max = width - 1;
    byId('pixelY').max = height - 1;
    byId('pixelX').value = point.x;
    byId('pixelY').value = point.y;
    byId('cursor').style.left = (point.x + .5) * 100 / width + '%';
    byId('cursor').style.top = (point.y + .5) * 100 / height + '%';
    const t = api.trace(image, options, point.x, point.y);
    for (const [id, values] of [['pixelIn', t.input], ['pixelTarget', t.target], ['pixelOut', t.output]]) {
      const el = byId(id);
      el.textContent = values.join(', ');
      el.style.setProperty('--tone', 'rgb(' + values.slice(0, 3).join(',') + ')');
    }
    byId('pixelLuma').textContent = t.luma;
    byId('pixelWeight').textContent = t.weight + ' / 255';
    byId('traceNote').textContent = 'Source (' + t.sourceX + ', ' + t.sourceY + ') · JavaScript reference';
  }
  function picking(active) {
    pressed(byId('pickBtn'), active);
    byId('picker').hidden = !active;
    if (active) {
      byId('viewport').scrollIntoView({ block: 'nearest' });
      notify('Choose a point on the image.');
    }
  }
  on('pickBtn', 'click', () => picking(byId('picker').hidden));
  on('picker', 'click', event => {
    const box = frame.getBoundingClientRect();
    const { width, height } = api.plan(image, options);
    point = {
      x: clamp(Math.floor((event.clientX - box.left) * width / box.width), 0, width - 1),
      y: clamp(Math.floor((event.clientY - box.top) * height / box.height), 0, height - 1),
    };
    picking(false);
    notify('');
    showPoint();
  });
  for (const [id, key] of [['pixelX', 'x'], ['pixelY', 'y']]) {
    on(id, 'change', event => {
      const el = event.target;
      if (el.validity.valid && Number.isInteger(el.valueAsNumber)) point[key] = el.valueAsNumber;
      picking(false);
      showPoint();
    });
  }
  byId('spec').textContent = globalThis.RattleSpec;
  const source = new Map();
  for (const match of globalThis.RattleSource.matchAll(/^#\[total\]\npub fn (\w+)\([^]*?^\}/gm)) {
    const [, name] = match;
    source.set(name, match[0]);
    byId('kernel').add(new Option(name, name));
  }
  function showKernel() {
    byId('source').textContent = source.get(byId('kernel').value);
  }
  on('kernel', 'change', showKernel);

  function updateCode() {
    showPoint();
    const o = options;
    const input = activeSample < 0 ? 'input.jpg' : '--sample ' + samples[activeSample].name.slice(0, -4);
    byId('commandHelp').textContent = activeSample < 0
      ? 'Replace input.jpg and output.png with your own paths. Run from the project folder.'
      : 'After npm ci, run this in the project folder to reproduce the effect on this sample.';
    const parts = ['node bin/rattle-image.js ' + input + ' output.png', '--effect ' + o.effect];
    if (o.strength !== 100) parts.push('--strength ' + o.strength);
    if (o.brightness !== 0) parts.push('--brightness ' + o.brightness);
    if (o.effect === 'threshold' || o.effect === 'solarize') parts.push('--cutoff ' + o.cutoff);
    if (o.effect === 'duotone' || o.effect === 'dither') {
      parts.push('--shadow "' + o.shadow + '"', '--highlight "' + o.highlight + '"');
    }
    if (o.crop) parts.push('--crop ' + [o.crop.left, o.crop.top, o.crop.width, o.crop.height].join(','));
    if (o.size) parts.push('--size ' + o.size.width + 'x' + o.size.height);
    byId('command').textContent = parts.join(' ');
    const primary = { none: 'adjust', mono: 'luma', dither: 'luma' };
    byId('kernel').value = primary[o.effect] || o.effect;
    showKernel();
  }
  on('copyCLI', 'click', async () => {
    try {
      await navigator.clipboard.writeText(byId('command').textContent);
      notify('Command copied');
    } catch {
      const selection = window.getSelection();
      selection.selectAllChildren(byId('command'));
      notify('Select Copy to copy the highlighted command.');
    }
  });

  function openPanel(next, focus) {
    if (!image) return;
    commit();
    const wasCropping = panel === 'crop';
    panel = next;
    picking(false);
    byId('cursor').hidden = next !== 'code';
    if (next === 'crop') {
      if (!wasCropping) newDraft();
      zoom = 0;
    } else {
      draft = null;
      if (next === 'code') updateCode();
    }
    for (const name of ['effects', 'crop', 'code']) {
      const active = name === next;
      const tab = byId(name + 'Tab');
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      byId(name + 'Panel').hidden = !active;
      if (active && focus) tab.focus({ preventScroll: true });
    }
    document.querySelector('aside').scrollTop = 0;
    byId('cropMask').hidden = next !== 'crop';
    enable('exportBtn', !exporting && panel !== 'crop');
    updateHistory();
    setView(previewMode);
    if (wasCropping || next === 'crop') schedule();
  }

  const tabs = all('[role=tab]');
  tabs.forEach((tab, i) => {
    const activate = button => openPanel(button.id.replace('Tab', ''), true);
    tab.addEventListener('click', () => activate(tab));
    tab.addEventListener('keydown', event => {
      const keys = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 };
      if (!(event.key in keys)) return;
      event.preventDefault();
      activate(tabs[(keys[event.key] + tabs.length) % tabs.length]);
    });
  });

  const help = byId('shortcuts');
  on('shortcutsBtn', 'click', () => help.showModal());
  on('closeHelp', 'click', () => help.close());
  document.addEventListener('keydown', event => {
    if (help.open || !image || event.altKey || event.target.matches('input, select, textarea')) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (key === 'z') {
        event.preventDefault();
        if (event.shiftKey) travel(future, past);
        else travel(past, future);
      }
      return;
    }
    if (key === 'escape' && !byId('picker').hidden) {
      picking(false);
      notify('');
    }
    if (key === '?' && !event.repeat) help.showModal();
    if (key === 'o' && !event.repeat) byId('file').click();
    if (key === '0') setZoom(0);
    if (key === '=' || key === '+') setZoom(zoom + 1);
    if (key === '-') setZoom(zoom - 1);
    if (panel === 'crop') {
      if (event.key === 'Escape') openPanel('effects', true);
      return;
    }
    if (key === 'c' && !event.repeat) setView(previewMode === 'compare' ? 'result' : 'compare');
    if (key === 'e' && !event.repeat) exportPng();
    if (key === ' ' && !event.target.closest('button, a')) {
      event.preventDefault();
      peeking = true;
      setView(previewMode);
    }
  });
  function stopPeek() {
    if (!peeking) return;
    peeking = false;
    setView(previewMode);
  }
  document.addEventListener('keyup', event => { if (event.key === ' ') stopPeek(); });
  window.addEventListener('blur', stopPeek);
  load(samples[0].url, samples[0].name, 0);
})();
