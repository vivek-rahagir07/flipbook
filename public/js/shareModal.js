import { escapeHtml } from './pdfRenderer.js';
import { downloadPortableFlipbookHtml } from './portableExport.js';
import { copyTextReliably, shareLinkNative } from './clipboard.js';

export function createShareModal() {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop hidden';
  modal.innerHTML = `
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="share-modal-title">
      <div class="modal-header">
        <div>
          <h2 id="share-modal-title">Share &amp; Export Flipbook</h2>
          <p id="share-modal-subtitle"></p>
        </div>
        <button type="button" class="fb-icon-btn" id="share-modal-close" aria-label="Close modal">&#x2715;</button>
      </div>
      <div class="modal-body">
        <div>
          <label class="mini-label" style="margin-bottom:6px">Exportable Flipbook Link</label>
          <div class="export-link-row">
            <input type="text" readonly id="share-modal-url" class="mono-url-input" />
            <button type="button" id="share-modal-copy-url" class="btn btn-primary">Copy Link</button>
            <button type="button" id="share-modal-native-share" class="btn btn-dark hidden">Share&#x2026;</button>
            <a id="share-modal-open" target="_blank" rel="noopener noreferrer" class="btn btn-outline">Open &#x2197;</a>
          </div>
        </div>

        <div>
          <label class="mini-label" style="margin-bottom:6px">Direct Generated PDF Link</label>
          <div class="export-link-row">
            <input type="text" readonly id="share-modal-pdf-url" class="mono-url-input" />
            <button type="button" id="share-modal-copy-pdf-url" class="btn btn-outline">Copy PDF Link</button>
            <a id="share-modal-open-pdf" target="_blank" rel="noopener noreferrer" class="btn btn-outline">Open &#x2197;</a>
          </div>
        </div>

        <div class="modal-grid">
          <div style="display:flex;flex-direction:column;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <label class="mini-label" style="margin:0;">Embed HTML (&lt;iframe&gt;)</label>
              <button type="button" id="share-modal-copy-embed" style="background:none;border:none;color:var(--accent);font-size:12px;font-weight:600;cursor:pointer;">Copy snippet</button>
            </div>
            <textarea readonly id="share-modal-embed" class="embed-textarea"></textarea>
          </div>
          <div class="qr-card">
            <span class="mini-label" style="margin:0;">QR Code</span>
            <img id="share-modal-qr" alt="Flipbook QR code" />
            <a id="share-modal-qr-dl" style="font-size:11px;font-weight:600;color:var(--accent);">Save PNG</a>
          </div>
        </div>

        <div class="modal-footer" style="flex-wrap:wrap;gap:10px;">
          <button type="button" id="share-modal-portable-btn" class="btn btn-dark" style="padding:7px 13px;">
            Download Portable Flipbook (.html)
          </button>
          <a id="share-modal-pdf-dl" style="font-weight:600;color:var(--ink-primary);">Download Original PDF</a>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const urlInput = modal.querySelector('#share-modal-url');
  const pdfUrlInput = modal.querySelector('#share-modal-pdf-url');
  const copyPdfUrlBtn = modal.querySelector('#share-modal-copy-pdf-url');
  const openPdfLinkEl = modal.querySelector('#share-modal-open-pdf');
  const embedInput = modal.querySelector('#share-modal-embed');
  const subtitleEl = modal.querySelector('#share-modal-subtitle');
  const openLinkEl = modal.querySelector('#share-modal-open');
  const qrImgEl = modal.querySelector('#share-modal-qr');
  const qrDlEl = modal.querySelector('#share-modal-qr-dl');
  const pdfDlEl = modal.querySelector('#share-modal-pdf-dl');
  const copyUrlBtn = modal.querySelector('#share-modal-copy-url');
  const nativeShareBtn = modal.querySelector('#share-modal-native-share');
  const copyEmbedBtn = modal.querySelector('#share-modal-copy-embed');
  const portableBtn = modal.querySelector('#share-modal-portable-btn');
  const closeBtn = modal.querySelector('#share-modal-close');

  let activeContext = null;

  const close = () => modal.classList.add('hidden');

  closeBtn.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  urlInput.addEventListener('focus', () => urlInput.select());
  pdfUrlInput.addEventListener('focus', () => pdfUrlInput.select());
  embedInput.addEventListener('focus', () => embedInput.select());

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    nativeShareBtn.classList.remove('hidden');
    nativeShareBtn.addEventListener('click', () => {
      if (!activeContext) return;
      shareLinkNative({
        title: activeContext.book.title,
        text: `Read "${activeContext.book.title}" as an interactive flipbook:`,
        url: urlInput.value,
      });
    });
  }

  copyUrlBtn.addEventListener('click', async () => {
    const ok = await copyTextReliably(urlInput.value);
    if (ok) {
      copyUrlBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyUrlBtn.textContent = 'Copy Link';
      }, 1800);
    }
  });

  copyPdfUrlBtn.addEventListener('click', async () => {
    const ok = await copyTextReliably(pdfUrlInput.value);
    if (ok) {
      copyPdfUrlBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyPdfUrlBtn.textContent = 'Copy PDF Link';
      }, 1800);
    }
  });

  copyEmbedBtn.addEventListener('click', async () => {
    const ok = await copyTextReliably(embedInput.value);
    if (ok) {
      copyEmbedBtn.textContent = 'Copied embed!';
      setTimeout(() => {
        copyEmbedBtn.textContent = 'Copy snippet';
      }, 1800);
    }
  });

  portableBtn.addEventListener('click', async () => {
    if (!activeContext) return;
    const prev = portableBtn.textContent;
    portableBtn.disabled = true;
    portableBtn.textContent = 'Bundling HTML…';
    try {
      await downloadPortableFlipbookHtml(activeContext.book, activeContext);
    } catch (err) {
      alert(err.message || 'Could not export portable HTML.');
    } finally {
      portableBtn.disabled = false;
      portableBtn.textContent = prev;
    }
  });

  return {
    open(book, opts = {}) {
      activeContext = { book, pdfSrc: opts.pdfSrc, pdfData: opts.pdfData };
      const shareUrl = opts.shareUrl || `${window.location.origin}/book/${book.id}`;
      const embedSep = shareUrl.includes('?') ? '&' : '?';
      const embedUrl = `${shareUrl}${embedSep}embed=1`;
      const embedCode = `<iframe src="${embedUrl}" width="100%" height="640" style="border:none;border-radius:12px;" allowfullscreen loading="lazy" title="${escapeHtml(book.title)}"></iframe>`;

      const qrApiUrl =
        book.id === 'external'
          ? `/api/books/external/qr?target=${encodeURIComponent(shareUrl)}`
          : `/api/books/${book.id}/qr`;

      const directPdfPath = opts.pdfSrc || `/api/books/${book.id}/pdf`;
      const directPdfFullUrl = directPdfPath.startsWith('http')
        ? directPdfPath
        : `${window.location.origin}${directPdfPath}`;

      subtitleEl.textContent = book.title;
      urlInput.value = shareUrl;
      pdfUrlInput.value = directPdfFullUrl;
      openPdfLinkEl.href = directPdfFullUrl;
      embedInput.value = embedCode;
      openLinkEl.href = shareUrl;
      qrImgEl.src = qrApiUrl;
      qrDlEl.href = qrApiUrl;
      qrDlEl.download = `${book.id}-qr.png`;
      pdfDlEl.href = opts.pdfSrc || `/api/books/${book.id}/download`;
      modal.classList.remove('hidden');
    },
    close,
  };
}
