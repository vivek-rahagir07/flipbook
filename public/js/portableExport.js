import { escapeHtml } from './pdfRenderer.js';
import { getLocalBookRecord } from './localStore.js';

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function downloadPortableFlipbookHtml(book, options = {}) {
  let pdfBuffer = options.pdfData || null;

  if (!pdfBuffer && book.id) {
    const localRec = await getLocalBookRecord(book.id);
    if (localRec?.pdfData) {
      pdfBuffer = localRec.pdfData;
    }
  }

  if (!pdfBuffer) {
    const srcUrl = options.pdfSrc || `/api/books/${book.id}/pdf`;
    const res = await fetch(srcUrl);
    if (!res.ok) {
      throw new Error('Could not fetch PDF bytes for portable HTML export.');
    }
    pdfBuffer = await res.arrayBuffer();
  }

  const base64Pdf = arrayBufferToBase64(pdfBuffer);
  const safeTitle = escapeHtml(book.title || 'Flipbook');
  const safeAuthor = escapeHtml(book.author || '');
  const theme = book.theme || 'parchment';
  const hardCover = book.hardCover !== false;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle} — Portable Flipbook</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; overflow: hidden; }
  body.theme-parchment { background: #ebe5d8; color: #1a1917; --bar: #f8f5ee; --border: #ded6c6; }
  body.theme-studio { background: #e9eaec; color: #14171c; --bar: #ffffff; --border: #dcdfe4; }
  body.theme-midnight { background: #121316; color: #f2efe9; --bar: #181a1f; --border: #2b2e36; }
  .shell { display: flex; flex-direction: column; height: 100vh; }
  .top { height: 52px; padding: 0 18px; background: var(--bar); border-bottom: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .top h1 { margin: 0; font-size: 16px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .stage { flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; position: relative; }
  .book-wrap { filter: drop-shadow(0 20px 36px rgba(0,0,0,0.25)); }
  .flipbook-page { background: #fffdf8; overflow: hidden; }
  .flipbook-page canvas { width: 100%; height: 100%; display: block; object-fit: contain; }
  .bar { height: 52px; padding: 0 18px; background: var(--bar); border-top: 1px solid var(--border); display: flex; align-items: center; justify-content: center; gap: 12px; font-size: 13px; }
  button { padding: 6px 13px; border-radius: 8px; border: 1px solid var(--border); background: transparent; color: inherit; cursor: pointer; font-weight: 600; }
  button:hover:not(:disabled) { background: rgba(184,82,46,0.14); }
  button:disabled { opacity: 0.35; cursor: not-allowed; }
</style>
</head>
<body class="theme-${theme}">
<div class="shell">
  <header class="top">
    <div>
      <h1>${safeTitle}</h1>
      ${safeAuthor ? `<div style="font-size:11px;opacity:0.7;">by ${safeAuthor}</div>` : ''}
    </div>
    <div style="font-size:11px;opacity:0.65;">Portable Flipbook Edition</div>
  </header>
  <main class="stage" id="stage">
    <div id="loading">Loading flipbook…</div>
    <div class="book-wrap"><div id="book"></div></div>
  </main>
  <footer class="bar">
    <button id="prev">&#x2039; Prev</button>
    <span id="page-info">—</span>
    <button id="next">Next &#x203A;</button>
  </footer>
</div>
<script type="module">
  import * as pdfjsLib from 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.7.284/build/pdf.min.mjs';
  import { PageFlip } from 'https://cdn.jsdelivr.net/npm/page-flip@2.0.7/dist/js/page-flip.module.js';
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.7.284/build/pdf.worker.min.mjs';

  const b64 = ${JSON.stringify(base64Pdf)};
  const raw = atob(b64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);

  const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
  const first = await doc.getPage(1);
  const vp = first.getViewport({ scale: 1 });
  const ratio = vp.width / vp.height || 2 / 3;
  const stage = document.getElementById('stage');
  const rect = stage.getBoundingClientRect();
  const single = rect.width < 760;
  let w = single ? rect.width - 40 : Math.floor((rect.width - 80) / 2);
  let h = Math.floor(w / ratio);
  if (h > rect.height - 40) { h = rect.height - 40; w = Math.floor(h * ratio); }

  const bookEl = document.getElementById('book');
  const canvases = [];
  const pages = [];
  for (let i = 0; i < doc.numPages; i++) {
    const div = document.createElement('div');
    div.className = 'flipbook-page';
    if (${hardCover} && (i === 0 || i === doc.numPages - 1)) div.setAttribute('data-density', 'hard');
    const c = document.createElement('canvas');
    div.appendChild(c);
    bookEl.appendChild(div);
    canvases.push(c);
    pages.push(div);
  }

  document.getElementById('loading').style.display = 'none';
  const pf = new PageFlip(bookEl, { width: Math.max(180, w), height: Math.max(240, h), size: 'fixed', usePortrait: single, showCover: ${hardCover}, drawShadow: true, flippingTime: 650 });
  pf.loadFromHTML(pages);

  const rendered = new Set();
  async function renderAround(idx) {
    for (let d = -3; d <= 3; d++) {
      const p = idx + d;
      if (p < 0 || p >= doc.numPages || rendered.has(p)) continue;
      rendered.add(p);
      const page = await doc.getPage(p + 1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.max(1, (w * 2) / base.width);
      const pvp = page.getViewport({ scale });
      const c = canvases[p];
      c.width = Math.floor(pvp.width);
      c.height = Math.floor(pvp.height);
      await page.render({ canvasContext: c.getContext('2d'), canvas: c, viewport: pvp }).promise;
    }
  }
  function updateInfo(idx) {
    document.getElementById('page-info').textContent = (idx + 1) + ' of ' + doc.numPages;
    document.getElementById('prev').disabled = idx <= 0;
    document.getElementById('next').disabled = idx >= doc.numPages - 1;
  }
  pf.on('flip', (e) => { updateInfo(e.data); renderAround(e.data); });
  updateInfo(0);
  renderAround(0);
  document.getElementById('prev').onclick = () => pf.flipPrev();
  document.getElementById('next').onclick = () => pf.flipNext();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') pf.flipNext();
    if (e.key === 'ArrowLeft') pf.flipPrev();
  });
</script>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${book.id || 'flipbook'}-portable.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
