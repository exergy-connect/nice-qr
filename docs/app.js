import { renderQR, dotSizes, DEFAULTS } from './render.js';

const MAX_SIDE = 3000; // larger pictures are scaled down on load, to stay responsive

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const view = $('view');
const vctx = view.getContext('2d', { willReadFrequently: true });
const statusEl = $('status');
const downloadBtn = $('download');

let src = null;      // canvas with the original picture
let srcData = null;  // its ImageData
let region = null;   // { x, y, size } in picture pixels
let lastInfo = null;

// ---------- settings ----------

function settings() {
  return {
    level: $('level').value,
    grain: Number($('grain').value),
    dot: Number($('dot').value),
    contrast: Number($('contrast').value),
    margin: Number($('margin').value),
    blend: Number($('blend').value),
    quiet: Number($('quiet').value),
    solid: $('solid').value,
    frame: $('frame').checked,
    minVersion: Math.min(40, Math.max(1, Number($('minVersion').value) || 1)),
    mask: $('mask').value === 'auto' ? 'auto' : Number($('mask').value),
    logo: $('logo').checked,
    logoColors: [$('logo0').value, $('logo1').value, $('logo2').value],
  };
}

function fillDots() {
  const g = Number($('grain').value);
  const sel = $('dot');
  const prev = Number(sel.value);
  sel.innerHTML = '';
  for (const d of dotSizes(g)) {
    const o = document.createElement('option');
    o.value = d;
    o.textContent = d === g ? `${d * d} of ${g * g} (whole module)` : `${d * d} of ${g * g} (${d} x ${d} centre)`;
    sel.appendChild(o);
  }
  sel.value = dotSizes(g).includes(prev) ? prev : dotSizes(g)[0];
}

function showOutputs() {
  $('contrastOut').textContent = Number($('contrast').value).toFixed(2);
  $('marginOut').textContent = Number($('margin').value).toFixed(2);
  $('blendOut').textContent = Number($('blend').value).toFixed(2);
}

// ---------- loading ----------

async function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    let w = img.naturalWidth, h = img.naturalHeight;
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    w = Math.round(w * k); h = Math.round(h * k);
    src = document.createElement('canvas');
    src.width = w; src.height = h;
    const sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(img, 0, 0, w, h);
    srcData = sctx.getImageData(0, 0, w, h);
    view.width = w; view.height = h;
    const size = Math.round(Math.min(w, h) * 0.45);
    region = { x: Math.round((w - size) / 2), y: Math.round((h - size) / 2), size };
    stage.classList.remove('empty');
    downloadBtn.disabled = false;
    redraw();
  } catch (e) {
    setStatus(`<span class="bad">Could not read that picture.</span>`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

$('file').addEventListener('change', (e) => loadFile(e.target.files[0]));
stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('dragging'); });
stage.addEventListener('dragleave', () => stage.classList.remove('dragging'));
stage.addEventListener('drop', (e) => {
  e.preventDefault();
  stage.classList.remove('dragging');
  loadFile(e.dataTransfer.files[0]);
});
window.addEventListener('paste', (e) => {
  for (const item of e.clipboardData?.items || []) {
    if (item.type.startsWith('image/')) { loadFile(item.getAsFile()); break; }
  }
});

// ---------- rendering ----------

function setStatus(html) { statusEl.innerHTML = html; }

let scheduled = false;
function redraw() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => { scheduled = false; draw(); });
}

function draw() {
  if (!src) return;
  vctx.drawImage(src, 0, 0);
  const text = $('url').value.trim();
  if (!text) {
    lastInfo = null;
    setStatus('Enter a URL.');
    drawOutline();
    return;
  }
  try {
    const { patch, info } = renderQR(srcData, text, region, settings(), 1);
    vctx.putImageData(new ImageData(patch.data, patch.width, patch.height), patch.x, patch.y);
    lastInfo = info;
    scheduleScanCheck(text, info);
  } catch (e) {
    lastInfo = null;
    setStatus(`<span class="bad">${escapeHtml(e.message)}</span>`);
  }
  drawOutline();
}

// Picture pixels per on-screen pixel, so handles keep a steady size.
function pxScale() {
  const w = view.getBoundingClientRect().width;
  return w > 0 ? view.width / w : 1;
}

function drawOutline() {
  if (!$('outline').checked || !region) return;
  const k = pxScale();
  vctx.save();
  vctx.lineWidth = 1.5 * k;
  vctx.setLineDash([6 * k, 4 * k]);
  vctx.strokeStyle = 'rgba(255,255,255,0.9)';
  vctx.strokeRect(region.x, region.y, region.size, region.size);
  vctx.lineDashOffset = 5 * k;
  vctx.strokeStyle = 'rgba(0,0,0,0.9)';
  vctx.strokeRect(region.x, region.y, region.size, region.size);
  vctx.setLineDash([]);
  const h = handleSize();
  vctx.fillStyle = '#fff';
  vctx.strokeStyle = '#000';
  for (const [cx, cy] of corners()) {
    vctx.fillRect(cx - h / 2, cy - h / 2, h, h);
    vctx.strokeRect(cx - h / 2, cy - h / 2, h, h);
  }
  vctx.restore();
}

// ---------- scan check ----------
// Reads the code back with jsQR at full size, and shrunk to a few picture
// pixels per module (a phone further away).

let scanTimer = 0;
function scheduleScanCheck(text, info) {
  clearTimeout(scanTimer);
  const base = `Version ${info.version} (${info.size} x ${info.size} modules), ${info.modulePx.toFixed(1)} px per module, mask ${info.mask}.`;
  const warn = info.cellPx < 1 ? ' <span class="bad">The region is too small for this granularity: each pixel of the raster is under one picture pixel.</span>' : '';
  setStatus(`${base}${warn}<br>Checking that it scans...`);
  scanTimer = setTimeout(() => {
    const near = scans(text, 1);
    // Far: shrunk to 2.5, 3 and 4 picture pixels per module; 2 of 3 must read.
    const far = [2.5, 3, 4].filter((ppm) => scans(text, Math.max(1, info.modulePx / ppm))).length >= 2;
    const mark = (ok) => (ok ? '<span class="ok">reads</span>' : '<span class="bad">not read</span>');
    const advice = near && far ? '' : '<br>The built-in checker is stricter than most phone scanners, but a higher far-view strength or contrast, a larger dot or region, or moving the region usually helps.';
    setStatus(`${base}${warn}<br>Checker, close up: ${mark(near)}. From further away: ${mark(far)}.${advice}`);
  }, 200);
}

function scans(text, shrink) {
  if (typeof window.jsQR !== 'function' || !region) return false;
  // Crop around the region from the picture under the outline.
  const pad = Math.round(region.size * 0.15);
  const x0 = Math.max(0, region.x - pad), y0 = Math.max(0, region.y - pad);
  const x1 = Math.min(view.width, region.x + region.size + pad), y1 = Math.min(view.height, region.y + region.size + pad);
  const tmp = document.createElement('canvas');
  const w = Math.max(1, Math.round((x1 - x0) / shrink)), h = Math.max(1, Math.round((y1 - y0) / shrink));
  tmp.width = w; tmp.height = h;
  const t = tmp.getContext('2d', { willReadFrequently: true });
  t.imageSmoothingQuality = 'high';
  // Redraw without the outline.
  const clean = document.createElement('canvas');
  clean.width = x1 - x0; clean.height = y1 - y0;
  const c = clean.getContext('2d');
  c.drawImage(src, -x0, -y0);
  const { patch } = renderQR(srcData, text, region, settings(), 1);
  c.putImageData(new ImageData(patch.data, patch.width, patch.height), patch.x - x0, patch.y - y0);
  t.drawImage(clean, 0, 0, w, h);
  const d = t.getImageData(0, 0, w, h);
  const r = window.jsQR(d.data, w, h);
  return !!r && r.data === text;
}

// ---------- region editing ----------

function handleSize() {
  return 12 * pxScale();
}

function corners() {
  const { x, y, size } = region;
  return [[x, y], [x + size, y], [x, y + size], [x + size, y + size]];
}

function toImage(e) {
  const r = view.getBoundingClientRect();
  return [(e.clientX - r.left) * (view.width / r.width), (e.clientY - r.top) * (view.height / r.height)];
}

function clampRegion(rg) {
  const maxSize = Math.min(view.width, view.height);
  const size = Math.max(21, Math.min(maxSize, Math.round(rg.size)));
  const x = Math.max(0, Math.min(view.width - size, Math.round(rg.x)));
  const y = Math.max(0, Math.min(view.height - size, Math.round(rg.y)));
  return { x, y, size };
}

let drag = null;
view.addEventListener('pointerdown', (e) => {
  if (!src) return;
  const [px, py] = toImage(e);
  const h = handleSize();
  const cs = corners();
  const hit = cs.findIndex(([cx, cy]) => Math.abs(px - cx) <= h && Math.abs(py - cy) <= h);
  view.setPointerCapture(e.pointerId);
  if (hit >= 0) {
    // Resize around the opposite corner.
    const [ax, ay] = cs[3 - hit];
    drag = { mode: 'corner', ax, ay };
  } else if (px >= region.x && px <= region.x + region.size && py >= region.y && py <= region.y + region.size) {
    drag = { mode: 'move', dx: px - region.x, dy: py - region.y };
  } else {
    drag = { mode: 'corner', ax: px, ay: py };
  }
});
view.addEventListener('pointermove', (e) => {
  if (!src) return;
  const [px, py] = toImage(e);
  if (!drag) {
    const h = handleSize();
    const onCorner = corners().some(([cx, cy]) => Math.abs(px - cx) <= h && Math.abs(py - cy) <= h);
    const inside = px >= region.x && px <= region.x + region.size && py >= region.y && py <= region.y + region.size;
    view.style.cursor = onCorner ? 'nwse-resize' : inside ? 'move' : 'crosshair';
    return;
  }
  if (drag.mode === 'move') {
    region = clampRegion({ x: px - drag.dx, y: py - drag.dy, size: region.size });
  } else {
    const size = Math.max(Math.abs(px - drag.ax), Math.abs(py - drag.ay));
    const x = px < drag.ax ? drag.ax - size : drag.ax;
    const y = py < drag.ay ? drag.ay - size : drag.ay;
    const maxSize = Math.min(
      px < drag.ax ? drag.ax : view.width - drag.ax,
      py < drag.ay ? drag.ay : view.height - drag.ay,
    );
    const s = Math.min(size, maxSize);
    region = clampRegion({ x: px < drag.ax ? drag.ax - s : x, y: py < drag.ay ? drag.ay - s : y, size: s });
  }
  redraw();
});
const endDrag = () => { drag = null; };
view.addEventListener('pointerup', endDrag);
view.addEventListener('pointercancel', endDrag);

// ---------- download ----------

downloadBtn.addEventListener('click', () => {
  if (!src || !lastInfo) return;
  const s = Number($('scale').value);
  const out = document.createElement('canvas');
  out.width = src.width * s; out.height = src.height * s;
  const o = out.getContext('2d');
  o.imageSmoothingQuality = 'high';
  o.drawImage(src, 0, 0, out.width, out.height);
  const { patch } = renderQR(srcData, $('url').value.trim(), region, settings(), s);
  o.putImageData(new ImageData(patch.data, patch.width, patch.height), patch.x, patch.y);
  out.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'nice-qr.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, 'image/png');
});

// ---------- wiring ----------

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

$('grain').addEventListener('change', () => { fillDots(); redraw(); });
for (const id of ['url', 'level', 'dot', 'contrast', 'margin', 'blend', 'quiet', 'solid', 'frame', 'minVersion', 'mask', 'outline', 'logo', 'logo0', 'logo1', 'logo2']) {
  $(id).addEventListener('input', () => { showOutputs(); redraw(); });
}
window.addEventListener('resize', redraw);

// Keep the page's starting values in step with the renderer's defaults.
$('contrast').value = DEFAULTS.contrast;
$('margin').value = DEFAULTS.margin;
$('blend').value = DEFAULTS.blend;
$('quiet').value = DEFAULTS.quiet;
fillDots();
showOutputs();
