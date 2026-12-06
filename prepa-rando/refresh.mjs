#!/usr/bin/env node
// Rafraîchit les parties volatiles du data.json de l'artifact « Prépa rando Alpes du Nord »
// avec le code du MCP bera (bera-mcp/) : BERA, stations Nivôse / Météo-France, prévision météo.
// Le socle (massifs, départs, itinéraires c2c, contours, temps OSRM, couverture secours) est gardé tel quel.
// Usage : NODE_USE_ENV_PROXY=1 node prepa-rando/refresh.mjs data.json [sortie.json]
import { readFileSync, writeFileSync } from "node:fs";
import { bulletin } from "../bera-mcp/api.js";
import { series, resumeStation } from "../bera-mcp/obs.js";
import { previsions } from "../bera-mcp/meteo.js";

const [, , src, dst = src] = process.argv;
if (!src) { console.error("usage : refresh.mjs data.json [sortie.json]"); process.exit(1); }
const D = JSON.parse(readFileSync(src, "utf8"));
const log = (...a) => console.error(...a);

// --- BERA : sortie de parseBRA → format de la page ---
const interp = (h, k, s) => { if (!h?.length) return null; if (h[0][k] >= s) return h[0].altitude; for (let i = 1; i < h.length; i++) { const a = h[i - 1], b = h[i]; if (a[k] < s && b[k] >= s) return Math.round(a.altitude + (s - a[k]) / (b[k] - a[k]) * (b.altitude - a.altitude)); } return null; };
const txt = (x) => (x ? [x.titre, x.texte].filter(Boolean).join("\n") : "");
function beraPage(b, ancien) {
  const q = b.qualite_neige?.texte || "";
  const ch = q.match(/chausser[^.]{0,40}?au-dessus de (\d{3,4})(?:\/\d{3,4})?\s*m/i);
  const h = b.enneigement?.hauteurs;
  return {
    id: ancien.id, nom: ancien.nom || b.massif, date: b.date_bulletin, validite: b.validite,
    risque: b.risque, j2: b.risque_j2?.maxi ?? null, orientations: b.orientations_critiques || [],
    situations: b.situations_avalancheuses || [], resume: b.resume || "", stabilite: txt(b.stabilite), qualite: q,
    enneigement: b.enneigement, neige_fraiche: b.neige_fraiche, meteo: b.meteo,
    chausse_texte: ch ? +ch[1] : null, skiable_n: interp(h, "nord_cm", 30), skiable_s: interp(h, "sud_cm", 30),
  };
}
let nB = 0;
for (const id of Object.keys(D.bera)) {
  try { D.bera[id] = beraPage((await bulletin(id)).b, D.bera[id]); nB++; }
  catch (e) { log(`BERA ${id} : ${e.message} (ancien gardé)`); }
}

// --- stations : relevés horaires des 5 derniers jours ---
let nS = 0;
try {
  const toutes = D.massifs.flatMap((m) => m.stations || []);
  const parId = await series(toutes);
  for (const m of D.massifs) m.stations = (m.stations || []).map((s) => {
    const h = parId.get(s.id) || [];
    if (!h.length) return s;
    nS++;
    const r = resumeStation(s, h, null, 72);
    const serie = h.filter((x, i) => x.sss != null && i % 3 === 0).map((x) => [Date.parse(x.validity_time), Math.round(x.sss * 100)]);
    return { ...s, derniere: r.derniere, periode: r.periode, serie };
  });
} catch (e) { log(`stations : ${e.message} (anciennes gardées)`); }

// --- météo : meteo_prevision du MCP (Open-Meteo, secours MET Norway) ---
const picto = (j) => j.neige_cm >= 1 ? 71 : j.precip_mm >= 1 ? 61 : j.nuages_pct >= 70 ? 3 : j.nuages_pct >= 30 ? 2 : 1;
const j0 = +new Date().toLocaleString("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false }) >= 14 ? 1 : 0; // après 14 h : à partir de demain
const jours = [...Array(5)].map((_, i) => new Date(Date.now() + (i + j0) * 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }));
const pts = D.massifs.flatMap((m) => (m.meteo || []).map((p) => ({ nom: p.point, lat: p.lat, lon: p.lon, alt: p.alt })));
let srcMeteo = null;
try {
  const r = await previsions(pts, jours);
  srcMeteo = r.source;
  const om = r.source.startsWith("Open-Meteo");
  let k = 0;
  for (const m of D.massifs) for (const p of m.meteo || []) {
    const P = r.points[k++];
    p.jours = P.jours.map((j) => ({
      date: j.jour, soleil_h: null, nuages: j.nuages_pct, pluie: j.precip_mm, neige: j.neige_cm, wmo: picto(j),
      tmin: j.t_min, tmax: j.t_max,
      // MET Norway : iso 0 °C extrapolé du sol (6,5 °C/km) et vent au point, trop grossiers : iso laissé au BERA, vent rangé « sol »
      iso0: om ? j.iso0_m : null, vent: j.vent_crete_kmh != null ? { [om ? "700hPa" : "sol"]: { moy: null, max: j.vent_crete_kmh, dir: null } } : {},
      rafales: j.rafales_kmh, modele: r.source,
    }));
  }
} catch (e) { log(`météo : ${e.message} (ancienne gardée)`); }

const avant = D.genere;
D.maj = { bera: new Date().toISOString(), stations: nS ? new Date().toISOString() : avant, meteo: srcMeteo ? new Date().toISOString() : avant, meteo_source: srcMeteo, socle: D.maj?.socle || avant, sorties: D.maj?.sorties || avant };
D.genere = new Date().toISOString();
writeFileSync(dst, JSON.stringify(D));
log(`OK : ${nB}/${Object.keys(D.bera).length} BERA, ${nS} stations, météo ${srcMeteo || "non rafraîchie"} → ${dst}`);
