import { createFlipbookViewer } from './flipbookViewer.js';
import { createShareModal } from './shareModal.js';
import { formatFileSize } from './pdfRenderer.js';

const navBadge = document.getElementById('nav-book-count');
const uploadView = document.getElementById('upload-view');
const studioView = document.getElementById('studio-view');

// Upload form elements
const uploadForm = document.getElementById('upload-form');
const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('pdf-file-input');
const dropzoneTitle = document.getElementById('dropzone-title');
const dropzoneSub = document.getElementById('dropzone-sub');
const titleInput = document.getElementById('title-input');
const authorInput = document.getElementById('author-input');
const themeBtns = document.querySelectorAll('#theme-selector .seg-btn');
const coverBtns = document.querySelectorAll('#cover-selector .seg-btn');
const uploadError = document.getElementById('upload-error');
const progressWrap = document.getElementById('upload-progress-wrap');
const progressFill = document.getElementById('upload-progress-fill');
const progressPct = document.getElementById('upload-pct');
const submitUploadBtn = document.getElementById('submit-upload-btn');
const sampleBookBtn = document.getElementById('sample-book-btn');

// Studio elements
const studioExportUrl = document.getElementById('studio-export-url');
const studioCopyBtn = document.getElementById('studio-copy-btn');
const studioOpenLink = document.getElementById('studio-open-link');
const studioShareBtn = document.getElementById('studio-share-btn');
const studioSaving = document.getElementById('studio-saving');
const studioTitleInput = document.getElementById('studio-title-input');
const studioAuthorInput = document.getElementById('studio-author-input');
const studioThemeSelect = document.getElementById('studio-theme-select');
const studioBindingBtn = document.getElementById('studio-binding-btn');
const studioViewerMount = document.getElementById('studio-viewer-mount');

const shareModal = createShareModal();

let selectedFile = null;
let selectedTheme = 'parchment';
let selectedHardCover = true;
let activeBook = null;
let activeViewer = null;

function refreshLibraryCount() {
  fetch('/api/books')
    .then((r) => r.json())
    .then((d) => {
      const count = Array.isArray(d.books) ? d.books.length : 0;
      if (count > 0) {
        navBadge.textContent = String(count);
        navBadge.classList.remove('hidden');
      } else {
        navBadge.classList.add('hidden');
      }
    })
    .catch(() => {});
}

function getStudioBookIdFromPath() {
  const match = window.location.pathname.match(/^\/studio\/([a-z0-9-]+)$/);
  return match ? match[1] : null;
}

function showError(msg) {
  if (!msg) {
    uploadError.classList.add('hidden');
    uploadError.textContent = '';
  } else {
    uploadError.textContent = msg;
    uploadError.classList.remove('hidden');
  }
}

function setSelectedFile(file) {
  if (!file) return;
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
    showError('Please choose a valid .pdf book file.');
    return;
  }
  showError(null);
  selectedFile = file;
  dropzone.classList.add('has-file');
  dropzoneTitle.textContent = file.name;
  dropzoneSub.textContent = `${formatFileSize(file.size)} · Ready to convert · Click to replace`;
  submitUploadBtn.disabled = false;

  const derived = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
  titleInput.value = derived || 'Untitled Book';
}

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('is-dragging');
});
dropzone.addEventListener('dragleave', () => {
  dropzone.classList.remove('is-dragging');
});
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('is-dragging');
  const file = e.dataTransfer?.files?.[0] || null;
  setSelectedFile(file);
});

fileInput.addEventListener('change', (e) => {
  setSelectedFile(e.target.files?.[0] || null);
});

themeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedTheme = btn.dataset.theme || 'parchment';
    themeBtns.forEach((b) => b.classList.toggle('active', b === btn));
  });
});

coverBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedHardCover = btn.dataset.hard === 'true';
    coverBtns.forEach((b) => b.classList.toggle('active-dark', b === btn));
  });
});

uploadForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!selectedFile) return;

  showError(null);
  submitUploadBtn.disabled = true;
  submitUploadBtn.textContent = 'Creating Flipbook…';
  progressWrap.classList.remove('hidden');
  progressFill.style.width = '0%';
  progressPct.textContent = '0%';

  const fd = new FormData();
  fd.append('file', selectedFile);
  fd.append('title', titleInput.value.trim() || selectedFile.name.replace(/\.pdf$/i, ''));
  fd.append('author', authorInput.value.trim());
  fd.append('theme', selectedTheme);
  fd.append('hardCover', String(selectedHardCover));

  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/books');

  xhr.upload.onprogress = (evt) => {
    if (evt.lengthComputable) {
      const pct = Math.round((evt.loaded / evt.total) * 100);
      progressFill.style.width = `${pct}%`;
      progressPct.textContent = `${pct}%`;
    }
  };

  xhr.onload = () => {
    submitUploadBtn.textContent = 'Generate Flipbook & Export Link';
    progressWrap.classList.add('hidden');

    if (xhr.status === 413) {
      submitUploadBtn.disabled = false;
      showError('This PDF exceeds Vercel’s 4.5 MB serverless upload limit. Please use a PDF under 4.5 MB, or run locally (npm start) for books up to 100 MB.');
      return;
    }

    try {
      const res = JSON.parse(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300 && res.book) {
        selectedFile = null;
        submitUploadBtn.disabled = true;
        navigateToStudio(res.book.id, res.book);
      } else {
        submitUploadBtn.disabled = false;
        showError(res.error || 'Upload failed. Please try again.');
      }
    } catch {
      submitUploadBtn.disabled = false;
      showError('Unexpected server response during upload.');
    }
  };

  xhr.onerror = () => {
    submitUploadBtn.disabled = false;
    submitUploadBtn.textContent = 'Generate Flipbook & Export Link';
    progressWrap.classList.add('hidden');
    showError('Network error while uploading PDF.');
  };

  xhr.send(fd);
});

sampleBookBtn.addEventListener('click', async () => {
  const labelSpan = sampleBookBtn.querySelector('.btn-label');
  sampleBookBtn.disabled = true;
  if (labelSpan) labelSpan.textContent = 'Loading Sample…';
  showError(null);
  try {
    const res = await fetch('/api/books/sample', { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.book) {
      throw new Error(data.error || 'Failed to generate sample book.');
    }
    navigateToStudio(data.book.id, data.book);
  } catch (err) {
    showError(err.message || 'Failed to load sample book.');
  } finally {
    sampleBookBtn.disabled = false;
    if (labelSpan) labelSpan.textContent = 'Try Sample Book';
  }
});

async function patchActiveBook(patch) {
  if (!activeBook) return;
  studioSaving.classList.remove('hidden');
  try {
    const res = await fetch(`/api/books/${activeBook.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (res.ok && data.book) {
      activeBook = data.book;
    }
  } catch {
    // Ignore
  } finally {
    studioSaving.classList.add('hidden');
  }
}

function renderStudio(book) {
  activeBook = book;
  document.body.classList.add('studio-active');
  uploadView.classList.add('hidden');
  studioView.classList.remove('hidden');

  const shareUrl = `${window.location.origin}/book/${book.id}`;
  studioExportUrl.value = shareUrl;
  studioOpenLink.href = `/book/${book.id}`;
  studioTitleInput.value = book.title;
  studioAuthorInput.value = book.author || '';
  studioThemeSelect.value = book.theme || 'parchment';
  studioBindingBtn.textContent = book.hardCover ? 'Hardcover' : 'Softcover';
  studioBindingBtn.className = book.hardCover ? 'btn btn-dark' : 'btn btn-outline';
  studioBindingBtn.style.padding = '7px 12px';

  if (activeViewer) {
    activeViewer.destroy();
    activeViewer = null;
  }

  activeViewer = createFlipbookViewer(studioViewerMount, {
    book,
    theme: book.theme,
    hardCover: book.hardCover,
    soundEnabled: book.soundEnabled,
    onSoundToggle: (enabled) => patchActiveBook({ soundEnabled: enabled }),
    onPageCountDetected: (count) => {
      if (activeBook && activeBook.pageCount !== count) {
        patchActiveBook({ pageCount: count });
      }
    },
  });
}

studioExportUrl.addEventListener('focus', () => studioExportUrl.select());

studioCopyBtn.addEventListener('click', async () => {
  if (!activeBook) return;
  try {
    await navigator.clipboard.writeText(`${window.location.origin}/book/${activeBook.id}`);
    studioCopyBtn.textContent = 'Copied!';
    setTimeout(() => {
      studioCopyBtn.textContent = 'Copy Link';
    }, 1800);
  } catch {
    // Ignore
  }
});

studioShareBtn.addEventListener('click', () => {
  if (activeBook) shareModal.open(activeBook);
});

studioTitleInput.addEventListener('blur', () => {
  if (!activeBook) return;
  const trimmed = studioTitleInput.value.trim();
  if (trimmed && trimmed !== activeBook.title) {
    patchActiveBook({ title: trimmed });
  }
});

studioAuthorInput.addEventListener('blur', () => {
  if (!activeBook) return;
  const trimmed = studioAuthorInput.value.trim();
  if (trimmed !== (activeBook.author || '')) {
    patchActiveBook({ author: trimmed });
  }
});

studioThemeSelect.addEventListener('change', () => {
  if (!activeBook) return;
  const nextTheme = studioThemeSelect.value;
  activeBook.theme = nextTheme;
  activeViewer?.setTheme(nextTheme);
  patchActiveBook({ theme: nextTheme });
});

studioBindingBtn.addEventListener('click', () => {
  if (!activeBook) return;
  const nextHard = !activeBook.hardCover;
  activeBook.hardCover = nextHard;
  studioBindingBtn.textContent = nextHard ? 'Hardcover' : 'Softcover';
  studioBindingBtn.className = nextHard ? 'btn btn-dark' : 'btn btn-outline';
  studioBindingBtn.style.padding = '7px 12px';
  activeViewer?.setHardCover(nextHard);
  patchActiveBook({ hardCover: nextHard });
});

async function loadStudioById(id) {
  document.body.classList.add('studio-active');
  uploadView.classList.add('hidden');
  studioView.classList.remove('hidden');
  studioViewerMount.innerHTML =
    '<div class="fb-loading" style="margin:auto;"><div class="spinner"></div><div style="font-size:13px;">Opening flipbook studio…</div></div>';

  try {
    const res = await fetch(`/api/books/${id}`);
    if (!res.ok) {
      throw new Error('Flipbook not found.');
    }
    const data = await res.json();
    renderStudio(data.book);
    refreshLibraryCount();
  } catch (err) {
    studioViewerMount.innerHTML = `
      <div class="empty-state">
        <h2 style="font-family:var(--font-serif);margin:0 0 8px;">Flipbook Unavailable</h2>
        <p style="font-size:13px;color:var(--ink-muted);margin:0 0 18px;">${err.message}</p>
        <a href="/" class="btn btn-dark">Upload Another PDF</a>
      </div>
    `;
  }
}

function navigateToStudio(id, preloadedBook = null) {
  window.history.pushState({ studioId: id }, '', `/studio/${id}`);
  refreshLibraryCount();
  if (preloadedBook) {
    renderStudio(preloadedBook);
  } else {
    loadStudioById(id);
  }
}

window.addEventListener('popstate', () => {
  const id = getStudioBookIdFromPath();
  if (id) {
    loadStudioById(id);
  } else {
    if (activeViewer) {
      activeViewer.destroy();
      activeViewer = null;
    }
    document.body.classList.remove('studio-active');
    studioView.classList.add('hidden');
    uploadView.classList.remove('hidden');
  }
});

// Initial route check
refreshLibraryCount();
const initialId = getStudioBookIdFromPath();
if (initialId) {
  loadStudioById(initialId);
}
