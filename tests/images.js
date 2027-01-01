// Synthetic test pictures: smooth colour noise ("photo-like"), a busy
// high-contrast pattern, and flat dark and light fields.

function hash(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const s = (t) => t * t * (3 - 2 * t);
  const a = hash(xi, yi, seed), b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed), d = hash(xi + 1, yi + 1, seed);
  const u = s(fx), v = s(fy);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x, y, seed) {
  let s = 0, amp = 0.5, f = 1;
  for (let o = 0; o < 5; o++, amp /= 2, f *= 2) s += amp * valueNoise(x * f, y * f, seed + o);
  return s / 0.97;
}

export function makeImage(kind, w = 640, h = 480) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      let r, g, b;
      if (kind === 'photo') {
        r = 255 * fbm(x / 90, y / 90, 1);
        g = 255 * fbm(x / 90, y / 90, 11);
        b = 255 * fbm(x / 120, y / 120, 21);
      } else if (kind === 'busy') {
        const v = (Math.sin(x / 7) * Math.cos(y / 5) + Math.sin((x + y) / 11)) > 0 ? 230 : 30;
        r = v; g = (v + 80) % 256; b = 255 - v;
      } else if (kind === 'dark') {
        r = 30; g = 25; b = 60;
      } else {
        r = 235; g = 225; b = 200;
      }
      data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

// Box-filter downscale, to mimic a phone seeing the code from further away.
export function downscale(img, factor) {
  const w = Math.max(1, Math.floor(img.width / factor)), h = Math.max(1, Math.floor(img.height / factor));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * factor), x1 = Math.max(x0 + 1, Math.floor((x + 1) * factor));
      const y0 = Math.floor(y * factor), y1 = Math.max(y0 + 1, Math.floor((y + 1) * factor));
      const acc = [0, 0, 0];
      let n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const p = (yy * img.width + xx) * 4;
        acc[0] += img.data[p]; acc[1] += img.data[p + 1]; acc[2] += img.data[p + 2]; n++;
      }
      const q = (y * w + x) * 4;
      out[q] = acc[0] / n; out[q + 1] = acc[1] / n; out[q + 2] = acc[2] / n; out[q + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

// Add sensor-like noise.
export function addNoise(img, amount, seed = 5) {
  const out = new Uint8ClampedArray(img.data);
  for (let i = 0; i < out.length; i += 4) {
    const n = (hash(i, 0, seed) - 0.5) * 2 * amount;
    out[i] += n; out[i + 1] += n; out[i + 2] += n;
  }
  return { data: out, width: img.width, height: img.height };
}
