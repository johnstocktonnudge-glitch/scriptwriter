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
function glowCrop(img) {                // a timecode display glows white on black: find that strip of light and cut it out, big and dark-on-white
  const k = Math.min(1, 600 / Math.max(img.naturalWidth, img.naturalHeight)), W = Math.round(img.naturalWidth * k), H = Math.round(img.naturalHeight * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data, m = new Uint8Array(W * H), rows = new Array(H).fill(0);
  for (let i = 0; i < W * H; i++) { const r = px[4 * i], gg = px[4 * i + 1], b = px[4 * i + 2], mn = Math.min(r, gg, b), mx = Math.max(r, gg, b); if (mn > 150 && mx - mn < 80) { m[i] = 1; rows[(i / W) | 0]++; } }
  let best = 0; for (let y = 1; y < H; y++) if (rows[y] > rows[best]) best = y;
  if (rows[best] < 3) return null;
  // the strip: rows either side of the brightest row that still have some light in them (small gaps allowed)
  const lit = y => rows[y] >= Math.max(2, rows[best] * 0.08); let y0 = best, y1 = best, gap = 0;
  for (let y = best - 1; y >= 0; y--) { if (lit(y)) { y0 = y; gap = 0; } else if (++gap > 3) break; }
  gap = 0; for (let y = best + 1; y < H; y++) { if (lit(y)) { y1 = y; gap = 0; } else if (++gap > 3) break; }
  let x0 = W, x1 = 0; for (let y = y0; y <= y1; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
  const h = y1 - y0 + 1; if (x1 - x0 < h * 2 || x1 - x0 > W * 0.9 || h > H * 0.4) return null;      // not a line of numbers
  // how much the line slopes: the middle of the light in each column, fitted with a straight line
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let x = x0; x <= x1; x++) { let c = 0, s = 0; for (let y = y0; y <= y1; y++) if (m[y * W + x]) { c++; s += y; } if (c) { const cy = s / c; n++; sx += x; sy += cy; sxx += x * x; sxy += x * cy; } }
  let a = n > 4 ? Math.atan((n * sxy - sx * sy) / (n * sxx - sx * sx || 1)) : 0; if (Math.abs(a) > 0.4) a = 0;
  const cx = (x0 + x1) / 2 / k, cy = (y0 + y1) / 2 / k, bw = (x1 - x0 + h * 1.2) / k, bh = (h * Math.cos(a) + (x1 - x0) * Math.abs(Math.sin(a)) * 0.15 + h * 1.0) / k, s = Math.min(6 * k, 1400 / bw);
  return (f, turn) => { const o = document.createElement('canvas'); o.width = Math.round(bw * s); o.height = Math.round(bh * s); const og = o.getContext('2d');
    og.fillStyle = '#000'; og.fillRect(0, 0, o.width, o.height); og.imageSmoothingQuality = 'high';
    og.translate(o.width / 2, o.height / 2); og.scale(s, s); if (turn !== false) og.rotate(-a); og.translate(-cx, -cy);
    og.drawImage(img, 0, 0); const r = document.createElement('canvas'); r.width = o.width; r.height = o.height; const rg = r.getContext('2d'); rg.filter = f; rg.drawImage(o, 0, 0); return r; };
}
async function readTc(src) {             // a photo (data URL) in; out: { d: 8 digits or '', sure: false when the readings disagreed }
  try {
    const img = new Image(); img.src = src; await img.decode();
    const w = await ocrStart(), votes = {}, done = new Set();
    const vote = (text, weight) => [...new Set(tcFromText(text))].forEach(d => { votes[d] = (votes[d] || 0) + weight; });
    const agreed = () => { const ks = Object.keys(votes); return ks.length === 1 && votes[ks[0]] >= 3; };
    // first, the glowing display on its own: two looks, and if they agree that is the answer
    const glow = glowCrop(img);
    if (glow) {
      await w.setParameters({ tessedit_char_whitelist: '0123456789:', tessedit_pageseg_mode: '6' });
      for (const [f, turn] of [['grayscale(1) invert(1) contrast(2)', true], ['grayscale(1) invert(1) contrast(3) blur(1px)', true], ['grayscale(1) invert(1) contrast(2)', false]]) {
        vote((await w.recognize(glow(f, turn))).data.text, 1.5);
        if (agreed()) return { d: Object.keys(votes)[0], sure: true };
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
    const ks = Object.keys(votes).sort((a, b) => votes[b] - votes[a]);
    return { d: ks[0] || '', sure: ks.length === 1 };
  } catch (e) { return { d: '', sure: false }; }
}
