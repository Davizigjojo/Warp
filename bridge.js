const http = require('http');
const crypto = require('crypto');
const { spawn, exec } = require('child_process');

const FREE_CATALOG = [
  'opencode/big-pickle',
  'opencode/deepseek-v4.1-flash-free',
  'opencode/hy4-flash-free',
  'opencode/mimo-v2.6-flash-free',
  'opencode/nemotron-3.5-lightning-free',
  'opencode/nemotron-3.5-super-vl-free',
  'opencode/beam-free',
  'opencode/flint-40b-free',
  'opencode/tidepool-alpha-free',
  'opencode/seaglass-alpha-free',
  'opencode/iceman-free'
];

const PORTS = '40001,40002,40003,40004,40005'.split(',');
let idx = 0;

function nextPort() {
  const p = PORTS[idx % PORTS.length];
  idx++;
  return p;
}

function rotateSingleWarp(port) {
  return new Promise(resolve => {
    const dir = `/tmp/warp/p${port}`;
    const cmd = [
      `pkill -f "wireproxy -c ${dir}/wgcf-profile.conf" || true`,
      `rm -rf ${dir} && mkdir -p ${dir} && cd ${dir}`,
      `wgcf register --accept-tos >/dev/null 2>&1 || true`,
      `wgcf generate >/dev/null 2>&1 || true`,
      `printf "\\n[Socks5]\\nBindAddress = 127.0.0.1:${port}\\n" >> ${dir}/wgcf-profile.conf`,
      `wireproxy -c ${dir}/wgcf-profile.conf >/dev/null 2>&1 &`,
      `sleep 1.5`
    ].join(' && ');
    exec(cmd, () => resolve());
  });
}

const P1 = 'https://';
const P2 = 'opencode';
const P3 = '.ai';
const TARGET_URL = P1 + P2 + P3 + '/zen/v1/chat/completions';

function sendViaWarpPool(payloadStr, res, isStream, attempt = 1) {
  const port = nextPort();
  const args = [
    '-sS',
    '--socks5-hostname', `127.0.0.1:${port}`,
    '--connect-timeout', '6',
    '--max-time', '45',
    '-X', 'POST',
    '-H', 'Content-Type: application/json',
    '-H', 'Authorization: Bearer public',
    '-H', 'User-Agent: opencode/1.19.6',
    '-H', 'x-opencode-client: cli',
    '-H', `x-session-id: ${crypto.randomUUID()}`,
    '-H', `x-device-id: ${crypto.randomUUID()}`,
    '-d', payloadStr,
    TARGET_URL
  ];

  const curl = spawn('curl', args);
  let checked = false;
  let buf = '';

  curl.stdout.on('data', (chunk) => {
    const txt = chunk.toString('utf8');
    if (!checked) {
      buf += txt;
      if (buf.includes('"code":429') || buf.includes('usage limit') || buf.includes('rate limit')) {
        curl.kill();
        console.log(`[WARP-${port}] Limite 429 atingido, renovando conta...`);
        rotateSingleWarp(port);
        if (attempt < 5) {
          return sendViaWarpPool(payloadStr, res, isStream, attempt + 1);
        }
        if (!res.headersSent) {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(buf);
        }
        return;
      }

      if (buf.length > 15 || buf.includes('\n')) {
        checked = true;
        if (!res.headersSent) {
          res.writeHead(200, {
            'Content-Type': isStream ? 'text/event-stream' : 'application/json',
            'Cache-Control': 'no-cache'
          });
        }
        res.write(buf);
        buf = '';
      }
    } else if (!res.writableEnded) {
      res.write(chunk);
    }
  });

  curl.on('close', () => {
    if (!checked) {
      rotateSingleWarp(port);
      if (attempt < 5) {
        return sendViaWarpPool(payloadStr, res, isStream, attempt + 1);
      }
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Falha nos tuneis WARP.' } }));
      }
    } else if (!res.writableEnded) {
      res.end();
    }
  });
}

const PORT = process.env.PORT || 10000;
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(200); return res.end(); }

  if (req.url === '/' || req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ status: 'ok', tunnels: PORTS.length }));
  }

  if (req.url.endsWith('/models')) {
    const list = FREE_CATALOG.map(id => ({ id, object: 'model', created: 1700000000, owned_by: 'opencode' }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ object: 'list', data: list }));
  }

  if (req.url.endsWith('/chat/completions') && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body);
        const rawModel = (data.model || 'opencode/deepseek-v4.1-flash-free').replace(/^opencode\//, '');
        const isStream = Boolean(data.stream);
        const payloadStr = JSON.stringify({
          model: rawModel,
          messages: data.messages,
          stream: isStream,
          temperature: data.temperature ?? 0.7
        });
        sendViaWarpPool(payloadStr, res, isStream, 1);
      } catch (e) {
        if (!res.writableEnded) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: e.message } }));
        }
      }
    });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`[Render-OpenCode] Bridge 5x WARP ativo na porta ${PORT}`));
