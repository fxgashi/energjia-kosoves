# Energjia e Kosovës tani

Faqe në shqip që e shpjegon thjesht energjinë elektrike të Kosovës: sa prodhohet, nga cilat burime, dhe sa shkëmbehet me Shqipërinë, Serbinë, Maqedoninë e Veriut dhe Malin e Zi. Hartë e vërtetë e Kosovës (Natural Earth), rrjedha të animuara, centrale që pulsojnë.

## Si funksionon

- `public/index.html` – faqja (një skedar, pa build).
- `api/power.js` – funksion serverless në Vercel që thërret Electricity Maps me tokenin tënd. Tokeni nuk del kurrë në shfletues.
- Faqja thërret `/api/power` kur hapet dhe e rifreskon çdo 10 minuta. Vercel e ruan përgjigjen 10 minuta, që të mos harxhohen thirrjet e API-së.
- Nëse API nuk përgjigjet, faqja shfaq të dhëna shembull (të shënuara si të tilla).

## Vendosja në Vercel

1. Importo këtë repository në [vercel.com/new](https://vercel.com/new).
2. Te **Settings → Environment Variables** shto `ELECTRICITYMAPS_TOKEN`.
3. Deploy. Kaq.

Lokalisht: `npm i -g vercel`, kopjo `.env.example` në `.env`, pastaj `vercel dev`.

## Besueshmëria e të dhënave

- Burimi: Electricity Maps, që merr të dhëna nga ENTSO-E / KOSTT.
- Kur të dhënat e matura mungojnë, Electricity Maps i vlerëson me modele (`isEstimated: true`). Faqja e shfaq këtë si **“Vlerësim”**.
- Një herë në muaj, krahaso totalet me raportin mujor të [Agjencisë së Statistikave të Kosovës](https://ask.rks-gov.net) (prodhimi, importi, eksporti).

## Harta

Kufijtë janë nga Natural Earth (paketa `world-atlas`). `scripts/make-map.js` i projekton në SVG me `d3-geo`. Vendndodhjet e centraleve dhe linjave të rrjetit janë të përafërta.
