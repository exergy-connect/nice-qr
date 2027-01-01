// Checks that generated codes decode with jsQR.
// Run: npm install && npm test
//
// 1. Plain black-and-white codes for every version (1-40) and level.
// 2. Codes blended into synthetic pictures at the page's settings, read at
//    full size and shrunk to 2.5 to 4 picture pixels per module with noise.

import jsQR from 'jsqr';
import { makeBase, applyMask, chooseVersion, utf8, LEVELS, byteCapacity } from '../docs/qr.js';
import { renderQR, composite, dotSizes } from '../docs/render.js';
import { makeImage, downscale, addNoise } from './images.js';

let failures = 0;
const fail = (msg) => { failures++; console.log('FAIL ' + msg); };

// jsQR 1.4.0 itself misreads version 23 at level L (OpenCV reads our
// version 23-L codes), so that one combination is skipped here.
const JSQR_KNOWN_BAD = new Set(['L23']);

function plain(modules, n, scale = 4, quiet = 4) {
  const W = (n + 2 * quiet) * scale;
  const d = new Uint8ClampedArray(W * W * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!modules[y * n + x]) continue;
    for (let yy = 0; yy < scale; yy++) for (let xx = 0; xx < scale; xx++) {
      const p = (((y + quiet) * scale + yy) * W + (x + quiet) * scale + xx) * 4;
      d[p] = d[p + 1] = d[p + 2] = 0;
    }
  }
  return { data: d, width: W, height: W };
}

let plainOk = 0;
for (const level of LEVELS) {
  for (let v = 1; v <= 40; v++) {
    if (JSQR_KNOWN_BAD.has(level + v)) continue;
    const len = Math.max(1, byteCapacity(v, level) - (v % 3));
    const text = Array.from({ length: len }, (_, i) => String.fromCharCode(97 + ((i * 7 + v) % 26))).join('');
    if (chooseVersion(utf8(text).length, level, v) !== v) { fail(`version choice ${level}${v}`); continue; }
    const base = makeBase(utf8(text), level, v);
    const mask = (v * 3) % 8;
    const img = plain(applyMask(base, mask), base.size);
    const r = jsQR(img.data, img.width, img.height);
    if (!r || r.data !== text) fail(`plain ${level} v${v} mask ${mask}`);
    else plainOk++;
  }
}
console.log(`plain codes: ${plainOk} decoded`);

const url = 'https://github.com/exergy-connect/nice-qr';
const pictures = ['photo', 'busy', 'dark', 'light'].map((k) => [k, makeImage(k)]);
const region = { x: 170, y: 90, size: 300 };
const margin = process.env.MARGIN ? Number(process.env.MARGIN) : undefined;
const cases = [];
for (const level of LEVELS) for (const grain of [1, 2, 3, 4, 5]) for (const dot of dotSizes(grain)) cases.push(margin === undefined ? { level, grain, dot } : { level, grain, dot, margin });

let pictureOk = 0;
for (const opts of cases) {
  for (const [name, pic] of pictures) {
    const out = { data: new Uint8ClampedArray(pic.data), width: pic.width, height: pic.height };
    const { patch, info } = renderQR(pic, url, region, opts);
    composite(out, patch);
    const label = `${name} ${opts.level} grain ${opts.grain} dot ${opts.dot}`;
    const near = jsQR(out.data, out.width, out.height);
    if (!near || near.data !== url) { fail(`${label}: full size`); continue; }
    // Far: shrink to 2.5, 3 and 4 picture pixels per module, with noise.
    // jsQR is sensitive to the exact scale, so 2 of 3 must read.
    const reads = [2.5, 3, 4].filter((ppm) => {
      const small = addNoise(downscale(out, info.modulePx / ppm), 12);
      const r = jsQR(small.data, small.width, small.height);
      return r && r.data === url;
    }).length;
    if (reads < 2) { fail(`${label}: far (${reads} of 3 scales)`); continue; }
    pictureOk++;
  }
}
console.log(`picture codes: ${pictureOk} of ${cases.length * pictures.length} decoded at both sizes`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log('all passed');
