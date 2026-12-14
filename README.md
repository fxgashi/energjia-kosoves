# Energjia e Kosovës tani

Faqe në shqip që e shpjegon thjesht energjinë elektrike të Kosovës: sa prodhohet, nga cilat burime, dhe sa shkëmbehet me Shqipërinë, Serbinë, Maqedoninë e Veriut dhe Malin e Zi. Hartë e vërtetë e Kosovës (Natural Earth), rrjedha të animuara, centrale që pulsojnë.

## Çka ka faqja

- Harta e animuar, shifrat kryesore dhe burimi poshtë secilës
- Dita sot, orë pas ore (konsumi, thëngjilli, importi/eksporti)
- Çmimi i bursës ALPEX me paralajmërim kur është ≥150 €/MWh ose ≤60 €/MWh
- Orët më të pastra (era, dielli, uji) të 24 orëve të fundit
- Historia 7/30 ditë dhe krahasimi me të njëjtin muaj të vitit të kaluar
- Krahasimi me shifrat zyrtare mujore të ASK
- Shqip, English, Deutsch

## Si funksionon

`server.js` kombinon katër burime në një përgjigje te `/api/data` (rifreskim çdo 10 minuta):

| Burimi | Çfarë jep | Roli |
|---|---|---|
| ENTSO-E Transparency Platform (API, `ENTSOE_TOKEN`) | prodhimi sipas burimit, konsumi, rrjedhat me AL, RS, MK, ME | burimi kryesor, drejtpërdrejt nga KOSTT/ENTSO-E |
| ENTSO-E / KOSTT përmes Energy-Charts (Fraunhofer ISE) | të njëjtat të dhëna | rezervë kur API-ja e ENTSO-E nuk përgjigjet ose s'ka token |
| Electricity Maps | era, dielli, uji + vlerësime | plotëson dhe zëvendëson kur ENTSO-E vonohet |
| ALPEX | çmimi i bursës për zonën e Kosovës, për çdo orë | çmimi |
| Agjencia e Statistikave (data/official.json) | shifrat zyrtare mujore | krahasim/verifikim |

**Vlerësimi i orës së tanishme (nowcast).** KOSTT i publikon të dhënat me disa orë vonesë. Për orët që mungojnë, `server.js` llogarit: konsumi = konsumi i fundit i matur × mediana e ndryshimit mes të njëjtave orë në 7 ditët e fundit; thëngjilli = vlera e fundit e matur; importi neto = importi i fundit + ndryshimi i konsumit. Saktësia testohet çdo herë në 3 ditët e fundit dhe shfaqet në faqe.

Faqja krahason thëngjillin sipas dy burimeve të para ("kontroll i dyfishtë").
`/api/history?range=week|month` kthen mesataret ditore dhe krahasimin me të njëjtin muaj të vitit të kaluar (Energy-Charts).
`/api/power.php` kthen ende përgjigjen e papërpunuar të Electricity Maps.

### Variablat e mjedisit (Hostinger → Node.js → Environment variables)

- `ENTSOE_TOKEN` – tokeni i ENTSO-E (transparency.entsoe.eu → My Account Settings → Web API Security Token)
- `ELECTRICITYMAPS_TOKEN` – tokeni i Electricity Maps

### Përditësimi mujor

Kur ASK publikon raportin e ri mujor të energjisë, ndrysho `data/official.json` (muaji, orët e muajit, GWh).

## Vendosja në Hostinger (Node.js nga GitHub)

1. Importo repository-n `fxgashi/energjia-kosoves` si aplikacion Node.js (full import, jo static).
2. Cilësimet: Node 18 ose më i ri, komanda e nisjes `npm start`, entry file `server.js`.
3. Te **Environment variables** shto `ENTSOE_TOKEN` dhe `ELECTRICITYMAPS_TOKEN`.
4. Deploy, pastaj hap `https://domeni-yt/api/power.php`: duhet të kthejë JSON.

### Alternativë: hosting PHP (pa Node)

Vendose repository-n në `public_html` me Git dhe krijo `energjia-config.php` jashtë `public_html`:

```php
<?php return ['token' => 'TOKENI_ELECTRICITYMAPS', 'entsoe' => 'TOKENI_ENTSOE'];
```

Tokeni nuk vendoset kurrë në repository.

## Besueshmëria e të dhënave

- Burimi: Electricity Maps, që merr të dhëna nga ENTSO-E / KOSTT.
- Kur të dhënat e matura mungojnë, Electricity Maps i vlerëson me modele (`isEstimated: true`). Faqja e shfaq këtë si **“Vlerësim”**.
- Një herë në muaj, krahaso totalet me raportin mujor të [Agjencisë së Statistikave të Kosovës](https://ask.rks-gov.net) (prodhimi, importi, eksporti).

## Harta

Kufijtë janë nga Natural Earth (paketa `world-atlas`). `scripts/make-map.js` i projekton në SVG me `d3-geo`. Vendndodhjet e centraleve dhe linjave të rrjetit janë të përafërta.
