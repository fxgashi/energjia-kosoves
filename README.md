# Energjia e Kosovës tani

Faqe në shqip që e shpjegon thjesht energjinë elektrike të Kosovës: sa prodhohet, nga cilat burime, dhe sa shkëmbehet me Shqipërinë, Serbinë, Maqedoninë e Veriut dhe Malin e Zi. Hartë e vërtetë e Kosovës (Natural Earth), rrjedha të animuara, centrale që pulsojnë.

## Si funksionon

- `index.html` – faqja (një skedar, pa build).
- `api/power.php` – thërret Electricity Maps me tokenin tënd në server. Tokeni nuk del kurrë në shfletues. Ruan përgjigjen 10 minuta; nëse API bie, shfaq përgjigjen e fundit të mirë.
- Faqja thërret `api/power.php` kur hapet dhe e rifreskon çdo 10 minuta. Nëse nuk merr përgjigje, shfaq të dhëna shembull (të shënuara si të tilla).

## Vendosja në Hostinger (Git)

1. hPanel → **Advanced → Git**: shto `https://github.com/fxgashi/energjia-kosoves`, branch `main`, dosja `public_html` (ose një nëndosje). Për repo privat, shto Deploy Key-n që jep Hostinger te GitHub → Settings → Deploy keys.
2. Me **File Manager**, krijo skedarin `energjia-config.php` **jashtë** `public_html` (në dosjen kryesore, një nivel më lart):

   ```php
   <?php return ['token' => 'TOKENI_YT'];
   ```
3. Kliko **Deploy**. Për përditësime automatike, aktivizo **Auto Deployment** dhe shto webhook-un te GitHub.
4. Kontrollo: `https://domeni-yt/api/power.php` duhet të kthejë JSON.

Tokeni nuk vendoset kurrë në repository.

## Besueshmëria e të dhënave

- Burimi: Electricity Maps, që merr të dhëna nga ENTSO-E / KOSTT.
- Kur të dhënat e matura mungojnë, Electricity Maps i vlerëson me modele (`isEstimated: true`). Faqja e shfaq këtë si **“Vlerësim”**.
- Një herë në muaj, krahaso totalet me raportin mujor të [Agjencisë së Statistikave të Kosovës](https://ask.rks-gov.net) (prodhimi, importi, eksporti).

## Harta

Kufijtë janë nga Natural Earth (paketa `world-atlas`). `scripts/make-map.js` i projekton në SVG me `d3-geo`. Vendndodhjet e centraleve dhe linjave të rrjetit janë të përafërta.
