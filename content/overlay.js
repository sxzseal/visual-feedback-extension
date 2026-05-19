/**
 * Visual Feedback — Content Script (overlay.js)
 * Injected into all pages, but only activates when toggled on.
 */
;(function() {
  'use strict';
  if (window.__vfInjected) return;
  window.__vfInjected = true;

  // --- State ---
  let active = false;
  let annotations = [];
  let hoveredEl = null;
  let pinEls = [];

  // --- DOM Containers ---
  let overlayContainer = null;
  let highlightBox = null;
  let tooltipEl = null;
  let toolbarEl = null;
  let popupEl = null;

  // --- Utility ---
  function getSelector(el) {
    if (el.id) return `#${el.id}`;
    const parts = [];
    let current = el;
    while (current && current !== document.body && current !== document.documentElement) {
      let part = current.tagName.toLowerCase();
      if (current.id) { parts.unshift(`#${current.id}`); break; }
      if (current.className && typeof current.className === 'string') {
        const cls = current.className.trim().split(/\s+/).filter(c => !c.startsWith('__vf')).slice(0, 2).join('.');
        if (cls) part += '.' + cls;
      }
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(c => c.tagName === current.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      }
      parts.unshift(part);
      current = parent;
    }
    return parts.join(' > ') || el.tagName.toLowerCase();
  }

  function getComputedInfo(el) {
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      computedStyles: {
        color: cs.color,
        backgroundColor: cs.backgroundColor,
        fontSize: cs.fontSize,
        fontWeight: cs.fontWeight,
        fontFamily: cs.fontFamily,
        lineHeight: cs.lineHeight,
        padding: cs.padding,
        margin: cs.margin,
        border: cs.border,
        borderRadius: cs.borderRadius,
        display: cs.display,
        position: cs.position,
        width: cs.width,
        height: cs.height,
      },
      boundingRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    };
  }

  function isOverlayElement(el) {
    if (!el) return false;
    return el.closest && el.closest('.__vf-root, .__vf-popup, .__vf-toolbar, .__vf-tooltip');
  }

  function readFileAsBase64(file) {
    return new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = e => resolve(e.target.result);
      reader.readAsDataURL(file);
    });
  }

  // --- Highlight ---
  function showHighlight(el) {
    if (!el || !active || isOverlayElement(el)) {
      hideHighlight();
      return;
    }
    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const mt = parseFloat(cs.marginTop) || 0;
    const mr = parseFloat(cs.marginRight) || 0;
    const mb = parseFloat(cs.marginBottom) || 0;
    const ml = parseFloat(cs.marginLeft) || 0;

    highlightBox.style.display = 'block';
    highlightBox.style.top = (rect.top - mt) + 'px';
    highlightBox.style.left = (rect.left - ml) + 'px';
    highlightBox.style.width = (rect.width + ml + mr) + 'px';
    highlightBox.style.height = (rect.height + mt + mb) + 'px';

    // Tooltip
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    const cls = el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).filter(c => !c.startsWith('__vf')).slice(0, 2).join('.') : '';
    const size = `${Math.round(rect.width)}×${Math.round(rect.height)}`;

    tooltipEl.innerHTML = `<span class="__vf-tooltip-tag">${tag}</span><span class="__vf-tooltip-id">${id}</span><span class="__vf-tooltip-class">${cls}</span><span class="__vf-tooltip-size">${size}</span>`;
    tooltipEl.style.display = 'block';
    tooltipEl.style.top = Math.max(0, rect.top - 32) + 'px';
    tooltipEl.style.left = rect.left + 'px';
  }

  function hideHighlight() {
    if (highlightBox) highlightBox.style.display = 'none';
    if (tooltipEl) tooltipEl.style.display = 'none';
  }

  // --- Annotation Popup ---
  // Find the best container to mount our popup into.
  // If the target element is inside a modal/dialog (native <dialog>, or role="dialog",
  // or common framework modal classes), mount inside it so the popup isn't blocked
  // by the dialog's top-layer or overlay backdrop.
  function findPopupMountPoint(el) {
    // Check for native <dialog> (especially showModal which creates a top-layer)
    const dialog = el.closest('dialog');
    if (dialog) return dialog;
    // Check for ARIA dialogs and common framework modals
    const ariaDialog = el.closest('[role="dialog"], [role="alertdialog"]');
    if (ariaDialog) return ariaDialog;
    // Common CSS framework modal containers
    const frameworkModal = el.closest(
      '.modal, .ant-modal, .ant-modal-wrap, .el-dialog, .el-overlay, ' +
      '.MuiDialog-root, .MuiModal-root, .v-dialog, .v-overlay, ' +
      '[class*="modal"], [class*="Modal"], [class*="dialog"], [class*="Dialog"]'
    );
    if (frameworkModal) return frameworkModal;
    // Default: body
    return document.body;
  }

  function showPopup(el) {
    closePopup();
    const rect = el.getBoundingClientRect();
    const selector = getSelector(el);
    const images = [];

    popupEl = document.createElement('div');
    popupEl.className = '__vf-popup __vf-fade-in __vf-root';
    popupEl.style.top = Math.min(rect.bottom + 10, window.innerHeight - 420) + 'px';
    popupEl.style.left = Math.min(rect.left, window.innerWidth - 380) + 'px';

    // Prevent all events inside popup from being captured by our document-level handlers
    // or by the host page's modal/dialog event handlers
    const stopProp = (e) => e.stopPropagation();
    ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend',
     'keyup', 'input', 'focus', 'focusin', 'focusout'].forEach(evt => {
      popupEl.addEventListener(evt, stopProp, true);
    });
    popupEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    }, true);
    // Also stop click propagation so host page modal handlers don't interfere
    popupEl.addEventListener('click', stopProp, true);

    popupEl.innerHTML = `
      <div class="__vf-popup-header">
        <span class="__vf-popup-title">📌 添加注解</span>
        <button class="__vf-popup-close">×</button>
      </div>
      <div class="__vf-popup-element-info">${selector}</div>
      <textarea class="__vf-textarea" placeholder="描述你想要的修改... (如 &quot;字体加大&quot;、&quot;改成蓝色渐变&quot;)"></textarea>
      <div class="__vf-image-area">
        <div class="__vf-image-area-label">📷 拖拽图片 / Ctrl+V 粘贴 / 点击上传</div>
        <button class="__vf-image-btn">选择图片</button>
        <input type="file" accept="image/*" multiple style="display:none" />
      </div>
      <div class="__vf-image-thumbnails"></div>
      <div class="__vf-popup-actions">
        <button class="__vf-btn __vf-btn-secondary __vf-cancel-btn">取消</button>
        <button class="__vf-btn __vf-btn-primary __vf-save-btn">💾 保存注解</button>
      </div>
    `;

    // Mount popup inside the same dialog/modal container as the target element,
    // so it's not blocked by the dialog's top-layer or backdrop overlay.
    const mountPoint = findPopupMountPoint(el);
    mountPoint.appendChild(popupEl);

    const textarea = popupEl.querySelector('.__vf-textarea');
    const imageArea = popupEl.querySelector('.__vf-image-area');
    const imageBtn = popupEl.querySelector('.__vf-image-btn');
    const fileInput = popupEl.querySelector('input[type="file"]');
    const thumbsContainer = popupEl.querySelector('.__vf-image-thumbnails');
    const closeBtn = popupEl.querySelector('.__vf-popup-close');
    const cancelBtn = popupEl.querySelector('.__vf-cancel-btn');
    const saveBtn = popupEl.querySelector('.__vf-save-btn');

    function addImageThumb(base64) {
      images.push(base64);
      const thumb = document.createElement('div');
      thumb.className = '__vf-image-thumb';
      thumb.innerHTML = `<img src="${base64}" /><button class="__vf-image-thumb-remove">×</button>`;
      thumb.querySelector('button').addEventListener('click', () => {
        const idx = images.indexOf(base64);
        if (idx > -1) images.splice(idx, 1);
        thumb.remove();
      });
      thumbsContainer.appendChild(thumb);
    }

    imageBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });
    fileInput.addEventListener('click', (e) => e.stopPropagation());
    fileInput.addEventListener('change', async (e) => {
      for (const file of e.target.files) {
        const b64 = await readFileAsBase64(file);
        addImageThumb(b64);
      }
    });

    imageArea.addEventListener('dragover', (e) => { e.preventDefault(); imageArea.classList.add('dragging'); });
    imageArea.addEventListener('dragleave', () => imageArea.classList.remove('dragging'));
    imageArea.addEventListener('drop', async (e) => {
      e.preventDefault();
      imageArea.classList.remove('dragging');
      for (const file of e.dataTransfer.files) {
        if (file.type.startsWith('image/')) {
          const b64 = await readFileAsBase64(file);
          addImageThumb(b64);
        }
      }
    });

    popupEl.addEventListener('paste', async (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const file = item.getAsFile();
          const b64 = await readFileAsBase64(file);
          addImageThumb(b64);
        }
      }
    });

    closeBtn.addEventListener('click', closePopup);
    cancelBtn.addEventListener('click', closePopup);
    saveBtn.addEventListener('click', () => {
      const text = textarea.value.trim();
      if (!text && images.length === 0) { closePopup(); return; }

      const info = getComputedInfo(el);
      const ann = {
        selector,
        tagName: el.tagName.toLowerCase(),
        className: (el.className && typeof el.className === 'string') ? el.className.trim() : '',
        elementId: el.id || '',
        text,
        images: [...images],
        computedStyles: info.computedStyles,
        boundingRect: info.boundingRect,
        createdAt: new Date().toISOString(),
      };
      annotations.push(ann);
      saveAnnotations();
      addPin(el, images.length > 0, annotations.length);
      closePopup();
      updateToolbar();
    });

    // Force focus on textarea — use multiple strategies to handle
    // different browser/framework interference patterns
    setTimeout(() => {
      textarea.focus();
      // Some frameworks (Ant Design, Element UI) steal focus back to their modal.
      // Re-focus after their handlers have run.
      setTimeout(() => {
        if (document.activeElement !== textarea) {
          textarea.focus();
        }
      }, 100);
    }, 50);

    // Also ensure clicking the textarea always gives it focus,
    // even if the host page's event handlers interfere
    textarea.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      // Use requestAnimationFrame to focus after the current event cycle
      requestAnimationFrame(() => textarea.focus());
    });
    textarea.addEventListener('click', (e) => {
      e.stopPropagation();
      textarea.focus();
    });
  }

  function closePopup() {
    if (popupEl) { popupEl.remove(); popupEl = null; }
  }

  // --- Pins ---
  function addPin(el, hasImage, num) {
    const rect = el.getBoundingClientRect();
    const pin = document.createElement('div');
    pin.className = `__vf-pin ${hasImage ? '__vf-pin-image' : '__vf-pin-text'} __vf-root`;
    pin.style.position = 'fixed';
    pin.style.top = (rect.top - 12) + 'px';
    pin.style.left = (rect.right - 12) + 'px';
    pin.textContent = hasImage ? '🖼' : '📌';
    pin.innerHTML += `<span class="__vf-pin-number">${num}</span>`;
    pin.title = `注解 #${num}`;
    document.body.appendChild(pin);
    pinEls.push(pin);
  }

  function clearPins() {
    pinEls.forEach(p => p.remove());
    pinEls = [];
  }

  function redrawPins() {
    clearPins();
    annotations.forEach((ann, idx) => {
      try {
        const el = document.querySelector(ann.selector);
        if (el) addPin(el, ann.images && ann.images.length > 0, idx + 1);
      } catch {}
    });
  }

  // --- Toolbar ---
  function createToolbar() {
    toolbarEl = document.createElement('div');
    toolbarEl.className = '__vf-toolbar __vf-root';
    toolbarEl.innerHTML = `
      <span class="__vf-toolbar-indicator"></span>
      <span>Visual Feedback</span>
      <span class="__vf-toolbar-text __vf-toolbar-count">0 注解</span>
      <span class="__vf-toolbar-shortcut">Ctrl+Shift+D</span>
    `;
    document.body.appendChild(toolbarEl);
  }

  function updateToolbar() {
    if (!toolbarEl) return;
    const countEl = toolbarEl.querySelector('.__vf-toolbar-count');
    if (countEl) countEl.textContent = `${annotations.length} 注解`;
  }

  function removeToolbar() {
    if (toolbarEl) { toolbarEl.remove(); toolbarEl = null; }
  }

  // --- Storage ---
  function saveAnnotations() {
    chrome.runtime.sendMessage({
      type: 'SAVE_ANNOTATIONS',
      data: { url: location.href, annotations }
    }).catch(() => {});
    chrome.runtime.sendMessage({ type: 'ANNOTATION_UPDATED', data: { url: location.href } }).catch(() => {});
  }

  function loadAnnotations() {
    chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url: location.href } }, (res) => {
      if (res && res.annotations) {
        annotations = res.annotations;
      } else {
        annotations = [];
      }
      if (active) {
        redrawPins();
        updateToolbar();
      }
    });
  }

  // --- Event Handlers ---
  function onMouseMove(e) {
    if (!active) return;
    // When popup is open, don't interfere with user interaction at all
    if (popupEl) { hideHighlight(); return; }
    // Use e.target for hover detection — works correctly even inside
    // modals/dialogs with high z-index or overlay backdrops
    const el = e.target;
    if (!el || isOverlayElement(el)) { hideHighlight(); return; }
    if (el !== hoveredEl) {
      hoveredEl = el;
      showHighlight(el);
    }
  }

  function onClick(e) {
    if (!active) return;
    // When popup is open, allow all interaction inside it (textarea, buttons, file input)
    if (popupEl) {
      // Only close if user clicks OUTSIDE the popup (i.e. on the page background)
      if (!popupEl.contains(e.target) && !isOverlayElement(e.target)) {
        closePopup();
      }
      return;
    }
    // Use e.target directly instead of elementFromPoint — this correctly captures
    // clicks on elements inside modals/dialogs regardless of z-index layering.
    // elementFromPoint can miss elements behind overlays or return the wrong layer.
    const el = e.target;
    if (!el || isOverlayElement(el)) return;
    e.preventDefault();
    e.stopPropagation();
    hideHighlight();
    showPopup(el);
  }

  function onKeyDown(e) {
    if (e.ctrlKey && e.shiftKey && e.key === 'D') {
      e.preventDefault();
      if (active) deactivate(); else activate();
    }
    if (e.key === 'Escape' && popupEl) {
      closePopup();
    }
  }

  // --- Activate / Deactivate ---
  function activate() {
    if (active) return;
    active = true;

    highlightBox = document.createElement('div');
    highlightBox.className = '__vf-content-overlay __vf-root';
    highlightBox.style.position = 'fixed';
    highlightBox.style.display = 'none';
    highlightBox.style.pointerEvents = 'none';
    document.body.appendChild(highlightBox);

    tooltipEl = document.createElement('div');
    tooltipEl.className = '__vf-tooltip __vf-root';
    tooltipEl.style.display = 'none';
    document.body.appendChild(tooltipEl);

    createToolbar();
    loadAnnotations();

    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
  }

  function deactivate() {
    if (!active) return;
    active = false;

    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('click', onClick, true);

    hideHighlight();
    closePopup();
    clearPins();
    removeToolbar();
    if (highlightBox) { highlightBox.remove(); highlightBox = null; }
    if (tooltipEl) { tooltipEl.remove(); tooltipEl = null; }
  }

  // --- Message Listener ---
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'STATE_CHANGED') {
      if (msg.data.active) activate(); else deactivate();
      sendResponse({ ok: true });
    } else if (msg.type === 'GET_PAGE_ANNOTATIONS') {
      sendResponse({ annotations, url: location.href });
    } else if (msg.type === 'CLEAR_PAGE_ANNOTATIONS') {
      annotations = [];
      clearPins();
      updateToolbar();
      // Don't call saveAnnotations() here — storage is already cleared by background
      sendResponse({ ok: true });
    } else if (msg.type === 'SYNC_ANNOTATIONS') {
      // Reload annotations from storage to stay in sync
      loadAnnotations();
      sendResponse({ ok: true });
    }
  });

  // Always listen for keyboard shortcut
  document.addEventListener('keydown', onKeyDown, true);

  // Check if should be active on load
  chrome.runtime.sendMessage({ type: 'GET_STATE', data: {} }, (res) => {
    if (res && res.active) activate();
  });
})();
