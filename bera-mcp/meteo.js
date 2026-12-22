// Prévisions météo montagne pour la routine : un appel groupé, cache disque, relance sur 429,
// secours MET Norway. Open-Meteo depuis le cloud partage son IP avec d'autres : sans clé il
// renvoie souvent 429, d'où OPENMETEO_API_KEY (customer-api) ou le repli sur api.met.no.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

// Point représentatif (crête typique ski de rando) par massif BERA des Alpes du Nord
export const POINTS_MASSIFS = {
  1: { lat: 46.25, lon: 6.65, alt: 2200 }, // Chablais
  2: { lat: 45.9, lon: 6.45, alt: 2300 }, // Aravis
  3: { lat: 45.92, lon: 6.87, alt: 2800 }, // Mont-Blanc
  4: { lat: 45.65, lon: 6.15, alt: 2000 }, // Bauges
  5: { lat: 45.7, lon: 6.6, alt: 2500 }, // Beaufortain
  6: { lat: 45.55, lon: 6.9, alt: 3000 }, // Haute-Tarentaise
  7: { lat: 45.35, lon: 5.8, alt: 1900 }, // Chartreuse
  8: { lat: 45.2, lon: 6.0, alt: 2600 }, // Belledonne
  9: { lat: 45.35, lon: 6.35, alt: 2600 }, // Maurienne
  10: { lat: 45.4, lon: 6.75, alt: 3000 }, // Vanoise
  11: { lat: 45.3, lon: 7.0, alt: 3000 }, // Haute-Maurienne
  12: { lat: 45.12, lon: 6.12, alt: 2800 }, // Grandes-Rousses
  14: { lat: 44.95, lon: 5.5, alt: 2000 }, // Vercors
  15: { lat: 44.95, lon: 6.3, alt: 3000 }, // Oisans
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

// --- Open-Meteo : un seul appel pour tous les points ---
const VARS_OM = ["temperature_2m", "precipitation", "snowfall", "cloud_cover", "wind_speed_10m", "wind_gusts_10m", "freezing_level_height", "wind_speed_700hPa"];
async function openMeteo(points, jours) {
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
  if (key) q.set("apikey", key);
  let j = await fetchJSON(`${base}?${q}`, { essais: key ? 3 : 2 });
  if (!Array.isArray(j)) j = [j];
  return j.map((loc) => {
    const H = loc.hourly;
    return jours.map((jour) => {
      const idx = H.time.map((t, i) => [t, i]).filter(([t]) => t.startsWith(jour) && +t.slice(11, 13) >= HEURES[0] && +t.slice(11, 13) <= HEURES[1]).map(([, i]) => i);
      const v = (n) => idx.map((i) => H[n][i]).filter((x) => x != null);
      const crete = v("wind_speed_700hPa").length ? v("wind_speed_700hPa") : v("wind_speed_10m");
      return {
        jour,
        t_min: r0(min(v("temperature_2m"))),
        t_max: r0(max(v("temperature_2m"))),
        nuages_pct: r0(moy(v("cloud_cover"))),
        precip_mm: r1(somme(v("precipitation"))),
        neige_cm: r1(somme(v("snowfall"))),
        vent_crete_kmh: r0(max(crete)),
        rafales_kmh: r0(max(v("wind_gusts_10m"))),
        iso0_m: r0(moy(v("freezing_level_height"))),
      };
    });
  });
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
    return {
      jour,
      t_min: r0(min(T)),
      t_max: r0(max(T)),
      nuages_pct: r0(moy(s.map((x) => x.i.cloud_area_fraction).filter((x) => x != null))),
      precip_mm: r1(precip),
      neige_cm: tm != null && tm < 1 ? r1(precip) : 0, // ~1 cm par mm sous 1 °C
      vent_crete_kmh: r0(max(s.map((x) => x.i.wind_speed * 3.6).filter((x) => !isNaN(x)))),
      rafales_kmh: r0(max(s.map((x) => (x.i.wind_speed_of_gust ?? NaN) * 3.6).filter((x) => !isNaN(x)))),
      iso0_m: tm == null ? null : r0(p.alt + tm / 0.0065), // gradient standard 6,5 °C/km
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
  if (d.t_min == null) return "pas de prévision pour ce jour";
  const ciel = d.precip_mm >= 1 ? (d.neige_cm >= 1 ? `neige ${d.neige_cm} cm` : `pluie ${d.precip_mm} mm`) : d.nuages_pct >= 70 ? "couvert" : d.nuages_pct >= 30 ? "nuageux" : "beau";
  return `${ciel}, vent crête ${d.vent_crete_kmh ?? "?"} km/h${d.rafales_kmh != null ? ` (rafales ${d.rafales_kmh})` : ""}, iso 0 °C ${d.iso0_m ?? "?"} m, T ${d.t_min}/${d.t_max} °C`;
}

// points : [{nom, lat, lon, alt}], jours : ["AAAA-MM-JJ", ...]
export async function previsions(points, jours) {
  const key = hash(JSON.stringify([points.map((p) => [p.lat, p.lon, p.alt]), jours, !!process.env.OPENMETEO_API_KEY]));
  const c = cacheGet(key);
  if (c) return { ...c, cache: true };
  let source, parPoint, echecOM;
  try {
    parPoint = await openMeteo(points, jours);
    source = process.env.OPENMETEO_API_KEY ? "Open-Meteo (clé)" : "Open-Meteo";
  } catch (e) {
    echecOM = e;
    parPoint = [];
    try {
      for (const p of points) parPoint.push(await metNo(p, jours));
    } catch (e2) {
      const aide = e.reseau && e2.reseau ? " Vérifie l'accès réseau de l'environnement cloud (voir README)." : "";
      throw new Error(`Aucune source de prévision. Open-Meteo : ${e.message} ; MET Norway : ${e2.message}.${aide}`);
    }
    source = "MET Norway (secours)";
  }
  const res = {
    source,
    erreur_open_meteo: echecOM?.message,
    points: points.map((p, i) => ({ ...p, jours: parPoint[i].map((d) => ({ ...d, niveau_meteo: niveauMeteo(d), meteo: ligneMeteo(d) })) })),
  };
  cacheSet(key, res);
  return res;
}
