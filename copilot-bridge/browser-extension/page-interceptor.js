// page-interceptor.js
// Runs in the PAGE's main JS world (not isolated extension world)
// Injected via chrome.scripting with world: "MAIN" — bypasses CSP since
// it's a registered extension script, not an inline script.

(function() {
  if (window.__cbInjected) return;
  window.__cbInjected = true;

  window.__cbData = { errors: [], warnings: [], network: [], info: [] };
  const MAX = 150;

  function push(list, entry) {
    list.unshift(entry);
    if (list.length > MAX) list.pop();
    // Signal the content script (isolated world) via CustomEvent
    window.dispatchEvent(new CustomEvent('__cbUpdate'));
  }

  // ── Console interception ──────────────────────────────────────────────────
  const _ce = console.error.bind(console);
  const _cw = console.warn.bind(console);

  function ser(args) {
    return args.map(a => {
      if (a instanceof Error) return a.name + ': ' + a.message + (a.stack ? '\n' + a.stack : '');
      if (a && typeof a === 'object') { try { return JSON.stringify(a, null, 2); } catch(e) { return String(a); } }
      return String(a == null ? '' : a);
    }).join(' ');
  }

  console.error = function() {
    push(window.__cbData.errors, { msg: ser(Array.from(arguments)), ts: Date.now(), type: 'console.error' });
    _ce.apply(console, arguments);
  };
  console.warn = function() {
    push(window.__cbData.warnings, { msg: ser(Array.from(arguments)), ts: Date.now(), type: 'console.warn' });
    _cw.apply(console, arguments);
  };

  // ── Uncaught errors ───────────────────────────────────────────────────────
  window.addEventListener('error', function(e) {
    push(window.__cbData.errors, {
      msg: (e.message || 'Unknown error') + '\n  at ' + (e.filename||'?') + ':' + (e.lineno||0) + ':' + (e.colno||0),
      stack: e.error && e.error.stack,
      ts: Date.now(),
      type: 'uncaught'
    });
  }, true);

  window.addEventListener('unhandledrejection', function(e) {
    const r = e.reason;
    const msg = r instanceof Error ? r.message + '\n' + r.stack : String(r == null ? 'undefined' : r);
    push(window.__cbData.errors, { msg: 'Unhandled Promise Rejection: ' + msg, ts: Date.now(), type: 'promise' });
  });

  // ── Fetch interception ────────────────────────────────────────────────────
  const _fetch = window.fetch;
  window.fetch = function() {
    const args = Array.from(arguments);
    const req = args[0];
    const url = req && typeof req === 'object' && req.url ? req.url : String(req || '');
    const opts = args[1] || {};
    const method = (opts.method || (req && req.method) || 'GET').toUpperCase();
    const start = Date.now();

    return _fetch.apply(this, args).then(function(res) {
      if (!res.ok) {
        push(window.__cbData.network, {
          url: url, method: method,
          status: res.status, statusText: res.statusText,
          ts: start, duration: Date.now() - start, type: 'fetch'
        });
      }
      return res;
    }, function(err) {
      push(window.__cbData.network, {
        url: url, method: method,
        status: 0, statusText: err.message || 'Network Error',
        ts: start, duration: Date.now() - start, type: 'fetch'
      });
      throw err;
    });
  };

  // ── XHR interception ──────────────────────────────────────────────────────
  const _XHROpen = XMLHttpRequest.prototype.open;
  const _XHRSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function(method, url) {
    this.__cbMethod = (method || 'GET').toUpperCase();
    this.__cbUrl = String(url || '');
    this.__cbStart = Date.now();
    return _XHROpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function() {
    const xhr = this;
    xhr.addEventListener('load', function() {
      if (xhr.status >= 400) {
        push(window.__cbData.network, {
          url: xhr.__cbUrl || '', method: xhr.__cbMethod || 'GET',
          status: xhr.status, statusText: xhr.statusText || '',
          ts: xhr.__cbStart || Date.now(), duration: Date.now() - (xhr.__cbStart || Date.now()), type: 'xhr'
        });
      }
    });
    xhr.addEventListener('error', function() {
      push(window.__cbData.network, {
        url: xhr.__cbUrl || '', method: xhr.__cbMethod || 'GET',
        status: 0, statusText: 'Network Error',
        ts: xhr.__cbStart || Date.now(), duration: Date.now() - (xhr.__cbStart || Date.now()), type: 'xhr'
      });
    });
    return _XHRSend.apply(this, arguments);
  };

  // ── PerformanceObserver: catch pre-load requests ──────────────────────────
  try {
    const seen = new Set();
    function scanPerf() {
      performance.getEntriesByType('resource').forEach(function(e) {
        const key = e.name + '|' + Math.round(e.startTime);
        if (seen.has(key)) return;
        seen.add(key);
        const status = e.responseStatus || 0;
        if (status >= 400) {
          push(window.__cbData.network, {
            url: e.name, method: 'GET',
            status: status,
            statusText: status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : 'HTTP ' + status,
            ts: Date.now() - Math.round(e.duration),
            duration: Math.round(e.duration),
            type: 'perf',
            note: 'from PerformanceAPI (pre-load)'
          });
        }
      });
    }
    scanPerf(); // scan what already happened
    const obs = new PerformanceObserver(function() { scanPerf(); });
    obs.observe({ type: 'resource', buffered: true });
  } catch(e) {}

})();
