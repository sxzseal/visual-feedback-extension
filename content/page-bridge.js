(() => {
  if (window.__vfPageBridgeInjected) return;
  window.__vfPageBridgeInjected = true;

  const originalConsoleError = console.error;
  const originalPushState = history.pushState;
  const originalReplaceState = history.replaceState;

  function serialize(value) {
    if (value instanceof Error) {
      return value.stack || value.message || String(value);
    }

    if (typeof value === 'string') return value;

    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  function post(type, payload) {
    try {
      window.postMessage({ source: 'visual-feedback-page', type, payload }, '*');
    } catch {}
  }

  function emit(payload) {
    post('CAPTURED_ERROR', {
      ...payload,
      timestamp: new Date().toISOString(),
    });
  }

  function emitRoute() {
    post('ROUTE_CHANGED', { url: location.href });
  }

  console.error = function(...args) {
    emit({
      type: 'console.error',
      message: args.map(serialize).join(' ').slice(0, 2000),
    });

    return originalConsoleError.apply(this, args);
  };

  window.addEventListener('error', (event) => {
    emit({
      type: 'uncaught',
      message: event.message || serialize(event.error || event),
      source: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
    });
  }, true);

  window.addEventListener('unhandledrejection', (event) => {
    emit({
      type: 'unhandledrejection',
      message: serialize(event.reason),
    });
  }, true);

  // SPA route change forwarding. Runs in MAIN world so it actually intercepts
  // the host page's own pushState/replaceState calls (isolated-world patches don't).
  history.pushState = function() {
    const result = originalPushState.apply(this, arguments);
    emitRoute();
    return result;
  };

  history.replaceState = function() {
    const result = originalReplaceState.apply(this, arguments);
    emitRoute();
    return result;
  };

  window.addEventListener('popstate', emitRoute);
  window.addEventListener('hashchange', emitRoute);
})();
