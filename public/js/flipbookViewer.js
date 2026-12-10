import { PageFlip } from '/vendor/page-flip/page-flip.module.js';
import { loadPdfDocument, renderPdfPageToCanvas } from './pdfRenderer.js';
import { playPageFlipSound } from './sound.js';

export function createFlipbookViewer(container, options = {}) {
  const state = {
    book: options.book,
    theme: options.theme || options.book?.theme || 'parchment',
    hardCover: options.hardCover ?? options.book?.hardCover ?? true,
    soundEnabled: options.soundEnabled ?? options.book?.soundEnabled ?? true,
    loadedPdf: null,
    pageFlip: null,
    pageCanvases: [],
    pageOverlays: [],
    renderedQuality: new Map(),
    inFlight: new Set(),
    currentPage: 0,
    zoom: 1,
    forceSinglePage: false,
    stageWidth: 960,
    stageHeight: 640,
    drawerTab: 'none', // 'none' | 'thumbnails' | 'toc'
    suppressNextFlipSound: false,
    lastSoundAt: 0,
    destroyed: false,
  };

  container.innerHTML = `
    <div class="fb-viewer theme-${state.theme}" id="fb-root">
      <div class="fb-stage" id="fb-stage">
        <div class="fb-loading" id="fb-loading">
          <div class="spinner"></div>
          <div style="font-size:14px;font-weight:600;">Preparing your flipbook…</div>
          <div style="font-size:12px;opacity:0.7;">Parsing PDF pages and building spreads</div>
        </div>

        <div class="error-banner hidden" id="fb-error" style="max-width:420px;text-align:center;"></div>

        <button type="button" class="fb-side-arrow prev hidden" id="fb-side-prev" aria-label="Previous page">&#x2039;</button>
        <button type="button" class="fb-side-arrow next hidden" id="fb-side-next" aria-label="Next page">&#x203A;</button>

        <div class="fb-scale-wrap" id="fb-scale-wrap">
          <div id="fb-book-mount"></div>
        </div>

        <aside class="fb-drawer hidden" id="fb-drawer">
          <div class="fb-drawer-head">
            <div class="fb-drawer-tabs">
              <button type="button" class="fb-tab-btn active" id="fb-tab-thumbs">Pages</button>
              <button type="button" class="fb-tab-btn" id="fb-tab-toc">Contents</button>
            </div>
            <button type="button" class="fb-icon-btn" id="fb-drawer-close" aria-label="Close drawer">&#x2715;</button>
          </div>
          <div class="fb-drawer-body" id="fb-drawer-body"></div>
        </aside>
      </div>

      <div class="fb-toolbar">
        <div class="fb-tool-group">
          <button type="button" class="fb-icon-btn" id="fb-btn-drawer" title="Pages &amp; Contents">Pages</button>
          <button type="button" class="fb-icon-btn" id="fb-btn-first" title="First page (Home)">&#x226A;</button>
          <button type="button" class="fb-icon-btn" id="fb-btn-prev" title="Previous page (Left Arrow)">&#x2039;</button>
          <form class="fb-jump-form" id="fb-jump-form">
            <input type="text" inputmode="numeric" class="fb-jump-input" id="fb-jump-input" value="1" aria-label="Jump to page" />
            <span class="fb-spread-label" id="fb-spread-label">—</span>
          </form>
          <button type="button" class="fb-icon-btn" id="fb-btn-next" title="Next page (Right Arrow)">&#x203A;</button>
          <button type="button" class="fb-icon-btn" id="fb-btn-last" title="Last page (End)">&#x226B;</button>
        </div>

        <div class="fb-scrubber-wrap" id="fb-scrubber-wrap">
          <input type="range" min="0" max="0" value="0" class="folio-scrubber" id="fb-scrubber" aria-label="Page scrubber" />
        </div>

        <div class="fb-tool-group">
          <button type="button" class="fb-icon-btn hide-mobile" id="fb-btn-spread" title="Toggle single/spread view">Spread</button>
          <button type="button" class="fb-icon-btn hide-mobile" id="fb-btn-zoom-out" title="Zoom out">&#x2212;</button>
          <button type="button" class="fb-icon-btn hide-mobile" id="fb-btn-zoom-reset" title="Reset zoom">100%</button>
          <button type="button" class="fb-icon-btn hide-mobile" id="fb-btn-zoom-in" title="Zoom in">+</button>
          <button type="button" class="fb-icon-btn" id="fb-btn-sound" title="Toggle page-turn sound"></button>
          <button type="button" class="fb-icon-btn" id="fb-btn-fullscreen" title="Fullscreen (F)">&#x26F6;</button>
        </div>
      </div>
    </div>
  `;

  const rootEl = container.querySelector('#fb-root');
  const stageEl = container.querySelector('#fb-stage');
  const loadingEl = container.querySelector('#fb-loading');
  const errorEl = container.querySelector('#fb-error');
  const scaleWrapEl = container.querySelector('#fb-scale-wrap');
  const mountEl = container.querySelector('#fb-book-mount');
  mountEl.addEventListener('contextmenu', (e) => e.preventDefault());
  const sidePrevBtn = container.querySelector('#fb-side-prev');
  const sideNextBtn = container.querySelector('#fb-side-next');
  const drawerEl = container.querySelector('#fb-drawer');
  const drawerBodyEl = container.querySelector('#fb-drawer-body');
  const tabThumbsBtn = container.querySelector('#fb-tab-thumbs');
  const tabTocBtn = container.querySelector('#fb-tab-toc');
  const drawerCloseBtn = container.querySelector('#fb-drawer-close');
  const btnDrawer = container.querySelector('#fb-btn-drawer');
  const btnFirst = container.querySelector('#fb-btn-first');
  const btnPrev = container.querySelector('#fb-btn-prev');
  const btnNext = container.querySelector('#fb-btn-next');
  const btnLast = container.querySelector('#fb-btn-last');
  const jumpForm = container.querySelector('#fb-jump-form');
  const jumpInput = container.querySelector('#fb-jump-input');
  const spreadLabelEl = container.querySelector('#fb-spread-label');
  const scrubberWrapEl = container.querySelector('#fb-scrubber-wrap');
  const scrubberEl = container.querySelector('#fb-scrubber');
  const btnSpread = container.querySelector('#fb-btn-spread');
  const btnZoomOut = container.querySelector('#fb-btn-zoom-out');
  const btnZoomReset = container.querySelector('#fb-btn-zoom-reset');
  const btnZoomIn = container.querySelector('#fb-btn-zoom-in');
  const btnSound = container.querySelector('#fb-btn-sound');
  const btnFullscreen = container.querySelector('#fb-btn-fullscreen');

  function updateSoundIcon() {
    btnSound.textContent = state.soundEnabled ? 'Sound On' : 'Muted';
  }
  updateSoundIcon();

  function isSinglePageMode() {
    return state.forceSinglePage || state.stageWidth < 760;
  }

  function computePageDimensions() {
    const ratio = state.loadedPdf?.aspectRatio || 2 / 3;
    const single = isSinglePageMode();
    const horizontalPad = single ? 48 : 88;
    const verticalPad = 44;

    const maxBookWidth = Math.max(220, state.stageWidth - horizontalPad);
    const maxBookHeight = Math.max(260, state.stageHeight - verticalPad);
    const maxPageWidth = single ? maxBookWidth : Math.floor(maxBookWidth / 2);

    let pageWidth = maxPageWidth;
    let pageHeight = Math.floor(pageWidth / ratio);

    if (pageHeight > maxBookHeight) {
      pageHeight = maxBookHeight;
      pageWidth = Math.floor(pageHeight * ratio);
    }

    return {
      width: Math.max(180, pageWidth),
      height: Math.max(240, pageHeight),
    };
  }

  function updateControlsUI() {
    const total = state.loadedPdf?.numPages || state.book?.pageCount || 0;
    const current = state.currentPage;
    const single = isSinglePageMode();

    jumpInput.value = String(current + 1);
    scrubberEl.max = String(Math.max(0, total - 1));
    scrubberEl.value = String(current);
    scrubberWrapEl.classList.toggle('hidden', total <= 1);

    let label = '—';
    if (total === 1) {
      label = '1 of 1';
    } else if (total > 0) {
      const one = current + 1;
      if (single) {
        label = `${one} of ${total}`;
      } else if (state.hardCover && current === 0) {
        label = `Cover · 1 of ${total}`;
      } else if (state.hardCover && total > 1 && current === total - 1 && total % 2 === 0) {
        label = `Back · ${total} of ${total}`;
      } else {
        const right = Math.min(total, one + 1);
        label = one === right ? `${one} of ${total}` : `${one}–${right} of ${total}`;
      }
    }
    spreadLabelEl.textContent = label;

    const atStart = current <= 0;
    const atEnd = !total || current >= total - 1;
    btnFirst.disabled = atStart;
    btnPrev.disabled = atStart;
    sidePrevBtn.disabled = atStart;
    btnNext.disabled = atEnd;
    btnLast.disabled = atEnd;
    sideNextBtn.disabled = atEnd;

    btnSpread.textContent = state.forceSinglePage ? '2-Page' : '1-Page';
    btnZoomReset.textContent = `${Math.round(state.zoom * 100)}%`;
    btnZoomOut.disabled = state.zoom <= 1;
    btnZoomIn.disabled = state.zoom >= 1.7;
    stageEl.classList.toggle('is-zoomed', state.zoom > 1);
    scaleWrapEl.style.transform = `scale(${state.zoom})`;
  }

  async function renderVisibleWindow(centerIndex) {
    if (!state.loadedPdf || state.destroyed) return;
    const total = state.loadedPdf.numPages;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const qualityScale = dpr * Math.max(1, state.zoom);
    const { width: pageWidth } = computePageDimensions();

    const indices = [];
    const pushIdx = (i) => {
      if (i >= 0 && i < total && !indices.includes(i)) indices.push(i);
    };

    for (let offset = 0; offset <= 6; offset++) {
      pushIdx(centerIndex + offset);
      pushIdx(centerIndex - offset);
    }

    for (const idx of indices) {
      if (state.destroyed) return;
      const canvas = state.pageCanvases[idx];
      if (!canvas) continue;

      const prevQuality = state.renderedQuality.get(idx) || 0;
      if (prevQuality >= qualityScale - 0.05 || state.inFlight.has(idx)) continue;

      state.inFlight.add(idx);
      try {
        await renderPdfPageToCanvas(state.loadedPdf.doc, idx + 1, canvas, pageWidth, qualityScale);
        state.renderedQuality.set(idx, qualityScale);
        const overlay = state.pageOverlays[idx];
        if (overlay) {
          overlay.style.opacity = '0';
          overlay.style.pointerEvents = 'none';
          overlay.style.display = 'none';
        }
      } catch {
        // Ignore cancelled renders
      } finally {
        state.inFlight.delete(idx);
      }
    }
  }

  function mountPageFlip() {
    if (!state.loadedPdf || state.destroyed) return;

    if (state.pageFlip) {
      try {
        state.pageFlip.destroy();
      } catch {
        // Ignore
      }
      state.pageFlip = null;
    }

    mountEl.innerHTML = '';
    state.pageCanvases = [];
    state.pageOverlays = [];
    state.renderedQuality.clear();
    state.inFlight.clear();

    const bookWrapper = document.createElement('div');
    mountEl.appendChild(bookWrapper);

    const total = state.loadedPdf.numPages;
    const pageElements = [];

    for (let i = 0; i < total; i++) {
      const pageEl = document.createElement('div');
      pageEl.className = 'flipbook-page';
      pageEl.setAttribute(
        'data-density',
        state.hardCover && (i === 0 || i === total - 1) ? 'hard' : 'soft'
      );

      const canvas = document.createElement('canvas');
      pageEl.appendChild(canvas);
      state.pageCanvases.push(canvas);

      const overlay = document.createElement('div');
      overlay.className = 'fb-page-placeholder';
      overlay.textContent = `Page ${i + 1}`;
      pageEl.appendChild(overlay);
      state.pageOverlays.push(overlay);

      bookWrapper.appendChild(pageEl);
      pageElements.push(pageEl);
    }

    const { width, height } = computePageDimensions();
    const startPage = Math.min(state.currentPage, Math.max(0, total - 1));

    const pf = new PageFlip(bookWrapper, {
      width,
      height,
      size: 'fixed',
      minWidth: 180,
      maxWidth: 1600,
      minHeight: 240,
      maxHeight: 2000,
      drawShadow: true,
      flippingTime: 700,
      usePortrait: isSinglePageMode(),
      startZIndex: 0,
      autoSize: false,
      maxShadowOpacity: 0.42,
      showCover: state.hardCover,
      mobileScrollSupport: false,
      startPage,
      clickEventForward: true,
      useMouseEvents: true,
      swipeDistance: 24,
      showPageCorners: true,
      disableFlipByClick: false,
    });

    pf.loadFromHTML(pageElements);
    pf.on('flip', (e) => {
      const next = typeof e.data === 'number' ? e.data : 0;
      state.currentPage = next;
      updateControlsUI();
      highlightActiveThumb();
      const now = Date.now();
      if (state.suppressNextFlipSound) {
        state.suppressNextFlipSound = false;
      } else if (state.soundEnabled && now - state.lastSoundAt > 140) {
        state.lastSoundAt = now;
        playPageFlipSound();
      }
      renderVisibleWindow(next);
    });

    state.pageFlip = pf;
    updateControlsUI();
    renderVisibleWindow(startPage);
  }

  function goToPage(zeroIndex, silent = false) {
    if (!state.pageFlip || !state.loadedPdf) return;
    const clamped = Math.max(0, Math.min(state.loadedPdf.numPages - 1, zeroIndex));
    state.currentPage = clamped;
    updateControlsUI();
    highlightActiveThumb();
    renderVisibleWindow(clamped);
    if (silent) {
      state.suppressNextFlipSound = true;
    }
    try {
      state.pageFlip.turnToPage(clamped);
    } catch {
      state.pageFlip.flip(clamped);
    }
  }

  function highlightActiveThumb() {
    const btns = drawerBodyEl.querySelectorAll('.thumb-btn');
    btns.forEach((btn, idx) => {
      btn.classList.toggle('active', idx === state.currentPage);
    });
  }

  function renderDrawerContent() {
    drawerEl.classList.toggle('hidden', state.drawerTab === 'none');
    btnDrawer.classList.toggle('active', state.drawerTab !== 'none');
    tabThumbsBtn.classList.toggle('active', state.drawerTab === 'thumbnails');
    tabTocBtn.classList.toggle('active', state.drawerTab === 'toc');

    if (state.drawerTab === 'none' || !state.loadedPdf) return;

    drawerBodyEl.innerHTML = '';

    if (state.drawerTab === 'thumbnails') {
      const grid = document.createElement('div');
      grid.className = 'thumb-grid';

      const io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              const btn = entry.target;
              const pageIdx = Number(btn.dataset.pageIndex);
              const canvas = btn.querySelector('canvas');
              io.unobserve(btn);
              if (canvas && !btn.dataset.rendered) {
                btn.dataset.rendered = '1';
                renderPdfPageToCanvas(state.loadedPdf.doc, pageIdx + 1, canvas, 115, 1.5).catch(() => {});
              }
            }
          }
        },
        { root: drawerBodyEl, threshold: 0.05 }
      );

      for (let i = 0; i < state.loadedPdf.numPages; i++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `thumb-btn ${i === state.currentPage ? 'active' : ''}`;
        btn.dataset.pageIndex = String(i);

        const box = document.createElement('div');
        box.className = 'thumb-box';
        box.style.aspectRatio = String(state.loadedPdf.aspectRatio || 2 / 3);

        const canvas = document.createElement('canvas');
        box.appendChild(canvas);

        const num = document.createElement('span');
        num.className = 'thumb-num';
        num.textContent = `p. ${i + 1}`;

        btn.appendChild(box);
        btn.appendChild(num);
        btn.addEventListener('click', () => {
          goToPage(i);
          if (state.stageWidth < 760) {
            state.drawerTab = 'none';
            renderDrawerContent();
          }
        });

        grid.appendChild(btn);
        io.observe(btn);
      }

      drawerBodyEl.appendChild(grid);
    } else if (state.drawerTab === 'toc') {
      const outline = state.loadedPdf.outline || [];
      if (!outline.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:36px 12px;text-align:center;font-size:12px;opacity:0.75;';
        empty.innerHTML =
          '<p style="font-weight:600;margin:0 0 6px;">No Table of Contents</p><p style="margin:0;line-height:1.5;">This PDF has no embedded bookmarks. Use the Pages tab to browse visually.</p>';
        drawerBodyEl.appendChild(empty);
        return;
      }

      const buildList = (items) => {
        const ul = document.createElement('ul');
        ul.className = 'toc-list';
        for (const item of items) {
          const li = document.createElement('li');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'toc-item-btn';
          btn.disabled = !item.pageNumber;

          const titleSpan = document.createElement('span');
          titleSpan.textContent = item.title;
          btn.appendChild(titleSpan);

          if (item.pageNumber) {
            const pgSpan = document.createElement('span');
            pgSpan.className = 'toc-page-num';
            pgSpan.textContent = String(item.pageNumber);
            btn.appendChild(pgSpan);
            btn.addEventListener('click', () => goToPage(item.pageNumber - 1));
          }

          li.appendChild(btn);
          if (item.items?.length) {
            li.appendChild(buildList(item.items));
          }
          ul.appendChild(li);
        }
        return ul;
      };

      drawerBodyEl.appendChild(buildList(outline));
    }
  }

  // Event bindings
  btnFirst.addEventListener('click', () => goToPage(0));
  btnPrev.addEventListener('click', () => state.pageFlip?.flipPrev());
  sidePrevBtn.addEventListener('click', () => state.pageFlip?.flipPrev());
  btnNext.addEventListener('click', () => state.pageFlip?.flipNext());
  sideNextBtn.addEventListener('click', () => state.pageFlip?.flipNext());
  btnLast.addEventListener('click', () => {
    if (state.loadedPdf) goToPage(state.loadedPdf.numPages - 1);
  });

  jumpForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const num = parseInt(jumpInput.value, 10);
    if (!Number.isNaN(num) && state.loadedPdf) {
      goToPage(num - 1);
    }
  });

  scrubberEl.addEventListener('input', (e) => {
    goToPage(Number(e.target.value), true);
  });

  btnSpread.addEventListener('click', () => {
    state.forceSinglePage = !state.forceSinglePage;
    mountPageFlip();
  });

  btnZoomOut.addEventListener('click', () => {
    state.zoom = Math.max(1, Number((state.zoom - 0.35).toFixed(2)));
    updateControlsUI();
    renderVisibleWindow(state.currentPage);
  });

  btnZoomReset.addEventListener('click', () => {
    state.zoom = 1;
    updateControlsUI();
  });

  btnZoomIn.addEventListener('click', () => {
    state.zoom = Math.min(1.7, Number((state.zoom + 0.35).toFixed(2)));
    updateControlsUI();
    renderVisibleWindow(state.currentPage);
  });

  btnSound.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    updateSoundIcon();
    options.onSoundToggle?.(state.soundEnabled);
  });

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      rootEl.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };
  btnFullscreen.addEventListener('click', toggleFullscreen);

  btnDrawer.addEventListener('click', () => {
    state.drawerTab = state.drawerTab === 'none' ? 'thumbnails' : 'none';
    renderDrawerContent();
  });
  tabThumbsBtn.addEventListener('click', () => {
    state.drawerTab = 'thumbnails';
    renderDrawerContent();
  });
  tabTocBtn.addEventListener('click', () => {
    state.drawerTab = 'toc';
    renderDrawerContent();
  });
  drawerCloseBtn.addEventListener('click', () => {
    state.drawerTab = 'none';
    renderDrawerContent();
  });

  const onKeyDown = (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      state.pageFlip?.flipNext();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      state.pageFlip?.flipPrev();
    } else if (e.key === 'Home') {
      e.preventDefault();
      goToPage(0);
    } else if (e.key === 'End' && state.loadedPdf) {
      e.preventDefault();
      goToPage(state.loadedPdf.numPages - 1);
    } else if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      toggleFullscreen();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  let resizeTimer = null;
  const ro = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const rect = stageEl.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 120) {
        const changed =
          Math.abs(rect.width - state.stageWidth) > 12 ||
          Math.abs(rect.height - state.stageHeight) > 12;
        state.stageWidth = Math.floor(rect.width);
        state.stageHeight = Math.floor(rect.height);
        if (changed && state.loadedPdf) {
          mountPageFlip();
        }
      }
    }, 140);
  });
  ro.observe(stageEl);

  // Measure initially & load PDF
  const initRect = stageEl.getBoundingClientRect();
  if (initRect.width > 120 && initRect.height > 120) {
    state.stageWidth = Math.floor(initRect.width);
    state.stageHeight = Math.floor(initRect.height);
  }

  const pdfSource = options.pdfSource || `/api/books/${state.book.id}/pdf`;
  const fallbackPdfSource = options.fallbackPdfSource || null;

  function onPdfLoaded(pdf) {
    if (state.destroyed) {
      pdf.doc.destroy().catch(() => {});
      return;
    }
    state.loadedPdf = pdf;
    loadingEl.classList.add('hidden');
    sidePrevBtn.classList.remove('hidden');
    sideNextBtn.classList.remove('hidden');
    tabThumbsBtn.textContent = `Pages (${pdf.numPages})`;
    mountPageFlip();
    options.onPageCountDetected?.(pdf.numPages);
  }

  loadPdfDocument(pdfSource)
    .then(onPdfLoaded)
    .catch(async (err) => {
      if (state.destroyed) return;
      if (fallbackPdfSource && fallbackPdfSource !== pdfSource) {
        try {
          const fallbackPdf = await loadPdfDocument(fallbackPdfSource);
          onPdfLoaded(fallbackPdf);
          return;
        } catch {
          // Continue to error display
        }
      }
      console.error('Failed to load PDF:', err);
      let msg = 'Could not load this PDF document.';
      let foundServerMsg = false;
      const inspectUrl = typeof fallbackPdfSource === 'string' ? fallbackPdfSource : typeof pdfSource === 'string' ? pdfSource : null;
      if (inspectUrl) {
        try {
          const check = await fetch(inspectUrl);
          if (!check.ok) {
            const payload = await check.json().catch(() => null);
            if (payload?.error) {
              msg = payload.error;
              foundServerMsg = true;
            }
          }
        } catch {
          // Keep default message
        }
      }
      if (!foundServerMsg && err?.message) {
        msg = `${msg} (${err.message})`;
      }
      loadingEl.classList.add('hidden');
      errorEl.textContent = msg;
      errorEl.classList.remove('hidden');
    });

  return {
    setTheme(nextTheme) {
      rootEl.classList.remove(`theme-${state.theme}`);
      state.theme = nextTheme;
      rootEl.classList.add(`theme-${state.theme}`);
    },
    setHardCover(nextHardCover) {
      if (state.hardCover === nextHardCover) return;
      state.hardCover = nextHardCover;
      if (state.loadedPdf) {
        mountPageFlip();
      }
    },
    destroy() {
      state.destroyed = true;
      clearTimeout(resizeTimer);
      ro.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      if (state.pageFlip) {
        try {
          state.pageFlip.destroy();
        } catch {
          // Ignore
        }
      }
      state.loadedPdf?.doc.destroy().catch(() => {});
    },
  };
}
