// Quel modèle croire ? Écarts entre prévisions et mesures des stations, par modèle et par massif.
// Les données sont collectées chaque jour par scripts/fiabilite-collecte.mjs (GitHub Actions) sur la branche « donnees-fiabilite ».
import { CATALOGUE } from "./modeles.js";
import { MASSIFS, trouverMassif } from "./massifs.js";
import { POINTS_MASSIFS } from "./meteo.js";

export const HORIZONS = [1, 3];
export const cible = (j, h) => new Date(Date.parse(j) + h * 86400e3).toISOString().slice(0, 10);
const URL_CLASSEMENT = "https://raw.githubusercontent.com/stef74/mcp-cloud/donnees-fiabilite/classement.json";

// Part de chaque critère dans la note, et modèles de référence (présents partout et tous les jours)
const POIDS = { P: 0.4, T: 0.3, V: 0.3 };
const REF = ["ecmwf", "arpege", "ukmo", "gfs", "gem", "cma"];
const FENETRE = 120; // jours
const TIRAGES = 400;

const moy = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const med = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const km = (a, b) => 111 * Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180));

// Écarts d'une station un jour donné : { modèle: { T, P, V : [écart absolu, écart signé] } }, plus la référence
function ecarts(o, prev, id, k) {
  const val = {};
  for (const [m, st] of Object.entries(prev)) {
    const p = st[id]?.[k];
    if (!p || p[0] == null || p[1] == null || p[2] == null || p[3] == null) continue; // échéance incomplète
    val[m] = p;
  }
  const calc = (c, i) => {
    const e = {};
    for (const [m, p] of Object.entries(val)) {
      const d = i.filter((n) => o[n] != null && p[n] != null).map((n) => p[n] - o[n]);
      if (d.length === i.length) e[m] = [moy(d.map(Math.abs)), moy(d)];
    }
    if (!REF.every((m) => e[m])) return null; // comparaison sur les mêmes jours pour tous
    return { e, ref: moy(REF.map((m) => e[m][0])) };
  };
  const pluie = Object.values(val).map((p) => p[3]);
  // Pluviomètre bouché par la neige : 0 mm mesuré alors que la moitié des modèles prévoit plus de 10 mm
  const bouche = o[3] === 0 && pluie.length && med(pluie) > 10;
  return { T: calc("T", [0, 1, 2]), P: bouche ? null : calc("P", [3]), V: calc("V", [4]) };
}

// Cumuls par jour, pour un groupe de stations : S[critère][modèle][jour] = [somme |écart|, somme référence, somme écart signé, nombre]
function cumuls(table, ids, jours) {
  const S = { T: {}, P: {}, V: {} };
  jours.forEach((j, n) => {
    for (const id of ids) {
      const x = table[j]?.[id];
      if (!x) continue;
      for (const c of ["T", "P", "V"]) if (x[c]) for (const [m, [a, s]] of Object.entries(x[c].e)) {
        const l = ((S[c][m] ??= [])[n] ??= [0, 0, 0, 0]);
        l[0] += a; l[1] += x[c].ref; l[2] += s; l[3]++;
      }
    }
  });
  return S;
}

// Note = moyenne pondérée des (écart du modèle / écart moyen des modèles de référence, mêmes jours et stations).
// 1 = dans la moyenne, 0,8 = 20 % d'erreur en moins. indices : jours retenus (répétés dans les tirages).
function note(S, m, indices) {
  let n = 0, d = 0;
  for (const c in POIDS) {
    const l = S[c][m];
    if (!l) continue;
    let a = 0, r = 0;
    for (const i of indices) if (l[i]) { a += l[i][0]; r += l[i][1]; }
    if (r > 0) { n += (POIDS[c] * a) / r; d += POIDS[c]; }
  }
  return d ? n / d : null;
}

function hasard(graine) { // tirages reproductibles
  let s = graine;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

// Un modèle est « en tête » si l'avance du premier sur lui peut n'être due qu'au hasard des jours
// (tirages au sort par blocs de 4 jours, car deux jours voisins se ressemblent ; intervalle à 90 %).
export function noter(S, nj) {
  const tous = Array.from({ length: nj }, (_, i) => i);
  const min = Math.min(20, nj * 0.5);
  const couverture = (m) => (S.T[m] ?? []).filter(Boolean).length;
  const ms = Object.keys(S.T).filter((m) => couverture(m) >= min && S.P[m]);
  if (!ms.length) return [];
  // Un modèle archivé depuis moins longtemps n'a pas vécu les mêmes jours : on corrige sa note de l'écart moyen,
  // chez les modèles les mieux couverts, entre toute la période et ses jours à lui.
  const complet = Math.max(...ms.map(couverture)) * 0.9, longs = ms.filter((m) => couverture(m) >= complet);
  const ajustee = (m) => {
    const siens = tous.filter((i) => S.T[m][i]);
    const d = longs.includes(m) ? [] : longs.map((l) => note(S, l, tous) - note(S, l, siens));
    return note(S, m, tous) + (d.length ? moy(d) : 0);
  };
  const res = ms.map((m) => {
    const tot = (c, i) => (S[c][m] ?? []).reduce((a, l) => a + (l ? l[i] : 0), 0);
    const q = (c, i) => (tot(c, 3) ? Math.round((tot(c, i) / tot(c, 3)) * 10) / 10 : null);
    return { modele: m, note: ajustee(m), jours: couverture(m), T: q("T", 0), P: q("P", 0), V: q("V", 0), biais: { T: q("T", 2), P: q("P", 2), V: q("V", 2) } };
  }).sort((a, b) => a.note - b.note);
  const h = hasard(7), premier = res[0].modele, ecart = Object.fromEntries(ms.map((m) => [m, []]));
  for (let t = 0; t < TIRAGES; t++) {
    const idx = [];
    while (idx.length < nj) { const d = Math.floor(h() * nj); for (let k = 0; k < 4; k++) idx.push((d + k) % nj); }
    for (const m of ms) { // duel sur les seuls jours communs aux deux modèles
      const communs = idx.filter((i) => S.T[m][i] && S.T[premier][i]);
      const x = note(S, m, communs), n0 = note(S, premier, communs);
      if (x != null && n0 != null) ecart[m].push(x - n0);
    }
  }
  for (const r of res) {
    const v = ecart[r.modele].sort((a, b) => a - b);
    r.tete = r.modele === premier || !v.length || v[Math.floor(v.length * 0.05)] <= 0;
    r.note = Math.round(r.note * 1000) / 1000;
  }
  return res;
}

// Stations d'un massif : à moins de 20 km de son centre, 30 km s'il y en a moins de 3
export function stationsMassif(id, stations) {
  const p = POINTS_MASSIFS[id];
  if (!p) return [];
  const d = Object.entries(stations).map(([i, s]) => [i, km(p, s)]);
  const pres = d.filter(([, x]) => x <= 20).map(([i]) => i);
  return pres.length >= 3 ? pres : d.filter(([, x]) => x <= 30).map(([i]) => i);
}

export function tableEcarts(prev, obs, k) {
  const table = {};
  for (const [j, p] of Object.entries(prev)) {
    const o = obs[cible(j, HORIZONS[k])];
    if (!o) continue;
    table[j] = {};
    for (const id in o) table[j][id] = ecarts(o[id], p, id, k);
  }
  return table;
}

export function classer(prev, obs, stations) {
  const recents = Object.keys(prev).sort().slice(-FENETRE);
  prev = Object.fromEntries(recents.map((j) => [j, prev[j]]));
  const out = { maj: new Date().toISOString(), horizons: {} };
  HORIZONS.forEach((h, k) => {
    const table = tableEcarts(prev, obs, k), jours = Object.keys(table).sort();
    const utiles = Object.fromEntries(Object.entries(stations).filter(([i]) => jours.filter((j) => table[j][i]?.T || table[j][i]?.P || table[j][i]?.V).length >= jours.length / 3));
    const groupe = (ids) => ({ stations: ids.length, classement: noter(cumuls(table, ids, jours), jours.length) });
    const massifs = {}, parZone = {};
    for (const m of MASSIFS) {
      const ids = stationsMassif(m.id, utiles);
      ids.forEach((i) => (parZone[m.zone] ??= new Set()).add(i));
      if (ids.length) massifs[m.id] = { nom: m.nom, zone: m.zone, ...groupe(ids) };
    }
    const zones = Object.fromEntries(Object.entries(parZone).map(([z, s]) => [z, groupe([...s])]));
    out.horizons[h] = { du: jours[0], au: jours.at(-1), jours: jours.length, zones, massifs };
  });
  return out;
}

// --- Lecture pour l'outil MCP ---
let memo;
export async function classement(url = URL_CLASSEMENT) {
  if (memo && Date.now() - memo.t < 3600e3) return memo.c;
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (r.status === 404) throw new Error("Classement pas encore calculé : il apparaît après le premier passage quotidien (GitHub Actions, « Fiabilité des modèles »).");
  if (!r.ok) throw new Error(`Classement injoignable : HTTP ${r.status}`);
  memo = { t: Date.now(), c: await r.json() };
  return memo.c;
}

const nom = (m) => CATALOGUE[m]?.nom ?? m;
const fr = (x) => (x == null ? "–" : String(x).replace(".", ","));
const signe = (x) => (x == null ? "–" : `${x > 0 ? "+" : ""}${fr(x)}`);
// Un modèle sans rafales n'est noté que sur deux critères : il n'est pas proposé comme premier choix
// (sauf si aucune station du massif ne mesure le vent)
const complets = (l) => (l.some((r) => r.V != null) ? l.filter((r) => r.V != null) : l);

export function formatFiabilite(c, { massif, echeance = 1 } = {}) {
  const H = c.horizons[echeance];
  if (!H) throw new Error(`Échéance J+${echeance} absente : ${Object.keys(c.horizons).join(" ou ")}.`);
  const o = [`# Quel modèle croire ? Prévisions à J+${echeance}`, `${H.jours} jours comparés aux stations, du ${H.du} au ${H.au}. Calcul du ${c.maj.slice(0, 10)}.`];
  if (massif == null || massif === "") {
    o.push("", "| Zone ou massif | Stations | En tête (écart non significatif entre eux) |", "|---|---|---|");
    const ligne = (n, x) => o.push(`| ${n} | ${x.stations} | ${complets(x.classement).filter((r) => r.tete).slice(0, 5).map((r) => nom(r.modele)).join(", ") || "trop peu de mesures"} |`);
    for (const [z, x] of Object.entries(H.zones)) ligne(`**${z}**`, x);
    for (const m of Object.values(H.massifs)) ligne(m.nom, m);
  } else {
    const m = trouverMassif(massif), x = m && H.massifs[m.id];
    if (!m) throw new Error(`Massif inconnu : « ${massif} ».`);
    if (!x) throw new Error(`${m.nom} : aucune station utilisable à moins de 30 km.`);
    const z = H.zones[x.zone];
    o.push(`${m.nom} : ${x.stations} station(s) autour du massif.`, "", "| Modèle | Erreur (1 = moyenne) | Température | Précipitations 24 h | Rafales |", "|---|---|---|---|---|");
    for (const r of x.classement) o.push(`| ${r.tete ? "**" : ""}${nom(r.modele)}${r.tete ? "**" : ""} | ${fr(r.note.toFixed(2))} | ${fr(r.T)} °C (${signe(r.biais.T)}) | ${fr(r.P)} mm (${signe(r.biais.P)}) | ${fr(r.V)} km/h (${signe(r.biais.V)}) |`);
    o.push("", "En gras : le premier et ceux qu'on ne peut pas départager de lui. Entre parenthèses : tendance à prévoir trop (+) ou trop peu (−).");
    o.push(`Sur toute la zone (${z.stations} stations, plus solide) : ${complets(z.classement).slice(0, 4).map((r) => `${nom(r.modele)} ${fr(r.note.toFixed(2))}`).join(", ")}.`);
  }
  o.push("", "Limites : les pluviomètres captent mal la neige par vent fort, et l'altitude n'est corrigée que pour la température. Sources : Open-Meteo sur AWS (CC BY 4.0), Météo-France sur data.gouv.fr (Licence Ouverte).");
  return o.join("\n");
}
