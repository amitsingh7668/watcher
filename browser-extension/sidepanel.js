// sidepanel.js

let currentTabId = null;
let allData = { errors:[], warnings:[], network:[] };
let selected = new Set();

// ── Init: get active tab ──────────────────────────────────────────────────────
function init() {
  chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TAB' }, function(tab) {
    if (!tab) return;
    currentTabId = tab.id;
    document.getElementById('pageTitle').textContent = tab.title || tab.url || '';
    loadData();
  });
}

// ── Load data from background ─────────────────────────────────────────────────
function loadData() {
  if (!currentTabId) return;
  chrome.runtime.sendMessage({ type: 'GET_DATA', tabId: currentTabId }, function(data) {
    if (chrome.runtime.lastError || !data) return;
    allData = data;
    render(data);
  });
}

function render(data) {
  updateBadges(data);
  renderList('errors',   data.errors   || []);
  renderList('warnings', data.warnings || []);
  renderList('network',  data.network  || []);
  // Re-highlight selections after re-render
  selected.forEach(key => {
    const el = document.querySelector('[data-key="' + key + '"]');
    if (el) el.classList.add('selected');
  });
}

function updateBadges(data) {
  document.getElementById('errBadge').textContent  = (data.errors  ||[]).length;
  document.getElementById('warnBadge').textContent = (data.warnings||[]).length;
  document.getElementById('netBadge').textContent  = (data.network ||[]).length;
  if (data.url || data.title) {
    document.getElementById('pageTitle').textContent = data.title || data.url || '';
  }
  const pill = document.getElementById('statusPill');
  if (data.attached) { pill.textContent='● ON'; pill.className='status-pill on'; }
  else               { pill.textContent='● OFF'; pill.className='status-pill off'; }
}

// ── Render list ───────────────────────────────────────────────────────────────
function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
}
function esc(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function getTag(type) {
  const m = {
    'console.error':['Error','tag-error'], 'uncaught':['Uncaught','tag-error'], 'promise':['Promise','tag-error'],
    'console.warn':['Warn','tag-warn'], 'warning':['Warn','tag-warn'],
    'network':['Network','tag-net'], 'fetch':['Fetch','tag-net'], 'xhr':['XHR','tag-net'], 'perf':['Perf','tag-net']
  };
  return m[type] || ['Info','tag-net'];
}

function renderEntry(listId, e, idx) {
  const key = listId + '-' + idx;
  const isNet = e.status !== undefined;
  const [tagLabel, tagCls] = getTag(e.type);
  const typeClass = listId==='network'?'type-net':listId==='warnings'?'type-warn':'type-error';

  const msg = isNet
    ? (e.method||'GET') + ' ' + e.url + '\n→ ' + e.status + ' ' + (e.statusText||'') + ' (' + (e.duration||0) + 'ms)'
    : (e.msg || '');

  const hasDetail = isNet && (e.reqBody || e.resBody || e.reqHeaders || e.resHeaders);

  let detailHtml = '';
  if (hasDetail) {
    detailHtml = '<div class="detail-section" style="display:none">';
    if (e.reqHeaders) {
      // Only show key auth/content headers
      const interesting = ['authorization','content-type','x-amz-security-token','x-api-key','cookie'];
      const filtered = Object.entries(e.reqHeaders).filter(([k]) => interesting.includes(k.toLowerCase()));
      if (filtered.length) {
        detailHtml += '<div><div class="detail-label">Request Headers</div><pre class="detail-body">' + esc(filtered.map(([k,v])=>k+': '+v).join('\n')) + '</pre></div>';
      }
    }
    if (e.reqBody) detailHtml += '<div><div class="detail-label">Request Body</div><pre class="detail-body">' + esc(e.reqBody) + '</pre></div>';
    if (e.resBody) detailHtml += '<div><div class="detail-label">Response Body</div><pre class="detail-body">' + esc(e.resBody) + '</pre></div>';
    else detailHtml += '<div><div class="detail-label">Response Body</div><pre class="detail-body" style="color:var(--muted)">Loading…</pre></div>';
    detailHtml += '</div>';
  }

  const div = document.createElement('div');
  div.className = 'log-item ' + typeClass + (selected.has(key)?' selected':'');
  div.dataset.key = key;
  div.innerHTML =
    '<div class="log-header">' +
      '<span class="tag ' + tagCls + '">' + tagLabel + '</span>' +
      (hasDetail ? '<span class="expand-btn">▶ details</span>' : '') +
      '<span class="log-time">' + fmtTime(e.ts) + '</span>' +
    '</div>' +
    '<div class="log-msg">' + esc(msg) + '</div>' +
    detailHtml;

  // Select on click (but not on expand button)
  div.addEventListener('click', function(ev) {
    if (ev.target.classList.contains('expand-btn')) return;
    toggleSelect(key, div);
  });

  if (hasDetail) {
    const btn = div.querySelector('.expand-btn');
    const section = div.querySelector('.detail-section');
    btn.addEventListener('click', function(ev) {
      ev.stopPropagation();
      const open = section.style.display !== 'none';
      section.style.display = open ? 'none' : 'block';
      btn.textContent = open ? '▶ details' : '▼ details';
    });
  }
  return div;
}

function renderList(listId, entries) {
  const container = document.getElementById('list-' + listId);
  container.innerHTML = '';
  if (!entries.length) {
    const isAttached = allData.attached;
    container.innerHTML = '<div class="empty-state"><div class="icon">' +
      (listId==='errors'?'✅':listId==='warnings'?'🟡':'📡') + '</div>' +
      '<p>No ' + listId + ' captured yet.</p>' +
      (!isAttached ? '<div class="hint">Click <strong>Attach</strong> in the header to start capturing</div>' : '') +
      '</div>';
    return;
  }
  entries.forEach((e, i) => container.appendChild(renderEntry(listId, e, i)));
}

// ── Selection ─────────────────────────────────────────────────────────────────
function toggleSelect(key, el) {
  if (selected.has(key)) { selected.delete(key); el.classList.remove('selected'); }
  else { selected.add(key); el.classList.add('selected'); }
  document.getElementById('selCount').textContent = selected.size;
  document.getElementById('selBar').style.display = selected.size > 0 ? 'flex' : 'none';
}

// ── Build LLM prompt ──────────────────────────────────────────────────────────
function buildPrompt() {
  const ctx = document.getElementById('userPrompt').value.trim();
  const lines = ['## Browser Error Report', '**Page:** ' + (allData.url||''), '**Time:** ' + new Date().toLocaleString()];
  if (ctx) lines.push('\n**Context:** ' + ctx);

  const useAll = selected.size === 0;
  const g = { errors:[], warnings:[], network:[] };
  if (useAll) {
    ['errors','warnings','network'].forEach(k => (allData[k]||[]).forEach(e => g[k].push(e)));
  } else {
    selected.forEach(key => {
      const [listId, idx] = key.split('-');
      const e = allData[listId] && allData[listId][parseInt(idx)];
      if (e) g[listId].push(e);
    });
  }

  if (g.errors.length) {
    lines.push('\n### Console Errors');
    g.errors.forEach(e => lines.push('```\n'+(e.msg||'')+'\n```'));
  }
  if (g.warnings.length) {
    lines.push('\n### Warnings');
    g.warnings.forEach(e => lines.push('```\n'+(e.msg||'')+'\n```'));
  }
  if (g.network.length) {
    lines.push('\n### Failed Network Requests');
    g.network.forEach(e => {
      lines.push('\n#### ' + (e.method||'GET') + ' ' + e.url);
      lines.push('**Status:** ' + e.status + ' ' + (e.statusText||'') + ' | **Duration:** ' + (e.duration||0) + 'ms');
      if (e.reqBody)  lines.push('\n**Request Body:**\n```json\n'+e.reqBody+'\n```');
      if (e.resBody)  lines.push('\n**Response Body:**\n```json\n'+e.resBody+'\n```');
    });
  }

  const total = g.errors.length + g.warnings.length + g.network.length;
  if (total === 0) lines.push('\n*(no errors captured — interact with your app)*');
  else lines.push('\n---\nPlease analyze and suggest fixes.');
  return lines.join('\n');
}

// ── Buttons ───────────────────────────────────────────────────────────────────
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}

document.getElementById('copyBtn').addEventListener('click', function() {
  navigator.clipboard.writeText(buildPrompt()).then(() => showToast('✅ Copied! Paste into any LLM')).catch(() => showToast('❌ Clipboard denied'));
});

document.getElementById('attachBtn').addEventListener('click', function() {
  if (!currentTabId) return;
  chrome.runtime.sendMessage({ type: 'ATTACH', tabId: currentTabId }, function() {
    setTimeout(loadData, 500);
  });
});

document.getElementById('clearBtn').addEventListener('click', function() {
  if (!currentTabId) return;
  chrome.runtime.sendMessage({ type: 'CLEAR', tabId: currentTabId }, function() {
    selected.clear();
    document.getElementById('selBar').style.display = 'none';
    loadData();
  });
});

// ── Tabs ──────────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
  });
});

// ── Poll for updates ──────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener(function(msg) {
  if (msg.type === 'DATA_UPDATE' && msg.tabId === currentTabId) loadData();
});

chrome.tabs.onActivated.addListener(function(info) {
  currentTabId = info.tabId;
  chrome.tabs.get(info.tabId, function(tab) {
    if (tab) document.getElementById('pageTitle').textContent = tab.title || tab.url || '';
  });
  loadData();
});

setInterval(loadData, 2000);
init();
