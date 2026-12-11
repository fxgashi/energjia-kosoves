// rryma.live – data engine.
// Combines several credible sources into one answer at /api/data:
//   1. ENTSO-E Transparency Platform (official, reported by KOSTT)  – generation per type, load, cross-border flows
//   2. Electricity Maps                                            – fallback + Serbia border + estimates
//   3. ALPEX (Albania–Kosovo power exchange)                       – day-ahead price for the Kosovo zone
//   4. Kosovo Agency of Statistics (official monthly)               – data/official.json, updated by hand each month
// Environment variables (Hostinger → Node.js app → Environment variables):
//   ELECTRICITYMAPS_TOKEN   required for Electricity Maps
//   ENTSOE_TOKEN            optional; when set, official ENTSO-E data is used first
// CommonJS, no dependencies, Node 14+.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const TTL = 10 * 60 * 1000;
const XK = '10Y1001C--00100H';
const NEIGHBOURS = { AL: '10YAL-KESH-----5', MK: '10YMK-MEPSO----8', ME: '10YCS-CG-TSO---S' }; // ENTSO-E borders of Kosovo
const EM_URL = process.env.ELECTRICITYMAPS_URL || 'https://api.electricitymaps.com/v3/power-breakdown/latest?zone=XK';
const PSR = { B01: 'biomass', B02: 'coal', B03: 'coal', B05: 'coal', B08: 'coal', B04: 'gas', B06: 'oil', B07: 'oil', B09: 'geothermal', B10: 'hydro', B11: 'hydro', B12: 'hydro', B14: 'nuclear', B16: 'solar', B17: 'biomass', B18: 'wind', B19: 'wind', B13: 'unknown', B15: 'unknown', B20: 'unknown' };

const read = f => { try { return fs.readFileSync(path.join(__dirname, f)); } catch (e) { return null; } };
const page = read('index.html') || Buffer.from('index.html mungon');

// ---------- HTTP helper (follows redirects, no dependencies) ----------
function get(url, headers, depth) {
  depth = depth || 0;
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: Object.assign({ 'User-Agent': 'rryma.live (+https://rryma.live)' }, headers || {}), timeout: 20000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 4) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), headers, depth + 1));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

// ---------- 1. ENTSO-E ----------
const pad = n => String(n).padStart(2, '0');
const ymdhm = d => d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + pad(d.getUTCHours()) + '00';
const tag = (s, t) => { const m = s.match(new RegExp('<' + t + '>([^<]*)</' + t + '>')); return m ? m[1] : null; };
const RES = { PT15M: 15, PT30M: 30, PT60M: 60 };

function parseSeries(xml) {
  return xml.split('<TimeSeries>').slice(1).map(ts => {
    const points = [];
    ts.split('<Period>').slice(1).forEach(p => {
      const start = Date.parse(tag(p, 'start'));
      const step = (RES[tag(p, 'resolution')] || 60) * 60000;
      const re = /<Point>\s*<position>(\d+)<\/position>\s*<quantity>([-\d.]+)<\/quantity>/g;
      let m;
      while ((m = re.exec(p))) points.push({ t: start + (m[1] - 1) * step, q: parseFloat(m[2]) });
    });
    points.sort((a, b) => a.t - b.t);
    return { psr: tag(ts, 'psrType'), consumption: /outBiddingZone_Domain\.mRID/.test(ts) && !/inBiddingZone_Domain\.mRID/.test(ts), points };
  });
}
const valueAt = (pts, t) => { let v = null; for (const p of pts) { if (p.t <= t) v = p.q; else break; } return v; };

async function entsoe(params) {
  const now = new Date(), start = new Date(now.getTime() - 8 * 3600e3), end = new Date(now.getTime() + 3600e3);
  const q = Object.assign({ securityToken: process.env.ENTSOE_TOKEN, periodStart: ymdhm(start), periodEnd: ymdhm(end) }, params);
  const url = 'https://web-api.tp.entsoe.eu/api?' + Object.keys(q).map(k => k + '=' + encodeURIComponent(q[k])).join('&');
  const r = await get(url);
  if (r.status !== 200 || r.body.indexOf('<TimeSeries>') < 0) throw new Error('ENTSO-E ' + params.documentType + ' ' + r.status + ' ' + (tag(r.body, 'text') || ''));
  return parseSeries(r.body);
}

async function fromEntsoe() {
  if (!process.env.ENTSOE_TOKEN) return { error: 'ENTSOE_TOKEN mungon' };
  const out = { production: null, consumption: null, imports: {}, exports: {}, time: null, errors: [] };
  const now = Date.now();
  // Generation per type
  try {
    const series = (await entsoe({ documentType: 'A75', processType: 'A16', in_Domain: XK })).filter(s => !s.consumption);
    let tmax = 0;
    series.forEach(s => s.points.forEach(p => { if (p.t <= now && p.t > tmax) tmax = p.t; }));
    if (tmax && now - tmax < 3 * 3600e3) {
      const prod = {};
      series.forEach(s => { const v = valueAt(s.points, tmax); const f = PSR[s.psr] || 'unknown'; if (v != null) prod[f] = (prod[f] || 0) + v; });
      out.production = prod; out.time = new Date(tmax).toISOString();
    } else out.errors.push('gjenerimi i vonuar');
  } catch (e) { out.errors.push(e.message); }
  // Actual total load
  try {
    const s = (await entsoe({ documentType: 'A65', processType: 'A16', outBiddingZone_Domain: XK }))[0];
    const last = s && s.points.filter(p => p.t <= now).pop();
    if (last && now - last.t < 3 * 3600e3) out.consumption = last.q;
  } catch (e) { out.errors.push(e.message); }
  // Physical flows per border (in = into Kosovo)
  await Promise.all(Object.keys(NEIGHBOURS).map(async c => {
    try {
      const [inn, outt] = await Promise.all([
        entsoe({ documentType: 'A11', in_Domain: XK, out_Domain: NEIGHBOURS[c] }),
        entsoe({ documentType: 'A11', in_Domain: NEIGHBOURS[c], out_Domain: XK })
      ]);
      const lastOf = arr => { const p = arr[0] && arr[0].points.filter(x => x.t <= now).pop(); return p && now - p.t < 3 * 3600e3 ? p.q : null; };
      const i = lastOf(inn), e = lastOf(outt);
      if (i != null) out.imports[c] = i;
      if (e != null) out.exports[c] = e;
    } catch (err) { out.errors.push(c + ': ' + err.message); }
  }));
  return out;
}

// ---------- 2. Electricity Maps ----------
async function fromEM() {
  if (!process.env.ELECTRICITYMAPS_TOKEN) return { error: 'ELECTRICITYMAPS_TOKEN mungon' };
  const r = await get(EM_URL, { 'auth-token': process.env.ELECTRICITYMAPS_TOKEN });
  if (r.status !== 200) return { error: 'Electricity Maps ' + r.status };
  const d = JSON.parse(r.body);
  const clean = o => { const x = {}; Object.keys(o || {}).forEach(k => { if (typeof o[k] === 'number' && o[k] >= 0) x[k] = o[k]; }); return x; };
  return {
    raw: r.body,
    production: clean(d.powerProductionBreakdown),
    imports: clean(d.powerImportBreakdown),
    exports: clean(d.powerExportBreakdown),
    consumption: typeof d.powerConsumptionTotal === 'number' ? d.powerConsumptionTotal : null,
    estimated: !!d.isEstimated,
    method: d.estimationMethod || null,
    time: d.datetime || null
  };
}

// ---------- 3. ALPEX day-ahead price (Kosovo zone) ----------
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function cetParts(d) {
  const p = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Belgrade', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(d).forEach(x => (p[x.type] = +x.value || x.value));
  return p;
}
const strip = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function parseAlpex(html, dateLabel) {
  const prices = {};
  let idx = null;
  const rows = html.split(/<tr[\s>]/i).slice(1);
  for (const row of rows) {
    const cells = (row.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || []).map(strip);
    if (!cells.length) continue;
    const ks = cells.findIndex(c => /KS\s*MCP/i.test(c));
    if (ks >= 0) { idx = { ks, mtu: cells.findIndex(c => /^MTUs?$/i.test(c)), date: cells.findIndex(c => /^Date$/i.test(c)) }; continue; }
    const di = idx && idx.date >= 0 ? idx.date : cells.indexOf(dateLabel);
    if (di < 0 || cells[di] !== dateLabel) continue;
    const mtu = parseInt(cells[idx && idx.mtu >= 0 ? idx.mtu : di - 1], 10);
    const price = parseFloat(String(cells[idx ? idx.ks : di + 4]).replace(',', '.'));
    if (mtu >= 1 && mtu <= 24 && isFinite(price)) prices[mtu] = price;
  }
  return prices;
}

async function fromAlpex() {
  const p = cetParts(new Date());
  const label = p.day + ' ' + MON[p.month - 1] + ' ' + p.year;
  const r = await get('https://alpex.al/market-results/');
  if (r.status !== 200) return { error: 'ALPEX ' + r.status };
  const prices = parseAlpex(r.body, label);
  const hours = Object.keys(prices).map(Number).sort((a, b) => a - b);
  if (hours.length < 12) return { error: 'ALPEX: çmimet e ' + label + ' nuk u gjetën' };
  const vals = hours.map(h => prices[h]);
  return {
    date: label,
    hourly: hours.map(h => ({ h: h - 1, p: prices[h] })),
    now: prices[p.hour + 1] != null ? prices[p.hour + 1] : null,
    hour: p.hour,
    avg: vals.reduce((a, b) => a + b, 0) / vals.length,
    min: Math.min.apply(null, vals),
    max: Math.max.apply(null, vals)
  };
}

// ---------- Combine ----------
const sum = o => Object.keys(o || {}).reduce((a, k) => a + (o[k] || 0), 0);
let cache = { at: 0, data: null, emRaw: null };

async function build() {
  const [en, em, px] = await Promise.all([
    fromEntsoe().catch(e => ({ error: e.message })),
    fromEM().catch(e => ({ error: e.message })),
    fromAlpex().catch(e => ({ error: e.message }))
  ]);
  const official = (() => { try { return JSON.parse(read('data/official.json')); } catch (e) { return null; } })();
  const useEn = en && en.production && sum(en.production) > 0;
  const emOk = em && em.production && sum(em.production) > 0;
  if (!useEn && !emOk) throw new Error('Asnjë burim nuk u përgjigj: ' + [en.error, em.error].filter(Boolean).join('; '));

  const production = useEn ? en.production : em.production;
  const imports = {}, exports = {}, flowSource = {};
  ['AL', 'MK', 'ME', 'RS'].forEach(c => {
    const enHas = en && en.imports && (c in en.imports || c in en.exports);
    if (enHas) { imports[c] = en.imports[c] || 0; exports[c] = en.exports[c] || 0; flowSource[c] = 'ENTSO-E'; }
    else if (emOk && (c in em.imports || c in em.exports)) { imports[c] = em.imports[c] || 0; exports[c] = em.exports[c] || 0; flowSource[c] = 'Electricity Maps'; }
  });
  // ENTSO-E reports gross flows in both directions; show only the net direction per border
  Object.keys(imports).forEach(c => { const n = (imports[c] || 0) - (exports[c] || 0); imports[c] = Math.max(0, n); exports[c] = Math.max(0, -n); });

  let consumption = null, consSource = null;
  if (useEn && en.consumption != null) { consumption = en.consumption; consSource = 'ENTSO-E'; }
  else if (emOk && em.consumption != null) { consumption = em.consumption; consSource = 'Electricity Maps'; }
  else { consumption = sum(production) + sum(imports) - sum(exports); consSource = 'llogaritur'; }

  let check = null;
  if (useEn && emOk) {
    const a = sum(en.production), b = sum(em.production);
    check = { entsoe: a, electricitymaps: b, diffPct: Math.round(Math.abs(a - b) / Math.max(a, b) * 1000) / 10 };
  }
  return {
    updated: new Date().toISOString(),
    time: useEn ? en.time : em.time,
    production, imports, exports, consumption,
    estimated: !useEn && !!em.estimated,
    sources: { production: useEn ? 'ENTSO-E (KOSTT)' : 'Electricity Maps', consumption: consSource, flows: flowSource },
    check,
    price: px && !px.error ? px : null,
    official,
    notes: [en.error, em.error, px.error].concat(en.errors || []).filter(Boolean),
    _emRaw: emOk ? em.raw : null
  };
}

async function data() {
  if (cache.data && Date.now() - cache.at < TTL) return cache.data;
  try { cache = { at: Date.now(), data: await build() }; }
  catch (e) { if (!cache.data) throw e; } // keep the last good answer if everything fails
  return cache.data;
}

// ---------- Server ----------
const json = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' }); res.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); };

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/api/data') {
    data().then(d => { const o = Object.assign({}, d); delete o._emRaw; json(res, 200, o); })
      .catch(e => json(res, 502, { error: e.message }));
    return;
  }
  if (p === '/api/power' || p === '/api/power.php') { // raw Electricity Maps answer, kept for compatibility
    data().then(d => d._emRaw ? json(res, 200, d._emRaw) : json(res, 502, { error: 'Electricity Maps nuk u përgjigj' }))
      .catch(e => json(res, 502, { error: e.message }));
    return;
  }
  if (p === '/' || p === '/index.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(page); }
  if (p === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('User-agent: *\nAllow: /\n'); }
  if (p === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404');
});

if (!process.env.RRYMA_TEST) server.listen(PORT, () => console.log('rryma.live po punon në ' + PORT));
module.exports = { server, parseSeries, parseAlpex, valueAt };
