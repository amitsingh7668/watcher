// bridge-server.js
// Run this with: node bridge-server.js
// It listens on localhost:7878 and injects errors into VS Code Copilot chat

const http = require('http');
const { exec } = require('child_process');
const os = require('os');
const fs = require('fs');
const path = require('path');

const PORT = 7878;
const TEMP_FILE = path.join(os.tmpdir(), 'copilot-bridge-prompt.md');

// ── CORS helper ───────────────────────────────────────────────────────────────
function setCORS(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

// ── Open VS Code with prompt ──────────────────────────────────────────────────
function sendToVSCode(prompt) {
  // Write prompt to a temp markdown file
  fs.writeFileSync(TEMP_FILE, prompt, 'utf8');

  // Strategy 1: Use VS Code CLI to open chat with the file content
  // This opens the file so user can copy-paste, and also tries to trigger Copilot
  const cmd = process.platform === 'win32'
    ? `code --reuse-window "${TEMP_FILE}"`
    : `code --reuse-window "${TEMP_FILE}"`;

  exec(cmd, (err) => {
    if (err) console.error('VS Code open error:', err.message);
    else console.log('[bridge] Opened prompt file in VS Code');
  });

  // Strategy 2: Write to a known location VS Code extension watches
  const watchFile = path.join(os.homedir(), '.copilot-bridge', 'latest-prompt.md');
  fs.mkdirSync(path.dirname(watchFile), { recursive: true });
  fs.writeFileSync(watchFile, prompt, 'utf8');
  console.log('[bridge] Wrote prompt to:', watchFile);
}

// ── HTTP Server ───────────────────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  setCORS(res);

  // Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204); res.end(); return;
  }

  // Health check
  if (req.url === '/ping' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, version: '1.0.0' }));
    return;
  }

  // Receive prompt from extension
  if (req.url === '/send' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { prompt } = JSON.parse(body);
        if (!prompt) throw new Error('No prompt');

        console.log('\n' + '='.repeat(60));
        console.log('[bridge] Received prompt from browser extension');
        console.log('='.repeat(60));
        console.log(prompt.slice(0, 300) + (prompt.length > 300 ? '\n...' : ''));

        sendToVSCode(prompt);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, message: 'Prompt received and opened in VS Code' }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }

  // Get latest prompt (for VS Code extension polling)
  if (req.url === '/latest' && req.method === 'GET') {
    const watchFile = path.join(os.homedir(), '.copilot-bridge', 'latest-prompt.md');
    if (fs.existsSync(watchFile)) {
      const content = fs.readFileSync(watchFile, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, prompt: content }));
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'No prompt yet' }));
    }
    return;
  }

  res.writeHead(404); res.end();
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`
╔══════════════════════════════════════════╗
║     🛸  Copilot Bridge Server  v1.0      ║
╠══════════════════════════════════════════╣
║  Listening on: http://localhost:${PORT}     ║
║  Status:  ✅  Ready                      ║
╠══════════════════════════════════════════╣
║  Waiting for errors from browser...      ║
║  Press Ctrl+C to stop                    ║
╚══════════════════════════════════════════╝
  `);
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`❌ Port ${PORT} already in use. Kill other instance first.`);
    process.exit(1);
  }
});
