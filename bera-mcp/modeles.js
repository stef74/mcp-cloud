// Modèles météo lus directement dans les fichiers publics d'Open-Meteo sur AWS (Open Data, CC BY 4.0) :
// ni clé, ni compte, ni quota annoncé, contrairement à l'API (10 000 appels/jour par IP, partagée dans le cloud).
// Chaque lecture ne prend que les quelques Ko utiles d'un fichier de plusieurs centaines de Mo.
// Format et organisation : https://github.com/open-meteo/open-data
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = "https://openmeteo.s3.amazonaws.com/data/";
const DIR = join(tmpdir(), "bera-mcp-modeles");
export const ATTRIBUTION = "Données Open-Meteo sur AWS Open Data (CC BY 4.0) et services météo nationaux";

// surface / altitude / nuages / rafales : dossiers où lire chaque groupe de variables (rafales null = non fournies).
// uv : vent stocké en composantes (sinon en vitesse). niveaux : températures disponibles en altitude (hPa).
const N4 = [850, 800, 700, 600], N3 = [850, 700, 600];
export const CATALOGUE = {
  arome: { nom: "AROME", org: "Météo-France", km: 1.3, surface: "meteofrance_arome_france_hd", altitude: "meteofrance_arome_france0025", nuages: "meteofrance_arome_france0025", uv: true, niveaux: N4 },
  icon_ch1: { nom: "ICON-CH1", org: "MétéoSuisse", km: 1, surface: "meteoswiss_icon_ch1", iso0: true },
  icon_ch2: { nom: "ICON-CH2", org: "MétéoSuisse", km: 2, surface: "meteoswiss_icon_ch2", iso0: true },
  icon_2i: { nom: "ICON-2I", org: "ItaliaMeteo", km: 2, surface: "italia_meteo_arpae_icon_2i", altitude: "italia_meteo_arpae_icon_2i", niveaux: [850, 700] },
  icon_d2: { nom: "ICON-D2", org: "DWD", km: 2, surface: "dwd_icon_d2_native", altitude: "dwd_icon_d2_native", uv: true, niveaux: N3 },
  aladin: { nom: "ALADIN", org: "CHMI", km: 2.3, surface: "chmi_aladin_central_europe_2km", altitude: "chmi_aladin_central_europe_2km", uv: true, niveaux: N4 },
  claef: { nom: "C-LAEF", org: "GeoSphere Austria", km: 2.5, surface: "geosphere_claef_austria", altitude: "geosphere_claef_austria", uv: true, niveaux: N4 },
  harmonie: { nom: "HARMONIE", org: "DMI et KNMI", km: 2, surface: "dmi_harmonie_arome_europe", altitude: "knmi_harmonie_arome_europe", niveaux: [850, 700] },
  icon_eu: { nom: "ICON-EU", org: "DWD", km: 7, surface: "dwd_icon_eu_native", altitude: "dwd_icon_eu_native", uv: true, niveaux: N4 },
  ecmwf: { nom: "ECMWF IFS", org: "ECMWF", km: 9, surface: "ecmwf_ifs", altitude: "ecmwf_ifs025", uv: true, niveaux: N3 },
  ukmo: { nom: "UKMO", org: "Met Office", km: 10, surface: "ukmo_global_deterministic_10km", altitude: "ukmo_global_deterministic_10km", niveaux: N4 },
  arpege: { nom: "ARPEGE", org: "Météo-France", km: 11, surface: "meteofrance_arpege_europe", altitude: "meteofrance_arpege_europe", uv: true, niveaux: N4 },
  icon: { nom: "ICON", org: "DWD", km: 13, surface: "dwd_icon_global_native", altitude: "dwd_icon_global_native", uv: true, niveaux: N4 },
  gfs: { nom: "GFS", org: "NOAA", km: 13, surface: "ncep_gfs013", altitude: "ncep_gfs025", rafales: "ncep_gfs025", uv: true, niveaux: N4 },
  cma: { nom: "GRAPES", org: "CMA", km: 14, surface: "cma_grapes_global", altitude: "cma_grapes_global", uv: true, niveaux: N4 },
  gem: { nom: "GEM", org: "Environnement Canada", km: 15, surface: "cmc_gem_gdps_15km", altitude: "cmc_gem_gdps_15km_upper_level", niveaux: N4 },
  aifs: { nom: "AIFS (IA)", org: "ECMWF", km: 25, surface: "ecmwf_aifs025_single", altitude: "ecmwf_aifs025_single", rafales: null, uv: true, niveaux: N3 },
  aigfs: { nom: "AIGFS (IA)", org: "NOAA", km: 25, surface: "ncep_aigfs025", altitude: "ncep_aigfs025", rafales: null, uv: true, niveaux: N3 },
  jma: { nom: "GSM", org: "JMA", km: 55, surface: "jma_gsm", altitude: "jma_gsm", rafales: null, uv: true, niveaux: N3 },
};

// --- Projections et grilles ---
const RAD = Math.PI / 180;
export function lireGrille(wkt) {
  if (/ICON Native/.test(wkt)) return { type: "icon" };
  if (/Reduced Gaussian/.test(wkt)) return { type: "o1280" };
  const bbox = wkt.match(/BBOX\[([^\]]+)\]/)?.[1].split(",").map(Number);
  if (!bbox) throw new Error("grille inconnue");
  const par = (n) => Number(wkt.match(new RegExp(`"${n}",\\s*(-?[\\d.]+)`))?.[1]);
  let proj = (lat, lon) => [lon, lat], km = 111; // km par unité de la projection (degré ou mètre)
  if (/Rotated/.test(wkt)) {
    const p = par("o_lat_p") * RAD, l0 = par("lon_0");
    proj = (lat, lon) => {
      const f = lat * RAD, l = (lon - l0) * RAD;
      return [
        Math.atan2(Math.cos(f) * Math.sin(l), Math.sin(p) * Math.cos(f) * Math.cos(l) + Math.cos(p) * Math.sin(f)) / RAD,
        Math.asin(Math.sin(p) * Math.sin(f) - Math.cos(p) * Math.cos(f) * Math.cos(l)) / RAD,
      ];
    };
  } else if (/Lambert Conic/.test(wkt)) {
    const f1 = par("Latitude of 1st standard parallel") * RAD, f2 = par("Latitude of 2nd standard parallel") * RAD;
    const f0 = par("Latitude of false origin") * RAD, l0 = par("Longitude of false origin");
    const t = (f) => Math.tan(Math.PI / 4 + f / 2);
    const n = Math.abs(f1 - f2) < 1e-9 ? Math.sin(f1) : Math.log(Math.cos(f1) / Math.cos(f2)) / Math.log(t(f2) / t(f1));
    const F = (Math.cos(f1) * t(f1) ** n) / n, r = (f) => (6371229 * F) / t(f) ** n;
    km = 0.001;
    proj = (lat, lon) => {
      const a = n * ((((lon - l0 + 540) % 360) + 360) % 360 - 180) * RAD, q = r(lat * RAD);
      return [q * Math.sin(a), r(f0) - q * Math.cos(a)];
    };
  } else if (/^PROJCRS/.test(wkt)) throw new Error("projection non gérée");
  return { type: "reguliere", km, proj, so: proj(bbox[0], bbox[1]), ne: proj(bbox[2], bbox[3]) };
}

// Cellules candidates autour d'un point : [ligne, colonne, distance en km], la plus proche en tête ; [] = hors du domaine
export function cellules(g, ny, nx, lat, lon) {
  if (g.type === "o1280") {
    const L = 1280, dy = 180 / (2 * L + 0.5);
    const y0 = Math.round(L - 1 - (lat - dy / 2) / dy);
    const out = [];
    for (const y of [y0, y0 - 1, y0 + 1]) {
      if (y < 0 || y >= 2 * L) continue;
      const n = y < L ? 20 + 4 * y : 20 + 4 * (2 * L - 1 - y);
      const debut = y < L ? 2 * y * y + 18 * y : nx - (2 * (2 * L - y) ** 2 + 18 * (2 * L - y));
      const x0 = Math.round((((lon + 360) % 360) * n) / 360);
      for (const dx of [0, -1, 1]) {
        const x = (x0 + dx + n) % n, dlat = (L - 1 - y) * dy + dy / 2 - lat, dlon = (((x * 360) / n - lon + 540) % 360) - 180;
        out.push([0, debut + x, 111 * Math.hypot(dlat, dlon)]);
      }
    }
    return out;
  }
  const [x, y] = g.proj(lat, lon);
  const fx = ((x - g.so[0]) / (g.ne[0] - g.so[0])) * (nx - 1), fy = ((y - g.so[1]) / (g.ne[1] - g.so[1])) * (ny - 1);
  const cx = Math.round(fx), cy = Math.round(fy);
  if (!(cx >= 0 && cy >= 0 && cx < nx && cy < ny)) return [];
  const out = [];
  const kmx = ((g.ne[0] - g.so[0]) / (nx - 1)) * g.km, kmy = ((g.ne[1] - g.so[1]) / (ny - 1)) * g.km;
  for (const y of [cy, cy - 1, cy + 1]) for (const x of [cx, cx - 1, cx + 1]) if (y >= 0 && y < ny && x >= 0 && x < nx) out.push([y, x, Math.hypot((x - fx) * kmx, (y - fy) * kmy)]);
  return out;
}

// Même règle que l'API Open-Meteo : la cellule la plus proche si son altitude convient à 100 m près, sinon la voisine
// qui s'en approche le plus, à condition de gagner 30 m par km d'éloignement. Altitude <= -999 : mer.
export function choisirCellule(cells, alts, alt) {
  if (!cells.length) return null;
  const ecart = (i) => (Number.isFinite(alts[i]) && alts[i] > -999 ? Math.abs(alts[i] - alt) : Infinity);
  let k = 0, mini = ecart(0);
  if (mini > 100) cells.forEach((c, i) => {
    const d = ecart(i) + 30 * c[2];
    if (d < mini && c[2] < 50) [k, mini] = [i, d];
  });
  if (mini > 1500) k = 0;
  return { cell: cells[k], alt: ecart(k) === Infinity ? null : alts[k] };
}

// --- Séries : du pas natif (1, 3 ou 6 h) à l'heure ---
// serie : Map(instant en s -> valeur). Un cumul couvre le pas qui précède : il est réparti sur ses heures.
export function auxHeures(serie, dt, heures, cumul) {
  const v = (t) => { const x = serie.get(t); return Number.isFinite(x) ? x : null; };
  return heures.map((t) => {
    const b = Math.ceil(t / dt) * dt;
    if (cumul) { const x = v(b); return x == null ? null : (x * 3600) / dt; }
    if (b === t) return v(t);
    const x0 = v(b - dt), x1 = v(b);
    return x0 == null || x1 == null ? null : x0 + ((x1 - x0) * (t - b + dt)) / dt;
  });
}

// --- Accès aux fichiers ---
let enCours = 0;
const file = [];
export async function requete(url, options) {
  while (enCours >= 100) await new Promise((r) => file.push(r));
  enCours++;
  try {
    for (let i = 0; ; i++) {
      try {
        const res = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
        if (res.status < 500 && res.status !== 429) return { status: res.status, headers: res.headers, corps: res.ok ? new Uint8Array(await res.arrayBuffer()) : null };
        if (i === 2) throw new Error(`HTTP ${res.status}`);
      } catch (e) {
        if (i === 2) throw new Error(`${new URL(url).hostname} : ${e.cause?.code || e.message}`, { cause: e });
      }
      await new Promise((r) => setTimeout(r, 400 * 2 ** i));
    }
  } finally {
    enCours--;
    file.shift()?.();
  }
}

// Lecture par plages ; l'etag garantit qu'un fichier remplacé en cours de route n'est pas lu à moitié
export class Distant {
  constructor(url) { this.url = url; }
  async count() {
    const r = await requete(this.url, { method: "HEAD" });
    if (r.status !== 200) throw Object.assign(new Error(`HTTP ${r.status} ${this.url.slice(BASE.length)}`), { absent: r.status === 404 });
    this.etag = r.headers.get("etag");
    return Number(r.headers.get("content-length"));
  }
  async getBytes(debut, taille) {
    const r = await requete(this.url, { headers: { Range: `bytes=${debut}-${debut + taille - 1}`, ...(this.etag && { "If-Match": this.etag }) } });
    if (r.status === 412) throw Object.assign(new Error("fichier mis à jour pendant la lecture"), { remplace: true });
    if (r.status !== 206 || r.corps?.length !== taille) throw new Error(`lecture partielle refusée (HTTP ${r.status})`);
    return r.corps;
  }
  async close() {}
}

// Fichier lu en entier, pour les coordonnées ICON
class EnMemoire {
  constructor(url) { this.url = url; }
  async count() {
    const r = await requete(this.url);
    if (!r.corps) throw new Error(`HTTP ${r.status} ${this.url.slice(BASE.length)}`);
    return (this.octets = r.corps).length;
  }
  async getBytes(debut, taille) { return this.octets.slice(debut, debut + taille); }
  async close() {}
}

let lib;
async function ouvrir(chemin, Source = Distant) {
  lib ??= import("@openmeteo/file-reader");
  const { OmFileReader, OmDataType } = await lib;
  const r = await OmFileReader.create(new Source(new URL(chemin, BASE).href)); // « /data_run/… » : depuis la racine
  return { dims: r.getDimensions(), lire: (ranges) => r.read({ type: OmDataType.FloatArray, ranges: ranges.map(([start, end]) => ({ start, end })) }), enfant: (nom) => r.getChildByName(nom), fermer: () => r.dispose() };
}
export async function avecFichier(chemin, fn, Source) {
  for (let i = 0; ; i++) {
    let f;
    try {
      f = await ouvrir(chemin, Source);
      return await fn(f);
    } catch (e) {
      if (!e.remplace || i === 2) throw e;
    } finally {
      f?.fermer();
    }
  }
}

// Méta-données d'un jeu, relues au plus toutes les 10 min
const metas = new Map();
function meta(jeu) {
  const m = metas.get(jeu);
  if (m && Date.now() - m.t < 600e3) return m.p;
  const p = requete(`${BASE}${jeu}/static/meta.json`).then((r) => {
    if (!r.corps) throw new Error(`HTTP ${r.status} ${jeu}`);
    const j = JSON.parse(new TextDecoder().decode(r.corps));
    return { dt: j.temporal_resolution_seconds, bloc: j.chunk_time_length, fin: j.data_end_time, run: j.last_run_initialisation_time, grille: lireGrille(j.crs_wkt) };
  });
  p.catch(() => metas.delete(jeu));
  metas.set(jeu, { t: Date.now(), p });
  return p;
}

// Grille triangulaire d'ICON : les coordonnées (3 à 18 Mo) ne sont lues qu'une fois par point, puis gardées sur disque
const coords = new Map();
async function cellulesIcon(jeu, lat, lon) {
  const f = join(DIR, `${jeu}_${lat}_${lon}.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  if (!coords.has(jeu)) {
    const p = lireCoordonnees(jeu);
    p.catch(() => coords.delete(jeu));
    coords.set(jeu, p);
  }
  const { lats, lons } = await coords.get(jeu);
  const c = Math.cos(lat * RAD), top = [];
  for (let i = 0; i < lats.length; i++) {
    const d = (lats[i] - lat) ** 2 + ((lons[i] - lon) * c) ** 2;
    if (top.length < 9 || d < top[top.length - 1][0]) {
      top.push([d, i]);
      top.sort((a, b) => a[0] - b[0]);
      if (top.length > 9) top.pop();
    }
  }
  // Hors du domaine si la cellule la plus proche est à plus de ~0,2°
  const out = top[0][0] > 0.04 ? [] : top.map(([d, i]) => [0, i, 111 * Math.sqrt(d)]);
  mkdirSync(DIR, { recursive: true });
  writeFileSync(f, JSON.stringify(out));
  return out;
}
const lireCoordonnees = (jeu) =>
  avecFichier(`${jeu}/static/coordinates.om`, async (f) => {
    const { OmDataType } = await lib;
    const col = async (nom) => {
      const c = await f.enfant(nom);
      return c.read({ type: OmDataType.FloatArray, ranges: c.getDimensions().map((end) => ({ start: 0, end })) });
    };
    return { lats: await col("lat"), lons: await col("lon") };
  }, EnMemoire);

// Jeux publiés sans relief (ou avec un relief périmé, pour AIFS) : celui d'un jeu de même grille, comme l'API
const RELIEF = { ecmwf_aifs025_single: "ecmwf_ifs025", ncep_aigfs025: "ncep_gfs025", cmc_gem_gdps_15km_upper_level: "cmc_gem_gdps_15km" };

// Cellule retenue pour un point : { cell, alt } ou null hors du domaine
const choix = new Map(), reliefs = new Map();
export function cellule(jeu0, p) {
  const jeu = RELIEF[jeu0] ?? jeu0;
  const k = [jeu, p.lat, p.lon, p.alt].join("_");
  if (!choix.has(k)) {
    const c = (async () => {
      const f = join(DIR, `${k}_choix.json`);
      if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
      const { grille } = await meta(jeu);
      if (!reliefs.has(jeu)) {
        const h = ouvrir(`${jeu}/static/HSURF.om`, EnMemoire); // 0,3 à 2,5 Mo, lu une fois
        h.catch(() => reliefs.delete(jeu));
        reliefs.set(jeu, h);
      }
      const h = await reliefs.get(jeu);
      const cells = grille.type === "icon" ? await cellulesIcon(jeu, p.lat, p.lon) : cellules(grille, h.dims[0], h.dims[1], p.lat, p.lon);
      const alts = await Promise.all(cells.map(async ([y, x]) => (await h.lire([[y, y + 1], [x, x + 1]]))[0]));
      const r = choisirCellule(cells, alts, p.alt);
      mkdirSync(DIR, { recursive: true });
      writeFileSync(f, JSON.stringify(r));
      return r;
    })();
    c.catch(() => choix.delete(k));
    choix.set(k, c);
  }
  return choix.get(k);
}

// Valeurs d'une variable, aux heures demandées, pour chaque point (null hors du domaine)
async function variable(jeu, nom, points, heures, { cumul = false } = {}) {
  const m = await meta(jeu);
  const cells = await Promise.all(points.map((p) => cellule(jeu, p)));
  if (!cells.some(Boolean)) return points.map(() => null);
  if (heures[0] > m.fin) return cells.map((x) => x && { v: heures.map(() => null), alt: x.alt });
  const pas = (t) => Math.floor(t / m.dt);
  const a = pas(heures[0]), b = pas(Math.min(heures[heures.length - 1], m.fin)) + 1;
  const series = points.map(() => new Map());
  const blocs = [];
  for (let c = Math.floor(a / m.bloc); c <= Math.floor(b / m.bloc); c++) blocs.push(c);
  await Promise.all(blocs.map((c) =>
    avecFichier(`${jeu}/${nom}/chunk_${c}.om`, (f) => {
      const i0 = Math.max(0, a - c * m.bloc), i1 = Math.min(m.bloc, b - c * m.bloc + 1);
      return Promise.all(cells.map(async (x, k) => {
        if (!x) return;
        const v = await f.lire([[x.cell[0], x.cell[0] + 1], [x.cell[1], x.cell[1] + 1], [i0, i1]]);
        v.forEach((y, j) => series[k].set((c * m.bloc + i0 + j) * m.dt, y));
      }));
    }).catch((e) => { if (!e.absent) throw e; }) // bloc pas encore publié : heures manquantes
  ));
  return points.map((_, k) => cells[k] && { v: auxHeures(series[k], m.dt, heures, cumul), alt: cells[k].alt });
}

// Un modèle pour tous les points : { run, points: [colonnes horaires au format de l'API, ou null hors du domaine] }
export async function lireModele(id, points, heures) {
  const M = CATALOGUE[id];
  const m = await meta(M.surface);
  const lire = (jeu, nom, o) => variable(jeu, nom, points, heures, o);
  const [t2, precip, nuages, rafales, iso, u, w, ...niveaux] = await Promise.all([
    lire(M.surface, "temperature_2m"),
    lire(M.surface, "precipitation", { cumul: true }),
    lire(M.nuages ?? M.surface, "cloud_cover"),
    M.rafales === null ? null : lire(M.rafales ?? M.surface, "wind_gusts_10m"),
    M.iso0 ? lire(M.surface, "freezing_level_height") : null,
    M.altitude ? lire(M.altitude, M.uv ? "wind_u_component_700hPa" : "wind_speed_700hPa") : null,
    M.altitude && M.uv ? lire(M.altitude, "wind_v_component_700hPa") : null,
    ...(M.niveaux ?? []).flatMap((l) => [lire(M.altitude, `temperature_${l}hPa`), lire(M.altitude, `geopotential_height_${l}hPa`)]),
  ]);
  return {
    run: m.run,
    points: points.map((p, k) => {
      if (!t2[k]) return null;
      // Gradient standard 6,5 °C/km entre l'altitude de la cellule et celle du point
      const corr = t2[k].alt == null || p.alt == null ? 0 : (t2[k].alt - p.alt) * 0.0065;
      const H = {
        temperature_2m: t2[k].v.map((x) => (x == null ? null : x + corr)),
        precipitation: precip[k]?.v,
        cloud_cover: nuages[k]?.v,
        wind_gusts_10m: rafales?.[k]?.v.map((x) => (x == null ? null : x * 3.6)),
        freezing_level_height: iso?.[k]?.v,
        wind_speed_700hPa: u?.[k]?.v.map((x, i) => {
          const y = w ? w[k]?.v[i] : 0;
          return x == null || y == null ? null : Math.hypot(x, y) * 3.6;
        }),
      };
      (M.niveaux ?? []).forEach((l, i) => {
        H[`temperature_${l}hPa`] = niveaux[2 * i][k]?.v;
        H[`geopotential_height_${l}hPa`] = niveaux[2 * i + 1][k]?.v.map((x) => (x != null && x < 1000 ? x * 10 : x)); // JMA : en décamètres
      });
      return H;
    }),
  };
}
