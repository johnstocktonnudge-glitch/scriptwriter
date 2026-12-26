/* ScriptWriter - a simple screenplay writer with live dialogue and scene numbers.
   Plain code, no outside libraries. Everything is saved on this device as you type. */
'use strict';
const APP_VER = 'Ver39';            // bump with CACHE in sw.js every release
const APP_NAME = 'ScriptWriter';
const TRYOUT = false;               // true only for a private tryout page inside Claude: no PDF printing or updates there
const $ = id => document.getElementById(id);

/* ---------- script elements ---------- */
const TYPES = ['scene', 'action', 'char', 'paren', 'dial', 'trans'];
const PLACEHOLDER = { scene: 'INT. PLACE - DAY', action: 'Action', char: 'CHARACTER', paren: '(parenthetical)', dial: 'Dialogue', trans: 'CUT TO:' };
const NEXT_ON_ENTER = { scene: 'action', action: 'action', char: 'dial', paren: 'char', dial: 'char', trans: 'scene' };
// Enter on an empty line steps through these, starting from the obvious one. Which list depends on the line above.
const CYCLE = {
  dial:   ['char', 'action', 'trans', 'scene', 'dial'],
  paren:  ['char', 'action', 'trans', 'scene', 'dial'],
  char:   ['dial', 'action', 'char', 'trans', 'scene'],
  action: ['action', 'char', 'trans', 'scene', 'dial'],
  scene:  ['action', 'char', 'trans', 'scene', 'dial'],
  trans:  ['scene', 'action', 'char', 'trans', 'dial']
};
const TAB_NEXT = { action: 'char', char: 'trans', trans: 'scene', scene: 'action', dial: 'paren', paren: 'dial' };
const TAB_BACK = { action: 'scene', scene: 'trans', trans: 'char', char: 'action', dial: 'paren', paren: 'dial' };
const UPPER = { scene: 1, char: 1, trans: 1 };

/* ---------- storage (per device) ---------- */
let mem = null;                                          // used only where the browser blocks storage (then nothing is kept after closing)
try { localStorage.setItem('scriptwriter.test', '1'); localStorage.removeItem('scriptwriter.test'); } catch (e) { mem = {}; }
const ls = {
  get(k) { if (mem) return k in mem ? mem[k] : null; try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { if (mem) { mem[k] = v; return true; } try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del(k) { if (mem) { delete mem[k]; return; } try { localStorage.removeItem(k); } catch (e) {} },
  json(k, d) { try { return JSON.parse(ls.get(k)) || d; } catch (e) { return d; } }
};
const IDX = 'scriptwriter.index', PK = id => 'scriptwriter.p.' + id, UIK = 'scriptwriter.ui';
let index = ls.json(IDX, { current: null, list: [] });   // list of {id, name, updated}
let ui = ls.json(UIK, { size: 1 });
let P = null;                                            // the open script
let els = [];                                            // one page element per block, same order as P.blocks
let cur = 0;                                             // block with the cursor

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function saveIndex() { ls.set(IDX, JSON.stringify(index)); }
function saveUI() { ls.set(UIK, JSON.stringify(ui)); }
let saveTimer = null;
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 300); }
function saveNow() {
  clearTimeout(saveTimer);
  if (!P) return;
  P.updated = Date.now();
  if (!ls.set(PK(P.id), JSON.stringify(P))) { toast('Could not save - this device is full. Use File > Save a copy as a file now.', 5000); return; }
  const e = index.list.find(x => x.id === P.id);
  if (e) { e.name = P.name; e.updated = P.updated; }
  index.current = P.id; saveIndex();
}
function makeProject(name, blocks, meta) {
  const p = Object.assign({ id: uid(), name: name || 'Untitled script', title: '', author: '', draft: '', contact: '',
    blocks: blocks && blocks.length ? blocks : [{ t: 'scene', x: '' }], updated: Date.now() }, meta || {});
  index.list.unshift({ id: p.id, name: p.name, updated: p.updated });
  ls.set(PK(p.id), JSON.stringify(p));
  return p;
}
function openProject(id, focusEnd) {
  if (P) saveNow();
  const p = ls.json(PK(id), null);
  if (!p) { toast('That script could not be found.'); return false; }
  P = p; index.current = id; saveIndex();
  undoStack = []; redoStack = []; base = JSON.stringify(P.blocks);
  $('pjname').textContent = P.name;
  $('home').hidden = true;
  render(); applyHlShow();
  applyShoot(!!P.shooting);                              // opens straight back into SHOOT if that is where it was left
  if (shooting) { $('scroller').scrollTop = 0; paintScene(); return true; }
  focusBlock(focusEnd ? P.blocks.length - 1 : 0, focusEnd ? 'end' : 0, true);
  return true;
}

/* ---------- drawing the page ---------- */
const page = $('page');
function makeEl(b) {
  const w = document.createElement('div');
  w.className = 'blk t-' + b.t;
  const n = document.createElement('span'); n.className = 'num';
  const r = document.createElement('span'); r.className = 'num r';
  const ta = document.createElement('textarea');
  ta.rows = 1; ta.value = b.x; ta.placeholder = PLACEHOLDER[b.t]; ta.spellcheck = true;
  ta.setAttribute('autocapitalize', UPPER[b.t] ? 'characters' : 'sentences');
  ta.addEventListener('focus', onFocus);
  ta.addEventListener('keydown', onKey);
  ta.addEventListener('input', onInput);
  ta.addEventListener('paste', onPaste);
  w.append(n, r, ta);
  return w;
}
function render() {
  P.blocks.forEach(b => { if (!b.id) b.id = uid(); });
  page.textContent = ''; lastEl = null; pageStarts = '';
  els = P.blocks.map(makeEl);
  const f = document.createDocumentFragment();
  els.forEach(e => f.appendChild(e));
  page.appendChild(f);
  sizeAll(); renumber(); updatePages();
}
const taOf = i => els[i] && els[i].lastChild;
const idxOf = ta => els.indexOf(ta.parentNode);
function size(ta) { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
function sizeAll() {
  els.forEach(e => { e.lastChild.style.height = 'auto'; });
  const h = els.map(e => e.lastChild.scrollHeight);
  els.forEach((e, i) => { e.lastChild.style.height = h[i] + 'px'; });
}
function insertBlock(i, b) {
  if (!b.id) b.id = uid();
  P.blocks.splice(i, 0, b);
  const el = makeEl(b);
  page.insertBefore(el, els[i] || null);
  els.splice(i, 0, el);
  size(el.lastChild);
}
function removeBlock(i) {
  P.blocks.splice(i, 1);
  els[i].remove(); els.splice(i, 1);
  if (!P.blocks.length) insertBlock(0, { t: 'action', x: '' });
}
function focusBlock(i, caret, center) {
  i = Math.max(0, Math.min(i, P.blocks.length - 1));
  if (shooting) { showBlock(i); return; }                 // SHOOT: go there, but never put the cursor in the script
  const ta = taOf(i); if (!ta) return;
  ta.focus({ preventScroll: true });
  const pos = caret === 'end' ? ta.value.length : (caret || 0);
  ta.setSelectionRange(pos, pos);
  if (center) els[i].scrollIntoView({ block: 'center' });
  requestAnimationFrame(centerCaret);
}

/* ---------- Highlight: straight lines only, horizontal or vertical ----------
   Each line belongs to the script line it starts on (b.hl), so it moves with the text.
   x is a fraction of the text column width; y is in em from the top of that line's block.
   A vertical line ends on another block (end: its id), so it stretches if the text between grows. */
let hlMode = false, hlTool = null, hlQueued = false, hlDraw = null;
function queueHL() { if (!hlQueued) { hlQueued = true; requestAnimationFrame(() => { hlQueued = false; drawHL(); }); } }
function colBox() {
  const cs = getComputedStyle(page), pl = parseFloat(cs.paddingLeft), pr = parseFloat(cs.paddingRight);
  const r = page.getBoundingClientRect();
  return { r, left: pl, width: page.clientWidth - pl - pr, em: parseFloat(cs.fontSize) };
}
function blockTop(i) { return els[i].offsetTop; }      // relative to #page
function drawHL() {
  if (!P) return;
  let svg = $('hl');
  if (!svg) { svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.id = 'hl'; }
  if (svg.parentNode !== page) page.appendChild(svg);
  const c = colBox(), idx = {};
  P.blocks.forEach((b, i) => { idx[b.id] = i; });
  svg.setAttribute('width', page.scrollWidth); svg.setAttribute('height', page.scrollHeight);
  const lines = [];
  P.blocks.forEach((b, i) => (b.hl || []).forEach((h, k) => {
    const x1 = c.left + h.x1 * c.width, y1 = blockTop(i) + h.y1 * c.em;
    let x2 = c.left + h.x2 * c.width, y2 = y1 + (h.y2 - h.y1) * c.em;
    if (h.end && idx[h.end] !== undefined) y2 = blockTop(idx[h.end]) + h.y2 * c.em;
    lines.push({ x1, y1, x2, y2, i, k, v: h.x1 === h.x2 });
  }));
  if (hlDraw) lines.push(Object.assign({ pre: true }, hlDraw));
  svg.innerHTML = lines.map(l => '<line' + (l.pre ? ' class="pre"' : '') + ' x1="' + l.x1 + '" y1="' + l.y1 + '" x2="' + l.x2 + '" y2="' + l.y2 +
    '" stroke-width="' + (c.em * 1.15) + '"/>').join('');
  svg._lines = lines;
  drawShoot(); paintScene();
}
function blockAt(y) {                    // y relative to #page: the block that holds it (or the nearest above)
  let best = 0;
  for (let i = 0; i < els.length; i++) { if (els[i].offsetTop <= y) best = i; else break; }
  return best;
}
/* Highlight button: shows or hides all highlights. While shown, Pen draws and Eraser rubs out. */
function setTool(t) {
  hlTool = t; hlMode = !!t;
  document.body.classList.toggle('hlmode', hlMode);
  document.body.classList.toggle('erasing', t === 'erase');
  $('hlpen').classList.toggle('on', t === 'pen');
  $('hlerase').classList.toggle('on', t === 'erase');
  if (t && document.activeElement && document.activeElement.blur) document.activeElement.blur();
}
let hlToolsOpen = false;                 // Pen and Eraser stay tucked away until you tap the pencil
function showTools(open) {
  hlToolsOpen = open && ui.hlShow !== false && !!P;
  $('hltools').hidden = !hlToolsOpen;
  $('hltoolsbtn').classList.toggle('on', hlToolsOpen);
  if (!hlToolsOpen) setTool(null);
}
function applyHlShow() {
  const on = ui.hlShow !== false;
  document.body.classList.toggle('hlhide', !on);
  $('hlbtn').classList.toggle('on', on);
  $('hltoolsbtn').hidden = !on || !P;
  if (!on) showTools(false); else $('hltools').hidden = !hlToolsOpen;
}
$('hltoolsbtn').onclick = () => showTools(!hlToolsOpen);
$('hltoolsbtn').addEventListener('pointerdown', e => e.preventDefault());
$('hlbtn').onclick = () => {
  ui.hlShow = ui.hlShow === false; saveUI(); applyHlShow();
  toast(ui.hlShow ? 'Highlights on' : 'Highlights hidden');
};
$('hlpen').onclick = () => { if (hlTool === 'pen') { showTools(false); return; } setTool('pen'); toast('Drag to draw a straight line', 2000); };
$('hlerase').onclick = () => { if (hlTool === 'erase') { showTools(false); return; } setTool('erase'); toast('Rub over a line, or tap it, to remove it', 2500); };
['hlpen', 'hlerase'].forEach(id => $(id).addEventListener('pointerdown', e => e.preventDefault()));
$('hlbtn').addEventListener('pointerdown', e => e.preventDefault());
function eraseAt(x, y, c) {               // remove every line within reach of the eraser
  const lines = ($('hl') && $('hl')._lines) || [], half = c.em * 0.8;
  const hits = lines.filter(l => !l.pre && x >= Math.min(l.x1, l.x2) - half && x <= Math.max(l.x1, l.x2) + half &&
    y >= Math.min(l.y1, l.y2) - half && y <= Math.max(l.y1, l.y2) + half);
  if (!hits.length) return false;
  hits.sort((a, b) => b.k - a.k).forEach(h => { const b = P.blocks[h.i]; b.hl.splice(h.k, 1); if (!b.hl.length) delete b.hl; });
  drawHL(); return true;
}
page.addEventListener('pointerdown', e => {
  if (!hlMode || !P) return;
  e.preventDefault();
  const c = colBox(), sx = e.clientX - c.r.left, sy = e.clientY - c.r.top;
  if (hlTool === 'erase') {
    commit();
    let any = eraseAt(sx, sy, c);
    page.setPointerCapture(e.pointerId);
    const emv = ev => { if (eraseAt(ev.clientX - c.r.left, ev.clientY - c.r.top, c)) any = true; };
    const eup = () => {
      page.removeEventListener('pointermove', emv); page.removeEventListener('pointerup', eup); page.removeEventListener('pointercancel', eup);
      if (any) { commit(); scheduleSave(); }
    };
    page.addEventListener('pointermove', emv); page.addEventListener('pointerup', eup); page.addEventListener('pointercancel', eup);
    return;
  }
  let moved = false;
  page.setPointerCapture(e.pointerId);
  const mv = ev => {
    let ex = ev.clientX - c.r.left, ey = ev.clientY - c.r.top;
    if (Math.abs(ex - sx) + Math.abs(ey - sy) > 6) moved = true;
    if (Math.abs(ex - sx) >= Math.abs(ey - sy)) ey = sy; else ex = sx;        // snap: horizontal or vertical
    hlDraw = { x1: Math.min(sx, ex), y1: Math.min(sy, ey), x2: Math.max(sx, ex), y2: Math.max(sy, ey) };
    // keep the end in view
    const sc = $('scroller'), vr = sc.getBoundingClientRect();
    if (ev.clientY > vr.bottom - 120) sc.scrollTop += 8; else if (ev.clientY < vr.top + 80) sc.scrollTop -= 8;
    drawHL();
  };
  const up = ev => {
    page.removeEventListener('pointermove', mv); page.removeEventListener('pointerup', up); page.removeEventListener('pointercancel', up);
    const d = hlDraw; hlDraw = null;
    if (!moved || !d || (d.x2 - d.x1 < 8 && d.y2 - d.y1 < 8)) { drawHL(); return; }   // a tap draws nothing
    commit();
    const i = blockAt(d.y1), j = blockAt(d.y2), b = P.blocks[i];
    const h = { x1: (d.x1 - c.left) / c.width, x2: (d.x2 - c.left) / c.width, y1: (d.y1 - blockTop(i)) / c.em, y2: (d.y2 - blockTop(i)) / c.em };
    if (h.x1 === h.x2 && j !== i) { h.end = P.blocks[j].id; h.y2 = (d.y2 - blockTop(j)) / c.em; }
    else if (h.x1 !== h.x2) { h.y2 = h.y1; }
    (b.hl = b.hl || []).push(h);
    commit(); scheduleSave(); drawHL();
  };
  page.addEventListener('pointermove', mv); page.addEventListener('pointerup', up); page.addEventListener('pointercancel', up);
});

/* ---------- scrolling: like a word processor from the top; once you type past the middle, the page moves up ---------- */
let lastPointer = 0;
function centerCaret() {
  const ta = document.activeElement;
  if (!ta || ta.tagName !== 'TEXTAREA' || !ta.closest('#page')) return;
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  const rows = rowStarts(ta.value, colsOf(ta));
  let r = 0; while (r + 1 < rows.length && rows[r + 1] <= ta.selectionStart) r++;
  const y = ta.getBoundingClientRect().top + r * lh + lh / 2;
  const top = $('top').getBoundingClientRect().bottom;
  const bot = (!$('suggest').hidden ? $('suggest') : $('types')).getBoundingClientRect().top;
  const sc = $('scroller');
  if (Date.now() - lastPointer < 400) {           // you clicked or tapped a line: only make sure it is not hidden
    let d = 0;
    if (y < top + lh) d = y - top - lh * 1.5; else if (y > bot - lh) d = y - bot + lh * 1.5;
    if (d) sc.scrollBy({ top: d, behavior: 'smooth' });
    return;
  }
  const mid = (top + bot) / 2;
  let d = 0;
  if (y > mid + 2) d = y - mid;                      // past the middle: keep the line in the middle
  else if (y < top + lh) d = y - top - lh * 1.5;    // moved up out of sight
  if (d) sc.scrollTop += d;
}
document.addEventListener('pointerdown', () => { lastPointer = Date.now(); }, true);
document.addEventListener('selectionchange', () => requestAnimationFrame(centerCaret));

/* ---------- live numbers: speeches 1, 2, 3 ... through the whole script; scenes too ---------- */
function numbers() {
  let s = 0, d = 0;
  return P.blocks.map(b => {
    if (!b.x.trim()) return '';
    if (b.t === 'scene') return String(++s);
    if (b.t === 'char') return String(++d);
    return '';
  });
}
function renumber() {
  const n = numbers();
  P.blocks.forEach((b, i) => {
    const a = els[i].children[0], r = els[i].children[1];
    if (a.textContent !== n[i]) a.textContent = n[i];
    const rr = b.t === 'scene' ? n[i] : '';
    if (r.textContent !== rr) r.textContent = rr;
  });
}

/* ---------- pages: the same page breaks on screen and in the PDF ----------
   An A4 page holds 55 lines of 12pt Courier. Each element wraps at a fixed number of characters,
   so the app knows exactly where every page ends. */
const LPP = 55;
const COLS = { scene: 60, action: 60, char: 38, paren: 22, dial: 35, trans: 60 };
function rowStarts(text, cols) {
  const starts = [0]; let off = 0;
  text.split('\n').forEach((s, p) => {
    if (p > 0) starts.push(off);
    let rs = 0;
    while (s.length - rs > cols) {
      let br = s.lastIndexOf(' ', rs + cols);
      br = br <= rs ? rs + cols : br + 1;
      starts.push(off + br); rs = br;
    }
    off += s.length + 1;
  });
  return starts;
}
function printText(b) { return UPPER[b.t] ? b.x.toUpperCase() : (b.t === 'paren' ? fixParen(b.x) : b.x); }
function rowsOf(t, text) {
  text = text.replace(/\s+$/, '');
  const st = rowStarts(text, COLS[t]);
  return st.map((a, k) => text.slice(a, k + 1 < st.length ? st[k + 1] : text.length).replace(/[\s\n]+$/, ''));
}
function paginate() {
  // units: a speech (character + its parentheticals and dialogue) stays together; everything else is one block
  const units = [];
  P.blocks.forEach((b, i) => {
    if (!b.x.trim()) return;
    const it = { i, t: b.t, rows: rowsOf(b.t, printText(b)) };
    const last = units[units.length - 1];
    if ((b.t === 'dial' || b.t === 'paren') && last && last.t === 'speech') last.items.push(it);
    else units.push({ t: b.t === 'char' ? 'speech' : b.t, first: i, items: [it] });
  });
  const gapOf = u => u.t === 'scene' ? 2 : 1;
  const hOf = u => u.items.reduce((a, it) => a + it.rows.length, 0);
  const pages = [{ first: units[0] ? units[0].first : 0, parts: [] }];
  let line = 0;
  units.forEach((u, k) => {
    const h = hOf(u);
    let need = (line ? gapOf(u) : 0) + h;
    const nx = units[k + 1];
    if (u.t === 'scene' && nx) need += gapOf(nx) + Math.min(2, hOf(nx));      // never leave a heading at the foot of a page
    if (line && line + need > LPP) { pages.push({ first: u.first, parts: [] }); line = 0; }
    let gap = line ? gapOf(u) : 0;
    if (line + gap + h <= LPP) { pages[pages.length - 1].parts.push({ u, gap, items: u.items }); line += gap + h; return; }
    // taller than a whole page: split it, with (MORE) and (CONT'D) for a speech
    const flat = [];
    u.items.forEach(it => it.rows.forEach(r => flat.push({ i: it.i, t: it.t, r })));
    const name = u.t === 'speech' ? flat[0].r.replace(/\s*\(CONT'D\)$/, '') : '';
    while (flat.length) {
      let room = LPP - line - gap - (u.t === 'speech' ? 1 : 0);
      const take = flat.splice(0, Math.max(1, room));
      const items = [];
      take.forEach(f => { const l = items[items.length - 1]; if (l && l.i === f.i) l.rows.push(f.r); else items.push({ i: f.i, t: f.t, rows: [f.r] }); });
      if (flat.length && u.t === 'speech') items.push({ i: -1, t: 'more', rows: ['(MORE)'] });
      pages[pages.length - 1].parts.push({ u, gap, items });
      if (flat.length) {
        pages.push({ first: -1, parts: [] }); line = 0; gap = 0;
        if (u.t === 'speech') flat.unshift({ i: -1, t: 'char', r: name + " (CONT'D)" });
      } else line += gap + take.length;
    }
  });
  return pages;
}
let pageStarts = '';
function updatePages() {
  queueHL();
  const pages = paginate();
  $('pages').textContent = P.blocks.some(b => b.x.trim()) ? pages.length + (pages.length === 1 ? ' page' : ' pages') : '';
  // page markers on screen, before the first line of each page
  const starts = pages.map(p => p.first);
  const key = starts.join(',') + '|' + P.blocks.length;
  if (key === pageStarts && page.querySelector('.pgmark')) return;
  pageStarts = key;
  page.querySelectorAll('.pgmark').forEach(m => m.remove());
  pages.forEach((pg, k) => {
    let at = k === 0 ? 0 : pg.first;
    if (at < 0) return;
    if (k === 0) { while (at > 0 && !P.blocks[at - 1].x.trim()) at--; at = 0; }
    const m = document.createElement('div');
    m.className = 'pgmark' + (k === 0 ? ' first' : '');
    m.innerHTML = (k ? '<div class="gap"></div>' : '') + '<div class="lbl">Page <span class="circ">' + (k + 1) + '</span></div>';
    page.insertBefore(m, els[at] || null);
  });
}

/* ---------- undo / redo (whole script snapshots) ---------- */
let undoStack = [], redoStack = [], base = '', typingTimer = null;
function commit() {                    // record the script as it is now as one undo step
  clearTimeout(typingTimer);
  const s = JSON.stringify(P.blocks);
  if (s === base) return;
  undoStack.push(base); if (undoStack.length > 200) undoStack.shift();
  redoStack = []; base = s;
}
function undo() {
  commit();
  if (!undoStack.length) { toast('Nothing to undo'); return; }
  redoStack.push(base); base = undoStack.pop(); restore();
}
function redo() {
  if (!redoStack.length) { toast('Nothing to redo'); return; }
  undoStack.push(base); base = redoStack.pop(); restore();
}
function restore() {
  const at = cur;
  P.blocks = JSON.parse(base);
  render(); focusBlock(Math.min(at, P.blocks.length - 1), 'end'); scheduleSave();
}

/* ---------- typing ---------- */
let allowNewline = false;
let lastEl = null;
function onFocus(e) {
  const i = idxOf(e.target); if (i < 0) return;
  if (hlToolsOpen && !hlTool) showTools(false);
  // leaving a dialogue or action line: put in the full stop if you forgot it
  if (lastEl && lastEl !== els[i]) { const k = els.indexOf(lastEl); if (k >= 0) fullStop(k); }
  lastEl = els[i];
  if (els[cur]) els[cur].classList.remove('focus');
  cur = i; els[i].classList.add('focus');
  showType(); suggest();
}
function changed(i) {
  size(taOf(i)); renumber(); updatePages(); suggest(); scheduleSave();
  clearTimeout(typingTimer); typingTimer = setTimeout(commit, 700);
}
function onInput(e) {
  const ta = e.target, i = idxOf(ta); if (i < 0) return;
  const b = P.blocks[i];
  let v = ta.value;
  // A new line where none is allowed is the Enter key (phone keyboards send it this way)
  if (v.includes('\n') && !allowNewline) {
    const pos = v.indexOf('\n');
    ta.value = b.x = v.slice(0, pos) + v.slice(pos + 1);
    doEnter(i, pos, pos);
    return;
  }
  allowNewline = false;
  if (b.auto) delete b.auto;                                         // you changed the CUT TO: yourself
  if (b.autoName) delete b.autoName;
  if (b.t === 'scene' && i > 0 && P.blocks[i - 1].auto) delete P.blocks[i - 1].auto;   // a heading after CUT TO: keeps it
  if (e.inputType === 'insertText' && e.data && e.data.length === 1) {
    if (b.t === 'dial' || b.t === 'action') autoCaps(ta);
    if (b.t === 'dial' || b.t === 'action' || b.t === 'paren') checkLastWord(i, ta);
  }
  v = ta.value;
  b.x = v;
  // Typing ( at the start of an empty dialogue line makes it a parenthetical
  if (b.t === 'dial' && v === '(') { setType(i, 'paren'); return; }
  changed(i);
}

/* Capital letters: start of a line, after . ! or ? and a space, and "i" on its own becomes "I" */
function autoCaps(ta) {
  const pos = ta.selectionStart, v = ta.value, ch = v[pos - 1], before = v.slice(0, pos - 1);
  if (/[a-z]/.test(ch) && (/^["'(\s]*$/.test(before) || (/[.!?]["')]?\s+["'(]?$/.test(before) && !/\.\.\s*$|\u2026\s*$/.test(before.replace(/[\s"'(]+$/, ''))))) {
    ta.setRangeText(ch.toUpperCase(), pos - 1, pos, 'end');
  } else if (/[\s.,!?;:'\u2019]/.test(ch) && /(^|[\s"(])i$/.test(before)) {
    ta.setRangeText('I', pos - 2, pos - 1, 'preserve');
  }
}
function onKey(e) {
  const ta = e.target, i = idxOf(ta); if (i < 0) return;
  const b = P.blocks[i], s = ta.selectionStart, en = ta.selectionEnd, v = ta.value;
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (k === 'y') { e.preventDefault(); redo(); return; }
    if (k === 's') { e.preventDefault(); saveNow(); toast('Saved'); return; }
    if (k === 'p') { e.preventDefault(); makePdf(); return; }
    if (/^[1-6]$/.test(e.key)) { e.preventDefault(); setType(i, TYPES[+e.key - 1]); return; }
    return;
  }
  if (e.key === 'Enter' && !e.isComposing) {
    if (e.shiftKey && b.t === 'action') { allowNewline = true; return; }
    e.preventDefault();
    if (b.t === 'char' && v.trim() && en === v.length && !b.autoName && acceptFirst(i)) return;
    if (b.autoName) { doEnter(i, v.length, v.length); return; }      // take the filled-in name
    doEnter(i, s, en); return;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    if (!e.shiftKey && v.trim() && acceptFirst(i)) return;
    setType(i, e.shiftKey ? TAB_BACK[b.t] : TAB_NEXT[b.t]); return;
  }
  if (e.key === ')' && b.t === 'paren' && s === en && v[s] === ')') { e.preventDefault(); ta.setSelectionRange(s + 1, s + 1); return; }
  if (e.key === 'Escape') { $('suggest').hidden = true; return; }
  if (e.key === 'Backspace' && s === 0 && en === 0 && i > 0) { e.preventDefault(); joinUp(i); return; }
  if (e.key === 'Delete' && s === v.length && en === s && i < P.blocks.length - 1) { e.preventDefault(); joinUp(i + 1); return; }
  if (s !== en || e.shiftKey || e.altKey) return;
  const cols = colsOf(ta), rows = rowStarts(v, cols);
  if ((e.key === 'ArrowUp' && (rows.length === 1 || s < rows[1])) || (e.key === 'ArrowLeft' && s === 0)) {
    if (i > 0) { e.preventDefault(); focusBlock(i - 1, 'end'); }
  } else if ((e.key === 'ArrowDown' && s >= rows[rows.length - 1]) || (e.key === 'ArrowRight' && s === v.length)) {
    if (i < P.blocks.length - 1) { e.preventDefault(); focusBlock(i + 1, 0); }
  }
}
let charW = 0;
function colsOf(ta) {
  if (!charW) {
    const m = document.createElement('span'); m.textContent = '0'.repeat(50);
    m.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    page.appendChild(m); charW = m.getBoundingClientRect().width / 50; m.remove();
  }
  return Math.max(1, Math.floor(ta.clientWidth / (charW || 8)));
}
addEventListener('resize', () => { charW = 0; if (P) { sizeAll(); queueHL(); } });

function doEnter(i, s, en) {
  commit();
  const b = P.blocks[i], v = b.x;
  let before = v.slice(0, s), after = v.slice(en);
  if (b.t === 'paren' && after.trim() === ')') { before += ')'; after = ''; }   // the closing bracket was added for you
  if (!after.trim()) {
    const empty = !before.trim() || (b.t === 'paren' && /^\(\s*\)?$/.test(before.trim()));
    if (empty) {
      // Enter on an empty line steps it on: Dialogue > Action > Character > Transition (CUT TO:) > Scene heading > Action ...
      if (b.t === 'scene' && i > 0 && P.blocks[i - 1].t === 'trans' && P.blocks[i - 1].auto) {
        // Enter again straight after an untouched CUT TO: means no transition after all
        removeBlock(i - 1); focusBlock(i - 1, 0); cur = i - 1; showType(); renumber(); updatePages(); scheduleSave(); commit();
        return;
      }
      if (b.t === 'paren') { setType(i, 'dial'); return; }
      let k = i - 1; while (k >= 0 && !P.blocks[k].x.trim()) k--;
      const list = CYCLE[k >= 0 ? P.blocks[k].t : 'scene'];
      const at = list.indexOf(b.t);
      setType(i, list[(at + 1) % list.length]);
      return;
    }
    b.x = before.replace(/\s+$/, '');
    if (b.t === 'paren') b.x = fixParen(b.x);
    taOf(i).value = b.x; size(taOf(i));
    const nb = { t: NEXT_ON_ENTER[b.t], x: '' };
    if (nb.t === 'char') { const who = nextSpeaker(i); if (who) { nb.x = who; nb.autoName = true; } }
    insertBlock(i + 1, nb);
    if (nb.autoName) {                  // the other person's name, ready: Enter takes it, typing replaces it
      focusBlock(i + 1, 'end'); taOf(i + 1).setSelectionRange(0, nb.x.length);
      renumber(); updatePages(); suggest(); scheduleSave(); commit();
      return;
    }
  } else {                             // Enter in the middle splits the line
    b.x = before; taOf(i).value = before; size(taOf(i));
    insertBlock(i + 1, { t: b.t === 'char' ? 'dial' : b.t, x: after });
  }
  focusBlock(i + 1, 0);
  renumber(); updatePages(); scheduleSave(); commit();
}
/* Who speaks next: the person who spoke before the current speaker
   (in this scene if there is one, otherwise the last other person to speak before it) */
function nextSpeaker(i) {
  let k = i, cur = '';
  for (; k >= 0; k--) { const c = P.blocks[k]; if (c.t === 'char' && c.x.trim()) { cur = baseName(c.x); break; } }
  for (k--; k >= 0; k--) {
    const c = P.blocks[k];
    if (c.t === 'char' && c.x.trim() && baseName(c.x) !== cur) return baseName(c.x);
  }
  return '';
}
function fullStop(k) {
  const b = P.blocks[k];
  if (!b || (b.t !== 'dial' && b.t !== 'action')) return;
  const t = b.x.replace(/\s+$/, '');
  if (!/[A-Za-z0-9]$/.test(t)) return;          // already ends with . ! ? , - ... or a quote: leave it
  b.x = t + '.'; taOf(k).value = b.x; size(taOf(k)); scheduleSave();
}
function fixParen(t) {
  t = t.trim(); if (!t) return t;
  if (t[0] !== '(') t = '(' + t;
  if (t[t.length - 1] !== ')') t += ')';
  return t;
}
function joinUp(i) {                   // Backspace at the start of a line joins it to the line above
  commit();
  const b = P.blocks[i], p = P.blocks[i - 1], pos = p.x.length;
  p.x += b.x; taOf(i - 1).value = p.x;
  removeBlock(i);
  size(taOf(i - 1));
  focusBlock(i - 1, pos);
  renumber(); updatePages(); scheduleSave(); commit();
}
function setType(i, t) {
  if (!P.blocks[i] || !t) return;
  commit();
  const b = P.blocks[i], ta = taOf(i), was = b.t;
  b.t = t;
  if (t === 'paren' && (!b.x.trim() || b.x === '(')) b.x = '()';
  if (t === 'trans' && !b.x.trim()) { b.x = 'CUT TO:'; b.auto = true; }
  if (t === 'trans' && b.x.trim()) b.x = fixTrans(b.x.trim().toUpperCase());   // CUT TO -> CUT TO:
  if (was === 'trans' && t !== 'trans' && b.auto) { b.x = ''; }
  if (t !== 'trans') delete b.auto;
  if (b.autoName) { delete b.autoName; if (t !== 'char') b.x = ''; }
  if (was === 'paren' && t !== 'paren' && /^\(\s*\)$/.test(b.x)) b.x = '';
  ta.value = b.x;
  els[i].className = 'blk t-' + t + (i === cur ? ' focus' : '');
  ta.placeholder = PLACEHOLDER[t];
  ta.setAttribute('autocapitalize', UPPER[t] ? 'characters' : 'sentences');
  if (document.activeElement !== ta) ta.focus({ preventScroll: true });
  const pos = t === 'paren' && b.x === '()' ? 1 : b.x.length;
  ta.setSelectionRange(pos, pos);
  cur = i; showType(); changed(i); commit();
}
function showType() {
  const t = P.blocks[cur] && P.blocks[cur].t;
  document.querySelectorAll('#types button').forEach(btn => btn.classList.toggle('on', btn.dataset.t === t));
}
function onPaste(e) {
  const text = (e.clipboardData || window.clipboardData).getData('text/plain');
  if (!text || !text.includes('\n')) return;          // one line: paste normally
  e.preventDefault();
  const got = parseFountain(text).blocks;
  if (!got.length) return;
  commit();
  const ta = e.target, i = idxOf(ta), b = P.blocks[i];
  const before = b.x.slice(0, ta.selectionStart), after = b.x.slice(ta.selectionEnd);
  const add = got.slice();
  if (after.trim()) add.push({ t: b.t, x: after });
  if (before.trim()) { b.x = before; P.blocks.splice(i + 1, 0, ...add); }
  else P.blocks.splice(i, 1, ...add);
  const last = i + (before.trim() ? got.length : got.length - 1);
  render(); focusBlock(last, 'end'); scheduleSave(); commit();
}

/* element buttons: keep the keyboard open */
document.querySelectorAll('#types button').forEach(btn => {
  btn.addEventListener('pointerdown', e => e.preventDefault());
  btn.addEventListener('click', () => { if (!P) return; setType(cur, btn.dataset.t); });
});

/* ---------- spelling: British English word list, plus your own words and every name in the script ---------- */
let WORDS = null, spell = null;
let myWords = new Set(ls.json('scriptwriter.mywords', []));
function loadWords() {
  if (WORDS || document.getElementById('wordsjs')) return;
  const sc = document.createElement('script'); sc.id = 'wordsjs'; sc.src = 'words.js';
  sc.onload = () => { WORDS = new Map(); (self.WORDLIST || '').split('\n').forEach((w, k) => { if (!WORDS.has(w)) WORDS.set(w, k); }); self.WORDLIST = null; };
  sc.onerror = () => sc.remove();
  document.body.appendChild(sc);
}
function scriptNames() {
  const set = new Set();
  P.blocks.forEach(b => { if (b.t === 'char' || b.t === 'scene') b.x.toLowerCase().split(/[^a-z'\u2019-]+/).forEach(w => w && set.add(w.replace(/'s$/, ''))); });
  return set;
}
function knownWord(w, names) {
  const l = w.toLowerCase().replace(/\u2019/g, "'");
  if (WORDS.has(l) || myWords.has(l) || names.has(l) || names.has(l.replace(/'s$/, ''))) return true;
  if (l.includes('-')) return l.split('-').every(p => !p || knownWord(p, names));
  return false;
}
const ALPH = "abcdefghijklmnopqrstuvwxyz'";
function edits1(w) {
  const out = new Set();
  for (let i = 0; i <= w.length; i++) {
    const a = w.slice(0, i), b = w.slice(i);
    if (b) out.add(a + b.slice(1));
    if (b.length > 1) out.add(a + b[1] + b[0] + b.slice(2));
    for (const c of ALPH) { if (b) out.add(a + c + b.slice(1)); out.add(a + c + b); }
  }
  return out;
}
function spellCandidates(word) {
  const l = word.toLowerCase().replace(/\u2019/g, "'"), rank = w => WORDS.get(w);
  const e1 = edits1(l);
  let c = [...e1].filter(w => WORDS.has(w)).sort((a, b) => rank(a) - rank(b));
  if (c.length < 2 && l.length <= 10) {           // two letters out: only when one letter finds little
    const more = new Set();
    e1.forEach(x => edits1(x).forEach(y => { if (WORDS.has(y) && !c.includes(y)) more.add(y); }));
    c = c.concat([...more].sort((a, b) => rank(a) - rank(b)));
  }
  c = c.filter(w => w !== l).slice(0, 4);
  if (word === word.toUpperCase() && word.length > 1) return c.map(w => w.toUpperCase());
  if (/^[A-Z]/.test(word)) return c.map(w => w[0].toUpperCase() + w.slice(1));
  return c;
}
function checkLastWord(i, ta) {                   // called when a word has just been finished
  if (!WORDS) { loadWords(); return; }
  const pos = ta.selectionStart, v = ta.value, ch = v[pos - 1];
  if (/[A-Za-z'\u2019-]/.test(ch)) return;
  const m = v.slice(0, pos - 1).match(/[A-Za-z][A-Za-z'\u2019-]*$/);
  if (!m) return;
  const word = m[0].replace(/['\u2019-]+$/, '');
  const start = pos - 1 - m[0].length;
  if (word.length < 2 || knownWord(word, scriptNames())) { if (spell && spell.i === i) spell = null; return; }
  spell = { i, s: start, word, c: spellCandidates(word) };
}
function useSpelling(s) {
  const sp = spell; if (!sp) return;
  if (s.add) {
    myWords.add(sp.word.toLowerCase()); ls.set('scriptwriter.mywords', JSON.stringify([...myWords]));
    toast('Added "' + sp.word + '" to your words'); spell = null; suggest(); return;
  }
  commit();
  const b = P.blocks[sp.i], ta = taOf(sp.i);
  let at = b.x.slice(sp.s, sp.s + sp.word.length) === sp.word ? sp.s : b.x.lastIndexOf(sp.word);
  if (at < 0) { spell = null; suggest(); return; }
  const caret = ta.selectionStart, d = s.fix.length - sp.word.length;
  b.x = b.x.slice(0, at) + s.fix + b.x.slice(at + sp.word.length);
  ta.value = b.x;
  const np = caret > at ? caret + d : caret;
  ta.setSelectionRange(np, np);
  spell = null; changed(sp.i); commit();
}

/* ---------- suggestions: character names, INT./EXT., places, DAY/NIGHT, transitions ---------- */
const baseName = n => n.toUpperCase().replace(/\s*\(.*$/, '').replace(/\s*\^$/, '').trim();
function suggestionsFor(i) {
  const b = P.blocks[i]; if (!b) return [];
  if (spell && spell.i === i && (b.t === 'dial' || b.t === 'action' || b.t === 'paren')) {
    return [{ note: spell.word + ' ?' }].concat(spell.c.map(w => ({ fix: w })), [{ add: spell.word }]);
  }
  const v = b.x.toUpperCase().replace(/^\s+/, '');
  if (b.t === 'char') {
    const order = [];                 // most recent speakers first; the one before the last speaker leads
    for (let k = i - 1; k >= 0; k--) {
      const c = P.blocks[k]; if (c.t !== 'char' || !c.x.trim()) continue;
      const n = baseName(c.x); if (!order.includes(n)) order.push(n);
    }
    if (order.length > 1) order.splice(0, 2, order[1], order[0]);
    P.blocks.forEach((c, k) => { if (k !== i && c.t === 'char' && c.x.trim()) { const n = baseName(c.x); if (!order.includes(n)) order.push(n); } });
    const nm = baseName(v);
    if (b.autoName) return order.filter(n => n !== nm).slice(0, 8).map(x => ({ x, go: 'dial' }));
    if (v && order.includes(nm) && v === nm) return [nm + ' (V.O.)', nm + ' (O.S.)', nm + " (CONT'D)"].map(x => ({ x, go: 'dial', ext: true }));
    return order.filter(n => n.startsWith(v) && n !== v).slice(0, 8).map(x => ({ x, go: 'dial' }));
  }
  if (b.t === 'scene') {
    if (!v) return ['INT. ', 'EXT. ', 'INT./EXT. '].map(x => ({ x }));
    const m = v.match(/^(INT\.\/EXT\.|INT\/EXT\.?|I\/E\.?|INT\.|EXT\.|EST\.)\s*(.*)$/);
    if (!m) return [];
    const rest = m[2];
    if (rest.includes(' - ')) {
      const [place, time] = [rest.slice(0, rest.lastIndexOf(' - ')), rest.slice(rest.lastIndexOf(' - ') + 3)];
      return ['DAY', 'NIGHT', 'CONTINUOUS', 'LATER', 'MORNING', 'EVENING'].filter(t => t.startsWith(time) && t !== time)
        .map(t => ({ x: m[1] + ' ' + place + ' - ' + t, go: 'action' }));
    }
    const places = [];
    P.blocks.forEach((c, k) => {
      if (k === i || c.t !== 'scene') return;
      const mm = c.x.toUpperCase().match(/^(?:INT\.\/EXT\.|INT\/EXT\.?|I\/E\.?|INT\.|EXT\.|EST\.)\s*(.*?)(?:\s+-\s+.*)?$/);
      if (mm && mm[1] && !places.includes(mm[1])) places.push(mm[1]);
    });
    const out = places.filter(p => p.startsWith(rest) && p !== rest).slice(0, 6).map(p => ({ x: m[1] + ' ' + p + ' - ' }));
    if (rest) ['DAY', 'NIGHT'].forEach(t => out.push({ x: m[1] + ' ' + rest.trim() + ' - ' + t, go: 'action' }));
    return out;
  }
  if (b.t === 'trans') {
    return ['CUT TO:', 'DISSOLVE TO:', 'FADE OUT.', 'FADE IN:', 'SMASH CUT TO:', 'MATCH CUT TO:', 'FADE TO BLACK.']
      .filter(t => t.startsWith(v) && t !== v).map(x => ({ x, go: 'scene' }));
  }
  return [];
}
let sugg = [];
function suggest() {
  const box = $('suggest');
  sugg = document.activeElement && document.activeElement.tagName === 'TEXTAREA' ? suggestionsFor(cur) : [];
  if (!sugg.length) { box.hidden = true; return; }
  box.textContent = '';
  sugg.forEach((s, k) => {
    if (s.note) { const n = document.createElement('span'); n.className = 'note'; n.textContent = s.note; box.appendChild(n); return; }
    const btn = document.createElement('button');
    btn.textContent = s.add ? 'Add "' + s.add + '"' : (s.fix || s.x.trim());
    if (s.fix) btn.className = 'fix';
    if (s.add) btn.className = 'add';
    btn.addEventListener('pointerdown', e => e.preventDefault());
    btn.addEventListener('click', () => useSuggestion(cur, k));
    box.appendChild(btn);
  });
  box.hidden = false;
}
function useSuggestion(i, k) {
  const s = sugg[k]; if (!s) return;
  if (s.fix || s.add) { useSpelling(s); return; }
  commit();
  const b = P.blocks[i]; b.x = s.x; taOf(i).value = s.x;
  if (s.go) {
    changed(i);
    // jump on to the next line (dialogue after a name, action after a heading)
    if (P.blocks[i + 1] && !P.blocks[i + 1].x && P.blocks[i + 1].t === s.go) focusBlock(i + 1, 0);
    else { insertBlock(i + 1, { t: s.go, x: '' }); focusBlock(i + 1, 0); renumber(); }
    showType(); suggest();
  } else {
    focusBlock(i, 'end'); changed(i);
  }
  scheduleSave(); commit();
}
function acceptFirst(i) {
  const s = suggestionsFor(i);
  const v = P.blocks[i].x.toUpperCase().trim();
  if (!s.length || !s[0].x || s[0].ext || !s[0].x.startsWith(v) || s[0].x === v) return false;
  sugg = s; useSuggestion(i, 0); return true;
}
document.addEventListener('focusout', () => setTimeout(() => {
  if (!document.activeElement || document.activeElement.tagName !== 'TEXTAREA') $('suggest').hidden = true;
}, 120));

/* tapping the empty page below the last line puts the cursor there */
$('scroller').addEventListener('click', e => {
  if (hlMode || !P || shooting) return;
  if (e.target === page || e.target.id === 'scroller') {
    const last = P.blocks.length - 1;
    const r = els[last].getBoundingClientRect();
    if (e.clientY > r.bottom) focusBlock(last, 'end');
  }
});

/* ---------- top bar ---------- */
function closeSheets() { $('shootmenu').hidden = true; $('menu').hidden = true; $('scenes').hidden = true; $('filemenu').hidden = true; }
$('more').onclick = () => { const h = $('menu').hidden; closeSheets(); $('menu').hidden = !h; $('update-msg').textContent = ''; };
/* ---------- Scenes: a list of cells; tap to jump, drag the hand to move a whole scene ---------- */
function sceneChunks() {                // [{start, end}] - a scene runs from its heading to the next heading
  const starts = [];
  P.blocks.forEach((b, i) => { if (b.t === 'scene' && b.x.trim()) starts.push(i); });
  return starts.map((st, k) => ({ start: st, end: k + 1 < starts.length ? starts[k + 1] : P.blocks.length }));
}
function renderScenes() {
  const box = $('scenes'), keep = box.scrollTop;
  box.textContent = '';
  const n = numbers(), chunks = sceneChunks();
  if (!chunks.length) { box.innerHTML = '<div class="empty">No scenes yet.</div>'; return; }
  const pageOf = {};
  paginate().forEach((pg, k) => pg.parts.forEach(pt => pt.items.forEach(it => { if (it.i >= 0 && !(it.i in pageOf)) pageOf[it.i] = k + 1; })));
  const hint = document.createElement('div'); hint.className = 'hint';
  hint.textContent = shooting ? 'Tap a scene to go to it.' : 'Tap a scene to go to it. Drag the hand to move it.';
  box.appendChild(hint);
  chunks.forEach((c, k) => {
    const row = document.createElement('div'); row.className = 'srow'; row.dataset.k = k;
    const first = P.blocks.slice(c.start + 1, c.end).find(b => b.x.trim());
    row.innerHTML = '<span class="grip" title="Drag to move">&#9995;</span>' +
      '<button class="go"><b>' + n[c.start] + '</b><span class="h">' + esc(P.blocks[c.start].x.toUpperCase()) +
      '<small>Page ' + (pageOf[c.start] || 1) + (first ? ' &middot; ' + esc(first.x.slice(0, 60)) : '') + '</small></span></button>';
    row.querySelector('.go').onclick = () => { closeSheets(); focusBlock(c.start, 'end', true); };
    dragRow(row, row.querySelector('.grip'));
    box.appendChild(row);
  });
  box.scrollTop = keep;
}
function dragRow(row, grip) {
  grip.addEventListener('pointerdown', e => {
    e.preventDefault();
    const box = $('scenes');
    row.classList.add('dragging');
    let lastY = e.clientY, scrollTimer = null;
    const move = ev => {
      lastY = ev.clientY;
      // swap with the neighbour the finger has passed
      const prev = row.previousElementSibling, next = row.nextElementSibling;
      // the neighbours move round the cell you are holding (moving the held cell itself would drop your grip)
      if (prev && prev.classList.contains('srow')) { const r = prev.getBoundingClientRect(); if (lastY < r.top + r.height / 2) box.insertBefore(prev, row.nextSibling); }
      if (next && next.classList.contains('srow')) { const r = next.getBoundingClientRect(); if (lastY > r.top + r.height / 2) box.insertBefore(next, row); }
    };
    // near the top or bottom of the list, it scrolls by itself
    scrollTimer = setInterval(() => {
      const r = box.getBoundingClientRect();
      if (lastY < r.top + 40) { box.scrollTop -= 12; move({ clientY: lastY }); }
      else if (lastY > r.bottom - 40) { box.scrollTop += 12; move({ clientY: lastY }); }
    }, 30);
    const up = () => {
      clearInterval(scrollTimer);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      row.classList.remove('dragging');
      const order = [...box.querySelectorAll('.srow')].map(r => +r.dataset.k);
      if (order.some((k, j) => k !== j)) moveScenes(order);
      renderScenes();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
  });
}
function moveScenes(order) {
  commit();
  const chunks = sceneChunks();
  const lead = P.blocks.slice(0, chunks[0].start);                 // anything before the first heading (e.g. FADE IN:) stays put
  P.blocks = lead.concat(...order.map(k => P.blocks.slice(chunks[k].start, chunks[k].end)));
  render(); scheduleSave(); commit();
  toast('Scene moved - numbers and pages updated');
}
$('scenesbtn').onclick = () => {
  const box = $('scenes'), h = box.hidden; closeSheets(); if (!h) return;
  renderScenes(); box.hidden = false; box.scrollTop = 0;
};
$('undo').addEventListener('pointerdown', e => e.preventDefault());
$('redo').addEventListener('pointerdown', e => e.preventDefault());
$('undo').onclick = undo;
$('redo').onclick = redo;
$('pdf').onclick = $('m-pdf').onclick = () => { closeSheets(); makePdf(); };
$('filebtn').onclick = () => { const h = $('filemenu').hidden; closeSheets(); $('filemenu').hidden = !h; };
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('.sheet') && !e.target.closest('#more') && !e.target.closest('#scenesbtn') && !e.target.closest('#filebtn') && !e.target.closest('#sh-scene') && !e.target.closest('#sh-more')) closeSheets();
});

/* ---------- pop-up panel ---------- */
function panel(html, buttons) {
  $('panel-body').innerHTML = html;
  const bb = $('panel-buttons'); bb.textContent = '';
  (buttons || [{ label: 'Close' }]).forEach(b => {
    const btn = document.createElement('button');
    btn.className = 'pill ' + (b.cls || 'light'); btn.textContent = b.label;
    btn.onclick = () => { if (b.fn && b.fn() === false) return; $('panel').hidden = true; };
    bb.appendChild(btn);
  });
  $('panel').hidden = false;
}
function ask(text, yes, fn) {
  panel('<p>' + text + '</p>', [{ label: 'No', cls: '' }, { label: yes || 'Yes', cls: 'danger', fn }]);
}
function promptName(title, value, fn) {
  panel('<h3>' + title + '</h3><input id="pn-in" value="' + esc(value || '') + '">',
    [{ label: 'Cancel', cls: '' }, { label: 'OK', cls: 'accent', fn: () => fn($('pn-in').value.trim() || value) }]);
  const inp = $('pn-in'); inp.focus(); inp.select();
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); setTimeout(() => $('panel-buttons').lastChild.click(), 0); } };
}
let toastTimer = null;
function toast(t, ms) {
  let el = $('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = t; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms || 1800);
}

/* ---------- scripts (projects) ---------- */
function renameCurrent() {
  promptName('Script name', P.name, v => { P.name = v; $('pjname').textContent = v; saveNow(); });
}
function newScript() {
  closeSheets();
  promptName('New script', 'Untitled script', v => { if (P) saveNow(); const p = makeProject(v); saveIndex(); openProject(p.id); });
}
/* ---------- start screen: shown when no script is open ---------- */
function closeScript() {                 // Save and close
  if (!P) return;
  if (shooting) applyShoot(false);
  saveNow();
  P = null; els = []; page.textContent = ''; cur = 0;
  index.current = null; saveIndex();
  closeSheets(); $('suggest').hidden = true; showTools(false); $('hltoolsbtn').hidden = true;
  if (document.body.classList.contains('fs')) setFS(false);
  showHome();
}
function showHome() {
  const rows = index.list.slice().sort((a, b) => b.updated - a.updated).map(e =>
    '<div class="pjrow"><button class="open" data-id="' + e.id + '">' + esc(e.name) +
    '<small>' + new Date(e.updated).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + '</small></button>' +
    '<button class="pill" data-ren="' + e.id + '">Rename</button><button class="pill danger" data-del="' + e.id + '">Delete</button></div>').join('');
  const box = $('home-list');
  box.innerHTML = rows || '<p style="color:#999">None yet. Start a new script or open a file.</p>';
  box.querySelectorAll('[data-id]').forEach(b => b.onclick = () => openProject(b.dataset.id, true));
  box.querySelectorAll('[data-ren]').forEach(b => b.onclick = () => {
    const e = index.list.find(x => x.id === b.dataset.ren);
    promptName('Rename script', e.name, v => {
      const p = ls.json(PK(e.id), null); if (p) { p.name = v; ls.set(PK(e.id), JSON.stringify(p)); }
      e.name = v; saveIndex(); showHome();
    });
  });
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const e = index.list.find(x => x.id === b.dataset.del);
    ask('Delete "' + esc(e.name) + '" from this device? This cannot be undone. Open it and save a copy as a file first if you might want it.', 'Delete', () => {
      ls.del(PK(e.id));
      index.list = index.list.filter(x => x.id !== e.id); saveIndex();
      showHome();
    });
  });
  $('home-ver').textContent = APP_NAME + ' ' + APP_VER;
  $('home').hidden = false;
}
function openAFile() { closeSheets(); $('filein').value = ''; $('filein').click(); }
$('f-save').onclick = () => { saveNow(); closeSheets(); toast('Saved on this device'); };
$('f-close').onclick = closeScript;
$('f-open').onclick = closeScript;
$('f-new').onclick = newScript;
$('f-openfile').onclick = openAFile;
$('f-rename').onclick = () => { closeSheets(); renameCurrent(); };
$('h-new').onclick = newScript;
$('h-openfile').onclick = openAFile;

$('m-title').onclick = () => {
  closeSheets();
  panel('<h3>Title page</h3><p style="color:#aaa;font-size:13px">Shown on the first page of the PDF when there is a title.</p>' +
    '<label>Title</label><input id="tp-title" value="' + esc(P.title) + '">' +
    '<label>Written by</label><input id="tp-author" value="' + esc(P.author) + '">' +
    '<label>Draft (e.g. First draft)</label><input id="tp-draft" value="' + esc(P.draft) + '">' +
    '<label>Contact</label><textarea id="tp-contact" rows="3">' + esc(P.contact) + '</textarea>',
    [{ label: 'Cancel', cls: '' }, { label: 'Save', cls: 'accent', fn: () => {
      P.title = $('tp-title').value.trim(); P.author = $('tp-author').value.trim();
      P.draft = $('tp-draft').value.trim(); P.contact = $('tp-contact').value.trim(); saveNow();
    } }]);
};
$('m-size').onclick = () => {
  ui.size = ((ui.size || 0) + 1) % 3; saveUI(); applySize(); sizeAll();
  toast(['Small', 'Medium', 'Large'][ui.size] + ' text');
};
function applySize() { document.body.classList.remove('size0', 'size1', 'size2'); document.body.classList.add('size' + (ui.size || 0)); charW = 0; }

/* ---------- files: Fountain (plain text screenplay) and Final Draft (.fdx) ---------- */
function fileName(ext) { return ((P.title || P.name).replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'script') + ext; }
async function giveFile(name, text, mime) {
  if (TRYOUT && window.claude && window.claude.use) {       // the tryout page hands files over through Claude
    try {
      const d = await window.claude.use('downloads');
      if (d) { await d.save({ filename: name, data: new Blob([text], { type: mime }) }); return; }
    } catch (e) { toast('Not saved. Try again, or use Copy as text.', 3000); return; }
  }
  const file = new File([text], name, { type: mime });
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const SCENE_START = /^(INT|EXT|EST|INT\.?\/EXT|INT\/EXT|I\/E)[\.\s]/i;
function toFountain() {
  const out = [];
  if (P.title) {
    out.push('Title: ' + P.title);
    if (P.author) out.push('Credit: Written by', 'Author: ' + P.author);
    if (P.draft) out.push('Draft date: ' + P.draft);
    if (P.contact) out.push('Contact:', ...P.contact.split('\n').map(l => '    ' + l));
    out.push('');
  }
  P.blocks.forEach(b => {
    const x = b.x.replace(/\s+$/, ''); if (!x.trim()) return;
    if (b.t === 'scene') { const u = x.toUpperCase(); out.push('', SCENE_START.test(u) ? u : '.' + u); }
    else if (b.t === 'action') { const caps = x === x.toUpperCase() && /[A-Z]/.test(x); out.push('', (caps || SCENE_START.test(x) || /^[.>@!#=~]/.test(x) ? '!' : '') + x); }
    else if (b.t === 'char') { const u = x.toUpperCase(); out.push('', /[A-Z]/.test(u) ? u : '@' + u); }
    else if (b.t === 'paren') out.push(fixParen(x));
    else if (b.t === 'dial') out.push(x.split('\n').map(l => l.trim() ? l : '  ').join('\n'));
    else if (b.t === 'trans') { const u = x.toUpperCase(); out.push('', /TO:$/.test(u) ? u : '> ' + u); }
  });
  return out.join('\n').replace(/^\n+/, '') + '\n';
}
/* A character line can carry its direction: "WETNAIL (theatrically)" -> WETNAIL + (theatrically).
   V.O., O.S., O.C. and CONT'D stay with the name. */
function splitCue(t) {
  const m = t.match(/^(.*?)\s*(\((?!\s*(?:V\.?O\.?|O\.?S\.?|O\.?C\.?|CONT['’]?D|MORE)\s*\))[^)]*\))\s*$/i);
  if (m && m[1] && /[a-z]/.test(m[2]) && m[1] === m[1].toUpperCase()) return [m[1].trim(), m[2]];
  return [t, ''];
}
function isCueText(t) {
  const name = t.replace(/\([^)]*\)/g, '').trim();
  return name.length > 0 && name.length < 40 && /[A-Z]/.test(name) && name === name.toUpperCase() && !/[.!?,:;]$/.test(name) && !SCENE_START.test(name);
}
/* Plain text laid out with spaces (pasted from a PDF, Word or a .txt): the indent says what each line is */
function looksIndented(text) {
  const ls = text.replace(/\r/g, '').split('\n').filter(l => l.trim());
  return ls.length > 4 && ls.filter(l => /^( {5,}|\t)/.test(l)).length >= ls.length * 0.15;
}
function parsePlain(text) {
  const raw = text.replace(/\r/g, '').replace(/\t/g, '    ').split('\n');
  const L = raw.map(l => ({ d: l.trim() ? l.match(/^ */)[0].length : -1, t: l.trim() }));
  const base = Math.min(...L.filter(x => x.d >= 0).map(x => x.d));
  L.forEach(x => { if (x.d >= 0) x.d -= base; });
  const blocks = [];
  let inSpeech = false, prevBlank = true;
  const push = (t, x) => {
    const last = blocks[blocks.length - 1];
    if (last && last.t === t && !prevBlank && (t === 'action' || t === 'dial' || (t === 'paren' && !/\)$/.test(last.x)))) last.x += ' ' + x;
    else blocks.push({ t, x });
  };
  for (let i = 0; i < L.length; i++) {
    const { d, t } = L[i];
    if (d < 0) { inSpeech = false; prevBlank = true; continue; }
    if (/^\(?CONTINUED:?\)?$/i.test(t) || /^\(MORE\)$/i.test(t) || /^[\d.\s]+$/.test(t) || /^Page\s*\d+$/i.test(t)) continue;
    let nx = null; for (let k = i + 1; k < L.length; k++) { if (L[k].d >= 0) { nx = L[k]; nx.gap = k > i + 1; break; } }
    const slug = t.replace(/^\d+[A-Z]?\.?\s+/, '').replace(/\s+\d+[A-Z]?\.?$/, '');
    if (d < 5 && SCENE_START.test(slug)) { blocks.push({ t: 'scene', x: slug }); inSpeech = false; prevBlank = false; continue; }
    if ((TRANS_WORDS.test(t) && d >= 5) || (t === t.toUpperCase() && d >= 30 && /(:|\.)$/.test(t))) {
      blocks.push({ t: 'trans', x: fixTrans(t) }); inSpeech = false; prevBlank = false; continue;
    }
    if (d >= 5 && isCueText(t) && nx && !nx.gap && nx.d >= 5) {      // a name, with the speech right under it
      const [name, par] = splitCue(t);
      blocks.push({ t: 'char', x: name }); if (par) blocks.push({ t: 'paren', x: par });
      inSpeech = true; prevBlank = false; continue;
    }
    if (inSpeech && d >= 5) {
      const last = blocks[blocks.length - 1];
      if (/^\(/.test(t) || (last.t === 'paren' && !/\)$/.test(last.x))) push('paren', t);
      else push('dial', t);
      prevBlank = false; continue;
    }
    inSpeech = false;
    push('action', t); prevBlank = false;
  }
  return { meta: {}, blocks };
}
function parseFountain(text) {
  if (looksIndented(text)) return parsePlain(text);
  text = text.replace(/\r\n?/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\[\[[\s\S]*?\]\]/g, '');
  const lines = text.split('\n'), meta = {}, blocks = [];
  let i = 0;
  if (/^(title|credit|author|authors|source|draft date|date|contact|copyright|notes|revision)\s*:/i.test(lines[0] || '')) {   // title page
    let key = null;
    for (; i < lines.length && lines[i].trim(); i++) {
      const m = lines[i].match(/^([A-Za-z][A-Za-z ]*):\s*(.*)$/);
      if (m && !/^\s/.test(lines[i])) { key = m[1].toLowerCase(); meta[key] = m[2].trim(); }
      else if (key) meta[key] = (meta[key] ? meta[key] + '\n' : '') + lines[i].trim();
    }
  }
  const blank = k => k < 0 || k >= lines.length || !lines[k].trim();
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t || /^#/.test(t) || /^=(?!==)/.test(t) || /^===+$/.test(t)) { i++; continue; }
    const pb = blank(i - 1), nb = blank(i + 1);
    if (pb && (/^\.[^.]/.test(t) || SCENE_START.test(t))) {
      blocks.push({ t: 'scene', x: t.replace(/^\./, '').replace(/\s*#[^#]*#\s*$/, '') }); i++; continue;
    }
    if (pb && nb && ((/TO:$/.test(t) && t === t.toUpperCase()) || (/^>/.test(t) && !/<$/.test(t)))) {
      blocks.push({ t: 'trans', x: t.replace(/^>\s*/, '') }); i++; continue;
    }
    if (pb && !nb && !/^!/.test(t) && (/^@/.test(t) || (t === t.toUpperCase() && /[A-Z]/.test(t)))) {
      blocks.push({ t: 'char', x: t.replace(/^@/, '').replace(/\s*\^$/, '') }); i++;
      while (i < lines.length && (lines[i].trim() || lines[i] === '  ')) {
        const l = lines[i].trim();
        if (/^\(.*\)$/.test(l)) blocks.push({ t: 'paren', x: l });
        else {
          const last = blocks[blocks.length - 1];
          if (last.t === 'dial') last.x += '\n' + l; else blocks.push({ t: 'dial', x: l });
        }
        i++;
      }
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim()) { para.push(lines[i].replace(/^!/, '').replace(/^\s*>\s*(.*?)\s*<\s*$/, '$1')); i++; }
    blocks.push({ t: 'action', x: para.join('\n') });
  }
  return { meta, blocks };
}
/* ---------- reading a screenplay PDF ----------
   A PDF only has text placed on a page. Screenplays use standard indents, so each line's type is worked out
   from how far in it starts, measured from the scene headings: action 0in, dialogue 1in, (parenthetical) 1.6in,
   CHARACTER 2.2in, TRANSITION far right. Margin numbers, page numbers, (MORE) and CONTINUED are dropped. */
function loadPdfLib() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  return new Promise((res, rej) => {
    const sc = document.createElement('script'); sc.src = 'pdf.js';
    sc.onload = () => res(window.pdfjsLib); sc.onerror = () => rej(new Error('load'));
    document.head.appendChild(sc);
  });
}
const PDF_SLUG = /^(INT|EXT|EST|INT\.?\/EXT|EXT\.?\/INT|I\/E)[.\s]/i;
// transitions, with or without the colon
const TRANS_WORDS = /^(CUT TO|SMASH CUT TO|MATCH CUT TO|JUMP CUT TO|HARD CUT TO|DISSOLVE TO|FADE TO BLACK|FADE OUT|FADE IN|CUT TO BLACK|WIPE TO|IRIS OUT|INTERCUT)\b[^a-z]*$/;
const fixTrans = t => TRANS_WORDS.test(t) && !/[:.]$/.test(t) ? t + (/^(FADE (OUT|TO BLACK)|CUT TO BLACK)/.test(t) ? '.' : ':') : t;
async function parsePDF(buf) {
  const lib = await loadPdfLib();
  lib.GlobalWorkerOptions.workerSrc = 'pdf.worker.js';
  const pdf = await lib.getDocument({ data: buf }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const tc = await (await pdf.getPage(p)).getTextContent(), rows = [];
    tc.items.forEach(it => {
      if (!it.str) return;
      const y = it.transform[5];
      let row = rows.find(r => Math.abs(r.y - y) < 3);
      if (!row) { row = { y, parts: [] }; rows.push(row); }
      row.parts.push({ x: it.transform[4], w: it.width || 0, s: it.str });
    });
    rows.sort((a, b) => b.y - a.y);
    rows.forEach(r => {
      r.parts.sort((a, b) => a.x - b.x);
      // join pieces into words, keeping each word's position
      const words = [];
      r.parts.forEach(pt => {
        const last = words[words.length - 1];
        if (last && !pt.s.trim()) { last.gap = true; return; }
        if (last && !last.gap && pt.x - (last.x + last.w) < 1.5) { last.s += pt.s; last.w = pt.x + pt.w - last.x; }
        else {
          const lead = pt.s.match(/^ */)[0].length, cw = pt.s.length ? pt.w / pt.s.length : 7.2;
          words.push({ x: pt.x + lead * cw, w: pt.w - lead * cw, s: pt.s.trimStart(), gap: false });
        }
      });
      r.words = words.filter(w => w.s.trim());
    });
    pages.push(rows.filter(r => r.words.length));
  }
  const isNum = s => /^\d+[A-Z]?\.?\*?$/.test(s.trim());
  const txt = ws => ws.map(w => w.s.trim()).join(' ').replace(/\s+/g, ' ').trim();
  // where action and scene headings start
  const slugX = [];
  pages.forEach(rows => rows.forEach(r => {
    const ws = r.words.slice(); while (ws.length > 1 && isNum(ws[0].s)) ws.shift();
    if (PDF_SLUG.test(txt(ws))) slugX.push(ws[0].x);
  }));
  let ax;
  if (slugX.length) ax = slugX.sort((a, b) => a - b)[Math.floor(slugX.length / 2)];
  else {
    const count = {};
    pages.forEach(rows => rows.forEach(r => { const k = Math.round(r.words[0].x / 4) * 4; count[k] = (count[k] || 0) + 1; }));
    ax = Math.min(...Object.keys(count).filter(k => count[k] >= 3).map(Number));
    if (!isFinite(ax)) ax = 108;
  }
  const IN = 72;
  // title page: a first page with no scene heading and no speech
  let meta = {}, start = 0;
  if (pages.length > 1 && !pages[0].some(r => PDF_SLUG.test(txt(r.words.filter(w => !isNum(w.s)))))) {
    const lines = pages[0].map(r => txt(r.words));
    meta.title = lines[0] || '';
    const by = lines.findIndex(l => /^(written\s+)?by$/i.test(l));
    if (by >= 0 && lines[by + 1]) meta.author = lines[by + 1];
    start = 1;
  }
  const blocks = [];
  let contSpeech = false, inSp = false;
  for (let p = start; p < pages.length; p++) {
    const rows = pages[p];
    const gaps = []; for (let k = 1; k < rows.length; k++) gaps.push(rows[k - 1].y - rows[k].y);
    gaps.sort((a, b) => a - b);
    const base = gaps.length ? gaps[Math.floor(gaps.length * 0.3)] : 12;
    let prevY = null, firstOnPage = true;
    const firstX = r => { const ws = r.words.filter((w, k) => !(k < r.words.length - 1 && isNum(w.s) && w.x < ax - 8)); return ws[0].x; };
    rows.forEach((r, ri) => {
      let ws = r.words.slice();
      // margin numbers: left of the text, or far right
      while (ws.length > 1 && isNum(ws[0].s) && ws[0].x < ax - 8) ws.shift();
      while (ws.length > 1 && isNum(ws[ws.length - 1].s) && ws[ws.length - 1].x > ax + 4.6 * IN) ws.pop();
      while (ws.length > 1 && /^\*+$/.test(ws[ws.length - 1].s.trim())) ws.pop();
      let t = txt(ws);
      if (!t || isNum(t) && ws[0].x < ax - 8) return;
      // a line of only numbers is a page number, unless it sits inside a speech (e.g. "...since" / "1987.")
      const inSpeechLine = inSp && prevY !== null && prevY - r.y <= base * 1.5 && Math.abs((ws[0].x - ax) / IN - 1) < 0.35;
      if ((/^[\d.\s]+$/.test(t) && !inSpeechLine) || /^\(?CONTINUED:?\)?(\s*\(\d+\))?$/i.test(t) || /^\(MORE\)$/i.test(t)) return;
      if (/^Page\s*\d+\.?$/i.test(t) || (/ · /.test(t) && /\bPage\s*\d+$/i.test(t))) return;
      if (/ · .*\d{1,2}\/\d{1,2}\/\d{2,4}/.test(t)) return;          // ScriptWriter page header
      const d = (ws[0].x - ax) / IN, right = ws[ws.length - 1].x + ws[ws.length - 1].w;
      const upper = isCueText(t) || (t === t.toUpperCase() && /[A-Z]/.test(t));
      const nxr = rows[ri + 1], nd = nxr ? (firstX(nxr) - ax) / IN : -1, nGap = !nxr || r.y - nxr.y > base * 1.5;
      let type;
      if (TRANS_WORDS.test(t) && d >= 1.5) type = 'trans';
      else if (d >= 0.5 && isCueText(t) && !nGap && nd >= 0.5 && d >= nd - 0.05 && !PDF_SLUG.test(t)) type = 'char';   // a name with its speech right under it
      else if (d < 0.5 && PDF_SLUG.test(t.replace(/^\d+[A-Z]?\.?\s+/, ''))) { type = 'scene'; t = t.replace(/^\d+[A-Z]?\.?\s+/, '').replace(/\s+\d+[A-Z]?\.?$/, ''); }
      else if (upper && (d > 3.4 || (d > 2.6 && right > ax + 5.4 * IN)) && /(:|\.)$/.test(t)) type = 'trans';
      else if (d < 0.5) type = 'action';
      else if (d < 1.35 && !/^\(/.test(t)) type = 'dial';
      else if (d < 2.0 || /^\(/.test(t)) type = 'paren';
      else if (upper) type = 'char';
      else type = 'dial';
      const gapBefore = prevY !== null && prevY - r.y > base * 1.5;
      prevY = r.y;
      const last = blocks[blocks.length - 1];
      // inside a speech, an indented line is dialogue, or a (direction) while its bracket is open
      if (gapBefore || type === 'scene' || type === 'action' || type === 'trans') inSp = false;
      if (inSp && type !== 'char' && d >= 0.5) type = (/^\(/.test(t) || (last && last.t === 'paren' && !/\)$/.test(last.x))) ? 'paren' : 'dial';
      if (type === 'char') inSp = true;
      // a speech carried over to a new page: "NAME (CONT'D)" is dropped and the speech continues
      if (type === 'char' && firstOnPage) {
        const m = t.match(/^(.*?)\s*\(CONT['’]?D\)$/i);
        if (m && last && (last.t === 'dial' || last.t === 'paren')) {
          let k = blocks.length - 1; while (k >= 0 && blocks[k].t !== 'char') k--;
          if (k >= 0 && baseName(blocks[k].x) === baseName(m[1])) { contSpeech = true; firstOnPage = false; return; }
        }
      }
      firstOnPage = false;
      if (contSpeech && (type === 'dial' || type === 'paren')) { contSpeech = false; if (last.t === type) { last.x += ' ' + t; return; } }
      contSpeech = false;
      if (last && last.t === type && !gapBefore && type !== 'char' && type !== 'scene' && type !== 'trans' && !(type === 'paren' && /\)$/.test(last.x))) { last.x += (type === 'action' ? '\n' : ' ') + t; return; }
      if (type === 'trans') t = fixTrans(t);
      if (type === 'char') { const [name, par] = splitCue(t); blocks.push({ t: 'char', x: name }); if (par) blocks.push({ t: 'paren', x: par }); return; }
      blocks.push({ t: type, x: t });
    });
  }
  // action lines wrapped by the page join back into sentences
  blocks.forEach(b => { if (b.t === 'action') b.x = b.x.replace(/([^.!?:])\n(?=[a-z(])/g, '$1 ').replace(/\n/g, ' ').replace(/\s+/g, ' ').trim(); });
  return { meta, blocks };
}
function parseFDX(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('bad fdx');
  const content = [...doc.documentElement.children].find(c => c.tagName === 'Content');
  if (!content) throw new Error('no content');
  const map = { 'Scene Heading': 'scene', 'Action': 'action', 'General': 'action', 'Character': 'char', 'Parenthetical': 'paren',
    'Dialogue': 'dial', 'Transition': 'trans', 'Shot': 'action' };
  const blocks = [];
  [...content.getElementsByTagName('Paragraph')].filter(p => !p.getElementsByTagName('Paragraph').length).forEach(p => {
    const x = [...p.getElementsByTagName('Text')].map(t => t.textContent).join('');
    if (!x.trim()) return;
    blocks.push({ t: map[p.getAttribute('Type')] || 'action', x });
  });
  let title = '';
  const tp = doc.getElementsByTagName('TitlePage')[0];
  if (tp) { const first = [...tp.getElementsByTagName('Text')].map(t => t.textContent.trim()).find(Boolean); if (first) title = first; }
  return { meta: { title }, blocks };
}
function toFDX() {
  const x = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const T = { scene: 'Scene Heading', action: 'Action', char: 'Character', paren: 'Parenthetical', dial: 'Dialogue', trans: 'Transition' };
  const paras = [];
  P.blocks.forEach(b => {
    if (!b.x.trim()) return;
    const txt = UPPER[b.t] ? b.x.toUpperCase() : (b.t === 'paren' ? fixParen(b.x) : b.x);
    txt.split('\n').filter(l => l.trim()).forEach(l => paras.push('    <Paragraph Type="' + T[b.t] + '">\n      <Text>' + x(l) + '</Text>\n    </Paragraph>'));
  });
  const tp = P.title ? '  <TitlePage>\n    <Content>\n' + [P.title.toUpperCase(), '', 'Written by', P.author, '', P.draft, P.contact].filter(v => v != null)
    .join('\n').split('\n').map(l => '      <Paragraph Alignment="Center">\n        <Text>' + x(l) + '</Text>\n      </Paragraph>').join('\n') +
    '\n    </Content>\n  </TitlePage>\n' : '';
  return '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<FinalDraft DocumentType="Script" Template="No" Version="5">\n  <Content>\n' +
    paras.join('\n') + '\n  </Content>\n' + tp + '</FinalDraft>\n';
}
$('f-savefile').onclick = () => { closeSheets(); saveNow(); giveFile(fileName('.fountain'), toFountain(), 'text/plain'); };
$('f-fdx').onclick = () => { closeSheets(); saveNow(); giveFile(fileName('.fdx'), toFDX(), 'application/xml'); };
$('filein').onchange = async () => {
  const f = $('filein').files[0]; if (!f) return;
  let got;
  try {
    if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
      toast('Reading the PDF...', 20000);
      got = await parsePDF(new Uint8Array(await f.arrayBuffer()));
    } else {
      const text = await f.text();
      got = /\.fdx$/i.test(f.name) || /<FinalDraft/.test(text.slice(0, 500)) ? parseFDX(text) : parseFountain(text);
    }
  }
  catch (e) { toast('Could not read that file.', 3000); return; }
  if (!got.blocks.length) { toast(/\.pdf$/i.test(f.name) ? 'No text found. A scanned PDF is only pictures, with no text to read.' : 'No script found in that file.', 4000); return; }
  const m = got.meta;
  const name = m.title || f.name.replace(/\.[^.]+$/, '');
  if (P) saveNow();
  const p = makeProject(name, got.blocks, { title: m.title || '', author: m.author || m.authors || '', draft: m['draft date'] || '', contact: m.contact || '' });
  saveIndex(); openProject(p.id);
  toast('Opened as a new script: ' + name, 3000);
};

/* ---------- PDF (print, then Save as PDF) ---------- */
function makePdf() {
  saveNow();
  const n = numbers(), parts = [];
  const stamp = new Date().toLocaleString([], { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  if (P.title) {
    parts.push('<div class="p-page p-title"><div class="tt">' + esc(P.title) + '</div>' +
      (P.author ? '<div class="by">Written by</div><div class="by" style="margin-top:12pt">' + esc(P.author) + '</div>' : '') +
      '<div class="contact">' + esc(P.contact) + '</div><div class="draft">' + esc(P.draft) + '</div></div>');
  }
  paginate().forEach((pg, k) => {
    let h = '<div class="p-page"><div class="p-head"><span class="p-stamp">' + esc((P.title || P.name) + '  ·  ' + stamp) +
      '</span><span class="p-no">Page <span class="circ">' + (k + 1) + '</span></span></div>';
    pg.parts.forEach(part => {
      h += '<div class="p-unit" style="margin-top:' + (part.gap * 12) + 'pt">';
      part.items.forEach((it, j) => {
        const first = j === 0 && part.items[0].i === part.u.first && it.i >= 0;
        let num = '';
        if (first && it.t === 'char') num = '<span class="pn">' + n[it.i] + '</span>';
        if (first && it.t === 'scene') num = '<span class="pn">' + n[it.i] + '</span><span class="pn r">' + n[it.i] + '</span>';
        h += '<div class="p-' + it.t + '">' + num + esc(it.rows.join('\n')) + '</div>';
      });
      h += '</div>';
    });
    parts.push(h + '</div>');
  });
  $('print').innerHTML = parts.join('');
  $('printhead').textContent = '';
  const oldTitle = document.title;
  document.title = fileName('').trim() + ' ' + stamp.replace(/[/:]/g, '-').replace(/,/g, '');
  setTimeout(() => { window.print(); document.title = oldTitle; }, 50);
}

/* ---------- how to use, licence ---------- */
const HOW = `SHOOT (logging takes on set)
- Tap SHOOT. The script locks and the writing tools go away.
- The left side of the script scrolls, the right side draws.
- After each take, pull your finger down the right side through the words just said. Then tap GOOD or NO GOOD.
- Too long for one screen? Lift your finger, scroll on the left, and carry on drawing on the right. It stays one line until you tap GOOD or NO GOOD.
- Going again on the same lines? Tap SAME AGAIN, then GOOD or NO GOOD.
- Drawn too far? Drag the yellow handle at the end of the line back up. The ring at the top moves the start.
- Press and hold any line, or its number, to edit it later: the handles come back, and - and + change the take number. New takes count on from the last one. Tap DONE.
- Drawn it wrong? Rub out. Tap any line to see when it was logged, change it, or add a note. SPEAK turns what you say into the note. It uses the browser's own speech recognition, which needs signal on most phones and may send the sound to Google, Microsoft or Apple to turn it into words.
- A speech number turns green when a GOOD take covers the whole speech.
- TIME NOTE, the pink button at the top: tap it for any sound you will need to find later (a wild track, a door slam, a tap running, an oven ping). It keeps the time you tapped it. Then SPEAK or type what it is.
- On a two-person scene, tap a line and tap a name (e.g. DOREEN): the line stays solid through her speeches and turns dashed through the others'. Tap as many names as are in shot, e.g. both on a sofa. SAME AGAIN keeps the names; tap a name again to take it off.
- The quick buttons start with the script's character names, then CU, MID, WIDE, 2-SHOT, BAG, DRONE, POCKET-4, ESTABLISHING. Each script keeps its own: + Add a button, or press and hold one to remove it. A 2-SHOT take is drawn as a double line. SAME AGAIN keeps the shot type and the names.
- LINK (in the ... menu, and on the start screen): one phone SHOWs a QR code, the other SCANs it. Start of day: the director shows, the script supervisor scans, and the script arrives. Dinner or wrap: swap round to bring the takes back. No signal needed. Timecode photos stay on the phone that took them; typed numbers travel, and SHOW warns you if any photo still needs its numbers typed.
- Wild track or ADR: draw a line through the part of the script it's for, tap the line and tap Wild track or ADR, so it can be found later. Wild track lines turn pink, ADR lines orange.
- ... > Timecode and Time Notes: photograph the timecode at the start of the day and again at the end. The app reads the numbers; check them and tap Save. That lines the phone's clock up with the kit, so every take and Time Note gets its timecode. Your Time Notes are listed there too.
- ... > Save the shoot log makes the file used to find the clips in Resolve.
- ... > Back to writing unlocks the script. Lines stay with their words if the script changes.

Typing
- Everything is done with Enter. After a line with words in it, Enter starts a new line of the obvious type:
  Scene heading > Action, Action > Action, Character > Dialogue, Dialogue > the next Character, Transition > Scene heading.
- After dialogue, the other person in the conversation is filled in for you (highlighted). Enter takes it and goes to their dialogue.
  To pick someone else, type over it or tap a name above the buttons. Backspace clears it; then Enter steps on to Action.
- Press Enter again on the empty line to step to the next most likely type:
  after Dialogue: Character > Action > Transition (CUT TO:) > Scene heading > Dialogue, then round again.
  after Action: Action > Character > Transition > Scene heading > Dialogue.
  after Character: Dialogue > Action > Character > Transition > Scene heading.
- On CUT TO:, Enter keeps it and starts a Scene heading. Press Enter again on that empty heading if you did not want the CUT TO: (it goes).
- Tab changes the line you are on: Action > Character > Transition > Scene. In dialogue, Tab switches Dialogue / (Parenthetical).
- Type ( at the start of dialogue for a parenthetical.
- Shift+Enter makes a new line inside Action.
- Backspace at the start of a line joins it to the line above.
- On a phone or iPad, use the buttons along the bottom to change a line.
- Keyboard: Ctrl+1 to Ctrl+6 = Scene, Action, Character, Paren, Dialogue, Trans. Ctrl+Z undo, Ctrl+Y redo, Ctrl+P PDF.

Suggestions
- Character names you have used pop up above the buttons. Tap one, or press Enter or Tab to take the yellow one.
- Scene headings offer INT. / EXT., places you have used, and DAY / NIGHT.

Spelling and capitals
- When you finish a word that is not in the British dictionary, fixes pop up above the buttons (the most likely first). Tap one to swap it in.
- Add puts the word in your own word list on this device, so it is not flagged again. Character names and places in scene headings are never flagged.
- Leave a dialogue or action line without a full stop and one is put in for you (not if it already ends with . ! ? , - ... or a quote).
- Dialogue and action get a capital letter at the start and after . ! or ? (not after ...), and i on its own becomes I.

Scenes
- Scenes (top left) lists every scene as a cell with its number, page and first line. Tap one to go there.
- Drag the hand to move a scene up or down. The whole scene moves, and scene numbers, speech numbers and pages update. Undo puts it back.

Highlight
- The Highlight button (top bar) shows or hides all your highlights.
- While they are showing, tap the pencil next to it for Pen and Eraser (they stay tucked away otherwise). Pen: drag on the page; the line is always straight, across or down, whichever way you move most. Eraser: rub over lines, or tap one, to remove them. Undo works too.
- Tap the yellow tool again (or the pencil) to put them away and go back to typing.
- Each line is fixed to the script line where it starts, so it moves with the text. Highlights show on screen (not in the PDF yet).

Phone and full screen
- When the phone keyboard is up, the bars slim down and the highlight tools hide, to give the page more room.
- ... > Full screen hides the top bar (and the phone's own bars where it can). Only Undo and Exit full screen stay, top right.

Pages
- Page numbers show as Page with the number in a circle, top right, on screen and in the PDF. Both break in the same places.
- A speech is kept together on one page, and a scene heading is never left at the bottom of a page.

Numbers
- Every speech is numbered 1, 2, 3 ... through the whole script. Scenes are numbered too.
- They update by themselves as you write. You never renumber anything.
- If the script changes after you loaded it into Lined Script, make a new PDF and load that.

Files
- Tap the script name at the top for the File menu: Save, Save and close, Open another script, New script, Open a file.
- Save and close takes you to the start screen, with all the scripts on this device and big New script and Open a file buttons.
- Open a file reads PDF scripts (Final Draft, ScriptWriter and most others), Final Draft .fdx and Fountain. It always opens as a new script; the file itself is not changed.
- A PDF is read by where each line sits on the page, so check it after opening. A scanned PDF is only pictures and cannot be read.

Saving
- Everything saves on this device as you type.
- Save a copy as a file makes a .fountain file (plain text screenplay, opens in most script apps) to back up or move to another device.
- Export for Final Draft makes an .fdx file.
- PDF opens the print window: choose Save as PDF, paper A4, margins Default, no headers and footers. The date and time are on every page.`;
const TERMS = `ScriptWriter licence

Copyright (c) 2026 John Stockton (GitHub: johnstocktonnudge-glitch). All rights reserved except as stated here.

1. Free to use. You may use ScriptWriter for any purpose, personal or commercial, including on paid film, video or other client work, free of charge.

2. Not for sale. You may not sell, resell, rent, lease or sublicense ScriptWriter, or any copy or modified version of it. You may not put it inside anything you charge for (an app store listing, a paid bundle, a paid course or a subscription). Using it while you work for paying clients is fine. Charging for the app itself is not.

3. Sharing. You may share a link to ScriptWriter, or pass on an unmodified copy, free of charge, as long as this licence and the copyright notice stay with it.

4. Changes. You may change a copy for your own use. You may not publish or distribute changed versions without written permission.

5. Ownership. John Stockton owns ScriptWriter, its name, its icons and its design. This licence does not transfer ownership or any other right to you. You may not claim it as your own, remove the notices, or register or claim ownership of it or its name.

6. No warranty. ScriptWriter is provided "as is", with no promise that it will work, be error free, or keep your data safe. You download and use ScriptWriter entirely at your own risk. To the fullest extent the law allows, the owner is not liable for any loss or damage of any kind from downloading, installing or using it, including damage to or problems with your phone, tablet, computer, other equipment or files, and lost scripts, data, time or money. Nothing here limits any liability that the law does not allow to be limited. Back up your work with Save a copy as a file.

7. Privacy. Your scripts stay on your own device. The app collects nothing. When online it loads its own files and checks for updates.

8. Other people's code and data. The code in this app was written for it, apart from the PDF reader (pdf.js and pdf.worker.js), which is by Mozilla and keeps its own licence, Apache License 2.0, with its notices at the top of those files. The spelling word list (words.js) is made from the SCOWL en_GB Hunspell dictionary by Kevin Atkinson (wordlist.sourceforge.net, free licence, notices kept), put in order of use with FrequencyWords by Hermit Dave (OpenSubtitles 2018, CC BY-SA 4.0). That word list file stays under those terms; this licence covers ScriptWriter itself.

9. Ending. If you break these terms, your permission to use ScriptWriter ends. This licence is governed by the law of England and Wales.`;
$('m-how').onclick = () => { closeSheets(); panel('<h3>How to use</h3><pre>' + esc(HOW) + '</pre>'); };
$('m-about').onclick = () => { closeSheets(); panel('<pre>' + esc(APP_NAME + ' ' + APP_VER + '\n\n' + TERMS) + '</pre>'); };

/* ---------- updates ---------- */
$('ver').textContent = APP_NAME + ' ' + APP_VER;
if (TRYOUT) ['pdf', 'm-pdf', 'm-update', 'm-fs'].forEach(id => { $(id).hidden = true; });      // these cannot work on the tryout page
$('m-update').onclick = async () => {
  const m = $('update-msg');
  m.textContent = 'Checking...';
  try {
    const r = await fetch('app.js?nocache=' + Date.now(), { cache: 'no-store' });
    const found = (await r.text()).match(/APP_VER\s*=\s*'([^']+)'/);
    if (!found || found[1] === APP_VER) { m.textContent = 'Up to date (' + APP_VER + ')'; return; }
    saveNow();
    m.textContent = 'Downloading ' + found[1] + '...';
    // The service worker fetches the new version as a whole; the saved copy stays until it has fully arrived.
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
    if (!reg) { location.replace(location.pathname + '?v=' + encodeURIComponent(found[1]) + '&t=' + Date.now()); return; }
    // the phone may have fetched the new version by itself already: then just open it
    const ready = async () => { try { const hit = await caches.match('app.js'); return !!hit && (await hit.text()).includes("APP_VER = '" + found[1] + "'"); } catch (e) { return false; } };
    if (!reg.installing && await ready()) { location.replace(location.pathname + '?v=' + encodeURIComponent(found[1]) + '&t=' + Date.now()); return; }
    const oldActive = reg.active;
    const done = new Promise((res, rej) => {
      navigator.serviceWorker.addEventListener('controllerchange', () => res(), { once: true });
      const poll = setInterval(async () => { if ((reg.active && reg.active !== oldActive && reg.active.state === 'activated') || (!reg.installing && await ready())) { clearInterval(poll); res(); } }, 500);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (w) w.addEventListener('statechange', () => { if (w.state === 'redundant' && reg.active === oldActive) rej(new Error('install failed')); });
      });
      setTimeout(() => rej(new Error('timeout')), 60000);
    });
    try { await reg.update(); await done; }
    catch (e) { m.textContent = 'Download failed - still on ' + APP_VER + '. Try again with a better signal.'; return; }
    location.replace(location.pathname + '?v=' + encodeURIComponent(found[1]) + '&t=' + Date.now());
  } catch (e) { m.textContent = 'Cannot check (offline?)'; }
};
if (!TRYOUT && 'serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------- on-screen keyboard: keep the buttons above it (iPhone / iPad) ---------- */
if (window.visualViewport) {
  const vv = window.visualViewport;
  const kb = () => document.body.style.setProperty('--kb', Math.max(0, window.innerHeight - vv.height - vv.offsetTop) + 'px');
  vv.addEventListener('resize', kb); vv.addEventListener('scroll', kb);
}
/* Phone keyboard up? (the visible area shrinks a lot) - then slim everything down */
let fullH = 0;
function kbCheck() {
  const h = window.visualViewport ? Math.min(window.innerHeight, window.visualViewport.height) : window.innerHeight;
  fullH = Math.max(fullH, h);
  const up = matchMedia('(pointer: coarse)').matches && h < fullH * 0.75;
  if (up !== document.body.classList.contains('kb')) { document.body.classList.toggle('kb', up); requestAnimationFrame(centerCaret); }
}
addEventListener('resize', kbCheck);
if (window.visualViewport) window.visualViewport.addEventListener('resize', kbCheck);
addEventListener('orientationchange', () => { fullH = 0; setTimeout(kbCheck, 400); });

/* Full screen: no top bar, and the phone's own bars hidden where the browser allows */
function setFS(on) {
  document.body.classList.toggle('fs', on);
  $('fsbar').hidden = !on;
  closeSheets();
  try {
    if (on && !document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  } catch (e) {}
  setTimeout(() => { fullH = 0; kbCheck(); queueHL(); requestAnimationFrame(centerCaret); }, 300);
}
$('m-fs').onclick = () => setFS(true);
$('fs-exit').onclick = () => setFS(false);
$('fs-undo').addEventListener('pointerdown', e => e.preventDefault());
$('fs-exit').addEventListener('pointerdown', e => e.preventDefault());
$('fs-undo').onclick = undo;
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('fs')) setFS(false); });
addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });

/* ---------- start ---------- */
const SAMPLE = `INT. CHIP SHOP - NIGHT

A wet Tuesday. DOREEN, 60s, wipes a counter that is already clean. KEITH, 40s, drips in the doorway.

DOREEN
We're closed.

KEITH
The sign says open.

DOREEN
The sign's been saying that since 1987.

Keith turns the sign round. It says open on the back as well.

KEITH
Any chance of a fishcake?

DOREEN
(not looking up)
There's one left. It's been in there since the football.

KEITH
Which match?

DOREEN
Which decade, love.

She drops it on the scales. The needle does not move.

KEITH
Is that bad?

DOREEN
It's not good. One pound twenty. Salt and vinegar's extra.

CUT TO:

EXT. SEAFRONT - NIGHT

Keith on a bench, rain coming in sideways. He bites the fishcake. Something cracks.

KEITH
(mouth full)
Lovely.

A SEAGULL lands next to him and looks at the fishcake. It thinks better of it and leaves.

KEITH
Please yourself.

DOREEN (O.S.)
You forgot your fork!

KEITH
I don't think a fork's going to help, Doreen.
`;
function startup() {
  if (TRYOUT && !ls.get('scriptwriter.sampled')) {          // first time on the tryout page: a made-up script, open in SHOOT
    ls.set('scriptwriter.sampled', '1');
    const p = makeProject('The Last Fishcake (sample)', parseFountain(SAMPLE).blocks, { shooting: true });
    index.current = p.id; saveIndex();
  }
  index.list = index.list.filter(e => ls.get(PK(e.id)));
  saveIndex();
  if (index.current && index.list.find(e => e.id === index.current)) openProject(index.current, true);
  else showHome();
}
function go() {                          // called by index.html once shoot.js has loaded too
  applySize();
  kbCheck();
  startup();
  setTimeout(loadWords, 800);
}
