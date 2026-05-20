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

  // --- Console Error Capture ---
  // Capture recent console errors to include with annotations
  const capturedErrors = [];
  const MAX_ERRORS = 20;
  const originalConsoleError = console.error;
  console.error = function(...args) {
    capturedErrors.push({
      type: 'console.error',
      message: args.map(a => typeof a === 'object' ? JSON.stringify(a, null, 0).slice(0, 500) : String(a)).join(' '),
      timestamp: new Date().toISOString(),
    });
    if (capturedErrors.length > MAX_ERRORS) capturedErrors.shift();
    originalConsoleError.apply(console, args);
  };
  // Also capture uncaught errors
  window.addEventListener('error', (e) => {
    capturedErrors.push({
      type: 'uncaught',
      message: e.message || String(e),
      source: e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined,
      timestamp: new Date().toISOString(),
    });
    if (capturedErrors.length > MAX_ERRORS) capturedErrors.shift();
  });
  // Capture unhandled promise rejections
  window.addEventListener('unhandledrejection', (e) => {
    capturedErrors.push({
      type: 'unhandledrejection',
      message: e.reason?.message || e.reason?.stack || String(e.reason),
      timestamp: new Date().toISOString(),
    });
    if (capturedErrors.length > MAX_ERRORS) capturedErrors.shift();
  });

  // --- DOM Containers ---
  let overlayContainer = null;
  let highlightBox = null;
  let tooltipEl = null;
  let toolbarEl = null;
  let popupEl = null;
  let backdropEl = null; // Full-screen backdrop behind popup to block host page events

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

  // --- React/Vue Source Mapping ---

  // Normalize source file paths to project-relative paths.
  // Handles:
  //   - Absolute: /Users/xxx/project/src/components/Button.tsx  (Vite dev)
  //   - webpack:///./src/components/Button.tsx                  (Webpack dev)
  //   - webpack://projectname/./src/components/Button.tsx
  //   - http://localhost:3000/src/...?t=123  (Vite HMR URL, React 19 _debugStack)
  // We want: src/components/Button.tsx
  function normalizeFilePath(raw) {
    if (!raw) return raw;
    // Strip Vite HMR dev server URL: http(s)://host:port/path?t=...
    if (/^https?:\/\//.test(raw)) {
      let p = raw.replace(/^https?:\/\/[^/]+\//, '').replace(/\?[^?]*$/, '');
      p = p.replace(/^\.\//, '');
      return p;
    }
    // Strip webpack:// prefix (with optional project name segment)
    let p = raw.replace(/^webpack:\/\/[^/]*\//, '');
    // Strip leading ./
    p = p.replace(/^\.\//, '');
    // For absolute paths, extract the relative portion starting from a
    // known source directory marker
    if (p.startsWith('/')) {
      const m = p.match(/\/((?:src|app|pages|components|lib|utils|features|modules|views|hooks|stores|services|api|types|config)\/.+)$/);
      if (m) return m[1];
    }
    // Strip query strings added by some HMR setups (e.g. ?t=1234)
    p = p.replace(/\?[^?]*$/, '');
    return p;
  }

  // Parse React 19's _debugStack (an Error object) to extract { fileName, lineNumber }.
  // Stack format: "Error: react-stack-top-frame\n    at ComponentName (url:line:col)\n    at ..."
  // We skip node_modules and framework internals to find the first user-code frame.
  function parseDebugStack(stack) {
    if (!stack) return null;
    const stackStr = (stack instanceof Error ? stack.stack : String(stack)) || '';
    for (const line of stackStr.split('\n')) {
      if (!line.includes(' at ')) continue;
      if (line.includes('node_modules') || line.includes('jsxDEV') ||
          line.includes('react_stack') || line.includes('react-dom')) continue;
      // at Name (url:line:col)
      const m1 = line.match(/at\s+\S+\s+\((.+):(\d+):\d+\)/);
      if (m1) return { fileName: normalizeFilePath(m1[1]), lineNumber: parseInt(m1[2]) };
      // at url:line:col  (anonymous)
      const m2 = line.match(/at\s+(.+):(\d+):\d+$/);
      if (m2) return { fileName: normalizeFilePath(m2[1]), lineNumber: parseInt(m2[2]) };
    }
    return null;
  }

  // Extract component name from a React fiber node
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

  // Noise components that add no navigation value in the chain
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

    // First, check _debugOwner on the immediate fiber — it directly points to the
    // component that wrote the JSX for this element, making it the most accurate
    // source location for the clicked element.
    const directOwner = fiber._debugOwner;
    if (directOwner) {
      const name = extractFiberName(directOwner);
      if (name && !FRAMEWORK_NOISE.has(name)) {
        const info = { component: name };
        // _debugSource: React ≤18   _debugStack: React 19+
        const src = directOwner._debugSource
          ? { fileName: normalizeFilePath(directOwner._debugSource.fileName), lineNumber: directOwner._debugSource.lineNumber }
          : parseDebugStack(directOwner._debugStack);
        if (src) info.source = src;
        chain.push(info);
        seen.add(name);
      }
    }

    // Walk up the fiber tree to build the full ancestor component chain.
    // Tags: 0=FunctionComponent, 1=ClassComponent, 2=IndeterminateComponent,
    //       11=ForwardRef, 14=MemoComponent, 15=SimpleMemoComponent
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

  // Angular 14+ attaches __ngContext__ (LView) to every element it renders.
  // window.ng provides getComponent / getOwningComponent in dev builds.
  function getAngularComponent(el) {
    // Angular 14+ dev mode
    if (el.__ngContext__ !== undefined && window.ng) {
      try {
        const comp = window.ng.getOwningComponent(el) || window.ng.getComponent(el);
        if (comp) {
          const name = comp.constructor?.name;
          // Angular attaches component class name; skip generic framework names
          if (name && name !== 'Object') return { component: name };
        }
      } catch {}
    }
    // Angular 2-13 sometimes has __ngDebugContext__
    if (el.__ngDebugContext__) {
      const name = el.__ngDebugContext__?.component?.constructor?.name;
      if (name) return { component: name };
    }
    return null;
  }

  // Build a readable DOM path for the clicked element (fallback for unknown frameworks).
  // Returns up to 4 levels of meaningful ancestors, e.g. "main > section > div.card > span"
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

  function getSourceMapping(el) {
    const result = {};

    // --- React ---
    const reactChain = getComponentChain(el);
    if (reactChain.length > 0) {
      result.framework = 'react';
      result.componentChain = reactChain;
      result.component = reactChain[0].component;

      // HostComponent fiber's _debugSource/_debugStack pinpoints the exact JSX line
      // of this DOM element — more precise than the component's own source.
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

    // --- Vue ---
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

    // --- Angular ---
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

    // --- Collect data-* / aria-* / role attributes ---
    const dataAttrs = {};
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-') || attr.name.startsWith('aria-') || attr.name === 'role') {
        dataAttrs[attr.name] = attr.value;
      }
    }
    if (Object.keys(dataAttrs).length > 0) result.attributes = dataAttrs;

    // --- innerText ---
    const text = el.innerText?.trim();
    if (text && text.length <= 200) result.innerText = text;
    else if (text) result.innerText = text.slice(0, 200) + '...';

    // --- DOM path fallback (always include for context) ---
    result.domPath = getDomPath(el);

    // Diagnostic: log to console when no framework detected so devs can check what
    // properties are on the element and verify the framework is running in dev mode.
    if (!result.framework) {
      const reactKeys = Object.keys(el).filter(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      const vueKeys = Object.keys(el).filter(k => k.startsWith('__vue'));
      const ngKeys = Object.keys(el).filter(k => k.startsWith('__ng'));
      console.log('[VisualFeedback] No framework detected on <' + el.tagName.toLowerCase() + '>. ' +
        'React fiber keys: ' + (reactKeys.length ? reactKeys.join(', ') : 'none') + ', ' +
        'Vue keys: ' + (vueKeys.length ? vueKeys.join(', ') : 'none') + ', ' +
        'Angular keys: ' + (ngKeys.length ? ngKeys.join(', ') : 'none') + '. ' +
        'If your app uses React/Vue/Angular dev mode, reload the extension after starting the dev server.');
    }

    return Object.keys(result).length > 0 ? result : null;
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
  function showPopup(el) {
    closePopup();
    const rect = el.getBoundingClientRect();
    const selector = getSelector(el);
    const images = [];

    // Create a full-screen transparent backdrop that sits between the host page
    // and our popup. This prevents host page interaction while popup is open.
    // Clicking the backdrop closes our popup.
    backdropEl = document.createElement('div');
    backdropEl.className = '__vf-backdrop __vf-root';
    backdropEl.style.cssText = `
      position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
      z-index: 2147483650; background: transparent; cursor: default;
      pointer-events: auto;
    `;
    // Only block events directly on backdrop, not on popup
    const blockBackdropEvent = (e) => {
      // Only block if target is backdrop itself (not popup or its children)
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
    // Click on backdrop = close popup (check target to avoid closing on popup)
    backdropEl.addEventListener('click', (e) => {
      if (e.target === backdropEl) {
        e.stopPropagation();
        e.stopImmediatePropagation();
        e.preventDefault();
        closePopup();
      }
    }, true);
    document.body.appendChild(backdropEl);

    popupEl = document.createElement('div');
    popupEl.className = '__vf-popup __vf-fade-in __vf-root';
    // Smart positioning: keep popup fully visible within viewport.
    // popup dimensions: ~360px wide, ~420px max height
    const popupW = 360;
    const popupH = 420;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 10; // gap between element and popup

    // Prefer below the element; if not enough space, try above; last resort: clamp
    let top = rect.bottom + gap;
    if (top + popupH > vh) {
      // Try above
      if (rect.top - gap - popupH > 0) {
        top = rect.top - gap - popupH;
      } else {
        // Clamp to viewport
        top = Math.max(10, vh - popupH - 10);
      }
    }

    // Prefer aligned to element left; clamp to viewport
    let left = rect.left;
    if (left + popupW > vw) left = vw - popupW - 10;
    if (left < 10) left = 10;

    popupEl.style.top = top + 'px';
    popupEl.style.left = left + 'px';
    popupEl.style.zIndex = '2147483660';

    // Prevent events from bubbling to backdrop/host page, but allow internal button interaction
    // Only stop propagation for events coming from outside the popup's interactive elements
    popupEl.addEventListener('click', (e) => {
      e.stopPropagation();
    }, false);
    popupEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    }, false);
    // Prevent other pointer events from escaping popup
    ['pointerdown', 'pointerup', 'touchstart', 'touchend'].forEach(evt => {
      popupEl.addEventListener(evt, (e) => {
        if (!e.target.closest('input[type="file"]')) {
          e.stopPropagation();
        }
      }, false);
    });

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

    // Always mount to document.body — position:fixed is relative to viewport
    // and works reliably here. Avoids issues with modal containers that have
    // transform/will-change which break fixed positioning.
    document.body.appendChild(popupEl);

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

      const sourceMap = getSourceMapping(el);
      const ann = {
        // Core fields for Claude Code
        tagName: el.tagName.toLowerCase(),
        text,  // user's annotation/feedback
        images: [...images],
        createdAt: new Date().toISOString(),
      };

      // Source mapping (most valuable for CC)
      if (sourceMap) {
        if (sourceMap.framework) ann.framework = sourceMap.framework;
        if (sourceMap.component) ann.component = sourceMap.component;
        if (sourceMap.sourceFile) ann.sourceFile = sourceMap.sourceFile;
        if (sourceMap.sourceLine) ann.sourceLine = sourceMap.sourceLine;
        if (sourceMap.componentChain) ann.componentChain = sourceMap.componentChain;
        if (sourceMap.attributes) ann.attributes = sourceMap.attributes;
        if (sourceMap.innerText) ann.innerText = sourceMap.innerText;
        if (sourceMap.domPath) ann.domPath = sourceMap.domPath;
      }

      // ID and data-testid (useful for CC)
      if (el.id) ann.elementId = el.id;
      if (el.dataset?.testid) ann.testId = el.dataset.testid;

      // Selector as fallback (keep for storage/redraw pins)
      ann.selector = selector;

      // Console errors captured around this annotation
      if (capturedErrors.length > 0) {
        ann.consoleErrors = [...capturedErrors];
      }
      annotations.push(ann);
      saveAnnotations();
      addPin(el, images.length > 0, annotations.length);
      closePopup();
      updateToolbar();
    });

    // Force focus on textarea with a slight delay
    setTimeout(() => textarea.focus(), 50);
  }

  function closePopup() {
    if (backdropEl) { backdropEl.remove(); backdropEl = null; }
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
    // When popup is open, the backdrop handles click-outside.
    // Just ignore everything in this handler.
    if (popupEl) return;
    // Normal mode: user clicks an element to annotate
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
