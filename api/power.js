// Vercel serverless function: proxies Electricity Maps so the token stays on the server.
// Set ELECTRICITYMAPS_TOKEN in Vercel → Project → Settings → Environment Variables.
const URL_DEFAULT = 'https://api.electricitymaps.com/v3/power-breakdown/latest?zone=XK';

export default async function handler(req, res) {
  const token = process.env.ELECTRICITYMAPS_TOKEN;
  if (!token) return res.status(500).json({ error: 'ELECTRICITYMAPS_TOKEN mungon' });
  try {
    const r = await fetch(process.env.ELECTRICITYMAPS_URL || URL_DEFAULT, {
      headers: { 'auth-token': token }
    });
    const body = await r.text();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // Cache at Vercel's edge for 10 minutes, so the API is called at most ~6 times an hour.
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=300');
    return res.status(r.status).send(body);
  } catch (e) {
    return res.status(502).json({ error: 'Electricity Maps nuk u arrit', detail: String(e) });
  }
}
