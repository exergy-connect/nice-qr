# nice-qr

A web page that puts a QR code inside a picture without covering it. You upload a picture, drag a square where the code should go, enter a URL, and the page draws the code from a coarse pixel raster of that square: every module keeps the picture's own colours, and only its centre pixels are nudged lighter or darker just enough for a scanner to read the bit. The three finder corners and the alignment pattern are drawn solid, with a light frame, so scanners lock on, and each finder corner carries an infinity symbol.

Everything runs in the browser. Nothing is uploaded.

## Use it

The page is in `docs/`. It uses ES modules, so serve it over HTTP rather than opening the file directly:

```
python3 -m http.server -d docs 8000
```

Then open http://localhost:8000. To publish it with GitHub Pages, serve from the `docs/` folder of the branch.

## Settings

- **Quality (error correction):** L, M, Q or H, recovering 7, 15, 25 or 30% of damaged codewords. Higher levels need more modules for the same URL.
- **Pixel granularity:** each module is split into 1, 4, 9, 16 or 25 pixels (1x1 to 5x5). Each pixel takes the average colour of the picture under it.
- **Dot size:** how many centre pixels of each module carry the bit. It keeps the grid's parity (1 or 3 of a 3x3 module, 2x2 of a 4x4 one) so the dot sits where scanners sample. The whole module gives a classic blocky code.
- **Dot contrast:** dark bits are pushed to luminance 0.5 - c/2, light bits to 0.5 + c/2, keeping the colour's hue.
- **Far-view strength:** the minimum distance from mid grey that each whole module's average must reach. This is what a phone sees from a distance or out of focus; the outer pixels are leaned toward the bit only as far as needed.
- **Infinity symbols:** the centre of each finder corner carries an infinity symbol, red, green and blue by default (the colours can be changed). A colour much lighter than the finder's dark is darkened, keeping its hue, so the corner still reads as solid.
- **More settings:** outer pixel lean, quiet zone (drawn inside the square), which patterns are solid, the light finder frame, minimum QR version, and the mask. By default the mask is the one of the eight whose bits best agree with the picture, which keeps changes to the picture smallest.
- **Download size:** 1x to 4x the picture's size.

The page checks its own result with [jsQR](https://github.com/cozmo/jsQR) (in `docs/vendor/`, Apache-2.0), close up and shrunk to a few pixels per module, and shows whether it reads.

## Files

- `docs/qr.js`: QR encoder (byte mode, versions 1 to 40, all four levels), which keeps the mask separate so it can be fitted to the picture.
- `docs/render.js`: draws the code into the picture's raster. Plain RGBA arrays, so it runs in the browser and in Node.
- `docs/app.js`, `docs/index.html`, `docs/style.css`: the page.
- `tests/`: decode tests.

## Tests

```
npm install
npm test
```

This encodes plain codes at every version and level and reads them back with jsQR, then blends codes into synthetic pictures (smooth colour noise, a busy pattern, flat dark and flat light fields) at every level, granularity and dot size, and reads each one at full size and shrunk to 2.5 to 4 pixels per module with noise.
