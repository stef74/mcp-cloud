#!/usr/bin/env node
// Collecte quotidienne pour savoir quel modèle croire : prévisions du passage de 12 h UTC (échéances J+1 et J+3)
// et mesures des stations Météo-France, une fois par jour, sans clé.
//   node scripts/fiabilite-collecte.mjs <dossier> [jours=88]
// <dossier>/prev/AAAA-MM-JJ.json.gz (jour du calcul), <dossier>/obs/AAAA-MM-JJ.json.gz (jour mesuré), stations.json, classement.json
// Sources : data_run d'Open-Meteo sur AWS (3 mois gardés, CC BY 4.0) et données horaires Météo-France sur data.gouv.fr.
import { createInterface } from "node:readline";
import { createGunzip, gunzipSync, gzipSync } from "node:zlib";
import { Readable } from "node:stream";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOGUE, Distant, avecFichier, cellule, requete } from "../modeles.js";
import { cible, classer, HORIZONS } from "../fiabilite.js";

const DEPTS = ["74", "73", "38", "26", "05", "04", "06", "64", "65", "31", "09", "66"];
// Corse absente : pas de point météo par massif (POINTS_MASSIFS)
const ALT_MIN = 900, H = 3600e3, J = 24 * H;
const [dossier, nb = "88"] = process.argv.slice(2);
if (!dossier) throw new Error("usage : fiabilite-collecte.mjs <dossier> [jours]");
for (const d of ["prev", "obs"]) mkdirSync(join(dossier, d), { recursive: true });
const jour = (t) => new Date(t).toISOString().slice(0, 10);
const ecrire = (f, x) => writeFileSync(join(dossier, f), f.endsWith(".gz") ? gzipSync(JSON.stringify(x)) : JSON.stringify(x));
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);
const auj = Date.parse(jour(Date.now()));
const jours = Array.from({ length: Number(nb) }, (_, i) => jour(auj - (i + 1) * J)).reverse();

// --- Mesures ---
// Journée « ski » : 18 h UTC la veille -> 18 h UTC. [T 6 h, T 12 h, T 18 h (°C), précipitations 24 h (mm), rafale max 6-18 h (km/h)]
async function mesures(voulus) {
  const meta = JSON.parse(new TextDecoder().decode((await requete("https://www.data.gouv.fr/api/1/datasets/donnees-climatologiques-de-base-horaires/")).corps));
  const urls = DEPTS.map((d) => meta.resources.find((r) => r.url.includes(`/H_${d}_latest-`))?.url);
  const stations = {}, brut = {};
  const debut = Date.parse(voulus[0]) - 6 * H, set = new Set(voulus);
  for (const [i, url] of urls.entries()) {
    if (!url) { console.error(`Pas de fichier de mesures pour le ${DEPTS[i]}`); continue; }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Mesures ${DEPTS[i]} : HTTP ${res.status}`);
    let k;
    for await (const l of createInterface({ input: Readable.fromWeb(res.body).pipe(createGunzip()) })) {
      const c = l.split(";");
      if (!k) { k = Object.fromEntries(c.map((x, n) => [x.trim(), n])); continue; }
      const h = c[k.AAAAMMJJHH], alt = Number(c[k.ALTI]);
      const t = Date.UTC(h.slice(0, 4), h.slice(4, 6) - 1, h.slice(6, 8), h.slice(8, 10));
      if (!(alt >= ALT_MIN) || t <= debut) continue;
      const lu = (v) => (c[k[v]] === "" || c[k[`Q${v}`]] === "2" ? null : Number(c[k[v]])); // 2 = valeur jugée douteuse
      const j = jour(t + 6 * H - 1); // 18 h UTC exclu -> 18 h UTC inclus
      if (!set.has(j)) continue;
      const id = c[k.NUM_POSTE];
      const x = [lu("T"), lu("RR1"), lu("FXI")];
      if (x.every((y) => y == null)) continue; // poste manuel, neige seule
      stations[id] = { nom: c[k.NOM_USUEL], lat: +c[k.LAT], lon: +c[k.LON], alt };
      ((brut[j] ??= {})[id] ??= []).push([new Date(t).getUTCHours(), ...x]);
    }
  }
  const obs = {};
  for (const [j, ids] of Object.entries(brut)) for (const [id, l] of Object.entries(ids)) {
    const serie = (n, f = () => true) => l.filter((x) => x[n] != null && f(x[0])).map((x) => x[n]);
    const fige = (v) => v.length > 5 && v.every((x) => x === v[0]); // capteur givré ou bloqué
    const T = serie(1), P = serie(2), V = serie(3, (h) => h > 6 && h <= 18);
    const a = (h) => (fige(T) ? null : (l.find((x) => x[0] === h)?.[1] ?? null));
    const o = [a(6), a(12), a(18), P.length >= 23 ? r1(P.reduce((x, y) => x + y, 0)) : null, V.length >= 11 && !fige(V) ? r1(Math.max(...V) * 3.6) : null];
    if (o.some((x) => x != null)) (obs[j] ??= {})[id] = o;
  }
  return { obs, stations };
}

// --- Prévisions ---
// Lecture par blocs de 64 Ko partagés entre stations voisines
class ParBlocs extends Distant {
  blocs = new Map();
  async count() { return (this.taille = await super.count()); }
  async getBytes(debut, taille) {
    const B = 65536, a = Math.floor(debut / B), b = Math.floor((debut + taille - 1) / B);
    const parts = await Promise.all(Array.from({ length: b - a + 1 }, (_, i) => {
      const k = a + i;
      if (!this.blocs.has(k)) this.blocs.set(k, super.getBytes(k * B, Math.min(B, this.taille - k * B)));
      return this.blocs.get(k);
    }));
    const out = new Uint8Array(taille);
    parts.forEach((p, i) => {
      const d0 = (a + i) * B, s = Math.max(debut, d0), e = Math.min(debut + taille, d0 + p.length);
      out.set(p.subarray(s - d0, e - d0), s - debut);
    });
    return out;
  }
}

async function lireRun(jeu, nom, j, points) {
  const dir = `/data_run/${jeu}/${j.replaceAll("-", "/")}/1200Z/`;
  const m = await requete(`https://openmeteo.s3.amazonaws.com${dir}meta.json`);
  if (!m.corps) return null;
  const temps = JSON.parse(new TextDecoder().decode(m.corps)).valid_times.map((x) => Date.parse(x));
  const cells = await Promise.all(points.map((p) => cellule(jeu, p)));
  try {
    return await avecFichier(`${dir}${nom}.om`, async (f) => {
      const n = f.dims[2], t = temps.slice(-n); // les cumuls n'ont pas d'instant initial
      const fin = Math.min(n, t.findLastIndex((x) => x <= Date.parse(j) + 90 * H) + 1);
      return Promise.all(cells.map(async (x) => x && { t, alt: x.alt, v: await f.lire([[x.cell[0], x.cell[0] + 1], [x.cell[1], x.cell[1] + 1], [0, fin]]) }));
    }, ParBlocs);
  } catch (e) {
    if (e.absent) return null;
    throw e;
  }
}

async function previsions(j, stations) {
  const ids = Object.keys(stations), points = ids.map((i) => stations[i]);
  const out = {};
  await Promise.all(Object.entries(CATALOGUE).map(async ([id, M]) => {
    const [T, P, V] = await Promise.all([
      lireRun(M.surface, "temperature_2m", j, points),
      lireRun(M.surface, "precipitation", j, points),
      M.rafales === null ? null : lireRun(M.rafales ?? M.surface, "wind_gusts_10m", j, points),
    ]);
    if (!T) return;
    out[id] = {};
    ids.forEach((s, k) => {
      if (!T[k]) return;
      const corr = T[k].alt == null ? 0 : (T[k].alt - points[k].alt) * 0.0065; // même correction d'altitude que meteo_prevision
      const v = HORIZONS.map((h) => {
        const d = Date.parse(cible(j, h));
        const a = (hh) => { const i = T[k].t.indexOf(d + hh * H); return i < 0 || i >= T[k].v.length ? null : r1(T[k].v[i] + corr); };
        const pas = (S, t0, t1) => { // valeurs des pas entièrement contenus dans ]t0, t1], ou null si la période n'est pas couverte
          const x = S?.[k], r = [];
          if (!x) return null;
          let couvert = 0;
          x.t.forEach((t, i) => {
            if (t <= t0 || t > t1 || i >= x.v.length || !Number.isFinite(x.v[i])) return;
            couvert += t - Math.max(t0, i ? x.t[i - 1] : t - (x.t[1] - x.t[0]));
            r.push(x.v[i]);
          });
          return couvert === t1 - t0 ? r : null;
        };
        const p = pas(P, d - 6 * H, d + 18 * H), g = pas(V, d + 6 * H, d + 18 * H);
        const x = [a(6), a(12), a(18), p && r1(p.reduce((y, z) => y + z, 0)), g && r1(Math.max(...g) * 3.6)];
        return x.some((y) => y != null) ? x : null;
      });
      if (v.some(Boolean)) out[id][s] = v;
    });
  }));
  return out;
}

const chemin = (d, j) => join(dossier, d, `${j}.json.gz`);
// Les mesures des derniers jours arrivent ou sont corrigées avec retard : on relit les 6 derniers jours
const aMesurer = jours.filter((j, i) => i >= jours.length - 6 || !existsSync(chemin("obs", j)));
const { obs, stations: vues } = await mesures(aMesurer);
for (const [j, o] of Object.entries(obs)) ecrire(`obs/${j}.json.gz`, o);
const fs = join(dossier, "stations.json");
const stations = { ...(existsSync(fs) ? JSON.parse(readFileSync(fs, "utf8")) : {}), ...vues };
ecrire("stations.json", stations);
console.log(`${Object.keys(obs).length} jours de mesures, ${Object.keys(stations).length} stations`);

for (const j of jours.filter((x) => !existsSync(chemin("prev", x)))) {
  const t = Date.now();
  try {
    const p = await previsions(j, stations);
    const manquants = Object.keys(CATALOGUE).filter((m) => !p[m]);
    // Un modèle en retard peut encore arriver le lendemain : on ne fige le jour qu'une fois complet ou vieux de 2 jours
    if (Object.keys(p).length && (!manquants.length || Date.parse(j) < auj - 2 * J)) ecrire(`prev/${j}.json.gz`, p);
    console.log(j, `${Object.keys(p).length} modèles`, `${Math.round((Date.now() - t) / 1000)} s`, manquants.length ? `sans ${manquants}` : "");
  } catch (e) {
    console.error(j, e.message); // repris au prochain passage
  }
}

const charger = (d) => Object.fromEntries(readdirSync(join(dossier, d)).map((f) => [f.slice(0, 10), JSON.parse(gunzipSync(readFileSync(join(dossier, d, f))))]));
ecrire("classement.json", classer(charger("prev"), charger("obs"), stations));
