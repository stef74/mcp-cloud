// Prévisions météo montagne pour la routine : un appel groupé, cache disque, relance sur 429,
// secours MET Norway. Open-Meteo depuis le cloud partage son IP avec d'autres : sans clé il
// renvoie souvent 429, d'où OPENMETEO_API_KEY (customer-api), le repli sur les fichiers publics AWS
// (modeles.js, sans quota), puis sur api.met.no.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { lireModele, CATALOGUE, ATTRIBUTION } from "./modeles.js";

// Point représentatif (crête typique ski de rando) par massif BERA (vérifié dans les
// périmètres de l'API DPBRA ; Andorre n'y figure pas)
export const POINTS_MASSIFS = {
  // Alpes du Nord
  1: { lat: 46.25, lon: 6.65, alt: 2200 }, // Chablais
  2: { lat: 45.9, lon: 6.45, alt: 2300 }, // Aravis
  3: { lat: 45.92, lon: 6.87, alt: 2800 }, // Mont-Blanc
  4: { lat: 45.65, lon: 6.15, alt: 2000 }, // Bauges
  5: { lat: 45.7, lon: 6.6, alt: 2500 }, // Beaufortain
  6: { lat: 45.55, lon: 6.9, alt: 3000 }, // Haute-Tarentaise
  7: { lat: 45.35, lon: 5.8, alt: 1900 }, // Chartreuse
  8: { lat: 45.2, lon: 6.0, alt: 2600 }, // Belledonne
  9: { lat: 45.22, lon: 6.4, alt: 2600 }, // Maurienne
  10: { lat: 45.4, lon: 6.75, alt: 3000 }, // Vanoise
  11: { lat: 45.3, lon: 7.0, alt: 3000 }, // Haute-Maurienne
  12: { lat: 45.12, lon: 6.12, alt: 2800 }, // Grandes-Rousses
  14: { lat: 44.95, lon: 5.5, alt: 2000 }, // Vercors
  15: { lat: 44.95, lon: 6.3, alt: 3000 }, // Oisans
  // Alpes du Sud
  13: { lat: 45.07, lon: 6.6, alt: 2800 }, // Thabor
  16: { lat: 44.87, lon: 6.42, alt: 3000 }, // Pelvoux
  17: { lat: 44.72, lon: 6.88, alt: 2800 }, // Queyras
  18: { lat: 44.68, lon: 5.93, alt: 2300 }, // Dévoluy
  19: { lat: 44.72, lon: 6.22, alt: 2600 }, // Champsaur
  20: { lat: 44.5, lon: 6.62, alt: 2700 }, // Embrunais-Parpaillon
  21: { lat: 44.42, lon: 6.85, alt: 2700 }, // Ubaye
  22: { lat: 44.2, lon: 6.72, alt: 2500 }, // Haut-Var Haut-Verdon
  23: { lat: 44.13, lon: 7.3, alt: 2600 }, // Mercantour
  // Pyrénées
  64: { lat: 42.99, lon: -1.0, alt: 1900 }, // Pays-Basque
  65: { lat: 42.87, lon: -0.45, alt: 2400 }, // Aspe-Ossau
  66: { lat: 42.85, lon: 0.05, alt: 2600 }, // Haute-Bigorre
  67: { lat: 42.78, lon: 0.35, alt: 2600 }, // Aure-Louron
  68: { lat: 42.72, lon: 0.55, alt: 2700 }, // Luchonnais
  69: { lat: 42.8, lon: 1.05, alt: 2400 }, // Couserans
  70: { lat: 42.66, lon: 1.5, alt: 2500 }, // Haute-Ariège
  71: { lat: 42.58, lon: 1.6, alt: 2600 }, // Andorre
  72: { lat: 42.65, lon: 1.97, alt: 2400 }, // Orlu-St-Barthélémy
  73: { lat: 42.57, lon: 1.95, alt: 2500 }, // Capcir-Puymorens
  74: { lat: 42.45, lon: 2.25, alt: 2500 }, // Cerdagne-Canigou
};

const UA = "bera-mcp/1.0 (routine meteo montagne)";
const TTL_MS = 3 * 3600 * 1000; // modèles mis à jour toutes les 1 à 3 h
const DIR = join(tmpdir(), "bera-mcp-meteo");
const HEURES = [6, 18]; // créneau de sortie, heure de Paris

// --- cache disque (survit aux redémarrages du serveur dans la même session) ---
function cacheGet(key) {
  const f = join(DIR, key + ".json");
  if (!existsSync(f)) return null;
  try {
    const c = JSON.parse(readFileSync(f, "utf8"));
    return Date.now() - c.t < TTL_MS ? c.v : null;
  } catch {
    return null;
  }
}
function cacheSet(key, v) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, key + ".json"), JSON.stringify({ t: Date.now(), v }));
}
const hash = (s) => createHash("sha1").update(s).digest("hex").slice(0, 16);

// --- appels espacés, relance sur 429 / 5xx ---
let dernier = 0;
async function fetchJSON(url, { essais = 3, ecart = 1000 } = {}) {
  for (let i = 0; i < essais; i++) {
    const attente = dernier + ecart - Date.now();
    if (attente > 0) await new Promise((r) => setTimeout(r, attente));
    dernier = Date.now();
    let res;
    try {
      res = await fetch(url, { headers: { "User-Agent": UA, accept: "application/json" } });
    } catch (e) {
      // Pas de réponse HTTP : réseau coupé, ou hôte refusé par le proxy du cloud
      const err = new Error(`${new URL(url).hostname} injoignable (${e.cause?.code || e.message})`, { cause: e });
      err.reseau = true;
      throw err;
    }
    if (res.ok) return res.json();
    const txt = (await res.text()).slice(0, 200);
    if ((res.status !== 429 && res.status < 500) || /daily/i.test(txt)) throw new Error(`HTTP ${res.status} ${txt}`);
    if (i === essais - 1) throw new Error(`HTTP ${res.status} ${txt}`);
    await new Promise((r) => setTimeout(r, 2000 * 2 ** i));
  }
}

// Date (AAAA-MM-JJ) et heure à Paris d'un instant
const fmt = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
function paris(d) {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { jour: `${p.year}-${p.month}-${p.day}`, h: Number(p.hour) };
}

const moy = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const max = (a) => (a.length ? Math.max(...a) : null);
const min = (a) => (a.length ? Math.min(...a) : null);
const somme = (a) => a.reduce((s, x) => s + x, 0);
const r0 = (x) => (x == null ? null : Math.round(x));
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// --- Isotherme 0 °C et limite pluie-neige ---
// Recalculés depuis les niveaux de pression : freezing_level_height est absent d'AROME et d'ECMWF,
// et parfois faux de plusieurs centaines de mètres avec ICON.
const NIVEAUX_HPA = [850, 800, 700, 600];
const Z_STD = { 850: 1450, 800: 1950, 700: 3000, 600: 4200 };
const M_PAR_DEGRE = 150; // prolongement sous le niveau le plus bas / au-dessus du plus haut
export function iso0(T, Z = {}) {
  const pts = NIVEAUX_HPA.filter((l) => T[l] != null).map((l) => [Z[l] ?? Z_STD[l], T[l]]).sort((a, b) => a[0] - b[0]);
  if (pts.length < 2) return null;
  // Du haut vers le bas, pour garder le 0 °C le plus élevé en cas d'inversion
  for (let i = pts.length - 1; i > 0; i--) {
    const [z1, t1] = pts[i - 1], [z2, t2] = pts[i];
    if (t1 > 0 && t2 <= 0) return z1 + ((z2 - z1) * t1) / (t1 - t2);
  }
  const [z, t] = pts[0][1] <= 0 ? pts[0] : pts[pts.length - 1];
  return Math.max(0, z + t * M_PAR_DEGRE);
}
const ECART_PLUIE_NEIGE = 300; // ordre de grandeur (200 à 400 m selon l'intensité)
const r50 = (x) => (x == null ? null : Math.round(x / 50) * 50);

// Iso 0 °C moyen et limite pluie-neige (mini / maxi, sur les heures avec précipitations s'il y en a)
function limites(isos, precips) {
  const ok = isos.map((z, i) => [z, precips[i] ?? 0]).filter(([z]) => z != null);
  const humides = ok.filter(([, p]) => p >= 0.1);
  const l = (humides.length ? humides : ok).map(([z]) => Math.max(0, z - ECART_PLUIE_NEIGE));
  return { iso0_m: r50(moy(ok.map(([z]) => z))), pluie_neige_min_m: r50(min(l)), pluie_neige_max_m: r50(max(l)) };
}

// --- Open-Meteo : un seul appel pour tous les points et tous les modèles ---
export const MODELES = { AROME: "meteofrance_seamless", ICON: "icon_seamless", ECMWF: "ecmwf_ifs025" };
const VARS_OM = [
  "temperature_2m", "precipitation", "cloud_cover", "wind_speed_10m", "wind_gusts_10m", "wind_speed_700hPa",
  ...NIVEAUX_HPA.flatMap((l) => [`temperature_${l}hPa`, `geopotential_height_${l}hPa`]),
];

function resumeJour(H, suffixe, alt, jour) {
  const idx = H.time.map((t, i) => [t, i]).filter(([t]) => t.startsWith(jour) && +t.slice(11, 13) >= HEURES[0] && +t.slice(11, 13) <= HEURES[1]).map(([, i]) => i);
  const col = (n) => idx.map((i) => H[n + suffixe]?.[i] ?? null);
  const v = (n) => col(n).filter((x) => x != null);
  // Échéance non couverte, même en partie : un cumul tronqué passerait pour du temps sec
  if (!idx.length || v("temperature_2m").length < idx.length || v("precipitation").length < idx.length) return { jour, t_min: null, hors_portee: true };
  const niveaux = NIVEAUX_HPA.map((l) => [l, col(`temperature_${l}hPa`), col(`geopotential_height_${l}hPa`)]);
  const zero = col("freezing_level_height"); // seulement pour les modèles sans niveaux de pression (ICON-CH1 et CH2)
  const isos = idx.map((_, k) => iso0(Object.fromEntries(niveaux.map(([l, T]) => [l, T[k]])), Object.fromEntries(niveaux.map(([l, , Z]) => [l, Z[k]]))) ?? zero[k]);
  const precip = col("precipitation"), T2 = col("temperature_2m");
  // ~1 cm par mm quand le point est au-dessus de la limite pluie-neige (snowfall n'est pas fiable près de 0 °C)
  const neige = precip.filter((_, k) => (isos[k] != null ? alt >= isos[k] - ECART_PLUIE_NEIGE : T2[k] < 1));
  const crete = v("wind_speed_700hPa").length ? v("wind_speed_700hPa") : v("wind_speed_10m");
  return {
    jour,
    t_min: r0(min(T2)),
    t_max: r0(max(T2)),
    nuages_pct: r0(moy(v("cloud_cover"))),
    precip_mm: r1(somme(precip)),
    neige_cm: r1(somme(neige)),
    vent_crete_kmh: r0(max(crete)),
    rafales_kmh: r0(max(v("wind_gusts_10m"))),
    ...limites(isos, precip),
  };
}

// Renvoie [point][jour] -> { nom du modèle : résumé } ; modeles vide = choix automatique d'Open-Meteo (clé "")
async function openMeteo(points, jours, modeles = []) {
  const key = process.env.OPENMETEO_API_KEY;
  const base = key ? "https://customer-api.open-meteo.com/v1/forecast" : "https://api.open-meteo.com/v1/forecast";
  const q = new URLSearchParams({
    latitude: points.map((p) => p.lat).join(","),
    longitude: points.map((p) => p.lon).join(","),
    elevation: points.map((p) => p.alt).join(","),
    hourly: VARS_OM.join(","),
    timezone: "Europe/Paris",
    start_date: jours[0],
    end_date: jours[jours.length - 1],
  });
  if (modeles.length) q.set("models", modeles.map((m) => MODELES[m]).join(","));
  if (key) q.set("apikey", key);
  let j = await fetchJSON(`${base}?${q}`, { essais: key ? 3 : 2 });
  if (!Array.isArray(j)) j = [j];
  return j.map((loc, i) =>
    jours.map((jour) => Object.fromEntries((modeles.length ? modeles : [""]).map((m) => [m, resumeJour(loc.hourly, m && `_${MODELES[m]}`, points[i].alt, jour)])))
  );
}

// --- Fichiers publics AWS : mêmes données que l'API, sans quota, un modèle à la fois ---
// Heures (en s) des créneaux demandés, et leur écriture locale au format de l'API
function creneaux(jours) {
  const out = [];
  for (const j of jours) for (let t = Date.parse(`${j}T00:00Z`) / 1000 - 7200, i = 0; i < 28; i++, t += 3600) {
    const p = paris(new Date(t * 1000));
    if (p.jour === j && p.h >= HEURES[0] && p.h <= HEURES[1]) out.push([t, `${j}T${String(p.h).padStart(2, "0")}:00`]);
  }
  return out;
}

// Renvoie { res : [point][jour] -> { id : résumé }, erreurs : { id : message } } ; un modèle sans donnée pour un jour en est absent
async function modelesAWS(points, jours, ids) {
  const h = creneaux(jours);
  const res = points.map(() => jours.map(() => ({})));
  const erreurs = {};
  await Promise.all(ids.map(async (id) => {
    try {
      const m = await lireModele(id, points, h.map(([t]) => t));
      m.points.forEach((H, i) => H && jours.forEach((jour, k) => {
        const d = resumeJour({ time: h.map(([, t]) => t), ...H }, "", points[i].alt, jour);
        if (!d.hors_portee) res[i][k][id] = d;
      }));
    } catch (e) {
      erreurs[id] = e.message;
    }
  }));
  if (Object.keys(erreurs).length === ids.length) throw new Error(`fichiers AWS : ${Object.values(erreurs)[0]}`);
  // Ordre du catalogue, du plus fin au plus grossier
  return { res: res.map((js) => js.map((d) => Object.fromEntries(ids.filter((id) => d[id]).map((id) => [id, d[id]])))), erreurs };
}

// Équivalents des modèles de l'API : le plus fin disponible chaque jour
const CHAINES = { AROME: ["arome", "arpege"], ICON: ["icon_d2", "icon_eu", "icon"], ECMWF: ["ecmwf"] };
async function secoursAWS(points, jours, comparer) {
  const noms = comparer ? Object.keys(CHAINES) : ["ICON"];
  const { res } = await modelesAWS(points, jours, noms.flatMap((n) => CHAINES[n]));
  const out = res.map((js) => js.map((d, k) => {
    const x = Object.fromEntries(noms.map((n) => [n, d[CHAINES[n].find((id) => d[id])] ?? { jour: jours[k], t_min: null, hors_portee: true }]));
    return comparer ? x : x.ICON;
  }));
  if (out.every((js) => js.every((d) => (comparer ? Object.values(d) : [d]).every((x) => x.hors_portee)))) throw new Error("fichiers AWS : aucune donnée pour ces jours");
  return out;
}

// --- MET Norway : un appel par point, sans clé (ECMWF ~9 km dans les Alpes) ---
async function metNo(p, jours) {
  const j = await fetchJSON(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${p.lat}&lon=${p.lon}&altitude=${p.alt}`, { ecart: 300 });
  const pas = j.properties.timeseries.map((s) => {
    const d = s.data;
    const { jour, h } = paris(new Date(s.time));
    const p1 = d.next_1_hours?.details?.precipitation_amount;
    return { jour, h, i: d.instant.details, p1, p6: p1 == null ? d.next_6_hours?.details?.precipitation_amount : null };
  });
  return jours.map((jour) => {
    const s = pas.filter((x) => x.jour === jour && x.h >= HEURES[0] && x.h <= HEURES[1]);
    const T = s.map((x) => x.i.air_temperature).filter((x) => x != null);
    const precip = somme(s.map((x) => x.p1 ?? x.p6 ?? 0));
    const tm = moy(T);
    // Sans niveaux de pression : gradient standard 6,5 °C/km depuis l'altitude du point
    const isos = s.map((x) => (x.i.air_temperature == null ? null : p.alt + x.i.air_temperature / 0.0065));
    return {
      jour,
      t_min: r0(min(T)),
      t_max: r0(max(T)),
      nuages_pct: r0(moy(s.map((x) => x.i.cloud_area_fraction).filter((x) => x != null))),
      precip_mm: r1(precip),
      neige_cm: tm != null && tm < 1 ? r1(precip) : 0, // ~1 cm par mm sous 1 °C
      vent_crete_kmh: r0(max(s.map((x) => x.i.wind_speed * 3.6).filter((x) => !isNaN(x)))),
      rafales_kmh: r0(max(s.map((x) => (x.i.wind_speed_of_gust ?? NaN) * 3.6).filter((x) => !isNaN(x)))),
      ...limites(isos, s.map((x) => x.p1 ?? x.p6 ?? 0)),
    };
  });
}

// Niveau indicatif pour la routine (ok / moyen / eleve)
export function niveauMeteo(d) {
  if (d.t_min == null) return null;
  const v = d.vent_crete_kmh ?? 0;
  if (v >= 60 || (d.rafales_kmh ?? 0) >= 90 || d.precip_mm >= 20) return "eleve";
  if (v >= 40 || d.precip_mm >= 5 || (d.nuages_pct ?? 0) >= 85) return "moyen";
  return "ok";
}

export function ligneMeteo(d) {
  if (d.t_min == null) return d.hors_portee ? "hors portée du modèle" : "pas de prévision pour ce jour";
  const pluie = r1(d.precip_mm - d.neige_cm); // 1 cm compté par mm tombé en neige
  const ciel = d.precip_mm >= 1 ? [d.neige_cm >= 1 && `neige ${d.neige_cm} cm`, (d.neige_cm < 1 || pluie >= 1) && `pluie ${d.neige_cm < 1 ? d.precip_mm : pluie} mm`].filter(Boolean).join(" + ") : d.nuages_pct >= 70 ? "couvert" : d.nuages_pct >= 30 ? "nuageux" : "beau";
  const [a, b] = [d.pluie_neige_min_m, d.pluie_neige_max_m];
  const lpn = b == null ? "" : `, pluie-neige ~${b - a >= 200 ? `${a}-${b}` : r50((a + b) / 2)} m`;
  return `${ciel}, vent crête ${d.vent_crete_kmh ?? "?"} km/h${d.rafales_kmh != null ? ` (rafales ${d.rafales_kmh})` : ""}, iso 0 °C ${d.iso0_m ?? "?"} m${lpn}, T ${d.t_min}/${d.t_max} °C`;
}

const RANG = { ok: 0, moyen: 1, eleve: 2 };
// Seuils au-delà desquels les modèles sont signalés en désaccord : [champ, libellé, unité, seuil]
const SEUILS_ECART = [["precip_mm", "précip.", "mm", 5], ["vent_crete_kmh", "vent crête", "km/h", 20], ["iso0_m", "iso 0 °C", "m", 300]];

// Croise les modèles d'un jour : niveau le plus pessimiste, et écarts notables
export function synthese(parModele) {
  const dispo = Object.values(parModele).filter((d) => d.t_min != null);
  if (!dispo.length) return { niveau_meteo: null, modeles: 0, ecarts: [] };
  const ecarts = SEUILS_ECART.flatMap(([k, nom, unite, seuil]) => {
    const v = dispo.map((d) => d[k]).filter((x) => x != null);
    return v.length > 1 && max(v) - min(v) > seuil ? [`${nom} ${min(v)} à ${max(v)} ${unite}`] : [];
  });
  const niveau = dispo.map(niveauMeteo).sort((a, b) => RANG[b] - RANG[a])[0];
  return { niveau_meteo: niveau, modeles: dispo.length, ecarts };
}

// Beaucoup de modèles : la médiane fait foi, l'étendue dit la confiance
const mediane = (a) => {
  const v = [...a].sort((x, y) => x - y), n = v.length >> 1;
  return v.length ? (v.length % 2 ? v[n] : (v[n - 1] + v[n]) / 2) : null;
};
const CHAMPS = ["t_min", "t_max", "nuages_pct", "precip_mm", "neige_cm", "vent_crete_kmh", "rafales_kmh", "iso0_m", "pluie_neige_min_m", "pluie_neige_max_m"];
export function consensus(parModele) {
  const dispo = Object.values(parModele).filter((d) => d.t_min != null);
  if (!dispo.length) return { modeles: 0, niveau_meteo: null };
  const val = (k) => dispo.map((d) => d[k]).filter((x) => x != null);
  const arrondi = (k, x) => (/_m$/.test(k) ? r50(x) : /_(mm|cm)$/.test(k) ? r1(x) : r0(x));
  const med = Object.fromEntries(CHAMPS.map((k) => [k, val(k).length ? arrondi(k, mediane(val(k))) : null]));
  med.neige_cm = Math.min(med.neige_cm, med.precip_mm);
  const niveaux = dispo.map(niveauMeteo);
  return {
    modeles: dispo.length,
    niveau_meteo: niveauMeteo(med),
    meteo: ligneMeteo(med),
    mediane: med,
    etendue: Object.fromEntries(CHAMPS.filter((k) => val(k).length).map((k) => [k, [min(val(k)), max(val(k))]])),
    neige_5cm: dispo.filter((d) => d.neige_cm >= 5).length,
    niveau_eleve: niveaux.filter((n) => n === "eleve").length,
  };
}

const decrire = (d) => ({ ...d, niveau_meteo: niveauMeteo(d), meteo: ligneMeteo(d) });

// points : [{nom, lat, lon, alt}], jours : ["AAAA-MM-JJ", ...]
// comparer : AROME, ICON et ECMWF côte à côte, dans le même appel ; chaque jour porte alors { modeles, synthese }
// modeles : identifiants de CATALOGUE, lus sur AWS sans passer par l'API ; chaque jour porte { modeles, consensus }
export async function previsions(points, jours, { comparer = false, modeles } = {}) {
  if (modeles?.length) return previsionsModeles(points, jours, modeles);
  const key = hash(JSON.stringify(["v3", comparer, points.map((p) => [p.lat, p.lon, p.alt]), jours, !!process.env.OPENMETEO_API_KEY]));
  const c = cacheGet(key);
  if (c) return { ...c, cache: true };
  let source, parPoint, echecOM;
  try {
    parPoint = await openMeteo(points, jours, comparer ? Object.keys(MODELES) : []);
    if (!comparer) parPoint = parPoint.map((js) => js.map((d) => d[""]));
    source = process.env.OPENMETEO_API_KEY ? "Open-Meteo (clé)" : "Open-Meteo";
  } catch (e) {
    echecOM = e;
    try {
      parPoint = await secoursAWS(points, jours, comparer);
      source = `${ATTRIBUTION} (secours)`;
    } catch (e1) {
      parPoint = [];
      try {
        for (const p of points) {
          const js = await metNo(p, jours);
          parPoint.push(comparer ? js.map((d) => ({ "MET Norway": d })) : js);
        }
      } catch (e2) {
        const aide = e.reseau && e2.reseau ? " Vérifie l'accès réseau de l'environnement cloud (voir README)." : "";
        throw new Error(`Aucune source de prévision. Open-Meteo : ${e.message} ; ${e1.message} ; MET Norway : ${e2.message}.${aide}`);
      }
      source = "MET Norway (secours)";
    }
  }
  const res = {
    source,
    erreur_open_meteo: echecOM?.message,
    points: points.map((p, i) => ({ ...p, jours: parPoint[i].map((d, k) =>
      comparer ? { jour: jours[k], synthese: synthese(d), modeles: Object.fromEntries(Object.entries(d).map(([m, x]) => [m, decrire(x)])) } : decrire(d)
    ) })),
  };
  cacheSet(key, res);
  return res;
}

async function previsionsModeles(points, jours, ids) {
  ids = Object.keys(CATALOGUE).filter((id) => ids.includes(id)); // sans doublon, dans l'ordre du catalogue
  const key = hash(JSON.stringify(["modeles1", ids, points.map((p) => [p.lat, p.lon, p.alt]), jours]));
  const c = cacheGet(key);
  if (c) return { ...c, points: c.points.map((x, i) => ({ ...x, nom: points[i].nom })), cache: true };
  const { res, erreurs } = await modelesAWS(points, jours, ids);
  const r = {
    source: ATTRIBUTION,
    erreurs,
    points: points.map((p, i) => ({ ...p, jours: jours.map((jour, k) => ({
      jour,
      consensus: consensus(res[i][k]),
      modeles: Object.fromEntries(Object.entries(res[i][k]).map(([id, d]) => [id, decrire(d)])),
    })) })),
  };
  // Un modèle en panne passagère ne doit pas manquer pendant 3 h
  if (!Object.keys(erreurs).length) cacheSet(key, r);
  return r;
}

// Texte : le consensus par lieu et par jour ; le détail par modèle seulement s'il reste court
const DETAIL_MAX = 4;
export function texteModeles(r) {
  const cas = r.points.flatMap((p) => p.jours.map((d) => [`${p.nom} (${p.alt} m) | ${d.jour}`, d]));
  const e = (d, k, u) => (d.consensus.etendue?.[k] ? `${d.consensus.etendue[k].join(" à ")} ${u}` : "-");
  const L = [
    `Source : ${r.source}${r.cache ? " (cache)" : ""}`,
    "Médiane des modèles (6 h-18 h), puis étendue du plus bas au plus haut.",
    "",
    "| Lieu | Jour | Modèles | Niveau | Médiane | Neige | Vent crête | Iso 0 °C | Neige ≥ 5 cm |",
    "|---|---|---|---|---|---|---|---|---|",
    ...cas.map(([lieu, d]) => {
      const c = d.consensus;
      if (!c.modeles) return `| ${lieu} | 0 | - | aucun modèle à cette échéance | | | | |`;
      return `| ${lieu} | ${c.modeles} | ${c.niveau_meteo} | ${c.meteo} | ${e(d, "neige_cm", "cm")} | ${e(d, "vent_crete_kmh", "km/h")} | ${e(d, "iso0_m", "m")} | ${c.neige_5cm}/${c.modeles} |`;
    }),
  ];
  if (cas.length <= DETAIL_MAX) {
    L.push("", "| Lieu | Jour | Modèle | Niveau | Météo |", "|---|---|---|---|---|");
    for (const [lieu, d] of cas) for (const [id, x] of Object.entries(d.modeles)) L.push(`| ${lieu} | ${CATALOGUE[id].nom}, ${CATALOGUE[id].org} (${String(CATALOGUE[id].km).replace(".", ",")} km) | ${x.niveau_meteo} | ${x.meteo} |`);
  } else L.push("", `Détail par modèle : ${DETAIL_MAX} couples lieu-jour au plus, ou format json.`);
  const ko = Object.entries(r.erreurs);
  if (ko.length) L.push("", `Modèles indisponibles : ${ko.map(([id, m]) => `${CATALOGUE[id].nom} (${m.slice(0, 60)})`).join(", ")}`);
  return L.join("\n");
}
