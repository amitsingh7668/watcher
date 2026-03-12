// background.js — uses chrome.debugger for reliable network capture
// No page injection, no CSP issues, works on ALL sites including SSO/Okta/AWS

const MAX_BODY = 2000;
const MAX_ENTRIES = 100;

// Per-tab state
const tabState = {};

function getState(tabId) {
  if (!tabState[tabId]) {
    tabState[tabId] = {
      attached: false,
      requests: {},   // requestId → { url, method, reqHeaders, reqBody, ts }
      data: { errors: [], warnings: [], network: [] },
      tabTitle: '',
      tabUrl: ''
    };
  }
  return tabState[tabId];
}

function trim(str) {
  if (!str) return null;
  str = String(str);
  if (str.length <= MAX_BODY) return str;
  return str.slice(0, MAX_BODY) + '\n… [trimmed ' + (str.length - MAX_BODY) + ' chars]';
}

function tryJSON(str) {
  if (!str) return str;
  try {
    return JSON.stringify(JSON.parse(str), null, 2);
  } catch(e) { return str; }
}

function pushEntry(list, entry) {
  list.unshift(entry);
  if (list.length > MAX_ENTRIES) list.pop();
}

function updateBadge(tabId) {
  const s = tabState[tabId];
  if (!s) return;
  const count = s.data.errors.length + s.data.network.length;
  chrome.action.setBadgeText({ text: count > 0 ? String(count) : '', tabId });
  chrome.action.setBadgeBackgroundColor({ color: '#ef4444', tabId });
}

// ── Attach debugger to a tab ──────────────────────────────────────────────────
function attachDebugger(tabId) {
  const s = getState(tabId);
  if (s.attached) return;

  chrome.debugger.attach({ tabId }, '1.3', function() {
    if (chrome.runtime.lastError) {
      console.warn('[CB] attach failed:', chrome.runtime.lastError.message);
      return;
    }
    s.attached = true;

    // Enable network events
    chrome.debugger.sendCommand({ tabId }, 'Network.enable', {
      maxPostDataSize: 65536,
      maxResourceBufferSize: 0,
      maxTotalBufferSize: 0
    });

    // Enable Runtime for console messages
    chrome.debugger.sendCommand({ tabId }, 'Runtime.enable', {});
    chrome.debugger.sendCommand({ tabId }, 'Log.enable', {});

    console.log('[CB] attached to tab', tabId);
  });
}

function detachDebugger(tabId) {
  const s = tabState[tabId];
  if (!s || !s.attached) return;
  chrome.debugger.detach({ tabId }, function() {
    if (chrome.runtime.lastError) {} // ignore
  });
  s.attached = false;
}

// ── Debugger event handler ────────────────────────────────────────────────────
chrome.debugger.onEvent.addListener(function(source, method, params) {
  const tabId = source.tabId;
  if (!tabId) return;
  const s = getState(tabId);

  // ── Network request started ──
  if (method === 'Network.requestWillBeSent') {
    s.requests[params.requestId] = {
      url: params.request.url,
      method: params.request.method,
      reqHeaders: params.request.headers,
      reqBody: params.request.postData ? trim(tryJSON(params.request.postData)) : null,
      ts: Date.now()
    };
    return;
  }

  // ── Network response received ──
  if (method === 'Network.responseReceived') {
    const req = s.requests[params.requestId];
    if (!req) return;
    const status = params.response.status;
    if (status < 400) return; // only capture errors

    const entry = {
      url: req.url,
      method: req.method,
      status: status,
      statusText: params.response.statusText || '',
      ts: req.ts,
      duration: Date.now() - req.ts,
      type: 'network',
      reqHeaders: req.reqHeaders,
      reqBody: req.reqBody,
      resHeaders: params.response.headers,
      resBody: null,
      _requestId: params.requestId
    };
    pushEntry(s.data.network, entry);
    updateBadge(tabId);

    // Fetch response body async
    chrome.debugger.sendCommand({ tabId }, 'Network.getResponseBody', {
      requestId: params.requestId
    }, function(result) {
      if (chrome.runtime.lastError || !result) return;
      const body = result.base64Encoded
        ? atob(result.body || '')
        : (result.body || '');
      if (body) {
        entry.resBody = trim(tryJSON(body));
        // Notify side panel if open
        notifySidePanel(tabId);
      }
    });
    return;
  }

  // ── Network load failed ──
  if (method === 'Network.loadingFailed') {
    const req = s.requests[params.requestId];
    if (!req) return;
    if (params.canceled) return; // user navigated away
    pushEntry(s.data.network, {
      url: req.url,
      method: req.method,
      status: 0,
      statusText: params.errorText || 'Failed',
      ts: req.ts,
      duration: Date.now() - req.ts,
      type: 'network',
      reqHeaders: req.reqHeaders,
      reqBody: req.reqBody
    });
    updateBadge(tabId);
    return;
  }

  // ── Console messages ──
  if (method === 'Runtime.consoleAPICalled') {
    const type = params.type; // log, warning, error, info, etc.
    if (type !== 'error' && type !== 'warning' && type !== 'warn') return;

    const msg = (params.args || []).map(function(a) {
      if (a.type === 'string') return a.value;
      if (a.type === 'object' && a.preview) {
        // Format object preview
        if (a.preview.properties) {
          try {
            const obj = {};
            a.preview.properties.forEach(function(p) { obj[p.name] = p.value; });
            return JSON.stringify(obj);
          } catch(e) {}
        }
        return a.description || String(a.value || '');
      }
      return String(a.value || a.description || '');
    }).join(' ');

    const entry = { msg: trim(msg, 500), ts: Date.now(), type: type === 'error' ? 'console.error' : 'console.warn' };
    if (type === 'error') {
      pushEntry(s.data.errors, entry);
      updateBadge(tabId);
    } else {
      pushEntry(s.data.warnings, entry);
    }
    return;
  }

  // ── Log entries (catches browser-generated errors) ──
  if (method === 'Log.entryAdded') {
    const entry = params.entry;
    if (!entry || entry.level === 'verbose' || entry.level === 'info') return;
    const cbEntry = {
      msg: trim(entry.text || '', 500),
      ts: Date.now(),
      type: entry.level === 'error' ? 'console.error' : 'console.warn',
      source: entry.source,
      url: entry.url
    };
    if (entry.level === 'error') {
      pushEntry(s.data.errors, cbEntry);
      updateBadge(tabId);
    } else {
      pushEntry(s.data.warnings, cbEntry);
    }
    return;
  }
});

// ── Notify side panel of updates ─────────────────────────────────────────────
function notifySidePanel(tabId) {
  chrome.runtime.sendMessage({ type: 'DATA_UPDATE', tabId }).catch(function() {});
}

// ── Open side panel on click + attach debugger ────────────────────────────────
chrome.action.onClicked.addListener(function(tab) {
  chrome.sidePanel.open({ tabId: tab.id });
  attachDebugger(tab.id);
});

// ── Side panel message handler ────────────────────────────────────────────────
chrome.runtime.onMessage.addListener(function(msg, sender, reply) {
  if (msg.type === 'GET_DATA') {
    const tabId = msg.tabId;
    const s = tabState[tabId];
    if (!s) { reply({ errors:[], warnings:[], network:[], url:'', title:'', attached: false }); return true; }
    const result = Object.assign({}, s.data, {
      url: s.tabUrl, title: s.tabTitle, attached: s.attached
    });
    reply(result);
    return true;
  }

  if (msg.type === 'ATTACH') {
    attachDebugger(msg.tabId);
    reply({ ok: true });
    return true;
  }

  if (msg.type === 'CLEAR') {
    const s = tabState[msg.tabId];
    if (s) { s.data = { errors:[], warnings:[], network:[] }; s.requests = {}; }
    updateBadge(msg.tabId);
    reply({ ok: true });
    return true;
  }

  if (msg.type === 'GET_ACTIVE_TAB') {
    chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
      reply(tabs[0] || null);
    });
    return true;
  }
});

// ── Track tab URL/title ───────────────────────────────────────────────────────
chrome.tabs.onUpdated.addListener(function(tabId, changeInfo, tab) {
  const s = tabState[tabId];
  if (!s) return;
  if (tab.url) s.tabUrl = tab.url;
  if (tab.title) s.tabTitle = tab.title;
  // Re-enable network on navigation
  if (changeInfo.status === 'loading' && s.attached) {
    s.requests = {};
    chrome.debugger.sendCommand({ tabId }, 'Network.enable', { maxPostDataSize: 65536 });
  }
});

chrome.tabs.onRemoved.addListener(function(tabId) {
  detachDebugger(tabId);
  delete tabState[tabId];
});

// ── Detach when debugger is detached externally ────────────────────────────────
chrome.debugger.onDetach.addListener(function(source) {
  if (source.tabId && tabState[source.tabId]) {
    tabState[source.tabId].attached = false;
  }
});
