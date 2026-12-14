// rryma.live – data engine.
// Combines several credible sources into one answer at /api/data:
//   1. ENTSO-E Transparency Platform    – KOSTT's measured load, generation and flows, straight from the API (ENTSOE_TOKEN)
//      Energy-Charts (Fraunhofer ISE)  – same ENTSO-E data, used as the backup when the API fails or no token is set
//   2. Electricity Maps                 – wind, solar, hydro, and fallback when Energy-Charts is late
//   3. ALPEX (Albania–Kosovo power exchange)                       – day-ahead price for the Kosovo zone
//   4. Kosovo Agency of Statistics (official monthly)               – data/official.json, updated by hand each month
// Environment variables (Hostinger → Node.js app → Environment variables):
//   ENTSOE_TOKEN            ENTSO-E Web API security token (My Account Settings on transparency.entsoe.eu)
//   ELECTRICITYMAPS_TOKEN   required for Electricity Maps
// CommonJS, no dependencies, Node 14+.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const TTL = 10 * 60 * 1000;
const EM_URL = process.env.ELECTRICITYMAPS_URL || 'https://api.electricitymaps.com/v3/power-breakdown/latest?zone=XK';

const read = f => { try { return fs.readFileSync(path.join(__dirname, f)); } catch (e) { return null; } };
// Token fallback: if the environment variable is missing, read it from energjia-config.php
// (the file from the PHP setup, kept outside the website folder) – up to three folders above this one, or the home folder.
// The same file may also hold the ENTSO-E token: <?php return ['token' => '…', 'entsoe' => '…'];
(function tokenFromFile() {
  if (process.env.ELECTRICITYMAPS_TOKEN && process.env.ENTSOE_TOKEN) return;
  const os = require('os');
  const dirs = [__dirname, path.dirname(__dirname), path.dirname(path.dirname(__dirname)), path.dirname(path.dirname(path.dirname(__dirname))), os.homedir()];
  for (const d of dirs) {
    try {
      const s = fs.readFileSync(path.join(d, 'energjia-config.php'), 'utf8');
      const m = s.match(/['"]token['"]\s*=>\s*['"]([^'"]+)['"]/);
      const e = s.match(/['"]entsoe['"]\s*=>\s*['"]([^'"]+)['"]/);
      if (m && !process.env.ELECTRICITYMAPS_TOKEN) process.env.ELECTRICITYMAPS_TOKEN = m[1].trim();
      if (e && !process.env.ENTSOE_TOKEN) process.env.ENTSOE_TOKEN = e[1].trim();
      if (m || e) { console.log('Tokenat u lexuan nga ' + path.join(d, 'energjia-config.php')); return; }
    } catch (e) { /* try the next folder */ }
  }
})();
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

// ---------- 1. Energy-Charts (Fraunhofer ISE) – ENTSO-E/KOSTT data, free, no key ----------
const EC = 'https://api.energy-charts.info';
function ecFuel(name) {
  const n = name.toLowerCase();
  if (/lignite|hard coal|coal/.test(n)) return 'coal';
  if (/hydro/.test(n)) return 'hydro';
  if (/wind/.test(n)) return 'wind';
  if (/solar/.test(n)) return 'solar';
  if (/gas/.test(n)) return 'gas';
  if (/oil/.test(n)) return 'oil';
  if (/biomass|waste/.test(n)) return 'biomass';
  return null; // load, residual load, trading, renewable share … are not production
}
// last index where the series has a number
const lastIdx = arrs => { let i = -1; arrs.forEach(a => { for (let k = (a || []).length - 1; k >= 0; k--) if (typeof a[k] === 'number') { if (k > i) i = k; break; } }); return i; };

// KOSTT sometimes publishes hours (or a day) late. When nothing is fresh we still show the
// latest real measurement, with its time, as long as it is not older than STALE_MAX.
const STALE_MAX = 72 * 3600e3;
async function fromEnergyCharts() {
  const out = { production: {}, consumption: null, imports: {}, exports: {}, time: null, errors: [] };
  const now = Date.now();
  const since = isoDay(new Date(now - 3 * 86400e3)), until = isoDay(new Date(now + 86400e3));
  try {
    const r = await get(EC + '/public_power?country=xk&start=' + since + '&end=' + until);
    const d = JSON.parse(r.body);
    const types = d.production_types || [];
    const secs = d.unix_seconds || [];
    // newest measured hour across all series
    let tmax = 0;
    types.forEach(x => { const k = lastIdx([x.data]); const ts = k >= 0 && secs[k] * 1000; if (ts && now - ts < STALE_MAX && ts > tmax) tmax = ts; });
    types.forEach(x => {
      const k = lastIdx([x.data]);
      const ts = k >= 0 && secs[k] * 1000;
      if (!ts || !tmax || tmax - ts > 8 * 3600e3) return; // each series uses its own latest value near the newest hour
      const v = x.data[k];
      if (/^load$/i.test(x.name)) out.consumption = v;
      const f = ecFuel(x.name);
      if (f && v >= 0) out.production[f] = (out.production[f] || 0) + v;
    });
    // hourly series for the 24h chart: today, or the last 24 measured hours if today has nothing yet
    const pick = re => { const x = types.find(y => re.test(y.name)); return x ? x.data : []; };
    const coalS = pick(/lignite|coal/i), loadS = pick(/^load$/i), tradeS = pick(/cross border/i);
    const all = secs.map((s, k) => ({ t: s * 1000, coal: coalS[k], load: loadS[k], trade: tradeS[k] }))
      .filter(r => typeof r.load === 'number' || typeof r.coal === 'number');
    const today = isoDay(new Date(now));
    out.day = all.filter(r => isoDay(new Date(r.t)) === today);
    if (!out.day.length && tmax) out.day = all.filter(r => r.t > tmax - 24 * 3600e3);
    // same measured hour: everything not covered by coal and net import = other domestic sources (hydro, wind, solar)
    const lastRow = all.filter(r => typeof r.load === 'number' && typeof r.coal === 'number' && typeof r.trade === 'number').pop();
    if (lastRow && tmax && tmax - lastRow.t < 8 * 3600e3) { const o = lastRow.load - lastRow.coal - lastRow.trade; if (o > 0) out.production.unknown = o; }
    if (tmax) {
      out.time = new Date(tmax).toISOString();
      if (now - tmax > 3 * 3600e3) out.stale = true;
    } else out.errors.push('Energy-Charts: prodhimi i vonuar');
  } catch (e) { out.errors.push('Energy-Charts prodhimi: ' + e.message); }
  try {
    const r = await get(EC + '/cbpf?country=xk&start=' + since + '&end=' + until);
    const d = JSON.parse(r.body);
    const cs = (d.countries || []).filter(c => c.name !== 'sum');
    const i = lastIdx(cs.map(c => c.data));
    const ts = d.unix_seconds && d.unix_seconds[i] * 1000;
    const CODE = { Albania: 'AL', 'North Macedonia': 'MK', Montenegro: 'ME', Serbia: 'RS' };
    if (i >= 0 && ts && now - ts < STALE_MAX) {
      cs.forEach(c => {
        const code = CODE[c.name], v = c.data[i];
        if (!code || typeof v !== 'number') return;
        const mw = v * 1000; // GW -> MW; positive = flow into Kosovo
        out.imports[code] = Math.max(0, mw);
        out.exports[code] = Math.max(0, -mw);
      });
      out.flowTime = new Date(ts).toISOString();
    } else out.errors.push('Energy-Charts: rrjedhat e vonuara');
  } catch (e) { out.errors.push('Energy-Charts rrjedhat: ' + e.message); }
  out.via = 'Energy-Charts';
  return out;
}

// ---------- 1a. ENTSO-E Transparency Platform – direct API (token: ENTSOE_TOKEN) ----------
// Same data KOSTT reports to ENTSO-E, straight from the source. Energy-Charts stays as the backup.
// 10 requests per refresh (load, generation, 4 neighbours × 2 directions) – far under the 400/min limit.
const ENTSOE = 'https://web-api.tp.entsoe.eu/api';
const XK_EIC = '10Y1001C--00100H';
const NB_EIC = { AL: '10YAL-KESH-----5', RS: '10YCS-SERBIATSOV', MK: '10YMK-MEPSO----8', ME: '10YCS-CG-TSO---S' };
const PSR = { B01: 'biomass', B02: 'coal', B03: 'coal', B04: 'gas', B05: 'coal', B06: 'oil', B07: 'oil', B08: 'coal', B09: 'geothermal',
  B10: 'hydro', B11: 'hydro', B12: 'hydro', B14: 'nuclear', B15: 'unknown', B16: 'solar', B17: 'biomass', B18: 'wind', B19: 'wind', B20: 'unknown', B25: 'battery discharge' };
const RES_MIN = { PT15M: 15, PT30M: 30, PT60M: 60 };
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const xtag = (s, n) => { const m = s.match(new RegExp('<' + reEsc(n) + '(?:\\s[^>]*)?>([^<]*)</' + reEsc(n) + '>')); return m ? m[1].trim() : null; };
const entsoeTime = ms => new Date(Math.floor(ms / 3600e3) * 3600e3).toISOString().replace(/[-:T]/g, '').slice(0, 12); // yyyyMMddHHmm, UTC

// XML → [{ psr, inD, outD, points: Map(ms → MW) }]. "No matching data" is an empty answer, not an error.
function parseEntsoe(xml) {
  if (/Acknowledgement_MarketDocument/.test(xml)) return { series: [], note: xtag(xml, 'text') };
  const series = [];
  (xml.match(/<TimeSeries>[\s\S]*?<\/TimeSeries>/g) || []).forEach(ts => {
    const s = { psr: xtag(ts, 'psrType'), inD: xtag(ts, 'in_Domain.mRID') || xtag(ts, 'inBiddingZone_Domain.mRID'),
      outD: xtag(ts, 'out_Domain.mRID') || xtag(ts, 'outBiddingZone_Domain.mRID'), points: new Map() };
    const a03 = xtag(ts, 'curveType') === 'A03'; // A03: a point holds its value until the next point
    (ts.match(/<Period>[\s\S]*?<\/Period>/g) || []).forEach(p => {
      const start = Date.parse(xtag(p, 'start')), end = Date.parse(xtag(p, 'end'));
      const step = (RES_MIN[xtag(p, 'resolution')] || 60) * 60e3;
      if (!isFinite(start)) return;
      const pts = (p.match(/<Point>[\s\S]*?<\/Point>/g) || []).map(x => [parseInt(xtag(x, 'position'), 10), parseFloat(xtag(x, 'quantity'))])
        .filter(x => x[0] >= 1 && isFinite(x[1])).sort((a, b) => a[0] - b[0]);
      pts.forEach(([pos, q], i) => {
        const last = a03 ? (i + 1 < pts.length ? pts[i + 1][0] - 1 : Math.round((end - start) / step)) : pos;
        for (let k = pos; k <= last; k++) s.points.set(start + (k - 1) * step, q);
      });
    });
    series.push(s);
  });
  return { series };
}
// average 15/30-minute values into hours
function hourly(points) {
  const acc = new Map();
  points.forEach((v, t) => { const h = Math.floor(t / 3600e3) * 3600e3; const a = acc.get(h) || [0, 0]; a[0] += v; a[1]++; acc.set(h, a); });
  const out = new Map(); acc.forEach((a, h) => out.set(h, a[0] / a[1])); return out;
}
const addInto = (target, m, sign) => m.forEach((v, t) => target.set(t, (target.get(t) || 0) + sign * v));
const latest = m => { let t = 0; m.forEach((v, k) => { if (k > t && typeof v === 'number') t = k; }); return t; };

async function entsoeGet(params) {
  const r = await get(ENTSOE + '?' + new URLSearchParams(Object.assign({ securityToken: process.env.ENTSOE_TOKEN }, params)).toString());
  if (/Acknowledgement_MarketDocument/.test(r.body)) {
    const p = parseEntsoe(r.body);
    if (r.status === 200 || /no matching data/i.test(p.note || '')) return p;
    throw new Error(r.status + ' ' + (p.note || '').slice(0, 120));
  }
  if (r.status === 401) throw new Error('401: tokeni ENTSOE_TOKEN nuk pranohet');
  if (r.status !== 200) throw new Error(String(r.status));
  return parseEntsoe(r.body);
}

async function fromEntsoe() {
  const out = { production: {}, consumption: null, imports: {}, exports: {}, time: null, errors: [], via: 'ENTSO-E API' };
  const now = Date.now();
  const span = { periodStart: entsoeTime(now - 3 * 86400e3), periodEnd: entsoeTime(now + 3600e3) };
  const settle = p => p.then(v => ({ v }), e => ({ e: e.message }));
  const ask = q => settle(entsoeGet(Object.assign({}, q, span)));
  const codes = Object.keys(NB_EIC);
  const [load, gen, ...flows] = await Promise.all([
    ask({ documentType: 'A65', processType: 'A16', outBiddingZone_Domain: XK_EIC }),
    ask({ documentType: 'A75', processType: 'A16', in_Domain: XK_EIC }),
    ...codes.reduce((a, c) => a.concat([
      ask({ documentType: 'A11', in_Domain: XK_EIC, out_Domain: NB_EIC[c] }), // into Kosovo
      ask({ documentType: 'A11', in_Domain: NB_EIC[c], out_Domain: XK_EIC })  // out of Kosovo
    ]), [])
  ]);
  [load, gen].concat(flows).forEach(x => { if (x.e) out.errors.push('ENTSO-E: ' + x.e); });

  // load
  const loadH = new Map();
  if (load.v) load.v.series.forEach(s => addInto(loadH, hourly(s.points), 1));
  // generation by fuel (series with only an out-domain are consumption, e.g. pumping – skipped)
  const fuelH = {};
  if (gen.v) gen.v.series.forEach(s => {
    if (s.outD && !s.inD) return;
    const f = PSR[s.psr] || 'unknown';
    addInto(fuelH[f] || (fuelH[f] = new Map()), hourly(s.points), 1);
  });
  // net import per neighbour per hour (positive = into Kosovo)
  const netH = {};
  codes.forEach((c, i) => {
    const inn = flows[2 * i].v, outt = flows[2 * i + 1].v;
    if (!inn && !outt) return;
    const m = new Map();
    if (inn) inn.series.forEach(s => addInto(m, hourly(s.points), 1));
    if (outt) outt.series.forEach(s => addInto(m, hourly(s.points), -1));
    if (m.size) netH[c] = m;
  });

  // newest measured hour, as long as it is not older than STALE_MAX
  const fresh = t => t && now - t < STALE_MAX;
  const tmax = Math.max(0, ...[loadH].concat(Object.values(fuelH)).map(latest).filter(fresh));
  if (tmax) {
    Object.keys(fuelH).forEach(f => {
      const t = latest(fuelH[f]);
      if (t && tmax - t <= 8 * 3600e3) { const v = fuelH[f].get(t); if (v >= 0) out.production[f] = v; }
    });
    const lt = latest(loadH);
    if (lt && tmax - lt <= 8 * 3600e3) out.consumption = loadH.get(lt);
    out.time = new Date(tmax).toISOString();
    if (now - tmax > 3 * 3600e3) out.stale = true;
  } else out.errors.push('ENTSO-E: prodhimi/konsumi i vonuar');

  // flows: the newest hour where every neighbour with data has a value
  const fc = Object.keys(netH);
  const tradeH = new Map();
  if (fc.length) {
    const hours = [...new Set([].concat(...fc.map(c => [...netH[c].keys()])))].filter(t => fc.every(c => netH[c].has(t))).sort((a, b) => a - b);
    hours.forEach(t => tradeH.set(t, fc.reduce((a, c) => a + netH[c].get(t), 0)));
    const ft = hours[hours.length - 1];
    if (fresh(ft)) {
      fc.forEach(c => { const v = netH[c].get(ft); out.imports[c] = Math.max(0, v); out.exports[c] = Math.max(0, -v); });
      out.flowTime = new Date(ft).toISOString();
    } else out.errors.push('ENTSO-E: rrjedhat e vonuara');
  }

  // hourly rows for the 24h chart: today, or the last 24 measured hours
  const coalH = fuelH.coal || new Map();
  const all = [...new Set([...loadH.keys(), ...coalH.keys()])].sort((a, b) => a - b)
    .map(t => ({ t, coal: coalH.get(t), load: loadH.get(t), trade: tradeH.get(t) }));
  const today = isoDay(new Date(now));
  out.day = all.filter(r => isoDay(new Date(r.t)) === today);
  if (!out.day.length && tmax) out.day = all.filter(r => r.t > tmax - 24 * 3600e3);
  // If KOSTT reports no hydro/wind/solar, what load does not get from coal and net import is "other domestic" (measured total)
  if (!['hydro', 'wind', 'solar', 'unknown'].some(f => f in out.production)) {
    const lastRow = all.filter(r => typeof r.load === 'number' && typeof r.coal === 'number' && typeof r.trade === 'number').pop();
    if (lastRow && tmax && tmax - lastRow.t < 8 * 3600e3) { const o = lastRow.load - lastRow.coal - lastRow.trade; if (o > 0) out.production.unknown = o; }
  }
  return out;
}

// KOSTT data: ENTSO-E directly when a token is set, Energy-Charts as the backup (also fills missing flows)
async function fromKostt() {
  if (!process.env.ENTSOE_TOKEN) return fromEnergyCharts();
  const a = await fromEntsoe().catch(e => ({ production: {}, imports: {}, exports: {}, errors: ['ENTSO-E: ' + e.message] }));
  if (sum(a.production) > 0 && a.time) {
    if (!a.flowTime) {
      const b = await fromEnergyCharts().catch(() => null);
      if (b && b.flowTime) { a.imports = b.imports; a.exports = b.exports; a.flowTime = b.flowTime; a.via += ' + Energy-Charts (rrjedhat)'; }
    }
    return a;
  }
  const b = await fromEnergyCharts();
  b.errors = (a.errors || []).concat(b.errors || []);
  return b;
}

// ---------- 2. Electricity Maps ----------
const EMV5 = 'https://api.electricitymaps.com/v5';
// v5 mix: data.mix.<fuel>.value (storage: discharge); flows: data.neighbours.<ZONE>.import/export
function v5Mix(mix) {
  const prod = {}; let est = false, method = null;
  Object.keys(mix || {}).forEach(k => {
    if (k === 'flows') return;
    const o = mix[k] || {};
    const v = typeof o.value === 'number' ? o.value : (typeof o.discharge === 'number' ? o.discharge : null);
    const key = k === 'hydro storage' ? 'hydro discharge' : k === 'battery storage' ? 'battery discharge' : k;
    if (v != null && v >= 0) prod[key] = v;
    if (o.isEstimated) { est = true; method = method || o.estimationMethod || null; }
  });
  return { prod, est, method };
}
async function fromEMv5() {
  const h = { 'auth-token': process.env.ELECTRICITYMAPS_TOKEN };
  const [m, f] = await Promise.all([
    get(EMV5 + '/electricity-mix/actuals/latest?zone=XK', h),
    get(EMV5 + '/electricity-flows/actuals/latest?zone=XK', h)
  ]);
  if (m.status !== 200) return { error: 'Electricity Maps v5 ' + m.status + ': ' + String(m.body || '').replace(/\s+/g, ' ').slice(0, 160) };
  const d = JSON.parse(m.body), mx = v5Mix(d.data && d.data.mix);
  const imports = {}, exports = {};
  if (f.status === 200) {
    const nb = (JSON.parse(f.body).data || {}).neighbours || {};
    Object.keys(nb).forEach(z => {
      const code = z.split('-')[0];
      if (typeof nb[z].import === 'number') imports[code] = (imports[code] || 0) + nb[z].import;
      if (typeof nb[z].export === 'number') exports[code] = (exports[code] || 0) + nb[z].export;
    });
  }
  return { raw: m.body, production: mx.prod, imports, exports, consumption: null, estimated: mx.est, method: mx.method, time: (d.data && d.data.datetime) || null, version: 'v5' };
}
async function fromEMv3() {
  const r = await get(EM_URL, { 'auth-token': process.env.ELECTRICITYMAPS_TOKEN });
  if (r.status !== 200) return { error: 'Electricity Maps ' + r.status + ': ' + String(r.body || '').replace(/\s+/g, ' ').slice(0, 160) };
  const d = JSON.parse(r.body);
  const clean = o => { const x = {}; Object.keys(o || {}).forEach(k => { if (typeof o[k] === 'number' && o[k] >= 0) x[k] = o[k]; }); return x; };
  return { raw: r.body, production: clean(d.powerProductionBreakdown), imports: clean(d.powerImportBreakdown), exports: clean(d.powerExportBreakdown),
    consumption: typeof d.powerConsumptionTotal === 'number' ? d.powerConsumptionTotal : null, estimated: !!d.isEstimated, method: d.estimationMethod || null, time: d.datetime || null, version: 'v3' };
}
async function fromEM() {
  if (!process.env.ELECTRICITYMAPS_TOKEN) return { error: 'ELECTRICITYMAPS_TOKEN mungon' };
  const a = await fromEMv5().catch(e => ({ error: 'v5: ' + e.message }));
  if (!a.error && Object.keys(a.production).length) return a;
  const b = await fromEMv3().catch(e => ({ error: 'v3: ' + e.message }));
  return b.error ? { error: a.error + ' | ' + b.error } : b;
}

// Electricity Maps – last 24 hours, for the cleanest hours
const REN = ['wind', 'solar', 'hydro', 'biomass', 'geothermal'];
async function fromEMHistory() {
  if (!process.env.ELECTRICITYMAPS_TOKEN) return null;
  const h = { 'auth-token': process.env.ELECTRICITYMAPS_TOKEN };
  const share = (t, p, est) => { let ren = 0, tot = 0; Object.keys(p).forEach(k => { const v = p[k]; if (v > 0) { tot += v; if (REN.indexOf(k.replace(' discharge', '')) >= 0) ren += v; } }); return { t, ren, tot, share: tot ? ren / tot : null, est }; };
  const end = new Date(), start = new Date(end.getTime() - 24 * 3600e3);
  const r5 = await get(EMV5 + '/electricity-mix/actuals/range?zone=XK&start=' + encodeURIComponent(start.toISOString()) + '&end=' + encodeURIComponent(end.toISOString()), h).catch(() => null);
  if (r5 && r5.status === 200) {
    const rows = (JSON.parse(r5.body).data || []).map(x => { const m = v5Mix(x.mix); return share(Date.parse(x.datetime), m.prod, m.est); }).filter(x => x.t && x.tot);
    if (rows.length) return rows;
  }
  const r = await get(EM_URL.replace('/latest', '/history'), h);
  if (r.status !== 200) return null;
  return (JSON.parse(r.body).history || []).map(x => share(Date.parse(x.datetime), x.powerProductionBreakdown || {}, !!x.isEstimated)).filter(x => x.t && x.tot);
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
// The last good answer is also kept on disk, so a restart never leaves the page empty.
const SAVED = path.join(require('os').tmpdir(), 'rryma-last-good.json');
try { const d = JSON.parse(fs.readFileSync(SAVED, 'utf8')); if (d && d.production) cache = { at: 0, data: d }; } catch (e) { /* nothing saved yet */ }

async function build() {
  const [ec, em, px, emh] = await Promise.all([
    fromKostt().catch(e => ({ error: e.message, production: {}, imports: {}, exports: {}, errors: [] })),
    fromEM().catch(e => ({ error: e.message })),
    fromAlpex().catch(e => ({ error: e.message })),
    fromEMHistory().catch(() => null)
  ]);
  const nc = null; // estimates switched off: the site shows KOSTT's latest measurements only
  const official = (() => { try { return JSON.parse(read('data/official.json')); } catch (e) { return null; } })();
  const ecHas = sum(ec.production) > 0;
  const emOk = em && em.production && sum(em.production) > 0;
  // KOSTT's measured data leads only while it is recent; otherwise the fresher Electricity Maps figures lead
  const ecAge = ec.time ? Date.now() - Date.parse(ec.time) : Infinity;
  const emTime = em && em.time ? Date.parse(em.time) : 0;
  // KOSTT's measured data always leads when there is any (up to 72 h old); Electricity Maps leads only when KOSTT has nothing
  const ecOk = ecHas;
  // No source has the current hour: rryma.live's nowcast built on KOSTT's measured data leads instead
  const useNc = !!nc && !(ecHas && ecAge < 90 * 60e3) && !(emOk && emTime >= Date.parse(nc.time));
  if (!ecOk && !emOk && !useNc) throw new Error('Asnjë burim nuk u përgjigj: ' + [ec.error].concat(ec.errors || [], [em.error]).filter(Boolean).join('; '));

  // Production: measured ENTSO-E/KOSTT values (via Energy-Charts) first; fuels it does not report come from Electricity Maps
  const production = {}, prodSource = {};
  if (ecOk) {
    Object.keys(ec.production).forEach(f => { production[f] = ec.production[f]; prodSource[f] = 'ENTSO-E/KOSTT'; });
    // KOSTT reports hydro, wind and solar as one measured total ("unknown"). Split that total by
    // Electricity Maps' latest shares: the total stays measured, only the split comes from Electricity Maps.
    const OTHER = ['hydro', 'wind', 'solar', 'biomass', 'geothermal'];
    const parts = emOk ? OTHER.filter(f => em.production[f] > 0 && !(f in ec.production)) : [];
    const pt = parts.reduce((a, f) => a + em.production[f], 0);
    if (production.unknown > 0 && pt > 0) {
      parts.forEach(f => { production[f] = production.unknown * em.production[f] / pt; prodSource[f] = 'ENTSO-E/KOSTT'; });
      delete production.unknown; delete prodSource.unknown;
    }
  } else if (emOk) Object.keys(em.production).forEach(f => { production[f] = em.production[f]; prodSource[f] = 'Electricity Maps'; });
  if (useNc) {
    if (nc.coal != null) { production.coal = nc.coal; prodSource.coal = 'rryma.live'; }
    if (!emOk && nc.other > 0) { production.unknown = nc.other; prodSource.unknown = 'rryma.live'; }
  }
  const used = [...new Set(Object.values(prodSource))];

  // Flows: Energy-Charts (all four neighbours) first, Electricity Maps otherwise
  const imports = {}, exports = {}, flowSource = {};
  ['AL', 'MK', 'ME', 'RS'].forEach(c => {
    if ((ecOk || useNc) && c in ec.imports) { imports[c] = ec.imports[c]; exports[c] = ec.exports[c]; flowSource[c] = 'ENTSO-E/KOSTT'; }
    else if (emOk && (c in em.imports || c in em.exports)) {
      const n = (em.imports[c] || 0) - (em.exports[c] || 0);
      imports[c] = Math.max(0, n); exports[c] = Math.max(0, -n); flowSource[c] = 'Electricity Maps';
    }
  });

  let consumption, consSource;
  if (useNc) { consumption = nc.load; consSource = 'rryma.live'; }
  else if (ecOk && ec.consumption != null) { consumption = ec.consumption; consSource = 'ENTSO-E/KOSTT'; }
  else if (emOk && em.consumption != null) { consumption = em.consumption; consSource = 'Electricity Maps'; }
  else { consumption = sum(production) + sum(imports) - sum(exports); consSource = 'llogaritur'; }

  // Double check: coal (the biggest source) as reported by both
  let check = null;
  if (ecHas && emOk && ec.production.coal && em.production.coal) {
    const a = ec.production.coal, b = em.production.coal;
    check = { label: 'Thëngjilli', entsoeTime: ec.time, entsoe: a, electricitymaps: b, diffPct: Math.round(Math.abs(a - b) / Math.max(a, b) * 1000) / 10 };
  }
  return {
    updated: new Date().toISOString(),
    time: useNc ? nc.time : ecOk ? ec.time : em.time,
    measuredTime: ecHas ? ec.time : null,
    stale: !!(ecOk && ec.stale),
    sourceTimes: { kostt: ec.time || null, kosttVia: ec.via || null, electricitymaps: (em && em.time) || null, electricitymapsError: (em && em.error) || null, alpex: px && !px.error ? px.date : null },
    production, imports, exports, consumption,
    estimated: useNc || (!ecOk && !!(em && em.estimated)),
    nowcast: useNc ? { gapHours: nc.gapHours, measuredTime: nc.measuredTime, netImport: nc.netImport, accuracy: nc.accuracy, series: nc.series } : null,
    sources: { production: used.join(' + '), productionByFuel: prodSource, consumption: consSource, flows: flowSource },
    check,
    price: px && !px.error ? px : null,
    official,
    day: ec.day || [],
    clean: emh && emh.length ? emh : null,
    notes: [ec.error, em && em.error, px && px.error].concat(ec.errors || []).filter(Boolean),
    _emRaw: emOk ? em.raw : null
  };
}

async function data() {
  if (cache.data && Date.now() - cache.at < TTL) return cache.data;
  try {
    cache = { at: Date.now(), data: await build() };
    if (cache.data.notes.length) console.warn('Shënime: ' + cache.data.notes.join('; '));
    fs.writeFile(SAVED, JSON.stringify(cache.data), () => {});
  } catch (e) {
    console.error(e.message);
    if (!cache.data) throw e;
    cache.at = Date.now() - TTL + 2 * 60e3; // keep the last good answer, try again in 2 minutes
  }
  return cache.data;
}

// ---------- Nowcast: an estimate for the current hour, from KOSTT's measured data ----------
// load(now) = load(last measured) × median over the past 7 days of load(same clock hour) / load(same clock hour as last measured)
// coal(now) = coal(last measured)        (lignite units run steadily)
// net import(now) = net import(last) + change in load − change in coal
// Accuracy is measured by running the same method on the last 3 days, where the real values are known.
async function ecHourly(start, end) {
  const r = await get(EC + '/public_power?country=xk&start=' + start + '&end=' + end);
  if (r.status !== 200) throw new Error('Energy-Charts ' + r.status);
  const d = JSON.parse(r.body), types = d.production_types || [];
  const pick = re => { const x = types.find(y => re.test(y.name)); return x ? x.data : []; };
  const coal = pick(/lignite|coal/i), load = pick(/^load$/i), trade = pick(/cross border/i), m = new Map();
  (d.unix_seconds || []).forEach((s, k) => { if (typeof load[k] === 'number') m.set(s * 1000, { t: s * 1000, load: load[k], coal: typeof coal[k] === 'number' ? coal[k] : null, trade: typeof trade[k] === 'number' ? trade[k] : null }); });
  return m;
}
const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };
function predictLoad(m, base, target) {
  const rs = [];
  for (let d = 1; d <= 7; d++) {
    const a = m.get(base - d * 86400e3), b = m.get(target - d * 86400e3);
    if (a && b && a.load > 0) rs.push(b.load / a.load);
  }
  const bl = m.get(base);
  return rs.length >= 4 && bl ? bl.load * median(rs) : null;
}
let ncCache = { at: 0, data: null };
async function nowcast() {
  if (ncCache.at && Date.now() - ncCache.at < 10 * 60e3) return ncCache.data;
  const now = new Date(), from = new Date(now.getTime() - 11 * 86400e3);
  const m = await ecHourly(isoDay(from), isoDay(now));
  const times = [...m.keys()].sort((a, b) => a - b);
  const last = times[times.length - 1];
  const target = Math.floor(now.getTime() / 3600e3) * 3600e3;
  const gap = last ? Math.round((target - last) / 3600e3) : 0;
  let out = null;
  if (last && gap >= 1 && gap <= 8) {
    const L = m.get(last), series = [];
    for (let h = 1; h <= gap; h++) {
      const tt = last + h * 3600e3, load = predictLoad(m, last, tt);
      if (load == null) break;
      series.push({ t: tt, load, coal: L.coal, trade: L.trade != null ? L.trade + (load - L.load) : null });
    }
    if (series.length === gap) {
      const errs = [], ierr = [];
      for (const tt of times) {
        if (tt < last - 3 * 86400e3) continue;
        const base = tt - gap * 3600e3, b = m.get(base), real = m.get(tt);
        if (!b || !real) continue;
        const pr = predictLoad(m, base, tt);
        if (pr == null) continue;
        errs.push(Math.abs(pr - real.load) / real.load);
        if (b.trade != null && real.trade != null) ierr.push(Math.abs((b.trade + (pr - b.load)) - real.trade));
      }
      const S = series[series.length - 1];
      out = { time: new Date(target).toISOString(), measuredTime: new Date(last).toISOString(), gapHours: gap,
        load: S.load, coal: S.coal, netImport: S.trade, other: Math.max(0, L.load - (L.coal || 0) - (L.trade || 0)), series,
        accuracy: errs.length ? { loadPct: Math.round(median(errs) * 1000) / 10, importMW: ierr.length ? Math.round(median(ierr)) : null, samples: errs.length } : null };
    }
  }
  ncCache = { at: Date.now(), data: out };
  return out;
}

// ---------- History (Energy-Charts, hourly → daily averages) ----------
const histCache = {};
const isoDay = d => { const p = cetParts(d); return p.year + '-' + pad2(p.month) + '-' + pad2(p.day); };
const pad2 = n => String(n).padStart(2, '0');
async function ecRange(start, end) {
  const r = await get(EC + '/public_power?country=xk&start=' + start + '&end=' + end);
  if (r.status !== 200) throw new Error('Energy-Charts ' + r.status);
  const d = JSON.parse(r.body), types = d.production_types || [];
  const pick = re => { const x = types.find(y => re.test(y.name)); return x ? x.data : []; };
  const coal = pick(/lignite|coal/i), load = pick(/^load$/i), trade = pick(/cross border/i);
  const days = {};
  (d.unix_seconds || []).forEach((s, k) => {
    const key = isoDay(new Date(s * 1000));
    const g = days[key] || (days[key] = { coal: [], load: [], imp: [] });
    if (typeof coal[k] === 'number') g.coal.push(coal[k]);
    if (typeof load[k] === 'number') g.load.push(load[k]);
    if (typeof trade[k] === 'number') g.imp.push(trade[k]);
  });
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  return Object.keys(days).sort().map(k => ({ day: k, coal: avg(days[k].coal), load: avg(days[k].load), net: avg(days[k].imp), hours: days[k].load.length }));
}
async function history(range) {
  const key = range;
  if (histCache[key] && Date.now() - histCache[key].at < 3600e3) return histCache[key].data;
  const n = range === 'month' ? 30 : 7;
  const today = new Date(), from = new Date(today.getTime() - (n - 1) * 86400e3);
  const days = await ecRange(isoDay(from), isoDay(today));
  // same month last year: month-to-date vs the same dates one year earlier
  const p = cetParts(today);
  const m0 = p.year + '-' + pad2(p.month) + '-01', mNow = isoDay(today);
  const ly = (p.year - 1) + '-' + pad2(p.month) + '-01', lyEnd = (p.year - 1) + mNow.slice(4);
  const [thisM, lastM] = await Promise.all([ecRange(m0, mNow), ecRange(ly, lyEnd)]);
  const mean = (arr, f) => { const v = arr.map(x => x[f]).filter(x => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const sumUp = arr => ({ coal: mean(arr, 'coal'), load: mean(arr, 'load'), net: mean(arr, 'net'), days: arr.length });
  const data = { range, days, month: { year: p.year, month: p.month, now: sumUp(thisM), lastYear: sumUp(lastM) }, source: 'ENTSO-E/KOSTT përmes Energy-Charts' };
  histCache[key] = { at: Date.now(), data };
  return data;
}

// ---------- Server ----------
const json = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' }); res.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); };

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/api/data') {
    data().then(d => { const o = Object.assign({}, d); delete o._emRaw; delete o.notes; o.sourceTimes = Object.assign({}, o.sourceTimes); delete o.sourceTimes.electricitymapsError; json(res, 200, o); })
      .catch(() => json(res, 503, { error: 'unavailable' }));
    return;
  }
  if (p === '/api/history') {
    const range = /range=month/.test(req.url) ? 'month' : 'week';
    history(range).then(d => json(res, 200, d)).catch(e => json(res, 502, { error: e.message }));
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
module.exports = { server, parseAlpex, lastIdx, ecFuel, data, parseEntsoe, hourly, fromEntsoe, entsoeTime };
