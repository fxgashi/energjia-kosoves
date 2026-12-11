# Energjia e Kosovës tani

Faqe në shqip që e shpjegon thjesht energjinë elektrike të Kosovës: sa prodhohet, nga cilat burime, dhe sa shkëmbehet me Shqipërinë, Serbinë, Maqedoninë e Veriut dhe Malin e Zi. Hartë e vërtetë e Kosovës (Natural Earth), rrjedha të animuara, centrale që pulsojnë.

## Si funksionon

`server.js` kombinon katër burime në një përgjigje te `/api/data` (rifreskim çdo 10 minuta):

| Burimi | Çfarë jep | Roli |
|---|---|---|
| ENTSO-E Transparency (raportuar nga KOSTT) | prodhimi sipas burimit, konsumi, rrjedhat me AL, MK, ME | burimi kryesor |
| Electricity Maps | e njëjta + rrjedhat me Serbinë + vlerësime | rezervë kur ENTSO-E vonohet |
| ALPEX | çmimi i bursës për zonën e Kosovës, për çdo orë | çmimi |
| Agjencia e Statistikave (data/official.json) | shifrat zyrtare mujore | krahasim/verifikim |

Kur janë aktive të dy burimet e para, faqja tregon edhe diferencën mes tyre ("kontroll i dyfishtë").
`/api/power.php` kthen ende përgjigjen e papërpunuar të Electricity Maps.

### Variablat e mjedisit (Hostinger → Node.js → Environment variables)

- `ELECTRICITYMAPS_TOKEN` – tokeni i Electricity Maps
- `ENTSOE_TOKEN` – tokeni i ENTSO-E (falas; shih më poshtë). Pa të, faqja përdor Electricity Maps.

### Tokeni i ENTSO-E

1. Regjistrohu në https://transparency.entsoe.eu dhe verifiko email-in.
2. Dërgo email te transparency@entsoe.eu me subjekt `RESTful API access` dhe në trup email-in me të cilin je regjistruar.
3. Pas konfirmimit (deri në 3 ditë pune): My Account Settings → Generate token.

### Përditësimi mujor

Kur ASK publikon raportin e ri mujor të energjisë, ndrysho `data/official.json` (muaji, orët e muajit, GWh).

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
