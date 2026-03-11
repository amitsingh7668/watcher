// popup.js — Copilot Bridge v2.1 (fixed)

const BRIDGE_URL = 'http://localhost:7878';

let allData = null;
let selected = new Set();

// ── Utils ─────────────────────────────────────────────────────────────────────
function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
function escHtml(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function showToast(msg, duration = 2000) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), duration);
}

// ── Build prompt (defined first, before any event listeners) ──────────────────
function buildPromptOrAll() {
  if (selected.size > 0) return buildPrompt();
  if (!allData) return '(no data captured yet)';
  const tmp = new Set();
  ['errors','warnings','network'].forEach(listId => {
    (allData[listId] || []).forEach((_, i) => tmp.add(listId + '-' + i));
  });
  const orig = selected;
  selected = tmp;
  const result = buildPrompt();
  selected = orig;
  return result;
}

function buildPrompt() {
  const userText = document.getElementById('userPrompt').value.trim();
  const lines = [
    '## Browser Error Report',
    '**Page:** ' + (allData ? allData.url : location.href),
    '**Captured at:** ' + new Date().toLocaleString()
  ];
  if (userText) lines.push('\n**User context:**\n' + userText);

  const grouped = { errors: [], warnings: [], network: [] };
  selected.forEach(key => {
    const parts = key.split('-');
    const listId = parts[0];
    const idx = parseInt(parts[1]);
    const entry = allData && allData[listId] && allData[listId][idx];
    if (entry) grouped[listId].push(entry);
  });

  if (grouped.errors.length) {
    lines.push('\n### Console Errors (' + grouped.errors.length + ')');
    grouped.errors.forEach(e => lines.push('```\n' + (e.msg || '') + '\n```'));
  }
  if (grouped.warnings.length) {
    lines.push('\n### Warnings (' + grouped.warnings.length + ')');
    grouped.warnings.forEach(e => lines.push('```\n' + (e.msg || '') + '\n```'));
  }
  if (grouped.network.length) {
    lines.push('\n### Failed Network Requests (' + grouped.network.length + ')');
    grouped.network.forEach(e => {
      lines.push('- **' + (e.method||'GET') + '** `' + e.url + '` → **' + e.status + '** ' + (e.statusText||'') + ' *(' + (e.duration||0) + 'ms)*');
    });
  }
  lines.push('\nPlease analyze these errors and suggest fixes.');
  return lines.join('\n');
}

// ── Tabs ──────────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
  });
});

// ── Render ────────────────────────────────────────────────────────────────────
function getTagInfo(type) {
  const map = {
    'console.error':{ label:'Error',   cls:'tag-error' },
    'uncaught':     { label:'Uncaught',cls:'tag-error' },
    'promise':      { label:'Promise', cls:'tag-error' },
    'console.warn': { label:'Warn',    cls:'tag-warn'  },
    'fetch':        { label:'Fetch',   cls:'tag-net'   },
    'xhr':          { label:'XHR',     cls:'tag-net'   },
    'perf':         { label:'Perf',    cls:'tag-net'   },
    'console.info': { label:'Info',    cls:'tag-info'  }
  };
  return map[type] || { label: type||'?', cls:'tag-error' };
}

function renderEntry(listId, entry, idx) {
  const key = listId + '-' + idx;
  const isNet = entry.status !== undefined;
  const msg = isNet
    ? (entry.method||'GET') + ' ' + entry.url + '\n→ ' + entry.status + ' ' + (entry.statusText||'') + ' (' + (entry.duration||0) + 'ms)' + (entry.note ? '\n' + entry.note : '')
    : (entry.msg || '');
  const typeClass = listId === 'network' ? 'type-net' : listId === 'warnings' ? 'type-warn' : 'type-error';
  const { label, cls } = getTagInfo(entry.type);
  const div = document.createElement('div');
  div.className = 'log-item ' + typeClass + (selected.has(key) ? ' selected' : '');
  div.dataset.key = key;
  div.innerHTML =
    '<div class="log-header"><span class="log-type-tag ' + cls + '">' + label + '</span>' +
    '<span class="log-time">' + fmtTime(entry.ts) + '</span></div>' +
    '<div class="log-msg">' + escHtml(msg) + '</div>';
  div.addEventListener('click', () => toggleSelect(key, div));
  return div;
}

function renderList(listId, entries) {
  const container = document.getElementById('list-' + listId);
  container.innerHTML = '';
  if (!entries || entries.length === 0) {
    container.innerHTML = '<div class="empty-state"><div class="icon">' +
      (listId==='errors'?'✅':listId==='warnings'?'🟡':'📡') +
      '</div><p>No ' + listId + ' captured yet.<br>Interact with your app to trigger events.</p></div>';
    return;
  }
  entries.forEach((entry, idx) => container.appendChild(renderEntry(listId, entry, idx)));
}

function updateBadges(data) {
  document.getElementById('errBadge').textContent = data.errors.length;
  document.getElementById('warnBadge').textContent = data.warnings.length;
  document.getElementById('netBadge').textContent = data.network.length;
  const titleEl = document.getElementById('pageTitle');
  titleEl.textContent = data.title || data.url || '(unknown page)';
  titleEl.title = data.url || '';
}

// ── Selection ─────────────────────────────────────────────────────────────────
function toggleSelect(key, el) {
  if (selected.has(key)) { selected.delete(key); el.classList.remove('selected'); }
  else { selected.add(key); el.classList.add('selected'); }
  updateSelectionBar();
}
function updateSelectionBar() {
  const count = selected.size;
  document.getElementById('selCount').textContent = count;
  document.getElementById('selBar').style.display = count > 0 ? 'flex' : 'none';
  document.getElementById('sendBtn').disabled = count === 0;
}

// ── Button handlers ───────────────────────────────────────────────────────────
document.getElementById('copyBtn').addEventListener('click', function() {
  const prompt = buildPromptOrAll();
  navigator.clipboard.writeText(prompt).then(function() {
    showToast('📋 Copied! Paste into Copilot chat');
  }).catch(function() {
    showToast('❌ Clipboard denied — try again');
  });
});

document.getElementById('sendBtn').addEventListener('click', function() {
  const prompt = buildPrompt();
  fetch(BRIDGE_URL + '/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: prompt })
  }).then(function(res) {
    if (res.ok) { showToast('🚀 Sent to VS Code!'); updateBridgeStatus(true); }
    else throw new Error('status ' + res.status);
  }).catch(function() {
    navigator.clipboard.writeText(prompt).then(function() {
      showToast('⚠️ Bridge offline — copied instead!', 2500);
    });
  });
});

document.getElementById('refreshBtn').addEventListener('click', loadData);

document.getElementById('clearBtn').addEventListener('click', function() {
  chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
    if (!tabs[0]) return;
    chrome.tabs.sendMessage(tabs[0].id, { type: 'CLEAR' }, function() {
      selected.clear();
      updateSelectionBar();
      loadData();
    });
  });
});

// ── Bridge status ─────────────────────────────────────────────────────────────
function updateBridgeStatus(connected) {
  const dot = document.getElementById('statusDot');
  dot.className = 'status-dot ' + (connected ? 'connected' : 'error');
  dot.title = connected ? 'VS Code bridge connected' : 'Bridge offline — Copy still works!';
}
function checkBridgeStatus() {
  fetch(BRIDGE_URL + '/ping', { signal: AbortSignal.timeout(1000) })
    .then(function(r) { updateBridgeStatus(r.ok); })
    .catch(function() { updateBridgeStatus(false); });
}

// ── Load data ─────────────────────────────────────────────────────────────────
function loadData() {
  chrome.tabs.query({ active: true, currentWindow: true }, function(tabs) {
    if (!tabs[0]) { document.getElementById('pageTitle').textContent = 'No active tab'; return; }
    if (tabs[0].title) document.getElementById('pageTitle').textContent = tabs[0].title;

    chrome.tabs.sendMessage(tabs[0].id, { type: 'GET_DATA' }, function(data) {
      if (chrome.runtime.lastError || !data) {
        document.getElementById('pageTitle').textContent = '⚠️ Reload the page to activate';
        return;
      }
      allData = data;
      updateBadges(data);
      renderList('errors', data.errors);
      renderList('warnings', data.warnings);
      renderList('network', data.network);
      selected.forEach(function(key) {
        const el = document.querySelector('[data-key="' + key + '"]');
        if (el) el.classList.add('selected');
      });
    });
  });
}

// ── Init ──────────────────────────────────────────────────────────────────────
loadData();
checkBridgeStatus();
setInterval(loadData, 3000);
setInterval(checkBridgeStatus, 5000);

// ── Side panel: also listen for tab navigation changes ───────────────────────
// When user navigates to a new page, auto-refresh
chrome.tabs.onUpdated.addListener(function(tabId, changeInfo) {
  if (changeInfo.status === 'complete') {
    setTimeout(loadData, 800); // give content script time to detect page errors
  }
});
chrome.tabs.onActivated.addListener(function() {
  loadData();
});
