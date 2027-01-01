// Renders a QR code into a square region of a picture, using a coarse
// pixel raster of that region. Each module is split into g x g cells
// ("pixel granularity" g*g). Every cell takes the average colour of the
// picture under it. Only the centre cells of each module carry the QR bit:
// they are pushed darker or lighter just enough to read. Finder patterns
// (and optionally alignment patterns) are drawn solid so scanners lock on.
//
// Works on plain RGBA arrays, so it runs in the browser and in Node tests.

import { makeBase, applyMask, chooseVersion, utf8, KIND } from './qr.js';

export const DEFAULTS = {
  level: 'M',       // L, M, Q, H
  grain: 3,         // cells per module side: 1, 2, 3, 4, 5 (1, 4, 9, 16, 25 pixels)
  dot: 1,           // centre cells per side that carry the bit (same parity as grain)
  contrast: 0.5,    // 0..1: dark bits go to luminance 0.5-c/2, light bits to 0.5+c/2
  blend: 0.1,       // 0..1: how far the outer cells always lean toward the bit
  margin: 0.12,     // module average must end up this far past mid-grey (0..0.3)
  quiet: 1,         // quiet zone, in modules (drawn inside the region)
  solid: 'finders+align', // 'finders', 'finders+align', 'finders+align+timing', 'none'
  frame: true,      // light frame around solid finders (the separator)
  minVersion: 1,
  mask: 'auto',     // 'auto' = mask that best fits the picture, or 0..7
};

// sRGB-weighted luminance of 0..255 values, result 0..1.
function lum(r, g, b) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

// Move a colour toward a luminance target, keeping its hue as far as possible.
function toLum(r, g, b, target) {
  const y = lum(r, g, b);
  if (Math.abs(y - target) < 1e-4) return [r, g, b];
  if (target < y) {
    const k = y > 0 ? target / y : 0;
    return [r * k, g * k, b * k];
  }
  const t = y < 1 ? (target - y) / (1 - y) : 0;
  return [r + (255 - r) * t, g + (255 - g) * t, b + (255 - b) * t];
}

// Valid dot sizes for a grain: same parity as the grain, so the dot sits
// exactly on the module centre, where scanners sample.
export function dotSizes(grain) {
  const out = [];
  for (let d = grain % 2 === 0 ? 2 : 1; d <= grain; d += 2) out.push(d);
  return out;
}

function boundaries(start, length, count, scale) {
  const b = new Int32Array(count + 1);
  for (let k = 0; k <= count; k++) b[k] = Math.round((start + (length * k) / count) * scale);
  return b;
}

// src: { data: Uint8ClampedArray RGBA, width, height }
// region: { x, y, size } in source pixels (square)
// Returns { patch: { data, width, height, x, y }, info }
// patch is at output scale and covers exactly the region.
export function renderQR(src, text, region, options = {}, scale = 1) {
  const o = { ...DEFAULTS, ...options };
  const g = Math.max(1, Math.round(o.grain));
  const dots = dotSizes(g);
  const dot = dots.includes(o.dot) ? o.dot : dots[0];
  const bytes = utf8(text);
  const version = chooseVersion(bytes.length, o.level, o.minVersion);
  if (version < 0) throw new Error('The URL is too long for a QR code at this quality level');
  const base = makeBase(bytes, o.level, version);
  const n = base.size;
  const q = Math.max(0, Math.round(o.quiet));
  const total = n + 2 * q;
  const cells = total * g;

  // Source cell boundaries (unscaled) and output boundaries (scaled).
  const sx = boundaries(region.x, region.size, cells, 1);
  const sy = boundaries(region.y, region.size, cells, 1);
  const ox = boundaries(region.x, region.size, cells, scale);
  const oy = boundaries(region.y, region.size, cells, scale);

  // Coarse raster: average colour per cell (transparent pixels over white).
  const avg = new Float32Array(cells * cells * 3);
  const W = src.width, H = src.height, D = src.data;
  for (let cy = 0; cy < cells; cy++) {
    const y0 = Math.max(0, Math.min(H - 1, sy[cy]));
    const y1 = Math.max(y0 + 1, Math.min(H, sy[cy + 1]));
    for (let cx = 0; cx < cells; cx++) {
      const x0 = Math.max(0, Math.min(W - 1, sx[cx]));
      const x1 = Math.max(x0 + 1, Math.min(W, sx[cx + 1]));
      let r = 0, gg = 0, b = 0, cnt = 0;
      for (let y = y0; y < y1; y++) {
        let p = (y * W + x0) * 4;
        for (let x = x0; x < x1; x++, p += 4) {
          const a = D[p + 3] / 255;
          r += D[p] * a + 255 * (1 - a);
          gg += D[p + 1] * a + 255 * (1 - a);
          b += D[p + 2] * a + 255 * (1 - a);
          cnt++;
        }
      }
      const i = (cy * cells + cx) * 3;
      avg[i] = r / cnt; avg[i + 1] = gg / cnt; avg[i + 2] = b / cnt;
    }
  }

  // Mask choice: pick the mask whose data bits agree most with the picture,
  // judged on the centre cells that will carry the bits.
  const lo = (g - dot) / 2, hi = lo + dot;
  const darkL = Math.max(0, 0.5 - o.contrast / 2);
  const lightL = Math.min(1, 0.5 + o.contrast / 2);
  const centreLum = new Float32Array(n * n);
  for (let my = 0; my < n; my++) {
    for (let mx = 0; mx < n; mx++) {
      let s = 0;
      for (let j = lo; j < hi; j++) {
        for (let i = lo; i < hi; i++) {
          const c = (((my + q) * g + j) * cells + (mx + q) * g + i) * 3;
          s += lum(avg[c], avg[c + 1], avg[c + 2]);
        }
      }
      centreLum[my * n + mx] = s / (dot * dot);
    }
  }
  let mask = o.mask;
  const costs = [];
  for (let m = 0; m < 8; m++) {
    const mod = applyMask(base, m);
    let cost = 0;
    for (let k = 0; k < n * n; k++) {
      const kind = base.kind[k];
      if (kind !== KIND.DATA && kind !== KIND.FORMAT) continue;
      const y = centreLum[k];
      cost += mod[k] ? Math.max(0, y - darkL) : Math.max(0, lightL - y);
    }
    costs.push(cost);
  }
  if (mask === 'auto' || mask === undefined || mask === null) {
    mask = costs.indexOf(Math.min(...costs));
  } else {
    mask = Number(mask);
  }
  const modules = applyMask(base, mask);

  const solidKinds = new Set();
  if (o.solid !== 'none') solidKinds.add(KIND.FINDER);
  if (o.solid.includes('align')) solidKinds.add(KIND.ALIGN);
  if (o.solid.includes('timing')) solidKinds.add(KIND.TIMING);

  // Draw the patch, one module at a time.
  const px0 = ox[0], py0 = oy[0];
  const pw = ox[cells] - px0, ph = oy[cells] - py0;
  const out = new Uint8ClampedArray(pw * ph * 4);
  const margin = Math.max(0, o.margin);
  const ys = new Float32Array(g * g), wants = new Float32Array(g * g), targets = new Float32Array(g * g);
  for (let my = -q; my < n + q; my++) {
    for (let mx = -q; mx < n + q; mx++) {
      const inside = mx >= 0 && my >= 0 && mx < n && my < n;
      let bit = 0, solid = false;
      if (inside) {
        const k = my * n + mx;
        bit = modules[k];
        const kind = base.kind[k];
        solid = solidKinds.has(kind);
        // Finder separators are light; draw them solid only with the frame on.
        if (solid && kind === KIND.FINDER && !o.frame && finderRing(mx, my, n) === 4) solid = false;
      } else if (o.frame && q > 0 && finderRing(mx, my, n) === 5) {
        // The quiet-zone ring just outside a finder: solid light, so the
        // finder stands out even on a dark or busy picture.
        solid = true;
      }
      // First pass: centre cells take the bit fully, outer cells lean by blend.
      let sumC = 0, sumOuterY = 0, sumOuterD = 0;
      for (let j = 0; j < g; j++) {
        for (let i = 0; i < g; i++) {
          const c = (((my + q) * g + j) * cells + (mx + q) * g + i) * 3;
          const y = lum(avg[c], avg[c + 1], avg[c + 2]);
          const want = bit ? Math.min(y, darkL) : Math.max(y, lightL);
          const idx = j * g + i;
          ys[idx] = y; wants[idx] = want;
          const centre = solid || (i >= lo && i < hi && j >= lo && j < hi);
          if (centre) {
            targets[idx] = want;
            sumC += want;
          } else {
            targets[idx] = y + (want - y) * o.blend;
            sumOuterY += y;
            sumOuterD += want - y;
          }
        }
      }
      // Second pass: if the module as a whole (what a scanner sees from far
      // away or out of focus) is still on the wrong side, lean the outer cells
      // just enough to put its average past the margin.
      if (!solid && margin > 0 && sumOuterD !== 0) {
        const goal = (bit ? 0.5 - margin : 0.5 + margin) * g * g;
        const mean = sumC + sumOuterY + sumOuterD * o.blend;
        if (bit ? mean > goal : mean < goal) {
          const t = Math.min(1, Math.max(o.blend, (goal - sumC - sumOuterY) / sumOuterD));
          for (let j = 0; j < g; j++) {
            for (let i = 0; i < g; i++) {
              if (i >= lo && i < hi && j >= lo && j < hi) continue;
              const idx = j * g + i;
              targets[idx] = ys[idx] + (wants[idx] - ys[idx]) * t;
            }
          }
        }
      }
      for (let j = 0; j < g; j++) {
        const cy = (my + q) * g + j;
        for (let i = 0; i < g; i++) {
          const cx = (mx + q) * g + i;
          const c = (cy * cells + cx) * 3;
          const [r, gg, b] = toLum(avg[c], avg[c + 1], avg[c + 2], targets[j * g + i]);
          const rr = Math.round(r), g2 = Math.round(gg), bb = Math.round(b);
          for (let y = oy[cy] - py0; y < oy[cy + 1] - py0; y++) {
            let p = (y * pw + ox[cx] - px0) * 4;
            for (let x = ox[cx]; x < ox[cx + 1]; x++, p += 4) {
              out[p] = rr; out[p + 1] = g2; out[p + 2] = bb; out[p + 3] = 255;
            }
          }
        }
      }
    }
  }

  const modulePx = (region.size / total) * scale;
  return {
    patch: { data: out, width: pw, height: ph, x: px0, y: py0 },
    info: {
      version, size: n, level: o.level, mask, grain: g, dot, quiet: q,
      modulePx, cellPx: modulePx / g, bytes: bytes.length, costs,
    },
  };
}

// Distance (in modules, Chebyshev) to the nearest finder centre, or -1.
// 0..3 is the finder itself, 4 its separator, 5 the quiet-zone ring.
function finderRing(x, y, n) {
  let best = -1;
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    const d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
    if (d <= 5 && (best < 0 || d < best)) best = d;
  }
  return best;
}

// Copy a patch into a full RGBA image of the same scale.
export function composite(dst, patch) {
  for (let y = 0; y < patch.height; y++) {
    const ty = patch.y + y;
    if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < patch.width; x++) {
      const tx = patch.x + x;
      if (tx < 0 || tx >= dst.width) continue;
      const s = (y * patch.width + x) * 4, d = (ty * dst.width + tx) * 4;
      dst.data[d] = patch.data[s];
      dst.data[d + 1] = patch.data[s + 1];
      dst.data[d + 2] = patch.data[s + 2];
      dst.data[d + 3] = 255;
    }
  }
}
