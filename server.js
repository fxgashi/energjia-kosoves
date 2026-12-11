// Minimal Node server for Hostinger: serves the page and proxies Electricity Maps.
// Set ELECTRICITYMAPS_TOKEN in Hostinger → Node.js app → Environment variables.
import http from 'node:http';
import { readFile } from 'node:fs/promises';

const PORT = process.env.PORT || 3000;
const API_URL = process.env.ELECTRICITYMAPS_URL || 'https://api.electricitymaps.com/v3/power-breakdown/latest?zone=XK';
const TTL = 10 * 60 * 1000; // call the API at most every 10 minutes
let cache = { at: 0, body: null };

async function power() {
  if (cache.body && Date.now() - cache.at < TTL) return { status: 200, body: cache.body };
  const token = process.env.ELECTRICITYMAPS_TOKEN;
  if (!token) return { status: 500, body: JSON.stringify({ error: 'ELECTRICITYMAPS_TOKEN mungon' }) };
  try {
    const r = await fetch(API_URL, { headers: { 'auth-token': token }, signal: AbortSignal.timeout(15000) });
    const body = await r.text();
    if (!r.ok) throw new Error('status ' + r.status + ': ' + body.slice(0, 200));
    cache = { at: Date.now(), body };
    return { status: 200, body };
  } catch (e) {
    if (cache.body) return { status: 200, body: cache.body }; // last good answer if the API is down
    return { status: 502, body: JSON.stringify({ error: 'Electricity Maps nuk u arrit', detail: String(e.message || e) }) };
  }
}

const page = await readFile(new URL('./index.html', import.meta.url));

http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/api/power' || path === '/api/power.php') {
    const { status, body } = await power();
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' });
    return res.end(body);
  }
  if (path === '/' || path === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(page);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404');
}).listen(PORT, () => console.log('Energjia e Kosovës në portin ' + PORT));
