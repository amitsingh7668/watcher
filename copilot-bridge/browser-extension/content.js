// content.js — isolated world
// Detects page-level HTTP errors (403, 404, 500 etc.) AND
// listens for JS errors from page-interceptor.js (MAIN world)

(function() {

  // ── 1. Detect page-level HTTP error (403, 404, 500 etc.) ─────────────────
  // These are navigation responses — not catchable via fetch/XHR intercept.
  // We detect them by reading signals left in the page itself.
  function detectPageError() {
    var status = null;
    var reason = null;

    // Check meta tag (some frameworks inject this)
    var metaStatus = document.querySelector('meta[name="http-status"]');
    if (metaStatus) status = parseInt(metaStatus.content);

    // Check title / heading for common error patterns
    var title = document.title || '';
    var h1 = (document.querySelector('h1,h2') || {}).textContent || '';
    var body = document.body ? document.body.innerText.slice(0, 500) : '';
    var combined = (title + ' ' + h1 + ' ' + body).toLowerCase();

    if (!status) {
      if (combined.includes('403') || combined.includes('access forbidden') || combined.includes('access denied')) {
        status = 403; reason = 'Access Forbidden';
      } else if (combined.includes('401') || combined.includes('unauthorized')) {
        status = 401; reason = 'Unauthorized';
      } else if (combined.includes('404') || combined.includes('not found')) {
        status = 404; reason = 'Not Found';
      } else if (combined.includes('500') || combined.includes('internal server error')) {
        status = 500; reason = 'Internal Server Error';
      } else if (combined.includes('502') || combined.includes('bad gateway')) {
        status = 502; reason = 'Bad Gateway';
      } else if (combined.includes('503') || combined.includes('service unavailable')) {
        status = 503; reason = 'Service Unavailable';
      }
    }

    if (status) {
      // Inject into __cbData so it shows up in the network tab
      if (!window.__cbData) window.__cbData = { errors:[], warnings:[], network:[], info:[] };
      // Avoid duplicates
      var already = window.__cbData.network.some(function(e) {
        return e.url === location.href && e.status === status;
      });
      if (!already) {
        window.__cbData.network.unshift({
          url: location.href,
          method: 'GET',
          status: status,
          statusText: reason || String(status),
          ts: Date.now(),
          duration: 0,
          type: 'page-nav',
          note: 'Page-level HTTP error (detected from DOM)'
        });
        window.dispatchEvent(new CustomEvent('__cbUpdate'));
      }
    }
  }

  // Run once DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', detectPageError);
  } else {
    detectPageError();
  }

  // ── 2. Forward JS errors from page-interceptor (MAIN world) ──────────────
  var notifyTimer = null;
  window.addEventListener('__cbUpdate', function() {
    if (notifyTimer) return;
    notifyTimer = setTimeout(function() {
      notifyTimer = null;
      try { chrome.runtime.sendMessage({ type: 'DATA_UPDATE', data: getCaptured() }); }
      catch(e) {}
    }, 250);
  });

  function getCaptured() {
    var d = window.__cbData || { errors:[], warnings:[], network:[], info:[] };
    return {
      url: location.href,
      title: document.title,
      errors:   d.errors   || [],
      warnings: d.warnings || [],
      network:  d.network  || [],
      info:     d.info     || [],
      ts: Date.now()
    };
  }

  // ── 3. Respond to side panel requests ────────────────────────────────────
  chrome.runtime.onMessage.addListener(function(msg, _sender, reply) {
    if (msg.type === 'GET_DATA') {
      reply(getCaptured());
      return true;
    }
    if (msg.type === 'CLEAR') {
      if (window.__cbData) {
        window.__cbData.errors   = [];
        window.__cbData.warnings = [];
        window.__cbData.network  = [];
        window.__cbData.info     = [];
      }
      reply({ ok: true });
      return true;
    }
  });

})();
