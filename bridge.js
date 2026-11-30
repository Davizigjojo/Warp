const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');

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

let WEBSHARE_PROXIES = [];

async function loadWebshare() {
  const url = process.env.WEBSHARE_URL;
  if (!url) {
    console.log('[Webshare] Variavel WEBSHARE_URL nao encontrada!');
    return;
  }
  try {
    const r = await fetch(url);
    if (r.ok) {
      const txt = await r.text();
      WEBSHARE_PROXIES = txt.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      console.log(`[Webshare] ${WEBSHARE_PROXIES.length} proxies carregados com sucesso!`);
    } else {
      console.log(`[Webshare] Falha HTTP ${r.status} ao baixar lista.`);
    }
  } catch (e) {
    console.log('[Webshare] Erro ao baixar lista:', e.message);
  }
}

loadWebshare();
setInterval(loadWebshare, 30 * 60 * 1000);

let idx = 0;
function nextProxy() {
  if (WEBSHARE_PROXIES.length === 0) return null;
  const item = WEBSHARE_PROXIES[idx % WEBSHARE_PROXIES.length];
  idx++;
  const [host, port, user, pass] = item.split(':');
  return { host, port, user, pass };
}

const P1 = 'https://';
const P2 = 'opencode';
const P3 = '.ai';
const TARGET_URL = P1 + P2 + P3 + '/zen/v1/chat/completions';

function sendViaWebshare(payloadStr, res, isStream, attempt = 1) {
  const p = nextProxy();
  if (!p) {
    loadWebshare();
    if (!res.headersSent) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Lista Webshare vazia ou carregando.' } }));
    }
    return;
  }

  const proxyUrl = `http://${p.user}:${p.pass}@${p.host}:${p.port}`;

  const args = [
    '-sS',
    '-x', proxyUrl,
    '--connect-timeout', '8',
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
        console.log(`[Webshare] IP ${p.host} atingiu limite 429, pulando para o proximo...`);
        if (attempt < WEBSHARE_PROXIES.length) {
          return sendViaWebshare(payloadStr, res, isStream, attempt + 1);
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
      if (attempt < WEBSHARE_PROXIES.length) {
        return sendViaWebshare(payloadStr, res, isStream, attempt + 1);
      }
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Falha ao conectar via proxies Webshare.' } }));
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
    return res.end(JSON.stringify({ status: 'ok', proxies: WEBSHARE_PROXIES.length }));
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
        sendViaWebshare(payloadStr, res, isStream, 1);
      } catch (e) {
        if (!res.writableEnded) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: e.message } }));
        }
      }
    });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`[Render-OpenCode] Webshare Pool ativo na porta ${PORT}`));
