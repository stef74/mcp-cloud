// Observations des stations Météo-France (API DPObs v2 et DPPaquetObs v2) :
// stations d'altitude, Nivôse, sites des stations de ski (_SAPC).
import { getMF } from "./api.js";

const API_OBS = "Données Publiques Observation (DPObs)";
const API_PAQ = "Paquet Observations (DPPaquetObs)";

const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

// Département d'une station (les identifiants commencent par le n° INSEE de la commune)
export function deptStation(id) {
  const d = id.slice(0, 2);
  if (d !== "20") return [d];
  return ["2A", "2B"]; // Corse : on ne sait pas trancher sur l'identifiant seul
}

export async function listeStations() {
  const csv = await getMF("/DPObs/v2/liste-stations", { ttlMin: 24 * 60, api: API_OBS });
  const [, ...lignes] = csv.trim().split(/\r?\n/);
  return lignes
    .map((l) => l.split(";"))
    .filter((c) => c.length >= 6)
    .map(([id, omm, nom, lat, lon, alt, ouverture, pack]) => ({ id, nom, lat: +lat, lon: +lon, alt: +alt, pack }));
}

function distanceKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Sélection de stations selon les critères donnés (cumulatifs)
export async function choisirStations({ stations, departements, lat, lon, rayon_km, altitude_min, nivose, max = 15 }) {
  let liste = await listeStations();
  if (stations?.length) {
    const voulues = stations.map(String);
    const trouvees = [];
    for (const q of voulues) {
      const hit = /^\d{8}$/.test(q) ? liste.filter((s) => s.id === q) : liste.filter((s) => norm(s.nom).includes(norm(q)));
      if (!hit.length) throw new Error(`Station introuvable : « ${q} ». Utilise meteo_stations pour chercher.`);
      trouvees.push(...hit);
    }
    liste = [...new Map(trouvees.map((s) => [s.id, s])).values()];
  }
  if (departements?.length) {
    const ds = departements.map((d) => String(d).padStart(2, "0").toUpperCase());
    liste = liste.filter((s) => deptStation(s.id).some((d) => ds.includes(d)));
  }
  if (lat != null && lon != null) {
    const r = rayon_km ?? 20;
    liste = liste.map((s) => ({ ...s, dist: distanceKm({ lat, lon }, s) })).filter((s) => s.dist <= r);
  }
  if (altitude_min != null) liste = liste.filter((s) => s.alt >= altitude_min);
  if (nivose) liste = liste.filter((s) => /NIVOSE/.test(s.nom));
  liste.sort((a, b) => (a.dist != null ? a.dist - b.dist : b.alt - a.alt));
  return { stations: liste.slice(0, max), total: liste.length };
}

async function paquetHoraire(dept) {
  // L'API refuse les n° de département avec zéro initial (05, 04, 06 → 400)
  const id = /^0\d$/.test(dept) ? dept.slice(1) : dept;
  return JSON.parse(await getMF(`/DPPaquetObs/v2/paquet/horaire?id-departement=${id}&format=json`, { ttlMin: 20, api: API_PAQ }));
}

async function dernierRelevé6m(id) {
  const j = JSON.parse(await getMF(`/DPObs/v2/station/infrahoraire-6m?id_station=${id}&format=json`, { ttlMin: 5, api: API_OBS }));
  return Array.isArray(j) ? j[0] : null;
}

// Séries horaires (≈ 5 derniers jours) des stations demandées, triées dans le temps
export async function series(stations) {
  const depts = [...new Set(stations.flatMap((s) => deptStation(s.id)))];
  const paquets = await Promise.all(depts.map((d) => paquetHoraire(d).catch((e) => (d === "2A" || d === "2B" ? [] : Promise.reject(e)))));
  const parId = new Map();
  for (const r of paquets.flat()) {
    if (!parId.has(r.geo_id_insee)) parId.set(r.geo_id_insee, []);
    parId.get(r.geo_id_insee).push(r);
  }
  for (const v of parId.values()) v.sort((a, b) => a.validity_time.localeCompare(b.validity_time));
  return parId;
}

// --- mise en forme ---
const C = (k) => (k == null ? null : Math.round((k - 273.15) * 10) / 10);
const KMH = (ms) => (ms == null ? null : Math.round(ms * 3.6));
const ROSE = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
const dir = (d) => (d == null ? "" : ROSE[Math.round(d / 22.5) % 16]);
const heure = (iso) =>
  new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const v = (x, u) => (x == null ? "–" : `${x}${u}`);

export function resumeStation(s, horaires, dernier, heures) {
  const fin = Date.now();
  const debut = fin - heures * 3600 * 1000;
  const fen = horaires.filter((r) => Date.parse(r.validity_time) >= debut);
  const last = dernier && (!horaires.length || dernier.validity_time >= horaires.at(-1).validity_time) ? dernier : horaires.at(-1);
  const out = { id: s.id, nom: s.nom, alt: s.alt, dist_km: s.dist != null ? Math.round(s.dist) : undefined };
  if (!last) return { ...out, absent: true };
  out.derniere = {
    heure: last.validity_time,
    t: C(last.t),
    hr: last.u ?? null,
    vent_dir: dir(last.dd),
    vent_kmh: KMH(last.ff),
    rafale_kmh: KMH(last.raf10 ?? last.raf),
    neige_cm: last.sss != null ? Math.round(last.sss * 100) : null,
  };
  if (fen.length) {
    const ts = fen.flatMap((r) => [r.t, r.tn, r.tx]).filter((x) => x != null);
    const raf = fen.filter((r) => r.raf != null).sort((a, b) => b.raf - a.raf)[0];
    const rr = fen.map((r) => r.rr1).filter((x) => x != null);
    const neige = fen.map((r) => r.sss).filter((x) => x != null);
    out.periode = {
      heures,
      tmin: ts.length ? C(Math.min(...ts)) : null,
      tmax: ts.length ? C(Math.max(...ts)) : null,
      rafale_max_kmh: raf ? KMH(raf.raf) : null,
      rafale_max_dir: raf ? dir(raf.ddraf) : null,
      rafale_max_heure: raf?.validity_time ?? null,
      pluie_mm: rr.length ? Math.round(rr.reduce((a, b) => a + b, 0) * 10) / 10 : null,
      neige_debut_cm: neige.length ? Math.round(neige[0] * 100) : null,
      neige_fin_cm: neige.length ? Math.round(neige.at(-1) * 100) : null,
      neige_max_cm: neige.length ? Math.round(Math.max(...neige) * 100) : null,
    };
  }
  return out;
}

export function texteResume(r) {
  const tete = `**${r.nom}** (${r.alt} m, ${r.id}${r.dist_km != null ? `, ${r.dist_km} km` : ""})`;
  if (r.absent) return `${tete} : aucune donnée reçue sur la période.`;
  const d = r.derniere;
  const l1 = `${tete} — ${heure(d.heure)} : ${v(d.t, " °C")}, vent ${[d.vent_dir, v(d.vent_kmh, " km/h")].filter(Boolean).join(" ")}, rafales ${v(d.rafale_kmh, " km/h")}, HR ${v(d.hr, " %")}${d.neige_cm != null ? `, neige au sol ${d.neige_cm} cm` : ""}`;
  const p = r.periode;
  if (!p) return l1;
  const neige =
    p.neige_fin_cm != null ? `, neige ${p.neige_debut_cm} → ${p.neige_fin_cm} cm (${p.neige_fin_cm - p.neige_debut_cm >= 0 ? "+" : ""}${p.neige_fin_cm - p.neige_debut_cm})` : "";
  const l2 = `  ${p.heures} h : T ${v(p.tmin, "")} / ${v(p.tmax, " °C")}, rafale max ${p.rafale_max_kmh != null ? `${p.rafale_max_dir} ${p.rafale_max_kmh} km/h (${heure(p.rafale_max_heure)})` : "–"}${p.pluie_mm != null ? `, précip. ${p.pluie_mm} mm` : ""}${neige}`;
  return `${l1}\n${l2}`;
}

export function tableauHoraire(s, horaires, heures) {
  const debut = Date.now() - heures * 3600 * 1000;
  const lignes = horaires
    .filter((r) => Date.parse(r.validity_time) >= debut)
    .map((r) => `| ${heure(r.validity_time)} | ${v(C(r.t), "")} | ${v(r.u, "")} | ${dir(r.dd)} ${v(KMH(r.ff), "")} | ${dir(r.ddraf)} ${v(KMH(r.raf), "")} | ${v(r.rr1, "")} | ${r.sss != null ? Math.round(r.sss * 100) : "–"} |`);
  return [`**${s.nom}** (${s.alt} m)`, "| Heure | T °C | HR % | Vent km/h | Rafale km/h | Précip. mm | Neige cm |", "|---|---|---|---|---|---|---|", ...lignes].join("\n");
}

export { dernierRelevé6m };
