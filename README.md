# Energjia e Kosovës tani

Faqe në shqip që e shpjegon thjesht energjinë elektrike të Kosovës: sa prodhohet, nga cilat burime, dhe sa shkëmbehet me Shqipërinë, Serbinë, Maqedoninë e Veriut dhe Malin e Zi. Hartë e vërtetë e Kosovës (Natural Earth), rrjedha të animuara, centrale që pulsojnë.

## Si funksionon

- `index.html` – faqja (një skedar).
- `server.js` – server i vogël Node.js: shërben faqen dhe thërret Electricity Maps me tokenin në server (`/api/power.php`). Ruan përgjigjen 10 minuta; nëse API bie, shfaq përgjigjen e fundit të mirë.
- `api/power.php` – i njëjti proxy në PHP, për hosting të zakonshëm pa Node.js.
- Faqja e rifreskon veten çdo 10 minuta. Pa përgjigje nga API, shfaq të dhëna shembull (të shënuara si të tilla).

## Vendosja në Hostinger (Node.js nga GitHub)

1. Importo repository-n `fxgashi/energjia-kosoves` si aplikacion Node.js (full import, jo static).
2. Cilësimet: Node 18 ose më i ri, komanda e nisjes `npm start`, entry file `server.js`.
3. Te **Environment variables** shto `ELECTRICITYMAPS_TOKEN` me tokenin tënd.
4. Deploy, pastaj hap `https://domeni-yt/api/power.php`: duhet të kthejë JSON.

### Alternativë: hosting PHP (pa Node)

Vendose repository-n në `public_html` me Git dhe krijo `energjia-config.php` jashtë `public_html`:

```php
<?php return ['token' => 'TOKENI_YT'];
```

Tokeni nuk vendoset kurrë në repository.

## Besueshmëria e të dhënave

- Burimi: Electricity Maps, që merr të dhëna nga ENTSO-E / KOSTT.
- Kur të dhënat e matura mungojnë, Electricity Maps i vlerëson me modele (`isEstimated: true`). Faqja e shfaq këtë si **“Vlerësim”**.
- Një herë në muaj, krahaso totalet me raportin mujor të [Agjencisë së Statistikave të Kosovës](https://ask.rks-gov.net) (prodhimi, importi, eksporti).

## Harta

Kufijtë janë nga Natural Earth (paketa `world-atlas`). `scripts/make-map.js` i projekton në SVG me `d3-geo`. Vendndodhjet e centraleve dhe linjave të rrjetit janë të përafërta.
