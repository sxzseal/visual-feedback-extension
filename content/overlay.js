/**
 * Visual Feedback — Content Script (overlay.js)
 * Injected into all pages, but only activates when toggled on.
 */
;(function() {
  'use strict';
  if (window.__vfInjected) return;
  window.__vfInjected = true;

  // Only the top frame renders global chrome (toolbar). Child frames still
  // support hover/click annotation using their own document context.
  const IS_TOP_FRAME = window === window.top;

  // --- Debug flag ---
  // Enable diagnostic logging by running:  localStorage.setItem('__vfDebug', '1')
  let VF_DEBUG = false;
  try { VF_DEBUG = localStorage.getItem('__vfDebug') === '1'; } catch {}
  function vfLog(...args) { if (VF_DEBUG) console.log('[VisualFeedback]', ...args); }

  // --- State ---
  let active = false;
  let annotations = [];
  let hoveredEl = null;
  let pinEls = [];
  let currentPageUrl = location.href;
  let pinRefreshFrame = null;
  let domObserver = null;

  // --- Console Error Capture ---
  const capturedErrors = [];
  const MAX_ERRORS = 40;
  const ERROR_WINDOW_MS = 30_000;

  function pushCapturedError(entry) {
    if (!entry || !entry.message) return;

    const normalized = {
      type: entry.type || 'unknown',
      message: String(entry.message).slice(0, 500),
      source: entry.source,
      timestamp: entry.timestamp || new Date().toISOString(),
    };

    const duplicate = capturedErrors.slice(-3).some((item) => {
      return item.type === normalized.type &&
        item.message === normalized.message &&
        item.source === normalized.source;
    });

    if (duplicate) return;

    capturedErrors.push(normalized);
    if (capturedErrors.length > MAX_ERRORS) capturedErrors.shift();
  }

  function recentErrors() {
    const cutoff = Date.now() - ERROR_WINDOW_MS;
    return capturedErrors.filter((err) => {
      const t = Date.parse(err.timestamp);
      return Number.isFinite(t) && t >= cutoff;
    });
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== 'visual-feedback-page') return;
    if (data.type === 'CAPTURED_ERROR') {
      pushCapturedError(data.payload);
    } else if (data.type === 'ROUTE_CHANGED') {
      queueMicrotask(handleLocationChange);
    }
  });

  window.addEventListener('error', (e) => {
    pushCapturedError({
      type: 'uncaught',
      message: e.message || String(e),
      source: e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined,
    });
  });

  window.addEventListener('unhandledrejection', (e) => {
    pushCapturedError({
      type: 'unhandledrejection',
      message: e.reason?.message || e.reason?.stack || String(e.reason),
    });
  });

  // --- DOM Containers ---
  let overlayContainer = null;
  let highlightBox = null;
  let tooltipEl = null;
  let toolbarEl = null;
  let popupEl = null;
  let backdropEl = null;

  // --- Utility ---
  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function cssEscape(str) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(str);
    return String(str).replace(/([^\w-])/g, '\\$1');
  }

  function generateId() {
    return 'vf_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  // Return the deepest element under the pointer, piercing open Shadow DOM.
  function deepTarget(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    for (const node of path) {
      if (node && node.nodeType === Node.ELEMENT_NODE) return node;
    }
    return event.target;
  }

  function getSelector(el) {
    if (el.id) return `#${cssEscape(el.id)}`;
    const parts = [];
    let current = el;
    while (current && current !== document.body && current !== document.documentElement) {
      let part = current.tagName.toLowerCase();
      if (current.id) { parts.unshift(`#${cssEscape(current.id)}`); break; }
      if (current.className && typeof current.className === 'string') {
        const cls = current.className.trim().split(/\s+/).filter(c => !c.startsWith('__vf')).slice(0, 2).map(cssEscape).join('.');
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

  // --- React/Vue/Angular Source Mapping ---

  function normalizeFilePath(raw) {
    if (!raw) return raw;
    if (/^https?:\/\//.test(raw)) {
      let p = raw.replace(/^https?:\/\/[^/]+\//, '').replace(/\?[^?]*$/, '');
      p = p.replace(/^\.\//, '');
      return p;
    }
    let p = raw.replace(/^webpack:\/\/[^/]*\//, '');
    p = p.replace(/^\.\//, '');
    if (p.startsWith('/')) {
      const m = p.match(/\/((?:src|app|pages|components|lib|utils|features|modules|views|hooks|stores|services|api|types|config)\/.+)$/);
      if (m) return m[1];
    }
    p = p.replace(/\?[^?]*$/, '');
    return p;
  }

  function parseDebugStack(stack) {
    if (!stack) return null;
    const stackStr = (stack instanceof Error ? stack.stack : String(stack)) || '';
    for (const line of stackStr.split('\n')) {
      if (!line.includes(' at ')) continue;
      if (line.includes('node_modules') || line.includes('jsxDEV') ||
          line.includes('react_stack') || line.includes('react-dom')) continue;
      const m1 = line.match(/at\s+\S+\s+\((.+):(\d+):\d+\)/);
      if (m1) return { fileName: normalizeFilePath(m1[1]), lineNumber: parseInt(m1[2]) };
      const m2 = line.match(/at\s+(.+):(\d+):\d+$/);
      if (m2) return { fileName: normalizeFilePath(m2[1]), lineNumber: parseInt(m2[2]) };
    }
    return null;
  }

  function extractFiberName(fiberNode) {
    const type = fiberNode.type;
    if (!type) return null;
    let name = null;
    if (typeof type === 'function') {
      name = type.displayName || type.name;
    } else if (typeof type === 'object') {
      name = type.displayName || type.name;
      if (!name && type.type) name = type.type.displayName || type.type.name;
      if (!name && type.render) name = type.render.displayName || type.render.name;
    }
    if (!name || name === 'Anonymous' || name.startsWith('_')) return null;
    return name;
  }

  const FRAMEWORK_NOISE = new Set([
    'BrowserRouter', 'HashRouter', 'MemoryRouter', 'Router', 'Routes', 'Route',
    'Switch', 'Redirect', 'Link', 'NavLink',
    'Provider', 'Consumer', 'ContextProvider', 'ContextConsumer',
    'Suspense', 'SuspenseList', 'StrictMode', 'Fragment', 'Profiler',
    'ErrorBoundary', 'QueryClientProvider', 'ReactQueryCacheProvider',
    'ThemeProvider', 'StylesProvider', 'CacheProvider',
    'I18nextProvider', 'IntlProvider',
  ]);

  function getReactFiber(el) {
    let current = el;
    while (current && current !== document.body && current !== document.documentElement) {
      const keys = Object.keys(current);
      const fiberKey = keys.find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      if (fiberKey) return current[fiberKey];
      current = current.parentElement;
    }
    return null;
  }

  function getComponentChain(el) {
    const chain = [];
    const seen = new Set();
    let fiber = getReactFiber(el);
    if (!fiber) return chain;

    const directOwner = fiber._debugOwner;
    if (directOwner) {
      const name = extractFiberName(directOwner);
      if (name && !FRAMEWORK_NOISE.has(name)) {
        const info = { component: name };
        const src = directOwner._debugSource
          ? { fileName: normalizeFilePath(directOwner._debugSource.fileName), lineNumber: directOwner._debugSource.lineNumber }
          : parseDebugStack(directOwner._debugStack);
        if (src) info.source = src;
        chain.push(info);
        seen.add(name);
      }
    }

    let current = fiber;
    while (current) {
      if (current.tag === 0 || current.tag === 1 || current.tag === 2 ||
          current.tag === 11 || current.tag === 14 || current.tag === 15) {
        const name = extractFiberName(current);
        if (name && !seen.has(name) && !FRAMEWORK_NOISE.has(name)) {
          seen.add(name);
          const info = { component: name };
          const src = current._debugSource
            ? { fileName: normalizeFilePath(current._debugSource.fileName), lineNumber: current._debugSource.lineNumber }
            : parseDebugStack(current._debugStack);
          if (src) info.source = src;
          chain.push(info);
        }
      }
      current = current.return;
    }
    return chain;
  }

  function getVueComponent(el) {
    if (el.__vueParentComponent) {
      const instance = el.__vueParentComponent;
      const name = instance.type?.name || instance.type?.__name || null;
      const file = normalizeFilePath(instance.type?.__file || null);
      if (name || file) return { component: name, file };
    }
    if (el.__vue__) {
      const name = el.__vue__.$options?.name || el.__vue__.$options?._componentTag;
      const file = normalizeFilePath(el.__vue__.$options?.__file || null);
      if (name || file) return { component: name, file };
    }
    return null;
  }

  function getAngularComponent(el) {
    if (el.__ngContext__ !== undefined && window.ng) {
      try {
        const comp = window.ng.getOwningComponent(el) || window.ng.getComponent(el);
        if (comp) {
          const name = comp.constructor?.name;
          if (name && name !== 'Object') return { component: name };
        }
      } catch {}
    }
    if (el.__ngDebugContext__) {
      const name = el.__ngDebugContext__?.component?.constructor?.name;
      if (name) return { component: name };
    }
    return null;
  }

  function getDomPath(el) {
    const parts = [];
    let cur = el;
    for (let i = 0; i < 5 && cur && cur !== document.body; i++) {
      let p = cur.tagName.toLowerCase();
      if (cur.id) p += `#${cur.id}`;
      else if (cur.className && typeof cur.className === 'string') {
        const cls = cur.className.trim().split(/\s+/).filter(c => !c.startsWith('__vf')).slice(0, 2).join('.');
        if (cls) p += `.${cls}`;
      }
      parts.unshift(p);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  // Heuristic Tailwind detection: keep tokens that look like utility classes.
  // Matches leading modifiers (hover:, md:, dark:, etc.) followed by a known
  // utility prefix. Preserves ordering, dedupes.
  const TAILWIND_PREFIXES = /^(?:!?[-a-z]+:)*(?:[-a-z]+-)*[a-z]+(?:-\d+|-\[.+\]|-full|-none|-auto|-px)?$/;
  const TAILWIND_KEYWORDS = new Set([
    'flex', 'grid', 'block', 'inline', 'hidden', 'container', 'relative', 'absolute',
    'fixed', 'sticky', 'static', 'italic', 'underline', 'rounded', 'shadow', 'border',
    'group', 'peer', 'antialiased', 'truncate',
  ]);
  const TAILWIND_UTILITY_PREFIXES = [
    'text-', 'bg-', 'border-', 'rounded-', 'shadow-', 'ring-', 'outline-',
    'p-', 'px-', 'py-', 'pt-', 'pb-', 'pl-', 'pr-', 'm-', 'mx-', 'my-',
    'mt-', 'mb-', 'ml-', 'mr-', 'w-', 'h-', 'min-w-', 'min-h-', 'max-w-', 'max-h-',
    'gap-', 'space-', 'grid-', 'col-', 'row-', 'flex-', 'items-', 'justify-',
    'content-', 'self-', 'place-', 'font-', 'leading-', 'tracking-',
    'opacity-', 'z-', 'top-', 'bottom-', 'left-', 'right-', 'inset-',
    'transition-', 'duration-', 'ease-', 'delay-', 'animate-',
    'transform', 'scale-', 'rotate-', 'translate-', 'skew-',
    'overflow-', 'cursor-', 'select-', 'pointer-events-', 'sr-',
    'divide-', 'from-', 'to-', 'via-',
  ];

  function extractTailwindClasses(el) {
    const raw = el.getAttribute && el.getAttribute('class');
    if (!raw || typeof raw !== 'string') return [];
    const seen = new Set();
    const result = [];
    for (const cls of raw.trim().split(/\s+/)) {
      if (!cls || cls.startsWith('__vf') || seen.has(cls)) continue;
      // Strip modifier prefix for prefix check
      const bare = cls.replace(/^(?:!?[-a-z]+:)+/, '');
      const looksLikeTailwind =
        TAILWIND_KEYWORDS.has(bare) ||
        TAILWIND_UTILITY_PREFIXES.some(p => bare.startsWith(p)) ||
        /^\[.+\]$/.test(bare) ||
        (/^[a-z]+-\d+$/.test(bare) && TAILWIND_PREFIXES.test(bare));
      if (looksLikeTailwind) {
        seen.add(cls);
        result.push(cls);
      }
    }
    return result;
  }

  function getSourceMapping(el) {
    const result = {};

    const reactChain = getComponentChain(el);
    if (reactChain.length > 0) {
      result.framework = 'react';
      result.componentChain = reactChain;
      result.component = reactChain[0].component;

      const hostFiber = getReactFiber(el);
      const hostSrc = hostFiber && (
        hostFiber._debugSource
          ? { fileName: normalizeFilePath(hostFiber._debugSource.fileName), lineNumber: hostFiber._debugSource.lineNumber }
          : parseDebugStack(hostFiber._debugStack)
      );
      if (hostSrc) {
        result.sourceFile = hostSrc.fileName;
        result.sourceLine = hostSrc.lineNumber;
      } else if (reactChain[0].source) {
        result.sourceFile = reactChain[0].source.fileName;
        result.sourceLine = reactChain[0].source.lineNumber;
      }
    }

    if (!result.framework) {
      let cur = el;
      while (cur && cur !== document.body) {
        const vueInfo = getVueComponent(cur);
        if (vueInfo) {
          result.framework = 'vue';
          result.component = vueInfo.component;
          if (vueInfo.file) result.sourceFile = vueInfo.file;
          break;
        }
        cur = cur.parentElement;
      }
    }

    if (!result.framework) {
      let cur = el;
      while (cur && cur !== document.body) {
        const ngInfo = getAngularComponent(cur);
        if (ngInfo) {
          result.framework = 'angular';
          result.component = ngInfo.component;
          break;
        }
        cur = cur.parentElement;
      }
    }

    const dataAttrs = {};
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-') || attr.name.startsWith('aria-') || attr.name === 'role') {
        dataAttrs[attr.name] = attr.value;
      }
    }
    if (Object.keys(dataAttrs).length > 0) result.attributes = dataAttrs;

    const text = el.innerText?.trim();
    if (text && text.length <= 200) result.innerText = text;
    else if (text) result.innerText = text.slice(0, 200) + '...';

    result.domPath = getDomPath(el);

    const tailwind = extractTailwindClasses(el);
    if (tailwind.length > 0) result.tailwindClasses = tailwind;

    if (!result.framework && VF_DEBUG) {
      const reactKeys = Object.keys(el).filter(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      const vueKeys = Object.keys(el).filter(k => k.startsWith('__vue'));
      const ngKeys = Object.keys(el).filter(k => k.startsWith('__ng'));
      vfLog('No framework detected on <' + el.tagName.toLowerCase() + '>. ' +
        'react=' + reactKeys.length + ' vue=' + vueKeys.length + ' ng=' + ngKeys.length);
    }

    return Object.keys(result).length > 0 ? result : null;
  }

  function isOverlayElement(el) {
    if (!el) return false;
    return el.closest && el.closest('.__vf-root, .__vf-popup, .__vf-toolbar, .__vf-tooltip');
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => resolve(e.target.result);
      reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
      reader.onabort = () => reject(new Error('FileReader aborted'));
      reader.readAsDataURL(file);
    });
  }

  // Ask background to capture the visible tab, then crop to the element rect.
  // Returns a data URL (jpeg) or null on failure. Uses devicePixelRatio because
  // captureVisibleTab returns physical pixels but getBoundingClientRect is CSS.
  async function captureElementSnapshot(el) {
    try {
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return null;
      const dpr = window.devicePixelRatio || 1;

      const shot = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: 'CAPTURE_TAB' }, (res) => {
          resolve(res && res.dataUrl ? res.dataUrl : null);
        });
      });
      if (!shot) return null;

      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = shot;
      });

      // Clamp to viewport (element can extend beyond)
      const sx = Math.max(0, rect.left) * dpr;
      const sy = Math.max(0, rect.top) * dpr;
      const sw = Math.min(window.innerWidth - Math.max(0, rect.left), rect.width) * dpr;
      const sh = Math.min(window.innerHeight - Math.max(0, rect.top), rect.height) * dpr;
      if (sw < 1 || sh < 1) return null;

      // Downscale large captures so we don't bloat storage.
      const MAX_DIM = 800;
      const scale = Math.min(1, MAX_DIM / Math.max(sw, sh));
      const dw = Math.round(sw * scale);
      const dh = Math.round(sh * scale);

      const canvas = document.createElement('canvas');
      canvas.width = dw;
      canvas.height = dh;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
      return canvas.toDataURL('image/jpeg', 0.85);
    } catch (err) {
      vfLog('snapshot failed', err);
      return null;
    }
  }

  // --- Highlight ---
  function showHighlight(el) {
    if (!el || !active || !highlightBox || !tooltipEl || !document.documentElement.contains(el) || isOverlayElement(el)) {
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

    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    const cls = el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).filter(c => !c.startsWith('__vf')).slice(0, 2).join('.') : '';
    const size = `${Math.round(rect.width)}×${Math.round(rect.height)}`;

    tooltipEl.innerHTML = `<span class="__vf-tooltip-tag">${escapeHtml(tag)}</span><span class="__vf-tooltip-id">${escapeHtml(id)}</span><span class="__vf-tooltip-class">${escapeHtml(cls)}</span><span class="__vf-tooltip-size">${escapeHtml(size)}</span>`;
    tooltipEl.style.display = 'block';
    tooltipEl.style.top = Math.max(0, rect.top - 32) + 'px';
    tooltipEl.style.left = rect.left + 'px';
  }

  function hideHighlight() {
    if (highlightBox) highlightBox.style.display = 'none';
    if (tooltipEl) tooltipEl.style.display = 'none';
  }

  // --- Annotation Popup ---
  // Locate the nearest modal / dropdown / popover host of `el`. When the target
  // lives inside a focus-trapped or inert-guarded overlay (Ant / MUI / Radix /
  // native <dialog> / react-focus-lock ...), mounting our popup on <body> gets
  // its focus stolen back or the textarea becomes inert. Mounting inside the
  // same host makes `container.contains(popup)` true and dodges the trap.
  function findOverlayHost(el) {
    const overlaySelector = [
      '[role="dialog"]',
      '[role="alertdialog"]',
      '[aria-modal="true"]',
      'dialog',
      '[role="menu"]',
      '[role="listbox"]',
      '.ant-modal-wrap',
      '.ant-modal',
      '.ant-drawer',
      '.ant-popover',
      '.ant-select-dropdown',
      '.ant-dropdown',
      '.MuiDialog-root',
      '.MuiPopover-root',
      '.MuiMenu-root',
      '[data-radix-popper-content-wrapper]',
      '[data-radix-portal]',
      '.rc-dialog',
      '.modal',
    ].join(',');
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement) {
      if (cur.matches && cur.matches(overlaySelector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  // opts: { editingIndex?: number }  — when set, popup opens on the existing annotation.
  function showPopup(el, opts) {
    closePopup();
    const editingIndex = opts && Number.isInteger(opts.editingIndex) ? opts.editingIndex : null;
    const existing = editingIndex != null ? annotations[editingIndex] : null;
    const rect = el.getBoundingClientRect();
    const selector = existing?.selector || getSelector(el);
    const images = existing?.images ? existing.images.slice() : [];

    const detectedHost = findOverlayHost(el);
    const overlayHost = detectedHost && detectedHost.isConnected ? detectedHost : document.body;

    backdropEl = document.createElement('div');
    backdropEl.className = '__vf-backdrop __vf-root';
    backdropEl.style.cssText = `
      position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
      z-index: 2147483650; background: transparent; cursor: default;
      pointer-events: auto;
    `;
    const blockBackdropEvent = (e) => {
      if (e.target === backdropEl) {
        e.stopPropagation();
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    };
    ['mousedown', 'mouseup', 'pointerdown', 'pointerup',
     'touchstart', 'touchend'].forEach(evt => {
      backdropEl.addEventListener(evt, blockBackdropEvent, true);
    });
    backdropEl.addEventListener('click', (e) => {
      if (e.target === backdropEl) {
        e.stopPropagation();
        e.stopImmediatePropagation();
        e.preventDefault();
        closePopup();
      }
    }, true);
    overlayHost.appendChild(backdropEl);

    popupEl = document.createElement('div');
    popupEl.className = '__vf-popup __vf-fade-in __vf-root';
    const popupW = 360;
    const popupH = 420;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 10;

    let top = rect.bottom + gap;
    if (top + popupH > vh) {
      if (rect.top - gap - popupH > 0) top = rect.top - gap - popupH;
      else top = Math.max(10, vh - popupH - 10);
    }
    let left = rect.left;
    if (left + popupW > vw) left = vw - popupW - 10;
    if (left < 10) left = 10;

    popupEl.style.top = top + 'px';
    popupEl.style.left = left + 'px';
    popupEl.style.zIndex = '2147483660';

    popupEl.addEventListener('click', (e) => { e.stopPropagation(); }, false);
    popupEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    }, false);
    ['pointerdown', 'pointerup', 'touchstart', 'touchend'].forEach(evt => {
      popupEl.addEventListener(evt, (e) => {
        if (!e.target.closest('input[type="file"]')) {
          e.stopPropagation();
        }
      }, false);
    });

    const title = existing ? '编辑标注' : '添加标注';
    popupEl.innerHTML = `
      <div class="__vf-popup-header">
        <span class="__vf-popup-title">
          <svg viewBox="0 0 24 24"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
          ${escapeHtml(title)}
        </span>
        <button class="__vf-popup-close" aria-label="关闭">
          <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="__vf-popup-element-info">${escapeHtml(selector)}</div>
      <textarea class="__vf-textarea" placeholder="描述你想要的修改... (如 &quot;字体加大&quot;、&quot;改成蓝色渐变&quot;)"></textarea>
      <div class="__vf-image-area">
        <div class="__vf-image-area-label">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
          <span>拖拽图片 / Ctrl+V 粘贴 / 点击上传</span>
        </div>
        <button class="__vf-image-btn">选择图片</button>
        <input type="file" accept="image/*" multiple style="display:none" />
      </div>
      <div class="__vf-image-thumbnails"></div>
      <div class="__vf-popup-actions">
        <button class="__vf-btn __vf-btn-secondary __vf-cancel-btn">取消</button>
        <button class="__vf-btn __vf-btn-primary __vf-save-btn">
          <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
          ${existing ? '更新' : '保存'}
        </button>
      </div>
    `;

    overlayHost.appendChild(popupEl);

    const textarea = popupEl.querySelector('.__vf-textarea');
    const imageArea = popupEl.querySelector('.__vf-image-area');
    const imageBtn = popupEl.querySelector('.__vf-image-btn');
    const fileInput = popupEl.querySelector('input[type="file"]');
    const thumbsContainer = popupEl.querySelector('.__vf-image-thumbnails');
    const closeBtn = popupEl.querySelector('.__vf-popup-close');
    const cancelBtn = popupEl.querySelector('.__vf-cancel-btn');
    const saveBtn = popupEl.querySelector('.__vf-save-btn');

    if (existing?.text) textarea.value = existing.text;

    function addImageThumb(base64) {
      // DOM assignment — no innerHTML with base64, avoids attribute-context XSS
      // if someone crafts a data URL with an unescaped quote.
      const thumb = document.createElement('div');
      thumb.className = '__vf-image-thumb';
      const imgEl = document.createElement('img');
      imgEl.src = base64;
      const removeBtn = document.createElement('button');
      removeBtn.className = '__vf-image-thumb-remove';
      removeBtn.textContent = '×';
      thumb.appendChild(imgEl);
      thumb.appendChild(removeBtn);
      removeBtn.addEventListener('click', () => {
        const idx = images.indexOf(base64);
        if (idx > -1) images.splice(idx, 1);
        thumb.remove();
      });
      thumbsContainer.appendChild(thumb);
    }

    // Pre-render existing images when editing
    images.forEach((b64) => {
      const thumb = document.createElement('div');
      thumb.className = '__vf-image-thumb';
      const imgEl = document.createElement('img');
      imgEl.src = b64;
      const removeBtn = document.createElement('button');
      removeBtn.className = '__vf-image-thumb-remove';
      removeBtn.textContent = '×';
      thumb.appendChild(imgEl);
      thumb.appendChild(removeBtn);
      removeBtn.addEventListener('click', () => {
        const idx = images.indexOf(b64);
        if (idx > -1) images.splice(idx, 1);
        thumb.remove();
      });
      thumbsContainer.appendChild(thumb);
    });

    imageBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });
    fileInput.addEventListener('click', (e) => e.stopPropagation());
    fileInput.addEventListener('change', async (e) => {
      for (const file of e.target.files) {
        const b64 = await readFileAsBase64(file);
        images.push(b64);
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
          images.push(b64);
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
          images.push(b64);
          addImageThumb(b64);
        }
      }
    });

    closeBtn.addEventListener('click', closePopup);
    cancelBtn.addEventListener('click', closePopup);
    saveBtn.addEventListener('click', async () => {
      const text = textarea.value.trim();
      if (!text && images.length === 0) { closePopup(); return; }

      // Update existing
      if (existing) {
        existing.text = text;
        existing.images = images.slice();
        existing.updatedAt = new Date().toISOString();
        saveAnnotations();
        closePopup();
        scheduleVisualRefresh();
        updateToolbar();
        return;
      }

      // Take snapshot BEFORE popup is torn down (element still visible under backdrop).
      // Hide highlight/tooltip/popup briefly for a clean capture, then close popup.
      hideHighlight();
      const savedPopupDisplay = popupEl.style.display;
      const savedBackdropDisplay = backdropEl ? backdropEl.style.display : null;
      popupEl.style.display = 'none';
      if (backdropEl) backdropEl.style.display = 'none';
      // Wait a frame so the browser paints without our overlays before capture.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const snapshot = await captureElementSnapshot(el);
      popupEl.style.display = savedPopupDisplay;
      if (backdropEl) backdropEl.style.display = savedBackdropDisplay;

      const sourceMap = getSourceMapping(el);
      const ann = {
        id: generateId(),
        tagName: el.tagName.toLowerCase(),
        text,
        images: [...images],
        createdAt: new Date().toISOString(),
      };

      if (sourceMap) {
        if (sourceMap.framework) ann.framework = sourceMap.framework;
        if (sourceMap.component) ann.component = sourceMap.component;
        if (sourceMap.sourceFile) ann.sourceFile = sourceMap.sourceFile;
        if (sourceMap.sourceLine) ann.sourceLine = sourceMap.sourceLine;
        if (sourceMap.componentChain) ann.componentChain = sourceMap.componentChain;
        if (sourceMap.attributes) ann.attributes = sourceMap.attributes;
        if (sourceMap.innerText) ann.innerText = sourceMap.innerText;
        if (sourceMap.domPath) ann.domPath = sourceMap.domPath;
        if (sourceMap.tailwindClasses) ann.tailwindClasses = sourceMap.tailwindClasses;
      }

      if (el.id) ann.elementId = el.id;
      if (el.dataset?.testid) ann.testId = el.dataset.testid;
      ann.selector = selector;
      if (snapshot) ann.snapshot = snapshot;

      const errs = recentErrors();
      if (errs.length > 0) ann.consoleErrors = errs;

      annotations.push(ann);
      saveAnnotations();
      addPin(el, images.length > 0, annotations.length);
      closePopup();
      updateToolbar();
    });

    setTimeout(() => textarea.focus(), 50);
  }

  function closePopup() {
    if (backdropEl) { backdropEl.remove(); backdropEl = null; }
    if (popupEl) { popupEl.remove(); popupEl = null; }
  }

  function scheduleVisualRefresh() {
    if (!active || pinRefreshFrame) return;

    pinRefreshFrame = window.requestAnimationFrame(() => {
      pinRefreshFrame = null;
      if (!active) return;

      redrawPins();

      if (!popupEl && hoveredEl && document.documentElement.contains(hoveredEl)) {
        showHighlight(hoveredEl);
      } else {
        hideHighlight();
      }
    });
  }

  function stopScheduledRefresh() {
    if (!pinRefreshFrame) return;
    window.cancelAnimationFrame(pinRefreshFrame);
    pinRefreshFrame = null;
  }

  function onViewportChanged() {
    if (!active || (!annotations.length && !hoveredEl)) return;
    scheduleVisualRefresh();
  }

  function startLayoutObservers() {
    window.addEventListener('scroll', onViewportChanged, true);
    window.addEventListener('resize', onViewportChanged, true);

    if (domObserver) return;

    domObserver = new MutationObserver(() => {
      if (active && (annotations.length || hoveredEl)) {
        scheduleVisualRefresh();
      }
    });

    domObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  function stopLayoutObservers() {
    window.removeEventListener('scroll', onViewportChanged, true);
    window.removeEventListener('resize', onViewportChanged, true);

    if (!domObserver) return;
    domObserver.disconnect();
    domObserver = null;
  }

  // --- Pins ---
  function addPin(el, hasImage, num) {
    const rect = el.getBoundingClientRect();
    const pin = document.createElement('div');
    pin.className = `__vf-pin ${hasImage ? '__vf-pin-image' : '__vf-pin-text'} __vf-root`;
    pin.style.position = 'fixed';
    pin.style.top = (rect.top - 11) + 'px';
    pin.style.left = (rect.right - 11) + 'px';
    const iconSvg = hasImage
      ? '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
    pin.innerHTML = `${iconSvg}<span class="__vf-pin-number">${num}</span>`;
    pin.title = `标注 #${num}`;
    document.body.appendChild(pin);
    pinEls.push(pin);
  }

  function clearPins() {
    pinEls.forEach(p => p.remove());
    pinEls = [];
  }

  // Score candidate elements against an annotation's saved hints. Higher = better.
  function scoreCandidate(candidate, ann) {
    let score = 0;
    if (!candidate) return -Infinity;
    if (ann.elementId && candidate.id === ann.elementId) score += 100;
    if (ann.testId && candidate.dataset?.testid === ann.testId) score += 80;
    if (ann.tagName && candidate.tagName?.toLowerCase() === ann.tagName) score += 5;
    if (ann.innerText) {
      const t = candidate.innerText?.trim() || '';
      if (t === ann.innerText) score += 40;
      else if (ann.innerText.length > 3 && t.includes(ann.innerText.slice(0, 60))) score += 20;
    }
    if (ann.domPath) {
      const cur = getDomPath(candidate);
      if (cur === ann.domPath) score += 30;
    }
    return score;
  }

  // Find the target element for a stored annotation. Tries stable hints first,
  // then falls back to selector + innerText + domPath scoring.
  function findAnnotationTarget(ann) {
    if (ann.elementId) {
      const byId = document.getElementById(ann.elementId);
      if (byId) return byId;
    }
    if (ann.testId) {
      try {
        const byTest = document.querySelector(`[data-testid="${ann.testId.replace(/"/g, '\\"')}"]`);
        if (byTest) return byTest;
      } catch {}
    }

    // Try selector — but with dynamic content, :nth-of-type positions drift.
    // Collect candidates and pick the best-scoring one.
    const candidates = new Set();
    if (ann.selector) {
      try {
        document.querySelectorAll(ann.selector).forEach((n) => candidates.add(n));
      } catch {}
    }
    if (ann.tagName && candidates.size === 0 && (ann.innerText || ann.domPath)) {
      try {
        document.querySelectorAll(ann.tagName).forEach((n) => candidates.add(n));
      } catch {}
    }

    let best = null;
    let bestScore = -Infinity;
    for (const c of candidates) {
      const s = scoreCandidate(c, ann);
      if (s > bestScore) { bestScore = s; best = c; }
    }
    return best;
  }

  function redrawPins() {
    clearPins();
    annotations.forEach((ann, idx) => {
      const el = findAnnotationTarget(ann);
      if (el) addPin(el, ann.images && ann.images.length > 0, idx + 1);
    });
  }

  // --- Toolbar ---
  function createToolbar() {
    if (!IS_TOP_FRAME) return;
    toolbarEl = document.createElement('div');
    toolbarEl.className = '__vf-toolbar __vf-root';
    toolbarEl.innerHTML = `
      <span class="__vf-toolbar-indicator"></span>
      <span>Visual Feedback</span>
      <span class="__vf-toolbar-text __vf-toolbar-count">0 标注</span>
      <span class="__vf-toolbar-shortcut">Ctrl+Shift+D</span>
    `;
    document.body.appendChild(toolbarEl);
  }

  function updateToolbar() {
    if (!toolbarEl) return;
    const countEl = toolbarEl.querySelector('.__vf-toolbar-count');
    if (countEl) countEl.textContent = `${annotations.length} 标注`;
  }

  function removeToolbar() {
    if (toolbarEl) { toolbarEl.remove(); toolbarEl = null; }
  }

  // --- Storage ---
  function saveAnnotations() {
    chrome.runtime.sendMessage({
      type: 'SAVE_ANNOTATIONS',
      data: { url: currentPageUrl, annotations }
    }, (res) => {
      if (chrome.runtime.lastError || res?.error) {
        console.warn('[VisualFeedback] Save failed:', res?.error || chrome.runtime.lastError?.message);
      }
    });
  }

  function loadAnnotations() {
    const url = currentPageUrl;

    chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url } }, (res) => {
      if (url !== currentPageUrl) return;

      if (res && res.annotations) {
        annotations = res.annotations;
      } else {
        annotations = [];
      }
      if (active) {
        scheduleVisualRefresh();
        updateToolbar();
      }
    });
  }

  function notifyPageContextChanged() {
    chrome.runtime.sendMessage({
      type: 'PAGE_CONTEXT_CHANGED',
      data: { url: currentPageUrl },
    }).catch(() => {});
  }

  function handleLocationChange() {
    const nextUrl = location.href;
    if (nextUrl === currentPageUrl) return;

    currentPageUrl = nextUrl;
    hoveredEl = null;
    hideHighlight();
    closePopup();

    if (active) {
      loadAnnotations();
    } else {
      annotations = [];
    }

    notifyPageContextChanged();
  }

  function installHistoryListeners() {
    window.addEventListener('popstate', () => queueMicrotask(handleLocationChange), true);
    window.addEventListener('hashchange', () => queueMicrotask(handleLocationChange), true);
  }

  function requestStateChange(nextActive) {
    chrome.runtime.sendMessage({
      type: 'SET_STATE',
      data: { active: nextActive }
    }).catch(() => {
      if (nextActive) activate();
      else deactivate();
    });
  }

  // --- Event Handlers ---
  function onMouseMove(e) {
    if (!active) return;
    if (popupEl) { hideHighlight(); return; }
    const el = deepTarget(e);
    if (!el || isOverlayElement(el)) { hideHighlight(); return; }
    if (el !== hoveredEl) {
      hoveredEl = el;
      showHighlight(el);
    }
  }

  function onClick(e) {
    if (!active) return;
    if (popupEl) return;
    const el = deepTarget(e);
    if (!el || isOverlayElement(el)) return;
    e.preventDefault();
    e.stopPropagation();
    hideHighlight();
    showPopup(el);
  }

  function onKeyDown(e) {
    if (e.ctrlKey && e.shiftKey && e.key === 'D') {
      e.preventDefault();
      requestStateChange(!active);
    }
    if (e.key === 'Escape' && popupEl) {
      closePopup();
    }
  }

  // --- Activate / Deactivate ---
  function activate() {
    if (active) return;
    active = true;
    currentPageUrl = location.href;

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
    startLayoutObservers();
    loadAnnotations();
    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('click', onClick, true);
  }

  function deactivate() {
    if (!active) return;
    active = false;

    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('click', onClick, true);

    hoveredEl = null;
    hideHighlight();
    closePopup();
    clearPins();
    removeToolbar();
    stopLayoutObservers();
    stopScheduledRefresh();
    if (highlightBox) { highlightBox.remove(); highlightBox = null; }
    if (tooltipEl) { tooltipEl.remove(); tooltipEl = null; }
  }

  // --- Message Listener ---
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'PING') {
      sendResponse({ ok: true });
    } else if (msg.type === 'STATE_CHANGED') {
      if (msg.data.active) activate(); else deactivate();
      sendResponse({ ok: true });
    } else if (msg.type === 'GET_PAGE_ANNOTATIONS') {
      sendResponse({ annotations, url: currentPageUrl });
    } else if (msg.type === 'CLEAR_PAGE_ANNOTATIONS') {
      annotations = [];
      clearPins();
      updateToolbar();
      sendResponse({ ok: true });
    } else if (msg.type === 'SYNC_ANNOTATIONS') {
      loadAnnotations();
      sendResponse({ ok: true });
    } else if (msg.type === 'EDIT_ANNOTATION') {
      const { annotationId, index } = msg.data || {};
      let idx = -1;
      if (annotationId) idx = annotations.findIndex(a => a.id === annotationId);
      if (idx < 0 && Number.isInteger(index)) idx = index;
      if (idx < 0 || !annotations[idx]) {
        sendResponse({ ok: false, error: 'annotation not found' });
        return;
      }
      const ann = annotations[idx];
      const el = findAnnotationTarget(ann);
      if (!el) {
        sendResponse({ ok: false, error: 'element not on page' });
        return;
      }
      // Ensure activation so popup can render cleanly
      if (!active) activate();
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(() => showPopup(el, { editingIndex: idx }), 200);
      sendResponse({ ok: true });
    } else if (msg.type === 'CONTEXT_MENU_ANNOTATE') {
      // Right-click menu triggered from background; annotate the current hover
      // or fall back to activation prompt.
      if (!active) activate();
      if (hoveredEl) showPopup(hoveredEl);
      sendResponse({ ok: true });
    }
  });

  document.addEventListener('keydown', onKeyDown, true);
  installHistoryListeners();

  chrome.runtime.sendMessage({ type: 'GET_STATE', data: {} }, (res) => {
    if (res && res.active) activate();
  });
})();
