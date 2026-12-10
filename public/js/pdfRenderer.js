import * as pdfjsLib from '/vendor/pdfjs/pdf.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';

async function resolveOutlineItems(doc, items) {
  if (!items || items.length === 0) return [];
  const entries = [];

  for (const item of items) {
    let pageNumber = null;
    try {
      let dest = item.dest;
      if (typeof dest === 'string') {
        dest = await doc.getDestination(dest);
      }
      if (Array.isArray(dest) && dest[0]) {
        const pageIndex = await doc.getPageIndex(dest[0]);
        pageNumber = pageIndex + 1;
      }
    } catch {
      pageNumber = null;
    }

    const children = item.items?.length ? await resolveOutlineItems(doc, item.items) : [];
    entries.push({
      title: item.title || 'Untitled Section',
      pageNumber,
      items: children,
    });
  }

  return entries;
}

export async function loadPdfDocument(source) {
  let doc;
  if (typeof source === 'string') {
    try {
      const loadingTask = pdfjsLib.getDocument({
        url: source,
        cMapPacked: true,
        enableXfa: false,
      });
      doc = await loadingTask.promise;
    } catch (urlErr) {
      // Fallback for mobile browsers/proxies that fail streaming or Range requests
      const res = await fetch(source);
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error || `Failed to fetch PDF (HTTP ${res.status})`);
      }
      const buf = await res.arrayBuffer();
      const fallbackTask = pdfjsLib.getDocument({
        data: new Uint8Array(buf),
        cMapPacked: true,
        enableXfa: false,
      });
      doc = await fallbackTask.promise;
      void urlErr;
    }
  } else {
    const loadingTask = pdfjsLib.getDocument({
      data: source,
      cMapPacked: true,
      enableXfa: false,
    });
    doc = await loadingTask.promise;
  }

  const numPages = doc.numPages;

  let aspectRatio = 2 / 3;
  try {
    const firstPage = await doc.getPage(1);
    const viewport = firstPage.getViewport({ scale: 1 });
    if (viewport.width > 0 && viewport.height > 0) {
      aspectRatio = viewport.width / viewport.height;
    }
  } catch {
    // Keep fallback aspect ratio
  }

  let outline = [];
  try {
    const rawOutline = await doc.getOutline();
    outline = await resolveOutlineItems(doc, rawOutline);
  } catch {
    outline = [];
  }

  return { doc, numPages, aspectRatio, outline };
}

export async function renderPdfPageToCanvas(doc, pageNumber, canvas, targetCssWidth, pixelScale = 2) {
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.max(0.5, (targetCssWidth * pixelScale) / baseViewport.width);
  const viewport = page.getViewport({ scale });

  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  ctx.fillStyle = '#fffdf8';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const renderTask = page.render({
    canvasContext: ctx,
    canvas,
    viewport,
  });

  await renderTask.promise;
}

export function formatFileSize(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
