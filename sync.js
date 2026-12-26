/* ScriptWriter - LINK: pass the script and the takes from one phone to another with QR codes. No signal, Bluetooth or account needed.
   Morning: the director taps LINK > SHOW, the script supervisor taps LINK > SCAN and points her camera at it. The script arrives.
   Dinner: she shows, he scans. Her takes come into his copy.
   What is shown: the whole script (with its hidden line ids, so takes land on the same words) and every take and timecode reading.
   What the scanning phone does with it:
   - script: added if it is new to this phone; replaced only if the one shown was changed more recently than this phone's copy
   - takes: new ones added, changed ones updated (the most recently changed copy wins), rubbed-out ones removed
   Timecode photos are too big for QR codes and stay on the phone that took them; their typed numbers do travel. */
'use strict';
const LINK_TAG = 'SWL1', LINK_TAG2 = 'SWL2', CHUNK = 420, FRAME_MS = 300;
let linkCam = null, linkLoop = null, linkShow = null, linkLock = null;

/* ---------- small helpers ---------- */
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
const toB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
// packing and unpacking use fflate.js, which comes with the app, so older phones work too
const squash = async text => (await loadLib('fflate.js', 'fflate')).deflateSync(new TextEncoder().encode(text), { level: 9 });
const unsquash = async u8 => (await loadLib('fflate.js', 'fflate')).inflateSync(u8);
function loadLib(src, name) {            // the QR code files only load when LINK is used
  if (window[name]) return Promise.resolve(window[name]);
  return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = () => ok(window[name]); s.onerror = no; document.head.appendChild(s); });
}

/* ---------- the script's own change time, so an older copy never replaces a newer one ---------- */
const scriptOf = p => p.blocks.filter(b => b.x.trim() || b.t === 'scene').map(b => [b.t, b.x, b.id]);
function scriptStamp(p) {                // changes only when the words of the script change
  const h = hashStr(JSON.stringify(scriptOf(p)));
  if (p.scriptHash !== h) { p.scriptHash = h; p.scriptAt = Date.now(); }
  return p.scriptAt;
}

/* ---------- what is shown ---------- */
/* Two sets of codes go round together: 'a' = the takes plus a note of which script, 'b' = the script itself.
   The 'a' codes come round between every few 'b' codes, so a phone that already has the script finishes as soon as it has them. */
async function packBody(obj) { return 'z' + toB64(await squash(JSON.stringify(obj))); }
function cut(body, part, id) { const n = Math.max(1, Math.ceil(body.length / CHUNK)), out = []; for (let i = 0; i < n; i++) out.push([LINK_TAG2, id, part, i + 1, n, body.slice(i * CHUNK, (i + 1) * CHUNK)].join('|')); return out; }
async function linkFrames() {
  commit && commit();
  const s = SH(), at = scriptStamp(P), b = scriptOf(P); saveNow();
  const a = { v: 2, p: { id: P.id, name: P.name, title: P.title || '', author: P.author || '', at, h: hashStr(JSON.stringify(b)) },
    s: { takes: s.takes, tc: s.tc.map(x => { const y = Object.assign({}, x, { pic: false, from: x.pic ? 1 : 0 }); delete y.guess; delete y.reading; delete y.unsure; return y; }), notes: s.notes || [], gone: s.gone || [], fps: s.fps, fpsSet: !!s.fpsSet, quick: s.quick } };
  const id = Math.random().toString(36).slice(2, 6), A = cut(await packBody(a), 'a', id), B = cut(await packBody(b), 'b', id), out = [];
  for (let k = 0; k < B.length; k += 3) out.push(...A, ...B.slice(k, k + 3));
  return { frames: out, codes: A.length + B.length };
}
function drawQR(cv, text) {
  const q = qrcode(0, 'L'); q.addData(text, 'Byte'); q.make();
  const m = q.getModuleCount(), quiet = 4, size = cv.width, cell = size / (m + quiet * 2), g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, size, size); g.fillStyle = '#000';
  for (let r = 0; r < m; r++) for (let c = 0; c < m; c++) if (q.isDark(r, c)) g.fillRect(Math.floor((c + quiet) * cell), Math.floor((r + quiet) * cell), Math.ceil(cell), Math.ceil(cell));
}
function untypedTc() { return P && P.shoot ? (P.shoot.tc || []).filter(x => x.pic && !tcOk(x.tc)).sort((a, b) => a.at - b.at) : []; }
function typeTcThen(done, list) {        // each untyped photo once, in time order (Later skips one), then carry on
  list = list || untypedTc();
  const x = list.shift(); if (!x) { done(); return; }
  tcEdit(x, () => setTimeout(() => typeTcThen(done, list), 0));
}
async function linkShowPanel(skipCheck) {
  linkStop();
  if (!P || !P.blocks.some(b => b.x.trim())) { toast('Open the script you want to share first.', 3000); return; }
  const left = skipCheck === true ? [] : untypedTc();
  if (left.length) {                     // photos with no numbers typed: their timecode would not go across
    panel('<h3>Timecode not typed in</h3><p class="warn">' + left.length + (left.length === 1 ? ' timecode photo has' : ' timecode photos have') + ' no numbers typed in, or a reading not yet checked. Photos do not go across in LINK, so ' + (left.length === 1 ? 'that timecode' : 'those timecodes') + ' would be lost on the other phone.</p>',
      [{ label: 'Show anyway', cls: '', fn: () => { setTimeout(() => linkShowPanel(true), 0); } },
       { label: 'Type them now', cls: 'accent', fn: () => { setTimeout(() => typeTcThen(() => linkShowPanel(true)), 0); } }]);
    return;
  }
  panel('<h3>LINK: show</h3><p>On the other phone: LINK, then SCAN, and point it at this.</p><canvas id="lk-qr" width="720" height="720"></canvas><div id="lk-say" class="lk-say">Getting ready...</div>',
    [{ label: 'Done', cls: 'light', fn: () => { linkStop(); } }]);
  let frames;
  let codes = 0;
  try { await loadLib('qrcode.js', 'qrcode'); ({ frames, codes } = await linkFrames()); }
  catch (e) { $('lk-say').textContent = 'The QR codes could not be made. Check for updates with signal, then try again.'; return; }
  const s = SH();
  $('lk-say').textContent = '"' + P.name + '": the script and ' + s.takes.length + (s.takes.length === 1 ? ' take' : ' takes') + ', in ' + codes + ' codes that change by themselves';
  try { linkLock = await navigator.wakeLock.request('screen'); } catch (e) {}          // keep the screen on while it is shown
  let k = 0; const cv = $('lk-qr'), step = () => { if (!cv.isConnected) { linkStop(); return; } drawQR(cv, frames[k]); cv.dataset.n = k + 1; k = (k + 1) % frames.length; };
  step(); if (frames.length > 1) linkShow = setInterval(step, FRAME_MS);
}

/* ---------- scanning ---------- */
function linkStop() {
  clearInterval(linkShow); linkShow = null; cancelAnimationFrame(linkLoop); linkLoop = null;
  if (linkCam) { linkCam.getTracks().forEach(t => t.stop()); linkCam = null; }
  if (linkLock) { linkLock.release().catch(() => {}); linkLock = null; }
}
async function linkScanPanel() {
  linkStop();
  panel('<h3>LINK: scan</h3><p>Point the camera at the code on the other phone. Hold steady until every code is read.</p><video id="lk-cam" playsinline muted></video><div id="lk-say" class="lk-say">Starting the camera...</div><div class="lk-bar"><i id="lk-got"></i></div>',
    [{ label: 'Cancel', cls: '', fn: () => { linkStop(); } }]);
  let read = null;
  try {
    if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('qr_code')) { const d = new BarcodeDetector({ formats: ['qr_code'] }); read = async v => (await d.detect(v)).map(x => x.rawValue); }
  } catch (e) {}
  if (!read) {
    try { await loadLib('jsQR.js', 'jsQR'); } catch (e) { $('lk-say').textContent = 'The scanner could not load. Check for updates with signal, then try again.'; return; }
    const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true });
    let turn = 0;
    read = async v => {
      // takes turns: the middle of the picture (quick), then the whole picture at the old Ver33 size (so nothing is missed)
      const W = v.videoWidth, H = v.videoHeight; let sx = 0, sy = 0, sw = W, sh = H;
      if (turn++ % 2 === 0) { const sz = Math.min(W, H) * 0.85; sx = (W - sz) / 2; sy = (H - sz) / 2; sw = sh = sz; }
      const k = Math.min(1, 960 / Math.max(sw, sh)); cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
      g.drawImage(v, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      const r = jsQR(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
      return r ? [r.data] : [];
    };
  }
  const v = $('lk-cam');
  try { linkCam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false }); }
  catch (e) { $('lk-say').textContent = 'The camera is blocked. Allow the camera for ScriptWriter in the phone\'s settings, then try again.'; return; }
  if (!v.isConnected) { linkStop(); return; }
  v.srcObject = linkCam; try { await v.play(); } catch (e) {}
  linkRead(read, v);
}
function haveScript(meta) {              // does this phone already have this script, or a newer copy of it?
  const p = ls.json(PK(meta.id), null); if (!p) return false;
  if (hashStr(JSON.stringify(scriptOf(p))) === meta.h) return true;
  return scriptStamp(p) >= meta.at;
}
function linkRead(read, v) {             // collect the codes, in any order, until all that are needed are in
  const got = { a: {}, b: {} }, n = { a: 0, b: 0 }; let set = null, old = null, busy = false, last = 0, packA = null, needB = null, finishing = false, seenNewer = false;
  const say = $('lk-say');
  say.textContent = 'Looking for a code...';
  const finish = (fn) => { finishing = true; linkStop(); try { navigator.vibrate && navigator.vibrate(60); } catch (e) {} fn(); };
  const tick = async now => {
    if (!v.isConnected || finishing) { if (!finishing) linkStop(); return; }
    linkLoop = requestAnimationFrame(tick);
    if (busy || now - last < 60 || v.readyState < 2) return;
    busy = true; last = now;
    try {
      for (const raw of await read(v)) {
        const p = String(raw).split('|');
        if (p[0] === LINK_TAG && p.length >= 5) {            // codes from a phone still on Ver28 to Ver33
          const [, id, i, k] = p; if (!old || old.id !== id) old = { id, n: +k, got: {} }; old.got[i] = p.slice(4).join('|'); continue;
        }
        if (/^SWL\d+$/.test(p[0]) && p[0] !== LINK_TAG2) { say.textContent = 'The other phone has a newer version of ScriptWriter. Check for updates on this phone, then scan again.'; seenNewer = true; continue; }
        if (p[0] !== LINK_TAG2 || p.length < 6) continue;
        const [, id, part, i, k] = p;
        if (!set || set.id !== id) { set = { id }; got.a = {}; got.b = {}; packA = null; needB = null; }
        n[part] = +k; got[part][i] = p.slice(5).join('|');
      }
    } catch (e) {}
    if (old && Object.keys(old.got).length === old.n) { let body = ''; for (let j = 1; j <= old.n; j++) body += old.got[j]; busy = false; finish(() => linkTake(body)); return; }
    if (set) {
      const ka = Object.keys(got.a).length, kb = Object.keys(got.b).length;
      if (n.a && ka === n.a && !packA) {
        try { let body = ''; for (let j = 1; j <= n.a; j++) body += got.a[j]; packA = await linkUnpack(body); needB = !haveScript(packA.p); }
        catch (e) { got.a = {}; }                             // a bad read: collect them again
      }
      const need = n.a + (needB === false ? 0 : n.b), have = ka + (needB === false ? 0 : kb);
      say.textContent = 'Read ' + have + ' of ' + (need || '?') + (needB === false ? ' (this phone already has the script)' : ''); $('lk-got').style.width = (need ? 100 * have / need : 0) + '%';
      if (packA && needB === false) { busy = false; finish(() => linkFinish(packA)); return; }
      if (packA && needB && n.b && kb === n.b) {
        let body = ''; for (let j = 1; j <= n.b; j++) body += got.b[j];
        try { packA.p.b = await linkUnpack(body); busy = false; finish(() => linkFinish(packA)); return; } catch (e) { got.b = {}; }
      }
    } else if (old) { const k = Object.keys(old.got).length; say.textContent = 'Read ' + k + ' of ' + old.n; $('lk-got').style.width = (100 * k / old.n) + '%'; }
    busy = false;
  };
  linkLoop = requestAnimationFrame(tick);
}
async function linkUnpack(body) {
  const raw = fromB64(body.slice(1));
  if (body[0] === 'u') return JSON.parse(new TextDecoder().decode(raw));
  return JSON.parse(new TextDecoder().decode(await unsquash(raw)));
}
async function linkTake(body) {          // a full set has been read: bring it in
  let pack;
  try { pack = await linkUnpack(body); }
  catch (e) { panel('<h3>LINK</h3><p>' + 'The codes did not read cleanly. Try again, holding the phones a little further apart. If it keeps happening, check for updates on both phones.' + '</p>'); return; }
  linkFinish(pack);
}
function linkFinish(pack) {
  const r = linkMerge(pack);
  panel('<h3>LINK: done</h3><p><b>' + esc(pack.p.name) + '</b></p><p>' + r.join('<br>') + '</p>', [{ label: 'OK', cls: 'accent' }]);
}

/* ---------- bringing it in ---------- */
function linkMerge(pack) {
  if (P) { commit && commit(); saveNow(); }
  const said = [], inP = pack.p, inS = pack.s;
  let p = ls.json(PK(inP.id), null);
  const blocks = inP.b ? inP.b.map(([t, x, id]) => ({ t, x, id })) : null;
  if (!p && !blocks) { said.push('The script did not come across. Try again.'); return said; }
  if (!p) {                              // new to this phone: the script arrives as it is
    p = { id: inP.id, name: inP.name, title: inP.title, author: inP.author, draft: '', contact: '', blocks, updated: Date.now(), scriptAt: inP.at, scriptHash: hashStr(JSON.stringify(inP.b)), shooting: true };
    index.list.unshift({ id: p.id, name: p.name, updated: p.updated }); said.push('Script loaded.');
  } else {
    const mine = scriptStamp(p);         // if this copy was edited since it was last stamped, that counts as now
    if (blocks && inP.at > mine && JSON.stringify(scriptOf(p)) !== JSON.stringify(inP.b)) {
      p.blocks = blocks; p.scriptAt = inP.at; p.scriptHash = hashStr(JSON.stringify(inP.b)); p.name = inP.name; said.push('Script updated to the newer copy.');
    } else said.push('Script already up to date on this phone.');
  }
  const s = p.shoot = p.shoot || { takes: [], tc: [], fps: inS.fps, fpsSet: inS.fpsSet };
  s.tc = s.tc || []; s.gone = s.gone || [];
  if (!Array.isArray(s.quick) && Array.isArray(inS.quick)) s.quick = inS.quick.slice();
  if (!s.fpsSet && inS.fpsSet) { s.fps = inS.fps; s.fpsSet = true; }
  // takes are matched by their own id; timecode tags point at take numbers, so carry them across as ids
  const byN = (list, n) => list.find(t => t.n === n);
  s.takes.forEach(t => { if (!t.id) t.id = uid(); });
  s.tc.forEach(x => { if (x.take && !x.tid) { const t = byN(s.takes, x.take); if (t) x.tid = t.id; } });
  const theirTc = inS.tc.map(x => { const y = Object.assign({}, x); if (y.take && !y.tid) { const t = byN(inS.takes, y.take); if (t) y.tid = t.id; } return y; });
  let added = 0, changed = 0, removed = 0;
  const gone = new Set(s.gone.concat(inS.gone || []));
  inS.takes.forEach(o => {
    if (!o.id || gone.has(o.id)) return;
    const m = s.takes.find(t => t.id === o.id);
    if (!m) { const c = Object.assign({}, o); c.no = o.no || o.n; s.takes.push(c); added++; }
    else if ((o.ed || 0) > (m.ed || 0)) { const keepN = m.n; Object.assign(m, o, { n: keepN, no: o.no || o.n }); changed++; }
  });
  const before = s.takes.length; s.takes = s.takes.filter(t => !gone.has(t.id)); removed = before - s.takes.length;
  // Time Notes: matched by their own id, newest copy wins, deleted ones go from both phones
  let notes = 0; s.notes = s.notes || [];
  (inS.notes || []).forEach(o => {
    if (gone.has(o.id)) return;
    const m = s.notes.find(q => q.id === o.id);
    if (!m) { s.notes.push(Object.assign({}, o)); notes++; } else if ((o.ed || 0) > (m.ed || 0)) { Object.assign(m, o); notes++; }
  });
  const had = s.notes.length; s.notes = s.notes.filter(q => !gone.has(q.id)); notes += had - s.notes.length;
  s.gone = [...gone].slice(-1000);
  theirTc.forEach(x => {
    if (gone.has(x.id)) return;
    const m = s.tc.find(y => y.id === x.id);
    if (!m) { const c = Object.assign({}, x); delete c.from; s.tc.push(c); }
    else if (!tcOk(m.tc) && tcOk(x.tc)) m.tc = x.tc;
  });
  s.tc = s.tc.filter(x => !gone.has(x.id));
  // one running order by time; numbers people see stay as they were
  s.takes.forEach(t => { t.no = t.no || t.n; });
  s.takes.sort((a, b) => a.t - b.t).forEach((t, i) => { t.n = i + 1; });
  s.tc.forEach(x => { if (x.tid) { const t = s.takes.find(q => q.id === x.tid); if (t) x.take = t.n; else delete x.take; } });
  if (added) said.push(added + (added === 1 ? ' new take' : ' new takes') + ' added.');
  if (changed) said.push(changed + (changed === 1 ? ' take' : ' takes') + ' brought up to date.');
  if (removed) said.push(removed + (removed === 1 ? ' take' : ' takes') + ' rubbed out on the other phone, so removed here too.');
  if (!added && !changed && !removed) said.push('No new takes.');
  if (notes) said.push(notes + (notes === 1 ? ' Time Note' : ' Time Notes') + ' brought up to date.');
  if (inS.tc.some(x => x.from)) said.push('Timecode photos stay on the other phone. Their typed numbers came across.');
  ls.set(PK(p.id), JSON.stringify(p));
  const e = index.list.find(x => x.id === p.id); if (e) { e.name = p.name; e.updated = Date.now(); }
  saveIndex();
  P = null; openProject(p.id);
  if (!shooting) { P.shooting = true; saveNow(); applyShoot(true); }
  return said;
}

/* ---------- the LINK button ---------- */
function linkPanel() {
  closeSheets(); linkStop();
  panel('<h3>LINK</h3><p>One phone shows, the other scans. Start of day: the director shows the script. Dinner or wrap: swap round to bring the takes back.</p>' +
    '<div class="two lk"><button id="lk-show"' + (P ? '' : ' disabled') + '>SHOW</button><button id="lk-scan">SCAN</button></div>', [{ label: 'Close', cls: 'light' }]);
  $('lk-show').onclick = linkShowPanel; $('lk-scan').onclick = linkScanPanel;
}
['sh-link', 'm-link', 'h-link'].forEach(id => { if ($(id)) $(id).onclick = linkPanel; });
