/* ScriptWriter service worker: keeps the app working offline.
   The saved copy is used every time (instant, works with no signal).
   A new version is downloaded in the background as a whole; the saved copy is only
   replaced once the download has fully succeeded. Bump CACHE together with APP_VER
   in app.js every release. */
const CACHE = 'scriptwriter-v36';
// the timecode reader is big (about 11 MB), so it sits in its own store that updates do not throw away
const OCR = 'scriptwriter-ocr-1';
const OCR_FILES = ['ocr/tesseract.min.js', 'ocr/worker.min.js', 'ocr/tesseract-core-lstm.wasm.js', 'ocr/tesseract-core-simd-lstm.wasm.js', 'ocr/eng.traineddata.gz'];
const FILES = ['./', 'index.html', 'style.css', 'shoot.css', 'app.js', 'shoot.js', 'sync.js', 'qrcode.js', 'jsQR.js', 'fflate.js', 'ocr.js', 'words.js', 'pdf.js', 'pdf.worker.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))   // if this fails, the old version stays in use
      .then(() => caches.open(OCR)
        .then(c => Promise.all(OCR_FILES.map(f => c.match(f).then(hit => hit || c.add(f)))))
        .catch(() => {}))                  // without signal the reader can wait; the app itself is saved
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k.startsWith('scriptwriter-') && k !== CACHE && k !== OCR).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.searchParams.has('nocache')) return;            // the version check must reach the website
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      if (hit) return hit;
      return fetch(req)
        .then(res => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
          return res;
        })
        .catch(() => caches.match('index.html'));
    })
  );
});
