import { createFlipbookViewer } from './flipbookViewer.js';
import { createShareModal } from './shareModal.js';
import { formatFileSize } from './pdfRenderer.js';
import { getLocalBookRecord, saveLocalBook } from './localStore.js';
import { copyTextReliably } from './clipboard.js';

const navBadge = document.getElementById('nav-book-count');
const uploadView = document.getElementById('upload-view');
const studioView = document.getElementById('studio-view');

// Source tabs
const tabSourceFile = document.getElementById('tab-source-file');
const tabSourceUrl = document.getElementById('tab-source-url');
const urlPanel = document.getElementById('url-panel');
const externalUrlInput = document.getElementById('external-url-input');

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
const studioPdfUrl = document.getElementById('studio-pdf-url');
const studioCopyPdfBtn = document.getElementById('studio-copy-pdf-btn');
const studioOpenPdfLink = document.getElementById('studio-open-pdf-link');
const studioShareBtn = document.getElementById('studio-share-btn');
const studioSaving = document.getElementById('studio-saving');
const studioTitleInput = document.getElementById('studio-title-input');
const studioAuthorInput = document.getElementById('studio-author-input');
const studioThemeSelect = document.getElementById('studio-theme-select');
const studioBindingBtn = document.getElementById('studio-binding-btn');
const studioViewerMount = document.getElementById('studio-viewer-mount');
const vercelHintEl = document.getElementById('vercel-storage-hint');

const shareModal = createShareModal();

let serverEnv = { isVercel: false, hasBlob: false, hasBlobReadWriteToken: false, hasGoogleDrive: false };
let sourceMode = 'file'; // 'file' | 'url'
let selectedFile = null;
let selectedTheme = 'parchment';
let selectedHardCover = true;
let activeBook = null;
let activePdfSource = null;
let activePdfBuffer = null;
let activeShareUrl = null;
let activeDirectPdfUrl = null;
let activeViewer = null;

fetch('/api/health')
  .then((r) => r.json())
  .then((d) => {
    serverEnv = {
      isVercel: Boolean(d.isVercel),
      hasBlob: Boolean(d.hasBlob),
      hasBlobReadWriteToken: Boolean(d.hasBlobReadWriteToken),
      hasGoogleDrive: Boolean(d.hasGoogleDrive),
    };
  })
  .catch(() => {});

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
  const match = window.location.pathname.match(/^\/studio\/([A-Za-z0-9_-]+)$/);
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

function updateSubmitState() {
  if (sourceMode === 'file') {
    submitUploadBtn.disabled = !selectedFile;
    submitUploadBtn.textContent = 'Generate Flipbook & Export Link';
  } else {
    const val = externalUrlInput.value.trim();
    submitUploadBtn.disabled = !/^https?:\/\/.+/i.test(val);
    submitUploadBtn.textContent = 'Create Shareable Flipbook Link';
  }
}

tabSourceFile.addEventListener('click', () => {
  sourceMode = 'file';
  tabSourceFile.classList.add('active');
  tabSourceUrl.classList.remove('active');
  dropzone.classList.remove('hidden');
  urlPanel.classList.add('hidden');
  showError(null);
  updateSubmitState();
});

tabSourceUrl.addEventListener('click', () => {
  sourceMode = 'url';
  tabSourceUrl.classList.add('active');
  tabSourceFile.classList.remove('active');
  dropzone.classList.add('hidden');
  urlPanel.classList.remove('hidden');
  showError(null);
  updateSubmitState();
  externalUrlInput.focus();
});

externalUrlInput.addEventListener('input', () => {
  updateSubmitState();
  if (!titleInput.value.trim()) {
    try {
      const u = new URL(externalUrlInput.value.trim());
      if (u.hostname.includes('google.com')) {
        titleInput.value = 'Google Drive Book';
        return;
      }
      const seg = u.pathname.split('/').filter(Boolean).pop() || '';
      const clean = decodeURIComponent(seg).replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
      if (clean && clean !== 'view' && clean !== 'edit') titleInput.value = clean;
    } catch {
      // Ignore partial URL
    }
  }
});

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
  updateSubmitState();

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

function buildExternalShareUrl(book, rawSrcUrl) {
  const params = new URLSearchParams({
    src: rawSrcUrl,
    title: book.title || 'Flipbook',
    author: book.author || '',
    theme: book.theme || 'parchment',
    hardCover: book.hardCover ? '1' : '0',
  });
  return `${window.location.origin}/book/external?${params.toString()}`;
}

async function uploadViaVercelBlob(file, meta) {
  const { put, uploadPresigned } = await import('https://esm.sh/@vercel/blob@2.9.0/client');
  let id;
  let blobRes;
  let usedAccess = 'public';

  const onUploadProgress = (evt) => {
    if (typeof evt.percentage === 'number') {
      const pct = Math.round(evt.percentage);
      progressFill.style.width = `${pct}%`;
      progressPct.textContent = `${pct}%`;
    }
  };

  if (serverEnv.hasBlobReadWriteToken) {
    const tokenRes = await fetch('/api/blob/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: meta.title }),
    });
    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.clientToken) {
      throw new Error(tokenData.error || 'Could not obtain upload token.');
    }
    id = tokenData.id;
    try {
      blobRes = await put(tokenData.pathname, file, {
        access: 'public',
        token: tokenData.clientToken,
        contentType: 'application/pdf',
        multipart: file.size > 4 * 1024 * 1024,
        onUploadProgress,
      });
    } catch {
      usedAccess = 'private';
      blobRes = await put(tokenData.pathname, file, {
        access: 'private',
        token: tokenData.clientToken,
        contentType: 'application/pdf',
        multipart: file.size > 4 * 1024 * 1024,
        onUploadProgress,
      });
    }
  } else {
    const slug = meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'book';
    id = `${slug}-${Math.random().toString(16).slice(2, 8)}`;
    const pathname = `pdfs/${id}.pdf`;
    try {
      blobRes = await uploadPresigned(pathname, file, {
        access: 'public',
        handleUploadUrl: '/api/blob/presign',
        contentType: 'application/pdf',
        multipart: file.size > 4 * 1024 * 1024,
        onUploadProgress,
      });
    } catch {
      usedAccess = 'private';
      blobRes = await uploadPresigned(pathname, file, {
        access: 'private',
        handleUploadUrl: '/api/blob/presign',
        contentType: 'application/pdf',
        multipart: file.size > 4 * 1024 * 1024,
        onUploadProgress,
      });
    }
  }

  const regRes = await fetch('/api/books/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id,
      title: meta.title,
      author: meta.author,
      originalFilename: file.name,
      fileSize: file.size,
      theme: meta.theme,
      hardCover: meta.hardCover,
      pdfUrl: blobRes.url,
      blobAccess: usedAccess,
    }),
  });
  const regData = await regRes.json();
  if (!regRes.ok || !regData.book) {
    throw new Error(regData.error || 'Failed to register book.');
  }
  return regData.book;
}

uploadForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  showError(null);

  if (sourceMode === 'url') {
    const rawUrl = externalUrlInput.value.trim();
    if (!/^https?:\/\/.+/i.test(rawUrl)) {
      showError('Please enter a valid http(s) PDF URL.');
      return;
    }
    const book = {
      id: 'external',
      title: titleInput.value.trim() || 'Shared PDF Book',
      author: authorInput.value.trim(),
      theme: selectedTheme,
      hardCover: selectedHardCover,
      soundEnabled: true,
      externalSrc: rawUrl,
      createdAt: new Date().toISOString(),
    };
    const shareUrl = buildExternalShareUrl(book, rawUrl);
    const proxyUrl = `/api/proxy-pdf?url=${encodeURIComponent(rawUrl)}`;
    const slug = book.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'drive';
    saveLocalBook({ ...book, id: `${slug}-url-${Math.random().toString(16).slice(2, 6)}`, shareUrl }, null);
    renderStudio(book, { pdfSource: proxyUrl, shareUrl });
    return;
  }

  if (!selectedFile) return;

  submitUploadBtn.disabled = true;
  submitUploadBtn.textContent = 'Creating Flipbook…';
  progressWrap.classList.remove('hidden');
  progressFill.style.width = '0%';
  progressPct.textContent = '0%';

  const file = selectedFile;
  const title = titleInput.value.trim() || file.name.replace(/\.pdf$/i, '') || 'Untitled Book';
  const author = authorInput.value.trim();

  // Read buffer for local IndexedDB cache / Portable HTML fallback
  let fileBuffer = null;
  try {
    if (file.size <= 60 * 1024 * 1024) {
      fileBuffer = await file.arrayBuffer();
    }
  } catch {
    fileBuffer = null;
  }

  // Path 1: Direct browser-to-Vercel-Blob upload for files > 4 MB when BLOB_READ_WRITE_TOKEN is configured
  if (serverEnv.hasBlob && file.size > 4 * 1024 * 1024) {
    try {
      const book = await uploadViaVercelBlob(file, {
        title,
        author,
        theme: selectedTheme,
        hardCover: selectedHardCover,
      });
      if (fileBuffer) await saveLocalBook(book, fileBuffer);
      selectedFile = null;
      progressWrap.classList.add('hidden');
      updateSubmitState();
      navigateToStudio(book.id, book, fileBuffer);
    } catch (err) {
      progressWrap.classList.add('hidden');
      updateSubmitState();
      showError(err.message || 'Cloud upload failed.');
    }
    return;
  }

  // Path 2: Standard Express upload (/api/books)
  const fd = new FormData();
  fd.append('file', file);
  fd.append('title', title);
  fd.append('author', author);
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

  xhr.onload = async () => {
    progressWrap.classList.add('hidden');

    if (xhr.status === 413 && fileBuffer) {
      // On Vercel without Blob (> 4.4 MB): fall back to browser-local Studio + Portable HTML Export
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'book';
      const localBook = {
        id: `${slug}-local-${Math.random().toString(16).slice(2, 6)}`,
        title,
        author,
        originalFilename: file.name,
        fileSize: file.size,
        pageCount: null,
        theme: selectedTheme,
        hardCover: selectedHardCover,
        soundEnabled: true,
        createdAt: new Date().toISOString(),
        views: 0,
        localOnly: true,
      };
      await saveLocalBook(localBook, fileBuffer);
      selectedFile = null;
      updateSubmitState();
      navigateToStudio(localBook.id, localBook, fileBuffer);
      return;
    }

    try {
      const res = JSON.parse(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300 && res.book) {
        if (fileBuffer) await saveLocalBook(res.book, fileBuffer);
        selectedFile = null;
        updateSubmitState();
        navigateToStudio(res.book.id, res.book, fileBuffer);
      } else {
        updateSubmitState();
        showError(res.error || 'Upload failed. Please try again.');
      }
    } catch {
      updateSubmitState();
      showError('Unexpected server response during upload.');
    }
  };

  xhr.onerror = () => {
    progressWrap.classList.add('hidden');
    updateSubmitState();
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
  if (activeBook.externalSrc) {
    Object.assign(activeBook, patch);
    activeShareUrl = buildExternalShareUrl(activeBook, activeBook.externalSrc);
    studioExportUrl.value = activeShareUrl;
    studioOpenLink.href = activeShareUrl;
    return;
  }
  if (activeBook.localOnly) {
    Object.assign(activeBook, patch);
    await saveLocalBook(activeBook, activePdfBuffer);
    return;
  }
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
      if (activePdfBuffer) await saveLocalBook(activeBook, activePdfBuffer);
    }
  } catch {
    // Ignore
  } finally {
    studioSaving.classList.add('hidden');
  }
}

function renderStudio(book, opts = {}) {
  const sameOriginPdf = `/api/books/${book.id}/pdf`;
  const publicBlobUrl = book.blobAccess === 'public' && book.pdfUrl ? book.pdfUrl : null;
  const useBlobPrimary = publicBlobUrl && Number(book.fileSize || 0) > 4 * 1024 * 1024;
  const fallbackPdfSource = !opts.pdfSource && publicBlobUrl ? (useBlobPrimary ? sameOriginPdf : publicBlobUrl) : null;

  activeBook = book;
  activePdfBuffer = opts.pdfBuffer || null;
  activePdfSource =
    opts.pdfSource ||
    (useBlobPrimary
      ? publicBlobUrl
      : activePdfBuffer
      ? new Uint8Array(activePdfBuffer.slice(0))
      : sameOriginPdf);
  activeShareUrl = opts.shareUrl || `${window.location.origin}/book/${book.id}`;
  activeDirectPdfUrl =
    publicBlobUrl ||
    (typeof activePdfSource === 'string'
      ? activePdfSource.startsWith('http')
        ? activePdfSource
        : `${window.location.origin}${activePdfSource}`
      : `${window.location.origin}${sameOriginPdf}`);

  document.body.classList.add('studio-active');
  uploadView.classList.add('hidden');
  studioView.classList.remove('hidden');

  studioExportUrl.value = activeShareUrl;
  studioOpenLink.href = activeShareUrl;
  studioPdfUrl.value = book.localOnly ? 'Browser-local preview (export HTML or connect Blob/Drive)' : activeDirectPdfUrl;
  studioOpenPdfLink.href = activeDirectPdfUrl;
  studioOpenPdfLink.classList.toggle('hidden', Boolean(book.localOnly));
  studioCopyPdfBtn.disabled = Boolean(book.localOnly);
  studioTitleInput.value = book.title;
  studioAuthorInput.value = book.author || '';
  studioThemeSelect.value = book.theme || 'parchment';
  studioBindingBtn.textContent = book.hardCover ? 'Hardcover' : 'Softcover';
  studioBindingBtn.className = book.hardCover ? 'btn btn-dark' : 'btn btn-outline';
  studioBindingBtn.style.padding = '7px 12px';

  const isPreviewHost = /-git-|-viveks-projects-|[a-z0-9]+-[a-z0-9]{9}-[a-z0-9-]+\.vercel\.app$/i.test(
    window.location.hostname
  );

  // Show helpful storage / preview-URL banner
  const statusBadge = document.querySelector('#studio-view .status-badge');
  if (book.localOnly) {
    if (statusBadge) statusBadge.textContent = 'Browser Preview Only (Too large for /tmp)';
    vercelHintEl.innerHTML =
      '<strong>File exceeds Vercel’s 4.4 MB serverless upload limit:</strong> Previewing from browser storage. Click <strong>Embed, QR &amp; HTML &rarr; Download Portable Flipbook (.html)</strong> to share it anywhere, or connect <strong>Vercel Blob</strong> / <strong>Google Drive</strong>.';
    vercelHintEl.classList.remove('hidden');
  } else if (
    serverEnv.isVercel &&
    !serverEnv.hasBlob &&
    !serverEnv.hasGoogleDrive &&
    !book.isSample &&
    !book.externalSrc
  ) {
    if (statusBadge) statusBadge.textContent = 'Temporary Link (Connect Vercel Blob or Google Drive)';
    vercelHintEl.innerHTML =
      '<strong>Temporary Vercel Mode:</strong> Without Vercel Blob or Google Drive API configured, uploaded PDFs live only in temporary server memory. Connect <strong>Vercel Blob</strong> in Vercel Storage OR add <code>GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_SECRET</code>, <code>GOOGLE_REFRESH_TOKEN</code> to upload straight to your Google Drive.';
    vercelHintEl.classList.remove('hidden');
  } else if (isPreviewHost) {
    if (statusBadge) statusBadge.textContent = 'Vercel Preview Link (Login required for others)';
    vercelHintEl.innerHTML =
      '<strong>Heads up:</strong> You are viewing a private Vercel <em>Preview</em> URL. To share links publicly with everyone without a Vercel login prompt, open your main <strong>Production domain</strong> (e.g. <code>flipbook-lk6h.vercel.app</code>) or disable Vercel Authentication in Project Settings &rarr; Deployment Protection.';
    vercelHintEl.classList.remove('hidden');
  } else {
    if (statusBadge) statusBadge.textContent = 'Exportable Flipbook & Direct PDF Links Ready';
    vercelHintEl.classList.add('hidden');
  }

  if (activeViewer) {
    activeViewer.destroy();
    activeViewer = null;
  }

  activeViewer = createFlipbookViewer(studioViewerMount, {
    book,
    pdfSource: activePdfSource,
    fallbackPdfSource,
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
studioPdfUrl.addEventListener('focus', () => studioPdfUrl.select());

studioCopyBtn.addEventListener('click', async () => {
  if (!activeShareUrl) return;
  const ok = await copyTextReliably(activeShareUrl);
  if (ok) {
    studioCopyBtn.textContent = 'Copied!';
    setTimeout(() => {
      studioCopyBtn.textContent = 'Copy Flipbook';
    }, 1800);
  }
});

studioCopyPdfBtn.addEventListener('click', async () => {
  if (!activeDirectPdfUrl || activeBook?.localOnly) return;
  const ok = await copyTextReliably(activeDirectPdfUrl);
  if (ok) {
    studioCopyPdfBtn.textContent = 'Copied!';
    setTimeout(() => {
      studioCopyPdfBtn.textContent = 'Copy Direct PDF Link';
    }, 1800);
  }
});

studioShareBtn.addEventListener('click', () => {
  if (!activeBook) return;
  shareModal.open(activeBook, {
    shareUrl: activeShareUrl,
    pdfSrc: typeof activePdfSource === 'string' ? activePdfSource : undefined,
    pdfData: activePdfBuffer || undefined,
  });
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
    if (res.ok) {
      const data = await res.json();
      const localRec = await getLocalBookRecord(id);
      renderStudio(data.book, { pdfBuffer: localRec?.pdfData || null });
      refreshLibraryCount();
      return;
    }

    const localRec = await getLocalBookRecord(id);
    if (localRec?.meta && localRec?.pdfData) {
      renderStudio(localRec.meta, { pdfBuffer: localRec.pdfData });
      refreshLibraryCount();
      return;
    }

    throw new Error('Flipbook not found.');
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

function navigateToStudio(id, preloadedBook = null, pdfBuffer = null) {
  window.history.pushState({ studioId: id }, '', `/studio/${id}`);
  refreshLibraryCount();
  if (preloadedBook) {
    renderStudio(preloadedBook, { pdfBuffer });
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

refreshLibraryCount();
const initialId = getStudioBookIdFromPath();
if (initialId) {
  loadStudioById(initialId);
}
