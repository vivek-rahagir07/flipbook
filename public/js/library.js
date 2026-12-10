import { escapeHtml, formatFileSize } from './pdfRenderer.js';
import { deleteLocalBook, listLocalBookMetas } from './localStore.js';
import { copyTextReliably } from './clipboard.js';

const navBadge = document.getElementById('nav-book-count');
const searchInput = document.getElementById('library-search');
const contentEl = document.getElementById('library-content');

let allBooks = [];

function updateBadge(count) {
  if (count > 0) {
    navBadge.textContent = String(count);
    navBadge.classList.remove('hidden');
  } else {
    navBadge.classList.add('hidden');
  }
}

function renderBooks() {
  const q = searchInput.value.trim().toLowerCase();
  const filtered = allBooks.filter((b) => {
    if (!q) return true;
    return (
      b.title.toLowerCase().includes(q) ||
      (b.author || '').toLowerCase().includes(q) ||
      b.id.toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    contentEl.innerHTML = `
      <div class="empty-state">
        <h2 style="font-family:var(--font-serif);margin:0 0 8px;">
          ${allBooks.length === 0 ? 'No flipbooks yet' : 'No matching flipbooks'}
        </h2>
        <p style="font-size:13px;color:var(--ink-muted);margin:0 0 18px;">
          ${
            allBooks.length === 0
              ? 'Upload your first book PDF to generate a shareable, page-turning edition.'
              : 'Try adjusting your search query.'
          }
        </p>
        ${allBooks.length === 0 ? '<a href="/" class="btn btn-dark">+ Upload a Book PDF</a>' : ''}
      </div>
    `;
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'library-grid';

  for (const book of filtered) {
    const card = document.createElement('article');
    card.className = 'book-card';

    const isExternal = Boolean(book.shareUrl);
    const fullShareUrl = book.shareUrl || `${window.location.origin}/book/${book.id}`;
    const displayPath = isExternal ? 'Google Drive / External URL' : `/book/${book.id}`;
    const pagesText = book.pageCount ? `${book.pageCount} pages` : isExternal ? 'Linked PDF' : 'PDF book';
    const sizeLabel = book.fileSize ? ` · ${formatFileSize(book.fileSize)}` : '';
    card.innerHTML = `
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <span class="book-chip">${escapeHtml(book.theme)} · ${book.hardCover ? 'Hardcover' : 'Softcover'}</span>
          <span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:#787063;">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/>
              <circle cx="12" cy="12" r="3"/>
            </svg>
            ${book.views || 0}
          </span>
        </div>
        <h2 class="book-card-title">${escapeHtml(book.title)}</h2>
        ${book.author ? `<p style="margin:0;font-size:12px;color:var(--ink-muted);">by ${escapeHtml(book.author)}</p>` : ''}
        <div class="book-card-meta">${pagesText}${sizeLabel}${book.localOnly ? ' · Browser Only' : ''}</div>

        <div class="book-url-pill">
          <span>${escapeHtml(displayPath)}</span>
          <button type="button" class="btn btn-outline copy-book-btn" style="padding:4px 10px;font-size:11px;">Copy</button>
        </div>
      </div>

      <div class="book-card-footer">
        <div style="display:flex;gap:8px;">
          <a href="${escapeHtml(fullShareUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-dark" style="padding:7px 12px;">Open &#x2197;</a>
          ${isExternal ? '' : `<a href="/studio/${escapeHtml(book.id)}" class="btn btn-outline" style="padding:7px 12px;">Studio</a>`}
        </div>
        <button type="button" class="btn btn-outline delete-book-btn" style="padding:6px 10px;color:#b91c1c;" title="Delete flipbook">Delete</button>
      </div>
    `;

    const copyBtn = card.querySelector('.copy-book-btn');
    copyBtn.addEventListener('click', async () => {
      const ok = await copyTextReliably(fullShareUrl);
      if (ok) {
        copyBtn.textContent = 'Copied!';
        setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1600);
      }
    });

    const deleteBtn = card.querySelector('.delete-book-btn');
    deleteBtn.addEventListener('click', async () => {
      await fetch(`/api/books/${book.id}`, { method: 'DELETE' }).catch(() => {});
      await deleteLocalBook(book.id);
      allBooks = allBooks.filter((b) => b.id !== book.id);
      updateBadge(allBooks.length);
      renderBooks();
    });

    grid.appendChild(card);
  }

  contentEl.innerHTML = '';
  contentEl.appendChild(grid);
}

searchInput.addEventListener('input', renderBooks);

Promise.all([
  fetch('/api/books')
    .then((r) => r.json())
    .then((d) => (Array.isArray(d.books) ? d.books : []))
    .catch(() => []),
  listLocalBookMetas(),
]).then(([serverBooks, localBooks]) => {
  const byId = new Map();
  for (const b of localBooks) byId.set(b.id, b);
  for (const b of serverBooks) byId.set(b.id, b);
  allBooks = Array.from(byId.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  updateBadge(allBooks.length);
  renderBooks();
});
