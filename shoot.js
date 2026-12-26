/* ScriptWriter - SHOOT mode.
   The right half of the script is for drawing, the left half is for scrolling.
   Pull a finger down the right side through the words just said. The line keeps the time and the script lines it covers.
   A long one can be drawn in bits: lift, scroll on the left, carry on drawing. It is one line until GOOD or NO GOOD is tapped.
   Drawn too far? Drag the yellow handle at either end of the line back to the right word.
   Press and hold any line to edit it: its ends and its take number. The script itself cannot be changed in here.

   What is saved, inside the script (P.shoot):
   takes: [{ n, t, t2, ids, f1, f2, x, r, note, said, again, moved }]
     n     take number, 1, 2, 3 ... through the whole shoot
     no    the number shown, if it was changed or follows on from one that was (n itself never changes)
     t,t2  time the finger went down and came up (this device's clock)
     ids   the script lines covered, by their own hidden id, so the line stays with the right words if the script changes
     f1,f2 how far into the first and last of those lines it was drawn
     x     how far across the page it was drawn (0 left, 1 right)
     r     'good', 'ng' (no good) or '' (not tapped)
     said  the words it covered at the time
     again made with SAME AGAIN (its time is when GOOD or NO GOOD was tapped)
     moved the time was typed in by hand
     who   who the take is on, e.g. ['DOREEN']: the line is solid through their speeches and dashed through everyone else's
   notes: [{ id, at, note, ed }]  Time Notes: the clock time TIME NOTE was tapped, and what to look for there (door slam, tap running ...)
   tc: [{ id, kind, at, tc, take }]  timecode readings: kind start / end, at = clock time, tc = 8 digits.
         Up to Ver38 there were also break / back / line (tagged to a take): those are still read, so older shoots keep their timecode
   fps:  frame rate the timecode runs at (24 unless you change it; fpsSet: you changed it) */
'use strict';
// the quick buttons a script starts with, after its character names. Each script keeps its own list: + Add a button, or hold one to remove it
const NOTE_CHIPS = ['CU', 'MID', 'WIDE', '2-SHOT', 'BAG', 'DRONE', 'POCKET-4', 'ESTABLISHING', 'Wild track', 'ADR',
  'Boom in shot', 'Sound problem', 'Focus soft', 'Camera problem', 'Line changed', 'Stopped early'];
const SHOTS = ['CU', 'MID', 'WIDE', '2-SHOT', 'BAG', 'DRONE', 'POCKET-4', 'ESTABLISHING'];   // kept by SAME AGAIN, as the camera has not moved
const hasChip = (t, c) => (t.note || '').split('; ').includes(c);
const TC_DAY = ['start', 'end'];                            // the two photos of the day; the other names are for shoots logged before Ver39
const TC_KINDS = { start: 'Start of day', break: 'Dinner / break', back: 'Back from break', end: 'End of day' };
const FPS = ['23.976', '24', '25', '29.97', '30', '50'];
const FPS_DEFAULT = '24';
const JOIN_SECS = 120;                                                                    // how long after one stroke the next can still carry the line on
const HINT_SECS = 10;                                                                     // the how-to message: once only, the first time SHOOT is opened
let shooting = false, stroke = null, openTake = null;       // openTake: the line waiting for GOOD or NO GOOD
let fixing = null;                                          // an answered line whose ends are being changed (Fix the line)
let bits = [], hintOn = false;                              // bits: the open line as it was before each extra stroke, for Rub out

const SH = () => {
  const o = P.shoot = P.shoot || { takes: [], tc: [], fps: FPS_DEFAULT };
  if (!o.fpsSet) o.fps = FPS_DEFAULT;
  o.notes = o.notes || [];
  o.takes.forEach(t => { if (!t.id) t.id = uid(); });     // every take has its own id, so LINK can tell them apart
  return o;
};
const touch = t => { t.ed = Date.now(); };                 // when a take was last changed: LINK keeps the newest copy
const clock = (ms, secs) => new Date(ms).toLocaleTimeString('en-GB', secs ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
const dayOf = ms => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const pad = n => String(n).padStart(2, '0');
const RES = { good: 'GOOD', ng: 'NO GOOD', '': '?' };

/* ---------- in and out ---------- */
function enterShoot() {
  if (!P) return;
  if (!P.blocks.some(b => b.x.trim())) { toast('Write or open a script first.', 2500); return; }
  closeSheets(); showTools(false);
  if (document.body.classList.contains('fs')) setFS(false);
  commit(); SH(); P.shooting = true; saveNow();
  applyShoot(true);
}
function leaveShoot() {
  ask('Go back to writing? The script can be changed there. Your lines are kept.', 'Back to writing', () => {
    P.shooting = false; saveNow(); applyShoot(false);
  });
}
function applyShoot(on) {                // also called when a script opens
  shooting = on; openTake = null; stroke = null; fixing = null; bits = [];
  const keep = blockAt($('scroller').scrollTop);
  document.body.classList.toggle('shoot', on);
  if (on && document.activeElement && document.activeElement.blur) document.activeElement.blur();
  // get the timecode reader started now, while nothing else is happening: a phone pauses the app while its camera is open
  if (on && typeof ocrStart === 'function') setTimeout(() => { if (shooting) ocrStart(); }, 2500);
  page.querySelectorAll('textarea').forEach(t => { t.readOnly = on; t.tabIndex = on ? -1 : 0; });
  charW = 0; sizeAll(); updatePages(); queueHL();
  if (!on) { page.querySelectorAll('.got,.cov').forEach(e => e.classList.remove('got', 'cov')); ['shlines', 'drawzone'].forEach(id => { if ($(id)) $(id).remove(); }); }
  else { openTake = SH().takes.find(t => !t.r && t === lastTake()) || null; firstHint(); paintBar(); }
  if (els[keep]) showBlock(keep);
}
function showBlock(i) {                  // put a script line just under the top bar
  const sc = $('scroller'), bar = $(shooting ? 'shoottop' : 'top').getBoundingClientRect().bottom;
  sc.scrollTop += els[i].getBoundingClientRect().top - bar - 14;
}

/* ---------- which script lines does a line cover ---------- */
function coveredBy(y1, y2) {             // y1, y2 relative to #page
  const lh = colBox().em * 1.25;
  let got = [];
  P.blocks.forEach((b, i) => {
    if (!b.x.trim()) return;
    const top = els[i].offsetTop, h = els[i].offsetHeight;
    if (Math.min(y2, top + h) - Math.max(y1, top) >= Math.min(lh, h) * 0.5) got.push(i);
  });
  // running just past the end onto the next name or scene heading does not count as covering it
  while (got.length > 1 && /^(char|scene|paren|trans)$/.test(P.blocks[got[got.length - 1]].t)) got.pop();
  if (!got.length) {                     // drawn in a gap: take the nearest line
    let best = -1, d = Infinity; const mid = (y1 + y2) / 2;
    P.blocks.forEach((b, i) => { if (!b.x.trim()) return; const m = els[i].offsetTop + els[i].offsetHeight / 2; if (Math.abs(m - mid) < d) { d = Math.abs(m - mid); best = i; } });
    if (best >= 0) got = [best];
  }
  if (got.length === 1 && P.blocks[got[0]].t === 'char')      // only the name touched: the whole speech was meant
    for (let k = got[0] + 1; k < P.blocks.length && /^(dial|paren)$/.test(P.blocks[k].t); k++) if (P.blocks[k].x.trim()) got.push(k);
  return got;
}
function speechList(idx) {               // speech numbers covered, e.g. "3-7"
  const n = numbers(), out = [];
  idx.forEach(i => {
    const t = P.blocks[i].t; if (!/^(char|dial|paren)$/.test(t)) return;
    let k = i; while (k >= 0 && P.blocks[k].t !== 'char') k--;
    if (k >= 0 && n[k] && !out.includes(+n[k])) out.push(+n[k]);
  });
  const runs = [];
  out.sort((a, b) => a - b).forEach(x => { const l = runs[runs.length - 1]; if (l && x === l[1] + 1) l[1] = x; else runs.push([x, x]); });
  return runs.map(r => r[0] === r[1] ? r[0] : r[0] + '-' + r[1]).join(', ');
}
function sceneOf(i) { for (let k = i; k >= 0; k--) if (P.blocks[k].t === 'scene' && P.blocks[k].x.trim()) return k; return -1; }
function wordsOf(idx) {
  const d = idx.filter(i => P.blocks[i].t === 'dial');
  return (d.length ? d : idx).map(i => P.blocks[i].x.replace(/\s+/g, ' ').trim()).join(' / ');
}
const indexMap = () => { const m = {}; P.blocks.forEach((b, i) => { m[b.id] = i; }); return m; };
const idxOfTake = (t, m) => t.ids.map(id => m[id]).filter(i => i !== undefined && P.blocks[i].x.trim()).sort((a, b) => a - b);
const num = t => +(t.no || t.n);         // the take number people see
const takeNo = n => { const t = SH().takes.find(q => q.n === n); return t ? num(t) : n; };
const lastTake = () => SH().takes.reduce((a, t) => !a || t.n > a.n ? t : a, null);
function describe(t) {
  const idx = idxOfTake(t, indexMap()), sp = speechList(idx);
  if (!idx.length) return 'Those lines are no longer in the script';
  if (sp) return (/[-,]/.test(sp) ? 'Speeches ' : 'Speech ') + sp.replace(/-/g, ' to ');
  return 'Action: ' + P.blocks[idx[0]].x.slice(0, 40);
}

/* ---------- drawing the lines ---------- */
function speakerOf(i) {                  // whose speech a script line is part of ('' for action, scene headings ...)
  if (!/^(char|dial|paren)$/.test(P.blocks[i].t)) return '';
  for (let k = i; k >= 0; k--) if (P.blocks[k].t === 'char' && P.blocks[k].x.trim()) return baseName(P.blocks[k].x);
  return '';
}
const offCam = (t, i) => { if (!t.who || !t.who.length) return false; const s = speakerOf(i); return !!s && !t.who.includes(s); };
function segments(t, m) {                // the line, split where new words have been written in since, and where it goes off camera
  const idx = idxOfTake(t, m), out = [];
  if (!idx.length) return out;
  idx.forEach(i => {
    const top = els[i].offsetTop, h = els[i].offsetHeight, id = P.blocks[i].id, off = offCam(t, i);
    const a = top + (id === t.ids[0] ? t.f1 * h : 0), z = top + (id === t.ids[t.ids.length - 1] ? t.f2 * h : h);
    const l = out[out.length - 1], touching = l && !P.blocks.slice(l.i + 1, i).some(b => b.x.trim());
    if (touching && l.off === off) { l.z = z; l.i = i; }
    else if (touching) out.push({ a: l.z, z, i, off, join: true });     // carries straight on, solid to dashed or back
    else out.push({ a, z, i, off });
  });
  return out;
}
let drawn = [];                          // the lines on the page, for finding the one you tapped
const LANE = 24;                         // px between lines drawn over the same words
function placeX(want, near, lo, hi) {    // the wanted place, or the nearest free one: first to the right, then to the left
  const free = (x, gap) => near.every(o => Math.abs(o - x) >= gap);
  want = Math.max(lo, Math.min(hi, want));
  for (const step of [LANE, LANE / 2, LANE / 4]) {
    if (free(want, step * 0.8)) return want;
    for (let x = want + step; x <= hi; x += step) if (free(x, step * 0.8)) return x;
    for (let x = want - step; x >= lo; x -= step) if (free(x, step * 0.8)) return x;
  }
  return want;
}
function drawShoot() {
  if (!shooting || !P) return;
  let sv = $('shlines');
  if (!sv) { sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); sv.id = 'shlines'; }
  if (sv.parentNode !== page) page.appendChild(sv);
  let dz = $('drawzone');
  if (!dz) { dz = document.createElement('div'); dz.id = 'drawzone'; bindDraw(dz); }
  if (dz.parentNode !== page) page.appendChild(dz);
  const knob = k => {                    // the handles at the top and end of the line that is still open
    let b = $('knob-' + k);
    if (!b) { b = document.createElement('div'); b.id = 'knob-' + k; b.className = 'knob'; b.innerHTML = '<i></i>'; bindDraw(b, k); }
    if (b.parentNode !== page) page.appendChild(b);
    return b;
  };
  const kTop = knob('top'), kEnd = knob('end'), pull = stroke && stroke.moved && stroke.grab ? pulled() : null;
  const takes = SH().takes.slice().sort((a, b) => a.n - b.n), m = indexMap(), c = colBox();
  const lo = c.left + 6, hi = c.left + c.width - 6;
  const list = takes.map(t => ({ t, s: segments(t, m) })).filter(x => x.s.length);
  drawn = [];
  list.forEach(o => {
    o.a = o.s[0].a; o.z = o.s[o.s.length - 1].z;
    const near = drawn.filter(q => o.a < q.z + 24 && o.z > q.a - 24).map(q => q.x);
    o.x = placeX(c.left + (o.t.x === undefined ? 0.8 : o.t.x) * c.width, near, lo, hi);
    drawn.push(o);
  });
  let h = '';
  const rail = (x, q, two) => (two ? [x - 3, x + 3] : [x]).map(v => '<line class="' + (q.off ? 'off' : '') + (two ? ' two' : '') + '" x1="' + v + '" x2="' + v + '" y1="' + q.a + '" y2="' + Math.max(q.z, q.a + 4) + '"/>').join('');
  const bar = (cls, x, s, two) => '<g class="tk ' + cls + '">' + s.map((q, k) => rail(x, q, two) +
    (k === s.length - 1 ? '<line class="cap" x1="' + (x - 7) + '" x2="' + (x + 7) + '" y1="' + q.z + '" y2="' + q.z + '"/>' : '')).join('');
  const mine = openTake && drawn.find(o => o.t === openTake);
  drawn.forEach(o => {
    if (pull && o === mine) { h += bar('pre', o.x, [{ a: pull[0], z: pull[1] }]) + '</g>'; return; }
    const tag = hasChip(o.t, 'Wild track') ? ' wt' : hasChip(o.t, 'ADR') ? ' adr' : '';
    h += bar((o.t.r || 'open') + tag, o.x, o.s, hasChip(o.t, '2-SHOT')) + '<circle cx="' + o.x + '" cy="' + (o.a - 6) + '" r="10.5"/><text x="' + o.x + '" y="' + (o.a - 1.5) + '">' + num(o.t) + '</text></g>';
  });
  if (stroke && stroke.moved && !stroke.grab) h += bar('pre', stroke.x, [{ a: Math.min(stroke.y1, stroke.y2), z: Math.max(stroke.y1, stroke.y2) }]) + '</g>';
  sv.setAttribute('width', page.clientWidth); sv.setAttribute('height', page.scrollHeight);
  sv.innerHTML = h;
  kTop.hidden = kEnd.hidden = !mine;
  if (mine) {
    kTop.style.left = kEnd.style.left = mine.x + 'px';
    kTop.style.top = (pull ? pull[0] : mine.a) - 6 + 'px'; kEnd.style.top = (pull ? pull[1] : mine.z) + 14 + 'px';
  }
  // speeches with a good take
  const good = new Set(); takes.forEach(t => { if (t.r === 'good') idxOfTake(t, m).forEach(i => { if (!offCam(t, i)) good.add(P.blocks[i].id); }); });
  let cue = -1, n = 0, got = 0;
  const ok = {};
  P.blocks.forEach((b, i) => {
    if (b.t === 'char' && b.x.trim()) { cue = i; n++; ok[i] = null; }
    // the words of a speech: its dialogue, or words written straight after a direction, e.g. "(instantly) God no."
    else if ((b.t === 'dial' || (b.t === 'paren' && /\)\s*\S/.test(b.x))) && b.x.trim() && cue >= 0) ok[cue] = ok[cue] !== false && good.has(b.id);
    else if (b.t === 'scene' || b.t === 'action' || b.t === 'trans') cue = -1;
  });
  els.forEach((e, i) => { const y = ok[i] === true; if (y) got++; e.classList.toggle('got', y); });
  $('sh-count').textContent = n ? got + ' of ' + n + ' speeches good' : '';
  // the words being covered light up
  let lit = openTake ? idxOfTake(openTake, m) : [];
  if (pull) lit = keptBy(pull, lit);
  else if (stroke && stroke.moved) { const now = coveredBy(Math.min(stroke.y1, stroke.y2), Math.max(stroke.y1, stroke.y2)); lit = carriesOn(now) ? joined(lit, now) : now; }
  const cov = new Set(lit);
  els.forEach((e, i) => e.classList.toggle('cov', cov.has(i)));
}

/* ---------- the finger ---------- */
const HOLD_MS = 500;
let holdTimer = null, held = false;
const yOf = cy => cy - page.getBoundingClientRect().top;
let strokeTimer = null;
function strokeTick() {                  // near the top or bottom, the script moves by itself
  if (!stroke) return;
  const top = $('shoottop').getBoundingClientRect().bottom + 40, bot = ($('shootbar').offsetHeight ? $('shootbar').getBoundingClientRect().top : innerHeight) - 50;
  const down = stroke.y2 > stroke.y1;
  const d = stroke.cy > bot && down ? Math.min(14, (stroke.cy - bot) / 5 + 2) : stroke.cy < top && !down ? -Math.min(14, (top - stroke.cy) / 5 + 2) : 0;
  if (d && stroke.moved) { $('scroller').scrollTop += d; stroke.y2 = yOf(stroke.cy); drawShoot(); }
  strokeTimer = requestAnimationFrame(strokeTick);
}
function pulled() {                      // where the line runs while a handle is being dragged
  const s = stroke, y = s.y2 - s.off;
  return s.grab === 'end' ? [s.a, Math.max(s.a + 6, y)] : [Math.min(s.z - 6, y), s.z];
}
function keptBy(r, had) {                // the script lines that run covers; words written in since the take stay out
  const a = had[0], z = had[had.length - 1];
  return coveredBy(r[0], r[1]).filter(i => had.includes(i) || i < a || i > z);
}
function lineAt(cx, cy) {                // the line under a finger, if there is one
  const r = page.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
  let best = null, d = 22;
  drawn.forEach(o => { if (y < o.a - 22 || y > o.z + 12) return; const k = Math.abs(o.x - x); if (k < d) { d = k; best = o.t; } });
  return best;
}
function holdStart(e, keepStroke) {      // press and hold on a line: edit it
  clearTimeout(holdTimer); held = false;
  const t = lineAt(e.clientX, e.clientY); if (!t || t === fixing) return;
  holdTimer = setTimeout(() => {
    if (stroke && stroke.moved) return;
    held = true;                         // so letting go does not also open the take
    if (stroke && !keepStroke) { cancelAnimationFrame(strokeTimer); stroke = null; }
    try { navigator.vibrate && navigator.vibrate(25); } catch (x) {}
    fixLine(t);
  }, HOLD_MS);
}
const holdStop = () => clearTimeout(holdTimer);
let holdAt = null;                       // the left side: a hold there must not turn into a scroll or the other way round
page.addEventListener('pointerdown', e => { if (!shooting || e.button > 0 || e.target.closest('#drawzone,.knob')) return; holdAt = [e.clientX, e.clientY]; holdStart(e); });
page.addEventListener('pointermove', e => { if (holdAt && Math.hypot(e.clientX - holdAt[0], e.clientY - holdAt[1]) > 10) { holdAt = null; holdStop(); } });
['pointerup', 'pointercancel'].forEach(n => page.addEventListener(n, () => { holdAt = null; holdStop(); }));
function bindDraw(dz, grab) {            // the right half, and the two handles
  dz.addEventListener('pointerdown', e => {
    if (stroke || e.button > 0) return;
    e.preventDefault(); closeSheets();
    try { dz.setPointerCapture(e.pointerId); } catch (x) {}
    const y = yOf(e.clientY);
    stroke = { id: e.pointerId, t: Date.now(), y1: y, y2: y, cy: e.clientY, cx: e.clientX, x: e.clientX - page.getBoundingClientRect().left, moved: false };
    const o = grab && drawn.find(q => q.t === openTake);
    if (o) Object.assign(stroke, { grab, a: o.a, z: o.z, off: y - (grab === 'end' ? o.z : o.a) });
    strokeTimer = requestAnimationFrame(strokeTick);
    if (grab !== 'end') holdStart(e, !!stroke.grab); else held = false;
  });
  dz.addEventListener('pointermove', e => {
    if (!stroke || e.pointerId !== stroke.id) return;
    stroke.cy = e.clientY; stroke.y2 = yOf(e.clientY);
    const dy = Math.abs(stroke.y2 - stroke.y1);
    if (stroke.grab ? dy > 4 : dy > 14 && dy > Math.abs(e.clientX - stroke.cx)) stroke.moved = true;       // a sideways brush draws nothing
    // pulled from the top past the middle of a line not yet answered: that is the next take being drawn, not a correction
    if (stroke.grab === 'top' && !fixing && stroke.y2 > (stroke.a + stroke.z) / 2) stroke.grab = '';
    if (Math.hypot(e.clientX - stroke.cx, stroke.y2 - stroke.y1) > 10) holdStop();
    if (stroke.moved) { holdStop(); drawShoot(); }
  });
  const done = e => {                    // finger up - or cut short by a call or a palm: what was drawn is kept
    if (!stroke || e.pointerId !== stroke.id) return;
    cancelAnimationFrame(strokeTimer);
    const s = stroke; stroke = null;
    if (s.moved && s.grab) { stroke = s; const r = pulled(); stroke = null; reshape(r); return; }
    if (s.moved) { addStroke(Math.min(s.y1, s.y2), Math.max(s.y1, s.y2), s.t, s.x); return; }
    drawShoot();
    if (e.type === 'pointerup' && Math.abs(e.clientX - s.cx) < 14) tapLine(e.clientX, e.clientY);
  };
  dz.addEventListener('pointerup', done);
  dz.addEventListener('pointercancel', done);
}
function tapLine(cx, cy) {               // tap a line, on either side, to open it
  if (held) { held = false; return; }
  const best = lineAt(cx, cy);
  if (best) setTimeout(() => takeSheet(best), 0);
}
page.addEventListener('click', e => { if (shooting && !e.target.closest('#drawzone,.knob')) tapLine(e.clientX, e.clientY); });
page.addEventListener('contextmenu', e => { if (shooting) e.preventDefault(); });
/* A line longer than the screen is drawn in more than one stroke. Until GOOD or NO GOOD is tapped, a stroke that adds new words
   carries the line on. One that goes back over mostly the same words is the next take. */
function carriesOn(now) {
  const t = openTake; if (!t || fixing || t.again || Date.now() - t.t2 > JOIN_SECS * 1000) return false;
  const had = idxOfTake(t, indexMap()), again = now.filter(i => had.includes(i)).length;
  if (!had.length || again === now.length || again > Math.max(1, had.length / 2)) return false;
  const end = i => els[i].offsetTop + els[i].offsetHeight, h0 = had[0], h1 = had[had.length - 1], n0 = now[0], n1 = now[now.length - 1];
  const skipped = n0 > h1 ? els[n0].offsetTop - end(h1) : n1 < h0 ? els[h0].offsetTop - end(n1) : 0;
  return skipped <= $('scroller').clientHeight;                      // more than a screen away: something else was shot
}
function joined(a, b) {                  // both strokes together. A take is one unbroken run, so anything skipped between them is filled in
  const all = a.concat(b), out = [];
  for (let i = Math.min(...all); i <= Math.max(...all); i++) if (P.blocks[i].x.trim()) out.push(i);
  return out;
}
function carryOn(o, idx) {
  const t = openTake, had = idxOfTake(t, indexMap()), all = joined(had, idx);
  bits.push({ ids: t.ids, f1: t.f1, f2: t.f2, said: t.said, t2: t.t2 });
  const a0 = had[0], a1 = idx[0], z0 = had[had.length - 1], z1 = idx[idx.length - 1];
  t.f1 = a0 === a1 ? Math.min(t.f1, o.f1) : a0 < a1 ? t.f1 : o.f1;
  t.f2 = z0 === z1 ? Math.max(t.f2, o.f2) : z0 > z1 ? t.f2 : o.f2;
  t.ids = all.map(i => P.blocks[i].id); t.said = wordsOf(all); t.t2 = Date.now(); touch(t);       // the time stays as the first stroke, nearest the cut
  saveNow(); drawShoot(); paintBar();
}
function shapeOf(idx, y1, y2) {          // what a take keeps about the run from y1 to y2
  const a = idx[0], z = idx[idx.length - 1], one = idx.length === 1, fr = (i, y) => Math.max(0, Math.min(1, (y - els[i].offsetTop) / els[i].offsetHeight));
  return { ids: idx.map(i => P.blocks[i].id), f1: one ? Math.min(fr(a, y1), .5) : fr(a, y1), f2: one ? Math.max(fr(z, y2), .5) : fr(z, y2), said: wordsOf(idx) };
}
function reshape(r) {                    // a handle was let go: the line now runs r[0] to r[1]
  const t = openTake, idx = keptBy(r, idxOfTake(t, indexMap()));
  if (idx.length) {
    bits.push({ ids: t.ids, f1: t.f1, f2: t.f2, said: t.said, t2: t.t2 });
    Object.assign(t, shapeOf(idx, r[0], r[1])); if (!fixing) t.t2 = Date.now(); touch(t);
    bits = bits.filter(b => b.ids.length < t.ids.length && b.ids.every(id => t.ids.includes(id)));      // Rub out only ever makes a line shorter
  }
  saveNow(); drawShoot(); paintBar(); showEnd();
}
function showEnd() {                     // the handle at the end must not be left under the buttons
  const k = $('knob-end'); if (!k || k.hidden) return;
  const under = k.getBoundingClientRect().bottom - $('shootbar').getBoundingClientRect().top + 4;
  if (under > 0 && under < 140) $('scroller').scrollTop += under;
}
function fixLine(t) {                    // press and hold, or the take's panel: the handles come back, and the number can be changed
  openTake = fixing = t; bits = []; drawShoot(); paintBar();
  const o = drawn.find(q => q.t === t); if (!o) { fixDone(); return; }
  const sc = $('scroller'), y = o.z + page.getBoundingClientRect().top, y0 = o.a + page.getBoundingClientRect().top, bot = $('shootbar').getBoundingClientRect().top;
  if (y > bot - 60 && y < bot + 40) showEnd();
  else if ((y < 100 || y > bot - 60) && (y0 < 70 || y0 > bot - 20)) sc.scrollTop += y - (130 + bot) / 2;
}
function fixDone() { const l = lastTake(); fixing = null; bits = []; openTake = l && !l.r ? l : null; drawShoot(); paintBar(); }
function addStroke(y1, y2, at, x) {
  const idx = coveredBy(y1, y2); if (!idx.length) { drawShoot(); paintBar(); return; }
  const c = colBox(), o = Object.assign(shapeOf(idx, y1, y2), {
    x: Math.max(0, Math.min(1, ((x === undefined ? c.left + c.width * .7 : x) - c.left) / c.width)) });
  if (carriesOn(idx)) carryOn(o, idx); else addTake(o, at);
  showEnd();
}
function addTake(o, at) {
  const l = lastTake(); bits = []; fixing = null;
  openTake = Object.assign({ id: uid(), n: l ? l.n + 1 : 1, no: l ? num(l) + 1 : 1, t: at, t2: Date.now(), ed: Date.now(), r: '', note: '' }, o);
  SH().takes.push(openTake); saveNow(); drawShoot(); paintBar();
}

/* ---------- bottom bar ---------- */
// Straight after drawing, some browsers drop the next click for about a second. So a finger counts as it lifts; a mouse or keyboard still clicks.
function press(b, fn) {
  b.onclick = fn;
  b.addEventListener('touchend', e => {
    const t = e.changedTouches[0], r = b.getBoundingClientRect();
    if (e.cancelable) e.preventDefault();                    // no second, late click
    if (t.clientX >= r.left && t.clientX <= r.right && t.clientY >= r.top && t.clientY <= r.bottom) fn();
  });
}
function paintBar() {
  const msg = $('sh-msg'), bt = $('sh-btns'), l = lastTake();
  msg.textContent = ''; bt.textContent = ''; msg.className = '';
  const say = t => { const s = document.createElement('span'); s.className = 'in'; s.textContent = t; msg.appendChild(s); };
  const small = (t, fn) => { const b = document.createElement('button'); b.textContent = t; press(b, fn); msg.appendChild(b); };
  const big = (t, c, fn) => { const b = document.createElement('button'); b.textContent = t; b.className = c; press(b, fn); bt.appendChild(b); };
  if (fixing) {
    const t = fixing, set = v => { t.no = Math.max(1, v); touch(t); saveNow(); drawShoot(); paintBar(); };
    say('Edit this take'); if (num(t) > 2) small('Make it 1', () => set(1));
    small('Rub out', () => ask('Rub out take ' + num(t) + '?', 'Rub out', () => { rubOut(t); fixDone(); }));
    big('\u2212', 'step', () => set(num(t) - 1));
    const n = document.createElement('div'); n.className = 'takeno'; n.innerHTML = '<small>TAKE</small>' + num(t); bt.appendChild(n);
    big('+', 'step', () => set(num(t) + 1));
    big('DONE', 'again', fixDone);
  } else if (openTake) {
    const t = openTake;
    say('Take ' + num(t) + ': ' + describe(t)); small('Rub out', () => {                                // the last stroke first, if it was drawn in bits
      if (!bits.length) { rubOut(t); return; }
      Object.assign(t, bits.pop()); saveNow(); drawShoot(); paintBar();
    });
    big('GOOD', 'good', () => rate(t, 'good')); big('NO GOOD', 'ng', () => rate(t, 'ng'));
  } else if (l) {
    say('Take ' + num(l) + ': ' + RES[l.r] + ', ' + clock(l.t, true)); small('Add a note', () => takeSheet(l));
    big('SAME AGAIN', 'again', () => sameAgain(l));
  } else { msg.className = 'big'; say('After each take, draw down the right side through the words just said.'); }
  document.body.classList.toggle('firstline', !l && hintOn);       // the SCROLL and DRAW labels
  document.body.classList.toggle('nobar', !l && !hintOn);          // nothing to say or tap yet: the script gets the whole screen
}
function firstHint() {
  if (ui.shootHint) return;
  ui.shootHint = true; saveUI();
  if (lastTake()) return;                // lines already drawn: no need to explain
  hintOn = true; setTimeout(() => { hintOn = false; if (shooting) paintBar(); }, HINT_SECS * 1000);
}
function rate(t, r) {
  // SAME AGAIN may be tapped before the camera rolls or after the cut; GOOD / NO GOOD always comes after the cut, so that is the time kept
  if (t.again && openTake === t && !t.r) t.t = t.t2 = Date.now();
  t.r = r; touch(t); if (openTake === t) { openTake = fixing = null; bits = []; }
  saveNow(); drawShoot(); paintBar();
}
function sameAgain(l) {
  const m = indexMap(), idx = idxOfTake(l, m);
  if (!idx.length) { toast('Those lines are no longer in the script. Draw a new line.', 3000); return; }
  addTake({ ids: l.ids.slice(), f1: l.f1, f2: l.f2, x: l.x, said: wordsOf(idx), again: true, who: (l.who || []).slice(), note: (l.note || '').split('; ').filter(c => SHOTS.includes(c)).join('; ') }, Date.now());
}
function rubOut(t) {
  SH().takes = SH().takes.filter(x => x !== t); bits = []; fixing = null;
  if (t.id) { const s = SH(); s.gone = (s.gone || []).concat([t.id]).slice(-1000); }   // so LINK removes it on the other phone too
  SH().tc.forEach(x => { if (x.take === t.n) delete x.take; });      // its timecode reading is still a good one, so it stays in the list
  const l = lastTake(); if (openTake === t) openTake = l && !l.r ? l : null;      // back to the one before, if that still needs an answer
  saveNow(); drawShoot(); paintBar(); toast('Take ' + num(t) + ' rubbed out');
}

/* ---------- one take: when it was logged, change it, add a note ---------- */
const oldChips = () => (Array.isArray(ui.quick) ? ui.quick : []).filter(x => x && !NOTE_CHIPS.includes(x));   // buttons made in Ver24-26, kept on the device
const myChips = () => Array.isArray(SH().quick) ? SH().quick : NOTE_CHIPS.concat(oldChips());                    // this script's buttons
function castList() {                    // every character in this script, in the order they first speak
  const out = []; P.blocks.forEach(b => { if (b.t === 'char' && b.x.trim()) { const n = baseName(b.x); if (n && !out.includes(n)) out.push(n); } });
  return out;
}
function takeSheet(t) {
  const notes = () => t.note ? t.note.split('; ') : [];
  const all = NOTE_CHIPS.concat(myChips());
  (t.who || []).forEach(w => { if (!castList().includes(w)) t.who = t.who.filter(x => x !== w); });     // a name no longer in the script
  const free = notes().filter(x => !all.includes(x)).join('; ');
  const cast = castList();
  const d = new Date(t.t), tc = tcFor(t.t);
  panel('<div class="tkhead"><h3>Take ' + num(t) + '</h3><div class="when"><b>' + esc(clock(t.t, true)) + '</b><small>' + esc(dayOf(t.t)) + '</small></div></div>' +
    '<div class="tkwhat"><span>' + esc(describe(t)) + '</span><button id="tk-fix">Edit the line</button></div><div>' + (tc ? '<div class="tctag">Timecode <b>' + esc(tc) + '</b></div>' : '') + '</div>' +
    '<div class="two"><button class="good" data-r="good">GOOD</button><button class="ng" data-r="ng">NO GOOD</button></div>' +
    '<div class="say"><button id="tk-mic" aria-label="Speak a note" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22M8.5 22h7"/></svg><span>SPEAK</span></button>' +
    '<button id="tk-tc"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8.5a2 2 0 0 1 2-2h2.5L9 4h6l1.5 2.5H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.8"/></svg><span></span></button></div>' +
    '<div id="tk-hint"></div><textarea id="tk-note" rows="2" aria-label="Anything else" placeholder="Anything else">' + esc(free) + '</textarea>' +
    (cast.length ? '<div class="chips who"><span>On</span>' + cast.map(w => '<button data-w="' + esc(w) + '">' + esc(w) + '</button>').join('') + '</div>' : '') +
    '<div class="chips notes">' + myChips().map(c => '<button class="mine" data-c="' + esc(c) + '">' + esc(c) + '</button>').join('') + '<button class="add" id="tk-add">+ Add a button</button></div>' +
    '<details><summary>Logged late? Change the time</summary><input id="tk-time" aria-label="Time it was shot" type="time" step="1" value="' + [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(':') + '"></details>',
    [{ label: 'Rub out', cls: 'danger', fn: () => { micOff(); ask('Rub out take ' + num(t) + '?', 'Rub out', () => rubOut(t)); return false; } },
     { label: 'Done', cls: 'light', fn: () => {
       keep(); micOff();
       const v = $('tk-time').value.split(':').map(Number);
       if (v.length >= 2 && v.every(x => !isNaN(x))) {
         const nd = new Date(t.t); nd.setHours(v[0], v[1], v[2] || 0, 0);
         if (Math.floor(nd / 1000) !== Math.floor(t.t / 1000)) { t.t = +nd; t.moved = true; touch(t); saveNow(); }
       }
       drawShoot(); paintBar();
     } }]);
  const rs = [...document.querySelectorAll('#panel-body .two button')], chips = [...document.querySelectorAll('#panel-body .chips button[data-c]')], box = $('tk-note');
  const keep = () => {                   // the note saves as it changes, so nothing is lost if the panel goes away
    const other = box.value.replace(/\s+/g, ' ').trim();
    const was = t.note; t.note = chips.filter(b => b.classList.contains('on')).map(b => b.dataset.c).concat(other ? [other] : []).join('; '); if (t.note !== was) touch(t); saveNow();
  };
  const pr = () => rs.forEach(b => b.classList.toggle('on', b.dataset.r === t.r));
  rs.forEach(b => b.onclick = () => { rate(t, b.dataset.r); pr(); }); pr();
  chips.forEach(b => { b.classList.toggle('on', notes().includes(b.dataset.c)); b.onclick = () => { b.classList.toggle('on'); keep(); drawShoot(); }; });
  box.oninput = keep;
  // who the take is on: tap each name that is in shot (as many as you like); tap again to take one off
  const ws = [...document.querySelectorAll('#panel-body .who button')];
  const pw = () => ws.forEach(b => b.classList.toggle('on', (t.who || []).includes(b.dataset.w)));
  ws.forEach(b => b.onclick = () => { const w = b.dataset.w, o = t.who || []; t.who = o.includes(w) ? o.filter(x => x !== w) : o.concat([w]); touch(t); saveNow(); pw(); drawShoot(); }); pw();
  // your own buttons: + Add a button makes one; press and hold one to remove it
  $('tk-add').onclick = () => { keep(); micOff(); addChip(t); };
  chips.filter(b => b.classList.contains('mine')).forEach(b => {
    let hold = null, held = false;
    b.addEventListener('pointerdown', () => { held = false; hold = setTimeout(() => { held = true; keep(); micOff();
      ask('Remove the "' + b.dataset.c + '" button? Takes already marked with it keep their note.', 'Remove', () => { SH().quick = myChips().filter(x => x !== b.dataset.c); saveNow(); setTimeout(() => takeSheet(t), 0); }); }, 600); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(n => b.addEventListener(n, () => clearTimeout(hold)));
    b.addEventListener('click', e => { if (held) { e.stopImmediatePropagation(); held = false; } }, true);
    b.addEventListener('contextmenu', e => e.preventDefault());
  });
  $('tk-fix').onclick = () => { keep(); micOff(); $('panel').hidden = true; fixLine(t); };
  // a take tagged with its own timecode before Ver39 still shows the red button, to check or correct it. New takes do not need one
  const tag = SH().tc.find(x => x.take === t.n), tb = $('tk-tc');
  tb.hidden = !tag; if (!tag) tb.style.display = 'none';
  tb.lastChild.textContent = !tag ? '' : tcOk(tag.tc) ? tcShow(tag.tc) : tag.guess ? 'CHECK ' + tcShow(tag.guess) : tag.reading ? 'READING...' : 'TYPE NUMBERS';
  tb.classList.toggle('busy', !!(tag && tag.reading && !tag.tc));
  tb.classList.toggle('on', !!tag);
  tb.onclick = () => {
    keep(); micOff();
    if (tag) tcEdit(tag, () => takeSheet(t));
  };
  micFor(box, $('tk-mic'), $('tk-hint'), keep);
}

function addChip(t) {                    // a new quick button, kept with this script
  panel('<h3>New quick button</h3><label for="qb-in">What should it say?</label><input id="qb-in" maxlength="30" autocomplete="off" placeholder="e.g. Plane overhead">',
    [{ label: 'Cancel', cls: '', fn: () => { setTimeout(() => takeSheet(t), 0); } },
     { label: 'Add', cls: 'accent', fn: () => {
       const v = $('qb-in').value.replace(/;/g, ',').replace(/\s+/g, ' ').trim();
       if (!v) { toast('Type the words for the button first.'); return false; }
       if (!myChips().some(x => x.toLowerCase() === v.toLowerCase())) { SH().quick = myChips().concat([v]); saveNow(); }
       setTimeout(() => takeSheet(t), 0);
     } }]);
  setTimeout(() => $('qb-in') && $('qb-in').focus(), 50);
}

/* ---------- the mic: speech goes into the note box as words ----------
   The installed app uses the browser's own speech recognition. The tryout page has to ask Claude for it instead. */
let micDict = null, micOff = () => {};
const micReady = TRYOUT && window.claude && window.claude.use ? window.claude.use('dictation').then(d => (micDict = d), () => null) : Promise.resolve(null);
function micFor(box, btn, hint, changed) {
  let base = '', done = '', on = false, off = [];
  const put = live => { box.value = (base + (base && (done || live) ? ' ' : '') + (done + live).trim()).trim(); box.scrollTop = box.scrollHeight; changed(); };
  const show = v => { on = v; btn.classList.toggle('on', v); btn.lastChild.textContent = v ? 'STOP' : 'SPEAK'; hint.textContent = v ? 'Listening...' : ''; };
  const begin = () => { base = box.value.trim(); done = ''; };
  const fail = why => { show(false); hint.textContent = why; };
  const NO = 'The microphone is blocked. Allow it for this page in the browser settings.', BAD = 'The mic could not hear or had no signal. Tap SPEAK to try again.';
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!TRYOUT && SR) {
    let rec = null; btn.hidden = false;
    btn.onclick = () => {
      if (on) { rec.stop(); return; }
      begin(); rec = new SR(); rec.lang = 'en-GB'; rec.interimResults = true; rec.continuous = !/Android/i.test(navigator.userAgent);   // Android repeats words in continuous mode, so there it stops at a pause
      rec.onresult = e => { let f = '', l = ''; for (const q of e.results) { if (q.isFinal) f += q[0].transcript; else l += q[0].transcript; } done = f; put(l); };
      rec.onerror = e => fail(e.error === 'not-allowed' ? NO : BAD); rec.onend = () => { if (on) show(false); };
      try { rec.start(); show(true); } catch (e) { fail(BAD); }
    };
    micOff = () => { if (rec) { rec.onresult = null; try { rec.stop(); } catch (e) {} } micOff = () => {}; };
    return;
  }
  const none = () => { hint.textContent = TRYOUT ? 'No SPEAK button here: this tryout only has it in Chrome or Edge. Use the mic on your keyboard for now.' : 'This browser cannot turn speech into words. Use the mic on your keyboard.'; };
  const ready = d => {
    if (!btn.isConnected) return;
    if (!d) { none(); return; }
    hint.textContent = ''; btn.hidden = false;
    off = [d.onPartial(e => { if (on) put(e.text); }), d.onFinal(e => { done += e.text; put(''); }),
      d.onState(e => { if (e.state === 'listening') show(true); else if (e.state === 'idle' && on) show(false); })];
    btn.onclick = () => {
      if (on) { d.stop().catch(() => {}); return; }
      begin(); hint.textContent = 'Starting...';
      d.start().catch(e => fail(e && e.code === 'not_granted' ? NO : e && (e.code === 'dismissed' || e.code === 'stopped') ? '' : BAD));
    };
    micOff = () => { off.forEach(f => f()); d.stop().catch(() => {}); micOff = () => {}; };
  };
  if (micDict) ready(micDict); else { const w = setTimeout(none, 4000); micReady.then(d => { clearTimeout(w); ready(d); }); }
}
function takesPanel() {
  closeSheets();
  const l = SH().takes.slice().sort((a, b) => b.n - a.n);
  panel('<h3>Takes</h3>' + (l.length ? l.map(t => '<button class="tkrow" data-n="' + (+t.n) + '"><b>' + num(t) + '</b><span>' + esc(describe(t)) +
    '<small>' + esc(dayOf(t.t) + ', ' + clock(t.t, true) + (t.note ? ' - ' + t.note : '')) + '</small></span><i class="' + (t.r === 'good' || t.r === 'ng' ? t.r : '') + '">' + RES[t.r || ''] + '</i></button>').join('') : '<p>No lines drawn yet.</p>'));
  document.querySelectorAll('.tkrow[data-n]').forEach(b => b.onclick = () => takeSheet(l.find(t => t.n === +b.dataset.n)));
}

/* ---------- TIME NOTE: something to find on the audio later (a wild track, a door slam, a tap running) ----------
   The time is the moment the button was tapped, and it is saved straight away, even if no words are added. */
function timeNote() {
  closeSheets(); micOff();
  const x = { id: uid(), at: Date.now(), note: '' }; touch(x);
  SH().notes.push(x); saveNow(); noteSheet(x);
}
function noteSheet(x, back) {            // back: where to go afterwards
  const tc = tcFor(x.at), done = () => { if (back) setTimeout(back, 0); };
  panel('<div class="tkhead"><h3>Time Note</h3><div class="when"><b>' + esc(clock(x.at, true)) + '</b><small>' + esc(dayOf(x.at)) + '</small></div></div>' +
    (tc ? '<div class="tctag">Timecode <b>' + esc(tc) + '</b></div>' : '') +
    '<div class="say"><button id="tk-mic" aria-label="Speak a note" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V22M8.5 22h7"/></svg><span>SPEAK</span></button></div>' +
    '<div id="tk-hint"></div><textarea id="tk-note" rows="3" aria-label="What to look for" placeholder="What is it? e.g. door slam, tap running, oven ping">' + esc(x.note) + '</textarea>',
    [{ label: 'Delete', cls: 'danger', fn: () => { micOff(); ask('Delete this Time Note?', 'Delete', () => { const s = SH(); s.gone = (s.gone || []).concat([x.id]).slice(-1000); s.notes = s.notes.filter(q => q !== x); saveNow(); done(); }); return false; } },
     { label: 'Done', cls: 'light', fn: () => { keep(); micOff(); if (!back) toast('Time Note saved, ' + clock(x.at, true)); done(); } }]);
  const box = $('tk-note'), keep = () => { const v = box.value.replace(/\s+/g, ' ').trim(); if (v !== x.note) { x.note = v; touch(x); saveNow(); } };
  box.oninput = keep; micFor(box, $('tk-mic'), $('tk-hint'), keep);
}

/* ---------- timecode: a photo at the start and end of the day lines the phone's clock up with the kit ---------- */
const tcDigits = s => String(s || '').replace(/\D/g, '').slice(0, 8);
const tcShow = s => tcDigits(s).replace(/(\d\d)(?=\d)/g, '$1:');
const nomFps = () => Math.round(+(P ? SH().fps : FPS_DEFAULT));
function tcOk(s) { const d = tcDigits(s); return d.length === 8 && +d.slice(0, 2) < 24 && +d.slice(2, 4) < 60 && +d.slice(4, 6) < 60 && +d.slice(6, 8) < nomFps(); }
const tcSecs = s => { const d = tcDigits(s); return +d.slice(0, 2) * 3600 + +d.slice(2, 4) * 60 + +d.slice(4, 6) + +d.slice(6, 8) / nomFps(); };
const tcRate = () => { const f = +SH().fps; return f === 23.976 || f === 29.97 ? 1000 / 1001 : 1; };   // these run slightly slow against a clock
function secsTc(s) {
  s = ((s % 86400) + 86400) % 86400; const n = nomFps(); let f = Math.floor(s * n + 1e-6);
  const p = [Math.floor(f / n / 3600) % 24, Math.floor(f / n / 60) % 60, Math.floor(f / n) % 60, f % n];
  return p.map(pad).join(':');
}
/* Readings are grouped into runs: a run begins at Start of day or Back from break and ends at a break or the end of the day.
   Nothing is carried across a break, in case the kit was switched off. */
function tcRuns() {
  const runs = [];
  SH().tc.slice().sort((a, b) => a.at - b.at).forEach(x => {
    const opens = x.kind === 'start' || x.kind === 'back', shuts = x.kind === 'break' || x.kind === 'end';
    let l = runs[runs.length - 1];
    if (opens || !l || l.shut) { l = { list: [], from: opens ? x.at : -Infinity, to: Infinity, shut: false }; runs.push(l); }
    l.list.push(x);
    if (shuts) { l.shut = true; l.to = x.at; }
  });
  runs.forEach((r, k) => { if (r.from === -Infinity && k) r.from = runs[k - 1].to; if (r.to === Infinity && runs[k + 1]) r.to = runs[k + 1].list[0].at; });
  return runs;
}
function tcFor(t) {
  const GRACE = 10 * 60000;              // a line drawn just after the break photo still belongs to the run before
  const rs = tcRuns();
  const r = rs.find(x => t >= x.from && t <= x.to) || rs.slice().reverse().find(x => t > x.to && t <= x.to + GRACE);
  if (!r) return '';
  // worked out from the nearest reading, so a line tagged with its own timecode uses that one
  const a = r.list.filter(x => tcOk(x.tc)).sort((x, y) => Math.abs(t - x.at) - Math.abs(t - y.at))[0];
  if (!a || Math.abs(t - a.at) > 20 * 3600000) return '';
  return secsTc(tcSecs(a.tc) + (t - a.at) / 1000 * tcRate());
}
function tcDrift(r, b) {                 // seconds this reading is away from where the one before it says it should be
  const g = r.list.filter(x => tcOk(x.tc)), a = g[g.indexOf(b) - 1]; if (!a) return 0;
  const d = tcSecs(b.tc) - tcSecs(a.tc) - (b.at - a.at) / 1000 * tcRate();
  return ((d + 43200) % 86400 + 86400) % 86400 - 43200;
}
const tcName = x => x.take ? 'Take ' + (+takeNo(x.take)) : TC_KINDS[x.kind] || 'Timecode';
/* the photos stay on this device, in their own store */
const PIX = {};
function pixDb(mode, fn) {
  return new Promise((res, rej) => {
    let o; try { o = indexedDB.open('scriptwriter-shoot', 1); } catch (e) { rej(e); return; }
    o.onupgradeneeded = () => o.result.createObjectStore('pix'); o.onerror = () => rej(o.error);
    o.onsuccess = () => { const q = fn(o.result.transaction('pix', mode).objectStore('pix')); q.onsuccess = () => { res(q.result); o.result.close(); }; q.onerror = () => rej(q.error); };
  });
}
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); await new Promise((r, j) => { im.onload = r; im.onerror = j; im.src = url; });
    const k = Math.min(1, 1200 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', .8);
  } finally { URL.revokeObjectURL(url); }
}
function tcPanel() {
  closeSheets();
  const s = SH(), l = s.tc.slice().sort((a, b) => a.at - b.at), runs = tcRuns();
  const all = l.map(x => ({ at: x.at, x })).concat(s.notes.map(q => ({ at: q.at, q }))).sort((a, b) => a.at - b.at);
  panel('<h3>Timecode</h3><p>Photograph the timecode at the start and end of the day. Tap Time Note for any sound you will need to find later.</p>' +
    '<div class="day"><button data-k="start">Start of day</button><button class="tnote" id="tc-note">TIME NOTE</button><button data-k="end">End of day</button></div>' +
    all.map(({ x, q }) => {
      if (q) return '<button class="tkrow note" data-note="' + esc(q.id) + '"><span>' + esc(q.note || 'No words yet') + '<small>' + esc(dayOf(q.at) + ', ' + clock(q.at, true)) + '</small></span><i>' + esc(tcFor(q.at) || 'Time Note') + '</i></button>';
      const r = runs.find(q => q.list.includes(x)), d = tcDrift(r, x);
      return '<button class="tkrow" data-id="' + esc(x.id) + '"><span>' + esc(tcName(x)) + '<small>' + esc(dayOf(x.at) + ', ' + clock(x.at, true)) + '</small>' +
        (Math.abs(d) > 2 ? '<small class="warn">' + Math.round(Math.abs(d)) + ' seconds out from the reading before it. Check both, or the kit may have been switched off.</small>' : '') +
        '</span><i>' + (tcOk(x.tc) ? esc(tcShow(x.tc)) : 'Type it in') + '</i></button>'; }).join('') +
    '<label for="tc-fps">Frame rate of the timecode</label><select id="tc-fps">' + FPS.map(f => '<option' + (f === String(s.fps) ? ' selected' : '') + '>' + f + '</option>').join('') + '</select>');
  $('tc-fps').onchange = e => { s.fps = e.target.value; s.fpsSet = true; saveNow(); tcPanel(); };
  $('tc-note').onclick = timeNote;
  document.querySelectorAll('#panel-body [data-note]').forEach(b => b.onclick = () => noteSheet(s.notes.find(q => q.id === b.dataset.note), tcPanel));
  document.querySelectorAll('#panel-body [data-k]').forEach(b => b.onclick = () => tcNew(b.dataset.k));
  document.querySelectorAll('#panel-body [data-id]').forEach(b => b.onclick = () => tcEdit(s.tc.find(x => x.id === b.dataset.id), tcPanel));
}
function tcNew(kind) {
  panel('<h3>' + TC_KINDS[kind] + '</h3><p>Photograph the timecode display. If you cannot, read the numbers out loud, tap <b>No photo</b> at that moment and type them.</p>',
    [{ label: 'Cancel', cls: '', fn: () => { tcPanel(); return false; } },
     { label: 'No photo', cls: '', fn: () => { tcAdd(kind, Date.now()); return false; } },
     { label: 'Take the photo', cls: 'accent', fn: () => { tcCamera(kind); return false; } }]);
}
function tcCamera(kind, take) { if (typeof ocrStart === 'function') ocrStart();   // the reader starts up while the camera is open
  const i = $('tcpic'); i.value = ''; i.dataset.k = kind; i.dataset.take = take || ''; i.click(); }
function tcAdd(kind, at, pic, take) {
  const x = { id: uid(), kind, at, tc: '' }, t = take && SH().takes.find(q => q.n === take);
  if (t) x.take = take;
  if (pic) { PIX[x.id] = pic; pixDb('readwrite', st => st.put(pic, x.id)).catch(() => {}); x.pic = true; }
  SH().tc.push(x); saveNow();
  if (pic) ocrFor(x);                    // read the numbers off the photo in the background
  if (t && pic) { takeSheet(t); $('tk-hint').textContent = 'Photo saved. Reading the numbers...'; $('tk-tc').lastChild.textContent = 'READING...'; $('tk-tc').classList.add('busy'); }   // no typing on set
  else tcEdit(x, t ? () => takeSheet(t) : tcPanel);
}
$('tcpic').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  // a photo carries the time it was taken; if it does not look like one just taken, use it but show the time to check
  const now = Date.now(), at = f.lastModified && f.lastModified <= now && now - f.lastModified < 7 * 86400000 ? f.lastModified : now;
  let pic = null; try { pic = await shrink(f); } catch (x) { toast('That photo could not be read. Type the numbers instead.', 3500); }
  tcAdd(e.target.dataset.k, at, pic, +e.target.dataset.take || 0);
};
function ocrFor(x) {                     // read a photo's numbers; they wait as a guess until someone checks them
  if (x.tc || x.reading || typeof readTc !== 'function') return Promise.resolve();
  x.reading = true;
  return (async () => {
    let p = PIX[x.id]; if (!p) { try { p = await pixDb('readonly', st => st.get(x.id)); } catch (e) {} }
    // where the timecode should be: the clock time of the photo, moved by how far typed readings sit from the clock (the Rode runs on time of day)
    const sod = ms => { const q = new Date(ms); return q.getHours() * 3600 + q.getMinutes() * 60 + q.getSeconds(); };
    const offs = SH().tc.filter(y => y.tc && y.at && y !== x).map(y => ((tcSecs(y.tc) - sod(y.at) + 129600) % 86400) - 43200).sort((a, b) => a - b);
    const hint = x.at ? (sod(x.at) + (offs.length ? offs[offs.length >> 1] : 0) + 86400) % 86400 : null;
    const got = p ? await readTc(p, hint) : { d: '' }, d = got.d;
    delete x.reading;
    if (d && !x.tc) { x.guess = d; x.unsure = !got.sure; saveNow(); }
    const i = $('tc-in');                // the panel for this photo is open: fill it in
    if (i && i.dataset.id === x.id && !i.value) { i.value = d ? tcShow(d) : ''; tcSay(d ? (x.unsure ? 'unsure' : 'read') : 'none'); }
    const h = $('tk-hint'), tb = $('tk-tc');   // the take panel is open
    if (h && tb && h.textContent.startsWith('Photo saved')) {
      h.textContent = d ? 'Read the photo as ' + tcShow(d) + (x.unsure ? ', but not sure' : '') + '. Tap the red button to check it.' : 'Could not read the photo. Tap the red button to type the numbers.';
      tb.lastChild.textContent = d ? 'CHECK ' + tcShow(d) : 'TYPE NUMBERS'; tb.classList.remove('busy');
    }
  })();
}
function tcSay(k) {
  const h = $('tc-read'); if (!h) return;
  h.textContent = { read: 'Read from the photo. Check it matches, then tap Save.', unsure: 'Not sure of this reading. Check every number against the photo.', none: 'Could not read the photo. Type the numbers.', busy: 'Reading the numbers from the photo...' }[k] || '';
  h.className = 'tc-read ' + k;
}
async function tcEdit(x, back) {           // back: where to go afterwards
  const d = new Date(x.at);
  const drop = () => { const s = SH(); s.gone = (s.gone || []).concat([x.id]).slice(-1000); s.tc = s.tc.filter(q => q !== x); pixDb('readwrite', st => st.delete(x.id)).catch(() => {}); saveNow(); };
  panel('<h3>' + esc(x.take ? tcName(x) + ': timecode' : tcName(x)) + '</h3><div id="tc-pic"></div><label for="tc-in">Timecode (8 numbers)</label><input id="tc-in" class="tcin" inputmode="numeric" autocomplete="off" placeholder="00:00:00:00" data-id="' + esc(x.id) + '" value="' + esc(tcShow(x.tc || x.guess || '')) + '"><div id="tc-read"></div>' +
    '<label for="tc-at">Time it was taken</label><input id="tc-at" type="time" step="1" value="' + [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(':') + '">',
    [{ label: 'Delete', cls: 'danger', fn: () => { ask('Delete this timecode reading?', 'Delete', () => { drop(); setTimeout(back, 0); }); return false; } },
     { label: x.pic || x.tc ? 'Later' : 'Cancel', cls: '', fn: () => { if (!x.pic && !x.tc) drop(); back(); return false; } },
     { label: 'Save', cls: 'accent', fn: () => {
       if (!tcOk($('tc-in').value)) { toast('That needs 8 numbers, like 14:32:10:05. The last two must be under ' + nomFps() + '.', 3500); return false; }
       x.tc = tcDigits($('tc-in').value); delete x.guess; delete x.unsure;
       const v = $('tc-at').value.split(':').map(Number);
       if (v.length >= 2 && v.every(q => !isNaN(q))) { const nd = new Date(x.at); nd.setHours(v[0], v[1], v[2] || 0, 0); if (Math.floor(nd / 1000) !== Math.floor(x.at / 1000)) x.at = +nd; }
       saveNow(); back(); return false;
     } }]);
  const i = $('tc-in'); i.oninput = () => { i.value = tcShow(i.value); tcSay(''); };
  if (!x.tc && x.guess) tcSay(x.unsure ? 'unsure' : 'read');
  else if (!x.tc && x.pic) { tcSay(x.reading || typeof readTc === 'function' ? 'busy' : ''); ocrFor(x); }
  if (x.pic) {
    let p = PIX[x.id]; if (!p) { try { p = await pixDb('readonly', st => st.get(x.id)); } catch (e) {} }
    if (p && $('tc-pic')) { const im = new Image(); im.className = 'tcpic'; im.alt = 'Timecode photo'; im.src = p; $('tc-pic').appendChild(im); }
  }
}

/* ---------- the shoot log: one file for finding the clips in Resolve ---------- */
function shootCsv() {
  const n = numbers(), m = indexMap(), l = SH().takes.slice().sort((a, b) => a.t - b.t);
  // a cell that starts with = + - @ could be run as a sum by a spreadsheet
  const cell = v => { v = String(v == null ? '' : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const rows = [['Take', 'Result', 'Date', 'Clock time', 'Timecode', 'Scene', 'Scene heading', 'Speeches', 'Characters', 'Words', 'Note', 'Check', 'On']];
  const out = [];
  l.forEach((t, k) => {
    const idx = idxOfTake(t, m), sc = idx.length ? sceneOf(idx[0]) : -1, who = [];
    idx.forEach(i => { let c = i; while (c >= 0 && P.blocks[c].t !== 'char') c--; if (/^(char|dial|paren)$/.test(P.blocks[i].t) && c >= 0) { const w = baseName(P.blocks[c].x); if (!who.includes(w)) who.push(w); } });
    const words = (t.said.match(/\S+/g) || []).length, prev = l[k - 1], gap = prev ? (t.t - prev.t) / 1000 : Infinity, chk = [], d = new Date(t.t);
    if (gap < Math.max(8, words / 4) && !t.moved) chk.push('Drawn ' + Math.round(gap) + 's after take ' + num(prev) + ', so the time may be late');
    if (t.moved) chk.push('Time typed in by hand');
    const tc = tcFor(t.t); if (!tc) chk.push('No timecode');
    if (!t.r) chk.push('Not marked good or no good');
    out.push([t.t, [num(t), t.r ? RES[t.r] : '', ymd(d), clock(t.t, true), tc,
      sc >= 0 ? n[sc] : '', sc >= 0 ? P.blocks[sc].x.toUpperCase() : '', speechList(idx).replace(/-/g, ' to '), who.join(', '), t.said, t.note, chk.join('; '), (t.who || []).join(', ')]]);
  });
  // Time Notes sit in among the takes, in time order, with TIME NOTE in the Take column
  SH().notes.forEach(q => { const d = new Date(q.at), tc = tcFor(q.at);
    out.push([q.at, ['TIME NOTE', '', ymd(d), clock(q.at, true), tc, '', '', '', '', '', q.note, [tc ? '' : 'No timecode', q.note ? '' : 'No words'].filter(Boolean).join('; '), '']]); });
  out.sort((a, b) => a[0] - b[0]).forEach(r => rows.push(r[1]));
  return '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
function logPanel() {
  closeSheets();
  const k = SH().takes.length, tn = SH().notes.length; if (!k && !tn) { toast('Nothing logged yet.'); return; }
  const un = SH().tc.filter(x => !tcOk(x.tc)).length, no = SH().takes.filter(t => !tcFor(t.t)).length + SH().notes.filter(q => !tcFor(q.at)).length;
  panel('<h3>Save the shoot log</h3><p>' + k + (k === 1 ? ' take' : ' takes') + (tn ? ' and ' + tn + (tn === 1 ? ' Time Note' : ' Time Notes') : '') + ', with the time, the words and good or no good for each. Send it to your laptop and Claude uses it to find the clips.</p>' +
    (no ? '<p class="warn">' + no + (no === 1 ? ' entry has' : ' entries have') + ' no timecode yet' + (un ? ': ' + un + ' photo' + (un === 1 ? ' still needs its' : 's still need their') + ' numbers typed in' : '') + '. The clock time is saved either way.</p>' : ''),
    [{ label: 'Close', cls: '' },
     { label: 'Copy as text', cls: '', fn: () => { const t = shootCsv().slice(1); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast('Copied'), () => toast('This browser would not copy it. Use Save file.', 3000)); return false; } },
     { label: 'Save file', cls: 'accent', fn: () => { giveFile(fileName(' shoot log.csv'), shootCsv(), 'text/csv'); } }]);
}

/* ---------- top bar ---------- */
function paintScene() {
  if (!shooting || !P || !els.length) return;
  const bar = $('shoottop').getBoundingClientRect().bottom, y = $('scroller').scrollTop + bar + 60 - page.offsetTop;
  const k = sceneOf(blockAt(Math.max(0, y)));
  const b = $('sh-scene'); b.textContent = '';
  if (k < 0) { b.textContent = 'Scenes'; return; }
  const n = document.createElement('b'); n.textContent = numbers()[k]; b.append(n, P.blocks[k].x.toUpperCase());
}
let sceneQueued = false;
$('scroller').addEventListener('scroll', () => { if (shooting && !sceneQueued) { sceneQueued = true; requestAnimationFrame(() => { sceneQueued = false; paintScene(); }); } }, { passive: true });
$('shootbtn').onclick = enterShoot;
$('sh-scene').onclick = () => { const box = $('scenes'), h = box.hidden; closeSheets(); if (!h) return; renderScenes(); box.hidden = false; box.scrollTop = 0; };
$('sh-more').onclick = () => { const h = $('shootmenu').hidden; closeSheets(); $('shootmenu').hidden = !h; };
$('sh-takes').onclick = takesPanel;
$('sh-tc').onclick = tcPanel;
press($('sh-note'), timeNote);
$('sh-log').onclick = logPanel;
$('sh-size').onclick = () => { ui.size = ((ui.size || 0) + 1) % 3; saveUI(); applySize(); sizeAll(); queueHL(); toast(['Small', 'Medium', 'Large'][ui.size] + ' text'); };
$('sh-leave').onclick = () => { closeSheets(); leaveShoot(); };
