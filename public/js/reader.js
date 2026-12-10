import { createFlipbookViewer } from './flipbookViewer.js';
import { createShareModal } from './shareModal.js';
import { getLocalBookRecord } from './localStore.js';
import { copyTextReliably } from './clipboard.js';

const headerEl = document.getElementById('reader-header');
const titleEl = document.getElementById('reader-title');
const authorEl = document.getElementById('reader-author');
const themeBtn = document.getElementById('reader-theme-btn');
const themeLabelEl = document.getElementById('reader-theme-label');
const copyBtn = document.getElementById('reader-copy-btn');
const shareBtn = document.getElementById('reader-share-btn');
const downloadLink = document.getElementById('reader-download-link');
const stageMain = document.getElementById('reader-stage-main');

const params = new URLSearchParams(window.location.search);
const isEmbed = params.get('embed') === '1';
if (isEmbed) {
  headerEl.classList.add('hidden');
}

const match = window.location.pathname.match(/^\/book\/([A-Za-z0-9_-]+)$/);
const bookId = match ? match[1] : null;
const shareModal = createShareModal();

let currentBook = null;
let currentTheme = 'parchment';
let currentPdfSource = null;
let currentPdfData = null;
let currentShareUrl = window.location.href.split('&embed=1')[0].split('?embed=1')[0];
let viewer = null;

function applyHeaderTheme(theme) {
  headerEl.classList.remove('theme-parchment', 'theme-studio', 'theme-midnight');
  headerEl.classList.add(`theme-${theme}`);
  themeLabelEl.textContent = theme;
}

function mountReader(book, pdfSource, pdfData = null, fallbackPdfSource = null) {
  currentBook = book;
  currentTheme = book.theme || 'parchment';
  currentPdfSource = pdfSource;
  currentPdfData = pdfData;

  document.title = `${book.title} — Folio Flipbook`;
  titleEl.textContent = book.title;
  if (book.author) {
    authorEl.textContent = `by ${book.author}`;
    authorEl.classList.remove('hidden');
  }

  if (typeof pdfSource === 'string') {
    downloadLink.href = book.id === 'external' ? pdfSource : `/api/books/${book.id}/download`;
  } else {
    downloadLink.classList.add('hidden');
  }

  applyHeaderTheme(currentTheme);

  viewer = createFlipbookViewer(stageMain, {
    book,
    pdfSource,
    fallbackPdfSource,
    theme: currentTheme,
    hardCover: book.hardCover,
    soundEnabled: book.soundEnabled,
    onPageCountDetected: (count) => {
      if (book.id !== 'external' && !book.localOnly && book.pageCount !== count) {
        fetch(`/api/books/${book.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pageCount: count }),
        }).catch(() => {});
      }
    },
  });
}

function showNotFound(message) {
  titleEl.textContent = 'Unavailable';
  stageMain.innerHTML = `
    <div class="empty-state">
      <h2 style="font-family:var(--font-serif);margin:0 0 8px;">Flipbook Not Found</h2>
      <p style="font-size:13px;color:var(--ink-muted);margin:0 0 18px;">${message}</p>
      <a href="/" class="btn btn-primary">Create a New Flipbook</a>
    </div>
  `;
}

if (bookId === 'external' && params.get('src')) {
  const srcUrl = params.get('src');
  const externalBook = {
    id: 'external',
    title: params.get('title') || 'Shared PDF Book',
    author: params.get('author') || '',
    theme: ['parchment', 'studio', 'midnight'].includes(params.get('theme')) ? params.get('theme') : 'parchment',
    hardCover: params.get('hardCover') !== '0',
    soundEnabled: true,
    externalSrc: srcUrl,
  };
  const proxyUrl = `/api/proxy-pdf?url=${encodeURIComponent(srcUrl)}`;
  mountReader(externalBook, proxyUrl);
} else if (!bookId) {
  showNotFound('Invalid flipbook link.');
} else {
  (async () => {
    try {
      const res = await fetch(`/api/books/${bookId}?trackView=1`);
      if (res.ok) {
        const data = await res.json();
        const localRec = await getLocalBookRecord(bookId);
        const sameOriginPdf = `/api/books/${data.book.id}/pdf`;
        const publicBlobUrl =
          data.book.blobAccess === 'public' && data.book.pdfUrl ? data.book.pdfUrl : null;
        // Prefer same-origin for <= 4 MB (zero CORS issues on mobile carriers), Blob CDN for > 4 MB
        const useBlobPrimary = publicBlobUrl && Number(data.book.fileSize || 0) > 4 * 1024 * 1024;
        const primaryPdf = useBlobPrimary ? publicBlobUrl : sameOriginPdf;
        const fallbackPdf = useBlobPrimary ? sameOriginPdf : publicBlobUrl;
        mountReader(data.book, primaryPdf, localRec?.pdfData || null, fallbackPdf);
        return;
      }

      const localRec = await getLocalBookRecord(bookId);
      if (localRec?.meta && localRec?.pdfData) {
        mountReader(localRec.meta, new Uint8Array(localRec.pdfData.slice(0)), localRec.pdfData);
        return;
      }

      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'This flipbook link may have expired or been removed.');
    } catch (err) {
      showNotFound(err.message || 'Could not load this flipbook.');
    }
  })();
}

themeBtn.addEventListener('click', () => {
  const order = ['parchment', 'studio', 'midnight'];
  currentTheme = order[(order.indexOf(currentTheme) + 1) % order.length];
  applyHeaderTheme(currentTheme);
  viewer?.setTheme(currentTheme);
});

copyBtn.addEventListener('click', async () => {
  if (!bookId) return;
  const ok = await copyTextReliably(currentShareUrl);
  if (ok) {
    copyBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyBtn.textContent = 'Copy Link';
    }, 1800);
  }
});

shareBtn.addEventListener('click', () => {
  if (currentBook) {
    shareModal.open(currentBook, {
      shareUrl: currentShareUrl,
      pdfSrc: typeof currentPdfSource === 'string' ? currentPdfSource : undefined,
      pdfData: currentPdfData || undefined,
    });
  }
});
