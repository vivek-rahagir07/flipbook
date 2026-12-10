import { escapeHtml } from './pdfRenderer.js';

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
            <a id="share-modal-open" target="_blank" rel="noopener noreferrer" class="btn btn-outline">Open &#x2197;</a>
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

        <div class="modal-footer">
          <span>Anyone with the link can read this flipbook.</span>
          <a id="share-modal-pdf-dl" style="font-weight:600;color:var(--ink-primary);">Download Original PDF</a>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const urlInput = modal.querySelector('#share-modal-url');
  const embedInput = modal.querySelector('#share-modal-embed');
  const subtitleEl = modal.querySelector('#share-modal-subtitle');
  const openLinkEl = modal.querySelector('#share-modal-open');
  const qrImgEl = modal.querySelector('#share-modal-qr');
  const qrDlEl = modal.querySelector('#share-modal-qr-dl');
  const pdfDlEl = modal.querySelector('#share-modal-pdf-dl');
  const copyUrlBtn = modal.querySelector('#share-modal-copy-url');
  const copyEmbedBtn = modal.querySelector('#share-modal-copy-embed');
  const closeBtn = modal.querySelector('#share-modal-close');

  const close = () => modal.classList.add('hidden');

  closeBtn.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });
  urlInput.addEventListener('focus', () => urlInput.select());
  embedInput.addEventListener('focus', () => embedInput.select());

  copyUrlBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(urlInput.value);
      copyUrlBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyUrlBtn.textContent = 'Copy Link';
      }, 1800);
    } catch {
      // Ignore
    }
  });

  copyEmbedBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(embedInput.value);
      copyEmbedBtn.textContent = 'Copied embed!';
      setTimeout(() => {
        copyEmbedBtn.textContent = 'Copy snippet';
      }, 1800);
    } catch {
      // Ignore
    }
  });

  return {
    open(book) {
      const shareUrl = `${window.location.origin}/book/${book.id}`;
      const embedUrl = `${shareUrl}?embed=1`;
      const embedCode = `<iframe src="${embedUrl}" width="100%" height="640" style="border:none;border-radius:12px;" allowfullscreen loading="lazy" title="${escapeHtml(book.title)}"></iframe>`;

      subtitleEl.textContent = book.title;
      urlInput.value = shareUrl;
      embedInput.value = embedCode;
      openLinkEl.href = shareUrl;
      qrImgEl.src = `/api/books/${book.id}/qr`;
      qrDlEl.href = `/api/books/${book.id}/qr`;
      qrDlEl.download = `${book.id}-qr.png`;
      pdfDlEl.href = `/api/books/${book.id}/download`;
      modal.classList.remove('hidden');
    },
    close,
  };
}
