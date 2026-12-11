const t=require('world-atlas/countries-10m.json'),tc=require('topojson-client'),d3=require('d3-geo');
const fc=tc.feature(t,t.objects.countries);
const want={Kosovo:'XK',Albania:'AL',Serbia:'RS',Macedonia:'MK',Montenegro:'ME','Bosnia and Herz.':'BA',Greece:'GR',Bulgaria:'BG'};
const fs=fc.features.filter(f=>want[f.properties.name]);
const ks=fs.find(f=>f.properties.name==='Kosovo');
const W=800,H=760;
const pr=d3.geoMercator().fitExtent([[190,150],[W-190,H-150]],ks);
const path=d3.geoPath(pr).digits(1);
const out={W,H,paths:{},pts:{}};
for(const f of fs)out.paths[want[f.properties.name]]=path(f);
const P={Prishtina:[21.166,42.663],Prizren:[20.739,42.213],Peja:[20.288,42.659],Mitrovica:[20.866,42.891],Gjilan:[21.469,42.464],Gjakova:[20.431,42.380],Ferizaj:[21.155,42.370],
kA:[21.087,42.675],kB:[21.035,42.648],ujman:[20.62,42.93],kitka:[21.64,42.53],bajgora:[21.02,43.00],
bAL:[20.56,42.17],bRS:[21.30,43.0],bMK:[21.30,42.16],bME:[20.08,42.73],
lAL:[19.95,41.85],lRS:[21.55,43.33],lMK:[21.55,41.93],lME:[19.85,43.0]};
for(const[k,v]of Object.entries(P))out.pts[k]=pr(v).map(n=>+n.toFixed(1));
require('fs').writeFileSync('geo.json',JSON.stringify(out));
console.log(Object.entries(out.paths).map(([k,v])=>k+' '+v.length).join('\n'),out.pts);
