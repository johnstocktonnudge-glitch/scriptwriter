/* ScriptWriter - reading the timecode off a photo, on the phone itself (no signal needed once installed).
   Uses Tesseract (in the ocr folder), told to look only for digits. It fills the box; a person always checks it and taps Save.
   A reading is kept as x.guess until it is checked, so an unchecked reading never counts as typed in. */
'use strict';
let ocrWorker = null;
function ocrStart() {
  if (ocrWorker) return ocrWorker;
  ocrWorker = (async () => {
    await loadLib('ocr/tesseract.min.js', 'Tesseract');
    const w = await Tesseract.createWorker('eng', 1, { workerPath: 'ocr/worker.min.js', corePath: 'ocr/', langPath: 'ocr/', gzip: true, workerBlobURL: false });
    return w;
  })();
  ocrWorker.catch(() => { ocrWorker = null; });
  return ocrWorker;
}
function ocrVariants(img) {              // the photo as it is, and turned to dark-on-light, both made big and grey
  const out = [], k = Math.min(2, 800 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
  for (const invert of [true, false]) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.filter = 'grayscale(1)' + (invert ? ' invert(1)' : ''); g.drawImage(img, 0, 0, w, h);
    c.dataset.v = invert ? 'i' : 'n'; out.push(c);
  }
  // a display glows: if most of the photo is dark, the turned-round one goes first
  const t = document.createElement('canvas'); t.width = t.height = 32; const tg = t.getContext('2d'); tg.drawImage(img, 0, 0, 32, 32);
  const d = tg.getImageData(0, 0, 32, 32).data; let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
  return sum / (32 * 32 * 3) < 110 ? out : out.reverse();
}
function tcFromText(text) {              // every real timecode in the text, e.g. 14:32:10:05; pairs must be split by : ; . or ,
  const t = String(text).replace(/[oOQD]/g, '0').replace(/[lI|!]/g, '1').replace(/[sS]/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
  const out = [], strict = /(\d)\s?(\d)\s?[:;.,]\s?(\d)\s?(\d)\s?[:;.,]\s?(\d)\s?(\d)\s?[:;.,]\s?(\d)\s?(\d)/g;
  for (const line of t.split('\n').concat([t.replace(/\n/g, ' ')])) {
    let m; strict.lastIndex = 0;
    while ((m = strict.exec(line))) {
      const before = line[m.index - 1], after = line[m.index + m[0].length];
      const d = m.slice(1, 9).join('');
      if (!/\d/.test(before || '') && !/\d/.test(after || '') && tcOk(d)) out.push(d);
      strict.lastIndex = m.index + 1;
    }
  }
  return out;
}
function lineCrops(r, c) {               // the lines that look like numbers, cut out and enlarged for a second, digits-only read
  const lines = (r.data.blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => p.lines || []));
  return lines.map(l => ({ l, n: (l.text.match(/[0-9oOlIsSBZ]/g) || []).length }))
    .filter(o => o.n >= 4).sort((a, b) => b.n - a.n).slice(0, 2).map(({ l }) => {
      const b = l.bbox, h = b.y1 - b.y0, x0 = Math.max(0, b.x0 - h * 1.5), x1 = Math.min(c.width, b.x1 + h * 3), y0 = Math.max(0, b.y0 - h * 0.35), y1 = Math.min(c.height, b.y1 + h * 0.35);
      const k = Math.min(3, 1400 / (x1 - x0)), o = document.createElement('canvas'); o.width = Math.round((x1 - x0) * k); o.height = Math.round((y1 - y0) * k);
      const g = o.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height); g.drawImage(c, x0, y0, x1 - x0, y1 - y0, 0, 0, o.width, o.height);
      return { c: o, key: Math.round(b.y0 / 20) + '/' + (o.width > 0) + '/' + c.dataset.v };
    });
}
function glowCrops(img) {               // a timecode display is light on black: find up to 3 strips like that, each cut out straight, big and dark-on-white
  const k = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight)), W = Math.round(img.naturalWidth * k), H = Math.round(img.naturalHeight * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data, L = new Uint8Array(W * H), lo = new Uint8Array(W * H), tmp = new Uint8Array(W * H), m = new Uint8Array(W * H), R = 4;
  for (let i = 0; i < W * H; i++) L[i] = (px[4 * i] * 3 + px[4 * i + 1] * 4 + px[4 * i + 2] * 3) / 10;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 255; for (let j = Math.max(0, x - R); j <= Math.min(W - 1, x + R); j++) v = Math.min(v, L[y * W + j]); tmp[y * W + x] = v; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = 255; for (let j = Math.max(0, y - R); j <= Math.min(H - 1, y + R); j++) v = Math.min(v, tmp[j * W + x]); lo[y * W + x] = v; }
  const rows = new Array(H).fill(0);
  for (let i = 0; i < W * H; i++) { const mn = Math.min(px[4 * i], px[4 * i + 1], px[4 * i + 2]); if (L[i] > 130 && L[i] - lo[i] > 75 && lo[i] < 110 && mn > 90) { m[i] = 1; rows[(i / W) | 0]++; } }
  const out = [], used = new Uint8Array(H);
  for (let tries = 0; tries < 3; tries++) {
    let best = -1; for (let y = 0; y < H; y++) if (!used[y] && (best < 0 || rows[y] > rows[best])) best = y;
    if (best < 0 || rows[best] < 3) break;
    const lit = y => !used[y] && rows[y] >= Math.max(2, rows[best] * 0.12); let y0 = best, y1 = best, gap = 0;
    for (let y = best - 1; y >= 0; y--) { if (lit(y)) { y0 = y; gap = 0; } else if (++gap > 2) break; }
    gap = 0; for (let y = best + 1; y < H; y++) { if (lit(y)) { y1 = y; gap = 0; } else if (++gap > 2) break; }
    for (let y = y0; y <= y1; y++) used[y] = 1;
    const h = y1 - y0 + 1, cols = new Array(W).fill(0);
    for (let y = y0; y <= y1; y++) for (let x = 0; x < W; x++) cols[x] += m[y * W + x];
    // the widest run of lit columns (gaps up to about one digit wide): the line of numbers, not stray glints
    let bx0 = -1, bx1 = -1, sx0 = -1, last = -1, bestN = 0, run = 0;
    for (let x = 0; x < W; x++) if (cols[x]) { if (last < 0 || x - last > h * 1.2) { sx0 = x; run = 0; } run += cols[x]; last = x; if (run > bestN) { bestN = run; bx0 = sx0; bx1 = x; } }
    if (bx0 < 0 || bx1 - bx0 < h * 2.5 || h < 4 || h > H * 0.3) continue;              // not a line of numbers
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let x = bx0; x <= bx1; x++) { let cnt = 0, s = 0; for (let y = y0; y <= y1; y++) if (m[y * W + x]) { cnt++; s += y; } if (cnt) { const cy = s / cnt; n++; sx += x; sy += cy; sxx += x * x; sxy += x * cy; } }
    let a = n > 4 ? Math.atan((n * sxy - sx * sy) / (n * sxx - sx * sx || 1)) : 0; if (Math.abs(a) > 0.4) a = 0;
    const cx = (bx0 + bx1) / 2 / k, cy = (y0 + y1) / 2 / k, bw = (bx1 - bx0 + h * 1.2) / k, bh = (h * 2 + (bx1 - bx0) * Math.abs(Math.sin(a)) * 0.15) / k, s = Math.min(8 * k, 1400 / bw);
    out.push((f, turn) => { const o = document.createElement('canvas'); o.width = Math.round(bw * s); o.height = Math.round(bh * s); const og = o.getContext('2d');
      og.fillStyle = '#000'; og.fillRect(0, 0, o.width, o.height); og.imageSmoothingQuality = 'high';
      og.translate(o.width / 2, o.height / 2); og.scale(s, s); if (turn !== false) og.rotate(-a); og.translate(-cx, -cy);
      og.drawImage(img, 0, 0); const r = document.createElement('canvas'); r.width = o.width; r.height = o.height; const rg = r.getContext('2d'); rg.filter = f; rg.drawImage(o, 0, 0); return r; });
  }
  return out;
}
function cleanLine(c) {                 // pure black on white (glare and smudges gone), only the numbers line, with white space round it
  const W = c.width, H = c.height, g = c.getContext('2d', { willReadFrequently: true }), im = g.getImageData(0, 0, W, H), d = im.data, hist = new Array(256).fill(0);
  for (let i = 0; i < d.length; i += 4) hist[d[i]]++;
  const ink = new Uint8Array(W * H), rows = new Array(H).fill(0);
  // ink = clearly darker than its own neighbourhood, so a wide soft glare patch drops out and only sharp strokes stay
  const r = Math.max(6, Math.round(H * 0.18)), I = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += d[4 * (y * W + x)]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const xa = Math.max(0, x - r), xb = Math.min(W, x + r + 1), ya = Math.max(0, y - r), yb = Math.min(H, y + r + 1);
    const mean = (I[yb * (W + 1) + xb] - I[ya * (W + 1) + xb] - I[yb * (W + 1) + xa] + I[ya * (W + 1) + xa]) / ((xb - xa) * (yb - ya)), v = d[4 * (y * W + x)];
    if (v < mean - 30 && v < 170) { ink[y * W + x] = 1; rows[y]++; }
  }
  // the numbers line: the tallest band of rows with ink across a good part of the width
  let y0 = -1, y1 = -1, s = -1, bestH = 0;
  for (let y = 0; y <= H; y++) { const on = y < H && rows[y] > W * 0.03; if (on && s < 0) s = y; if (!on && s >= 0) { if (y - s > bestH) { bestH = y - s; y0 = s; y1 = y; } s = -1; } }
  if (y0 < 0) return c;
  const pad = Math.round(bestH * 0.5), o = document.createElement('canvas'); o.width = W + pad * 2; o.height = bestH + pad * 2;
  const og = o.getContext('2d'), oi = og.createImageData(o.width, o.height), od = oi.data; od.fill(255);
  for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) if (ink[y * W + x]) { const j = 4 * ((y - y0 + pad) * o.width + x + pad); od[j] = od[j + 1] = od[j + 2] = 0; }
  og.putImageData(oi, 0, 0); return o;
}
// hint: the seconds of the day the timecode is expected near (the Rode runs on time of day), or null
const tcNear = (d, hint) => hint == null || Math.abs(((Math.floor(tcSecs(d)) - hint + 129600) % 86400) - 43200) <= 150;
async function readTc(src, hint) {       // a photo (data URL) in; out: { d: 8 digits or '', sure: false when the readings disagreed or it is far from the clock }
  try {
    const img = new Image(); img.src = src; await img.decode();
    const w = await ocrStart(), votes = {}, done = new Set();
    const vote = (text, weight) => [...new Set(tcFromText(text))].forEach(d => { votes[d] = (votes[d] || 0) + weight; });
    const agreed = () => { const ks = Object.keys(votes); return ks.length === 1 && votes[ks[0]] >= 3 && tcNear(ks[0], hint); };
    // first, the glowing display on its own: a few looks at each likely strip, and if two agree (and fit the clock) that is the answer
    const strips = glowCrops(img);
    for (const strip of strips) {
      for (const [f, turn, psm] of [['grayscale(1) invert(1)', true, '7'], ['grayscale(1) invert(1)', true, '6'], ['grayscale(1) invert(1) contrast(2)', true, '7'], ['grayscale(1) invert(1)', false, '7']]) {
        await w.setParameters({ tessedit_char_whitelist: '0123456789:', tessedit_pageseg_mode: psm });
        const text = (await w.recognize(cleanLine(strip(f, turn)))).data.text; vote(text, 1.5);
        if (agreed()) return { d: Object.keys(votes)[0], sure: true };
        if ((text.match(/\d/g) || []).length < 4) break;      // nothing like a timecode in this strip
      }
    }
    // look at the whole photo, then read its number line again on its own, digits only (that counts double).
    // Stop as soon as two different looks agree on one answer; only hard photos get all the looks.
    for (const c of ocrVariants(img)) {
      for (const psm of ['11', '6']) {
        await w.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: psm });
        const r = await w.recognize(c, {}, { text: true, blocks: true }); vote(r.data.text, 1);
        const crops = lineCrops(r, c).filter(o => !done.has(o.key)).slice(0, 1);
        if (crops.length) {
          await w.setParameters({ tessedit_char_whitelist: '0123456789:', tessedit_pageseg_mode: '7' });
          for (const o of crops) { done.add(o.key); vote((await w.recognize(o.c)).data.text, 2); }
        }
        if (agreed()) return { d: Object.keys(votes)[0], sure: true };
      }
    }
    let ks = Object.keys(votes).sort((a, b) => votes[b] - votes[a]);
    const near = ks.filter(d => tcNear(d, hint));           // readings that fit the clock win over ones that do not
    if (near.length) ks = near.concat(ks.filter(d => !near.includes(d)));
    return { d: ks[0] || '', sure: Object.keys(votes).length === 1 && tcNear(ks[0], hint) };
  } catch (e) { return { d: '', sure: false }; }
}
