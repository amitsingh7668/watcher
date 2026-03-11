// background.js

// ── Open side panel on icon click ────────────────────────────────────────────
chrome.action.onClicked.addListener(function(tab) {
  chrome.sidePanel.open({ tabId: tab.id });
});

// ── Register page-interceptor in MAIN world (CSP-safe) ───────────────────────
chrome.scripting.registerContentScripts([{
  id: 'page-interceptor',
  matches: ['<all_urls>'],
  js: ['page-interceptor.js'],
  world: 'MAIN',
  runAt: 'document_start',
  allFrames: false
}]).catch(function(e) {
  if (!e.message.includes('already registered')) {
    console.warn('[CopilotBridge]', e.message);
  }
});

// ── Badge: show error count ───────────────────────────────────────────────────
chrome.runtime.onMessage.addListener(function(msg, sender) {
  if (msg.type === 'DATA_UPDATE' && sender.tab && sender.tab.id) {
    var count = (msg.data && msg.data.errors ? msg.data.errors.length : 0)
              + (msg.data && msg.data.network ? msg.data.network.length : 0);
    chrome.action.setBadgeText({
      text: count > 0 ? String(count) : '',
      tabId: sender.tab.id
    });
    chrome.action.setBadgeBackgroundColor({ color: '#ef4444', tabId: sender.tab.id });
  }
});
