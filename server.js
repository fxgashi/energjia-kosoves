// Minimal Node server for Hostinger: serves the page and proxies Electricity Maps.
// Set ELECTRICITYMAPS_TOKEN in Hostinger → Node.js app → Environment variables.
// CommonJS + no dependencies, so it also works when started through LiteSpeed/Passenger.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const API_URL = process.env.ELECTRICITYMAPS_URL || 'https://api.electricitymaps.com/v3/power-breakdown/latest?zone=XK';
const TTL = 10 * 60 * 1000; // call the API at most every 10 minutes
let cache = { at: 0, body: null };
let page;
try { page = fs.readFileSync(path.join(__dirname, 'index.html')); }
catch (e) { page = Buffer.from('index.html mungon: ' + e.message); }

function get(url, token) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'auth-token': token }, timeout: 15000 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function power() {
  if (cache.body && Date.now() - cache.at < TTL) return { status: 200, body: cache.body };
  const token = process.env.ELECTRICITYMAPS_TOKEN;
  if (!token) return { status: 500, body: JSON.stringify({ error: 'ELECTRICITYMAPS_TOKEN mungon' }) };
  try {
    const r = await get(API_URL, token);
    if (r.status !== 200) throw new Error('status ' + r.status + ': ' + r.body.slice(0, 200));
    cache = { at: Date.now(), body: r.body };
    return { status: 200, body: r.body };
  } catch (e) {
    if (cache.body) return { status: 200, body: cache.body }; // last good answer if the API is down
    return { status: 502, body: JSON.stringify({ error: 'Electricity Maps nuk u arrit', detail: String(e.message || e) }) };
  }
}

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/api/power' || p === '/api/power.php') {
    power().then(({ status, body }) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
      res.end(body);
    });
    return;
  }
  if (p === '/' || p === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(page);
  }
  if (p === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('User-agent: *\nAllow: /\n'); }
  if (p === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404');
});

server.listen(PORT, () => console.log('Energjia e Kosovës po punon në ' + PORT));
module.exports = server;
