import { createFlipbookViewer } from './flipbookViewer.js';
import { createShareModal } from './shareModal.js';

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

const match = window.location.pathname.match(/^\/book\/([a-z0-9-]+)$/);
const bookId = match ? match[1] : null;
const shareModal = createShareModal();

let currentBook = null;
let currentTheme = 'parchment';
let viewer = null;

function applyHeaderTheme(theme) {
  headerEl.classList.remove('theme-parchment', 'theme-studio', 'theme-midnight');
  headerEl.classList.add(`theme-${theme}`);
  themeLabelEl.textContent = theme;
}

if (!bookId) {
  stageMain.innerHTML = `
    <div class="empty-state">
      <h2 style="font-family:var(--font-serif);margin:0 0 8px;">Flipbook Not Found</h2>
      <p style="font-size:13px;color:var(--ink-muted);margin:0 0 18px;">Invalid flipbook link.</p>
      <a href="/" class="btn btn-primary">Create a New Flipbook</a>
    </div>
  `;
} else {
  fetch(`/api/books/${bookId}?trackView=1`)
    .then(async (res) => {
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Flipbook not found.');
      }
      return res.json();
    })
    .then((data) => {
      const book = data.book;
      currentBook = book;
      currentTheme = book.theme || 'parchment';

      document.title = `${book.title} — Folio Flipbook`;
      titleEl.textContent = book.title;
      if (book.author) {
        authorEl.textContent = `by ${book.author}`;
        authorEl.classList.remove('hidden');
      }
      downloadLink.href = `/api/books/${book.id}/download`;
      applyHeaderTheme(currentTheme);

      viewer = createFlipbookViewer(stageMain, {
        book,
        theme: currentTheme,
        hardCover: book.hardCover,
        soundEnabled: book.soundEnabled,
        onPageCountDetected: (count) => {
          if (book.pageCount !== count) {
            fetch(`/api/books/${book.id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pageCount: count }),
            }).catch(() => {});
          }
        },
      });
    })
    .catch((err) => {
      titleEl.textContent = 'Unavailable';
      stageMain.innerHTML = `
        <div class="empty-state">
          <h2 style="font-family:var(--font-serif);margin:0 0 8px;">Flipbook Not Found</h2>
          <p style="font-size:13px;color:var(--ink-muted);margin:0 0 18px;">${err.message}</p>
          <a href="/" class="btn btn-primary">Create a New Flipbook</a>
        </div>
      `;
    });
}

themeBtn.addEventListener('click', () => {
  const order = ['parchment', 'studio', 'midnight'];
  currentTheme = order[(order.indexOf(currentTheme) + 1) % order.length];
  applyHeaderTheme(currentTheme);
  viewer?.setTheme(currentTheme);
});

copyBtn.addEventListener('click', async () => {
  if (!bookId) return;
  try {
    await navigator.clipboard.writeText(`${window.location.origin}/book/${bookId}`);
    copyBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyBtn.textContent = 'Copy Link';
    }, 1800);
  } catch {
    // Ignore
  }
});

shareBtn.addEventListener('click', () => {
  if (currentBook) {
    shareModal.open(currentBook);
  }
});
