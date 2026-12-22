// Où skier ce week-end : classe les massifs des Alpes du Nord, du Valais et du Val d'Aoste pour le samedi et le dimanche.
// L'avalanche écarte un massif (elle ne fait pas que baisser sa note) ; sans bulletin valable, pas de classement.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bulletin } from "./api.js";
import { MASSIFS } from "./massifs.js";
import { POINTS_MASSIFS, iso0, previsions, niveauMeteo } from "./meteo.js";
import { CATALOGUE, lireModele, ATTRIBUTION } from "./modeles.js";
import { neigeReelle } from "./neige.js";
import { VOISINS, bulletinsVoisins, neigeSuisse, SOURCES_VOISINS } from "./voisins.js";

// Minutes de voiture depuis Annecy (OSRM, 2026-12-22, sans trafic ni neige) jusqu'à un départ courant du massif
export const ROUTE_MIN = { 1: 94, 2: 41, 3: 76, 4: 38, 5: 81, 6: 118, 7: 83, 8: 142, 9: 97, 10: 102, 11: 142, 12: 132, 14: 108, 15: 150 };

const H = 3600e3;
const jourPlus = (j, n) => new Date(Date.parse(`${j}T12:00:00Z`) + n * 24 * H).toISOString().slice(0, 10);
export const jourParis = (t = Date.now()) => new Date(t).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });
// Heure murale de Paris -> instant (ms)
export function instantParis(jour, h) {
  const t = Date.parse(`${jour}T${String(h).padStart(2, "0")}:00:00Z`);
  const p = Date.parse(new Date(t).toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).replace(" ", "T") + "Z");
  return t - (p - t);
}
// Samedi et dimanche à venir (le week-end en cours si on est samedi ; le dimanche seul si on est dimanche)
export function weekEnd(aujourdhui) {
  const d = new Date(`${aujourdhui}T12:00:00Z`).getUTCDay();
  if (d === 0) return [aujourdhui];
  const sam = jourPlus(aujourdhui, 6 - d);
  return [sam, jourPlus(sam, 1)];
}
const moy = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const mediane = (a) => { const v = [...a].sort((x, y) => x - y), n = v.length >> 1; return v.length ? (v.length % 2 ? v[n] : (v[n - 1] + v[n]) / 2) : null; };

// --- Bulletin avalanche ---
// L'API Météo-France ressert parfois un bulletin plus ancien que celui déjà obtenu (vu le 2026-12-22), et refuse
// un jeton (401) quand une autre session vient d'en demander un : on garde le plus récent sur disque et on réessaie.
const DIR = join(tmpdir(), "bera-mcp-week-end");
export const plusRecent = (a, b) => (!a ? b : !b ? a : (b.date_bulletin || "") >= (a.date_bulletin || "") ? b : a);
async function bulletinSur(id) {
  const f = join(DIR, `${id}.json`);
  let garde = null, erreur;
  try { garde = JSON.parse(readFileSync(f, "utf8")); } catch { /* rien en réserve */ }
  for (let i = 0; i < 3; i++) {
    try {
      const b = plusRecent(garde, (await bulletin(id)).b);
      mkdirSync(DIR, { recursive: true });
      writeFileSync(f, JSON.stringify(b));
      return b;
    } catch (e) {
      erreur = e;
      if (e.pasDeBulletin) break;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  return garde || { erreur: erreur.message };
}
export const perime = (b, maintenant) => !b.validite || instantParis(b.validite.slice(0, 10), +b.validite.slice(11, 13)) < maintenant;

// --- Neige fraîche ---
// Le BERA date une chute de 24 h du matin où elle est mesurée : « 23 » = du 22 au matin au 23 au matin.
// Tranches de 24 h absentes du BERA : médiane des modèles, 1 cm par mm au-dessus de la limite pluie-neige.
async function tranchesModeles(points, jours) {
  const heures = jours.map((j) => { const fin = instantParis(j, 6) / 1000; return Array.from({ length: 24 }, (_, i) => fin - (23 - i) * 3600); });
  const parModele = await Promise.allSettled(Object.keys(CATALOGUE).map((id) => lireModele(id, points, heures.flat())));
  return points.map((p, i) => jours.map((_, k) => {
    const v = parModele.flatMap((r) => {
      const X = r.status === "fulfilled" && r.value.points[i];
      if (!X) return [];
      let s = 0;
      for (let a = k * 24; a < (k + 1) * 24; a++) {
        const pr = X.precipitation?.[a];
        if (pr == null) return []; // tranche incomplète : un cumul tronqué passerait pour du temps sec
        const N = (n) => Object.fromEntries([850, 800, 700, 600].map((l) => [l, X[`${n}_${l}hPa`]?.[a]]).filter(([, x]) => x != null));
        const z = iso0(N("temperature"), N("geopotential_height")) ?? X.freezing_level_height?.[a];
        if (z != null ? p.alt >= z - 300 : X.temperature_2m?.[a] < 1) s += pr;
      }
      return [s];
    });
    return v.length ? mediane(v) : null;
  }));
}
export function tranchesBera(b) {
  return Object.fromEntries((b?.neige_fraiche?.jours || []).filter((x) => x.mini_cm != null || x.maxi_cm != null)
    .map((x) => [x.date, moy([x.mini_cm, x.maxi_cm].filter((c) => c != null))]));
}

// --- Risque avalanche d'un jour ---
// Dans la portée du bulletin : le chiffre officiel. Au-delà : le dernier connu, relevé si beaucoup de neige
// est attendue ensuite, jamais abaissé, et toujours marqué « estimé ».
export function risqueJour(b, jour, neigeApres = 0, vent = 0) {
  if (!b) return { niveau: null };
  const j2 = b.risque_j2?.maxi && b.risque_j2.date ? { niveau: b.risque_j2.maxi, jour: b.risque_j2.date.slice(0, 10) } : null;
  const fin = b.validite.slice(0, 10);
  if (jour <= fin) return { niveau: b.risque.maxi };
  if (j2 && jour === j2.jour) return { niveau: j2.niveau };
  let n = j2?.niveau ?? b.risque.maxi;
  if (n == null) return { niveau: null };
  if (b.tendance?.hausse) n = Math.min(5, n + 1);
  if (neigeApres >= 50) n = Math.max(n, 4);
  else if (neigeApres >= 20 || (neigeApres >= 10 && vent >= 40)) n = Math.max(n, 3);
  return { niveau: n, estime: true, dernier: j2?.jour ?? fin };
}

// Motif d'exclusion avalanche, ou null
export function exclusionAvalanche(r, orientations) {
  const e = r.estime ? " (estimé)" : "";
  if (r.niveau >= 4) return `risque avalanche ${r.niveau}/5${e}`;
  if (r.niveau === 3 && orientations.length >= 7) return `risque avalanche 3/5${e} dans presque toutes les orientations`;
  return null;
}

// --- Note sur 10 d'un jour, avec le détail des points ---
export function noter({ fraiche_cm, sol_cm, meteo: m, risque, route_min }) {
  const pts = { depart: 5 };
  pts.neige_fraiche = Math.min(3, (fraiche_cm ?? 0) / 10);
  pts.enneigement = sol_cm == null ? 0 : sol_cm >= 100 ? 1 : sol_cm < 30 ? -2 : sol_cm < 60 ? -1 : 0;
  const v = m.vent_crete_kmh ?? 40; // vent inconnu : compté comme gênant
  pts.vent = v < 25 ? 1 : v < 40 ? 0 : -1.5;
  const z = m.iso0_m;
  pts.iso0 = z == null || z <= 2000 ? 0 : z <= 2500 ? -0.5 : z <= 3000 ? -1 : -2;
  pts.ciel = m.nuages_pct < 30 ? 1 : m.nuages_pct >= 85 ? -1.5 : 0;
  pts.pluie = m.precip_mm - m.neige_cm >= 1 ? -2 : m.neige_cm >= 2 ? -0.5 : 0;
  pts.avalanche = { 1: 1, 2: 0, 3: -2 }[risque.niveau] ?? 0;
  pts.route = route_min > 120 ? -1 : route_min > 90 ? -0.5 : 0;
  let note = Object.values(pts).reduce((a, x) => a + x, 0);
  if (risque.niveau === 3) note = Math.min(note, 6); // la poudreuse ne rattrape pas un risque marqué
  return { note: Math.round(Math.max(0, Math.min(10, note)) * 10) / 10, points: pts };
}

export async function classer({ aujourdhui = jourParis(), maintenant = Date.now(), ids = Object.keys(ROUTE_MIN).map(Number), voisins = VOISINS } = {}) {
  const jours = weekEnd(aujourdhui);
  const massifs = [...ids.map((id) => ({ ...MASSIFS.find((m) => m.id === id), ...POINTS_MASSIFS[id], id, route: ROUTE_MIN[id] })), ...voisins];
  const manques = [];
  const [bV, solCH, ...bF] = await Promise.all([
    voisins.length ? bulletinsVoisins() : {},
    voisins.length ? neigeSuisse().catch((e) => { manques.push(`neige au sol en Suisse : ${e.message}`); return {}; }) : {},
    ...ids.map(bulletinSur),
  ]);
  const beras = [...bF, ...voisins.map((v) => bV[v.id])];
  // Tranches de 24 h utiles : trois matins avant chaque jour, plus tout ce qui suit la portée du BERA
  const matins = [];
  for (let j = jourPlus(jours[0], -2) < aujourdhui ? jourPlus(jours[0], -2) : aujourdhui; j <= jours.at(-1); j = jourPlus(j, 1)) matins.push(j);
  const [met, tr] = await Promise.allSettled([previsions(massifs, jours, { modeles: Object.keys(CATALOGUE) }), tranchesModeles(massifs, matins)]);
  if (met.status === "rejected") throw new Error(`Prévision indisponible, pas de classement : ${met.reason.message}`);
  if (tr.status === "rejected") manques.push(`neige à venir : ${tr.reason.message}`);
  const ko = Object.keys(met.value.erreurs || {});
  if (ko.length) manques.push(`modèles météo indisponibles : ${ko.map((k) => CATALOGUE[k].nom).join(", ")}`);

  const lignes = massifs.map((m, i) => {
    let b = beras[i], motifBera = null;
    if (b.erreur) motifBera = b.erreur;
    else if (perime(b, maintenant)) motifBera = `dernier bulletin avalanche périmé (valable jusqu'au ${b.validite?.slice(0, 10)})`;
    else if (!b.risque.maxi) motifBera = "risque avalanche non chiffré";
    if (motifBera) b = null;
    const dB = tranchesBera(b), dM = Object.fromEntries(matins.map((j, k) => [j, tr.value?.[i][k] ?? null]));
    const tranche = (j) => dB[j] ?? dM[j];
    const orient = b?.orientations_critiques || [];
    const h2000 = b?.enneigement?.hauteurs?.find((x) => x.altitude === 2000);
    const sol_cm = h2000 ? Math.round((h2000.nord_cm + h2000.sud_cm) / 2) : solCH[m.id] ?? null;
    const js = jours.map((jour, k) => {
      const c = met.value.points[i].jours[k].consensus;
      const f = [-2, -1, 0].map((n) => tranche(jourPlus(jour, n)));
      const fraiche_cm = f.some((x) => x == null) ? null : Math.round(f.reduce((a, x) => a + x, 0));
      const base = { jour, fraiche_cm, sol_cm, modeles: c.modeles, meteo: c.mediane, etendue: c.etendue };
      if (!b) return { ...base, risque: { niveau: null }, exclu: motifBera };
      const portee = b.risque_j2?.maxi ? b.risque_j2.date?.slice(0, 10) : b.validite.slice(0, 10);
      const apres = matins.filter((j) => j > portee && j <= jour).reduce((a, j) => a + (tranche(j) ?? 0), 0) + (jour > portee ? c.mediane?.neige_cm ?? 0 : 0);
      const risque = risqueJour(b, jour, apres, c.mediane?.vent_crete_kmh);
      if (!c.modeles) return { ...base, risque, exclu: "pas de prévision météo" };
      const exclu = exclusionAvalanche(risque, orient) || (niveauMeteo(c.mediane) === "eleve" ? "mauvais temps (vent ou précipitations forts)" : null);
      return { ...base, risque, exclu, ...noter({ fraiche_cm, sol_cm, meteo: c.mediane, risque, route_min: m.route }) };
    });
    const ouverts = js.filter((x) => !x.exclu);
    const mieux = ouverts.length ? ouverts.reduce((a, x) => (x.note > a.note ? x : a)) : null;
    return { id: m.id, massif: m.nom, alt: m.alt, route_min: m.route, tunnel: m.tunnel, voisin: !!m.pays, sans_bera: motifBera, orientations: orient, seuil: b?.risque.altitude_seuil || null, risque_bas: b?.risque.niveau1 ?? null, situations: b?.situations_avalancheuses || [], jours: js, mieux };
  });
  const classes = lignes.filter((l) => l.mieux).sort((a, b) => b.mieux.note - a.mieux.note || a.route_min - b.route_min);
  // Chaussage relevé sur le terrain, pour les trois premiers massifs français
  await Promise.all(classes.filter((l) => !l.voisin).slice(0, 3).map(async (l) => {
    try {
      l.terrain = (await neigeReelle(l.id)).constats.find((c) => /chaussage/i.test(c)) || null;
    } catch (e) {
      manques.push(`neige réelle ${l.massif} : ${e.message}`);
    }
  }));
  return { aujourdhui, jours, classes, exclus: lignes.filter((l) => !l.mieux && !l.sans_bera), sans_bera: lignes.filter((l) => l.sans_bera), manques, source: `${voisins.length ? `${SOURCES_VOISINS} ; ` : ""}${ATTRIBUTION}` };
}

// --- mise en forme ---
const JJ = (j) => new Date(`${j}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const duree = (m) => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
const txtRisque = (r) => (r.niveau == null ? "?" : `${r.niveau}${r.estime ? "*" : ""}`);
export function prudence(l) {
  const n = Math.max(...l.jours.map((x) => x.risque.niveau ?? 0));
  if (n < 3) return "";
  return `prudence, pentes ${l.orientations.join(" ")}${l.seuil ? ` au-dessus de ${/^\d+$/.test(l.seuil) ? `${l.seuil} m` : `la ${l.seuil}`}` : ""}`;
}
// Raison courte : ce qui pèse le plus, en clair
export function raison(d) {
  const m = d.meteo, e = d.etendue || {}, v = m.vent_crete_kmh;
  const o = [];
  if (d.fraiche_cm >= 5) o.push(`${d.fraiche_cm} cm de neige fraîche`);
  else o.push(d.fraiche_cm == null ? "neige fraîche inconnue" : "pas de neige fraîche");
  o.push(m.nuages_pct < 30 ? "beau" : m.nuages_pct >= 85 ? "couvert" : "nuageux");
  if (m.neige_cm >= 2 || (e.neige_cm?.[1] ?? 0) >= 10) o.push(`neige dans la journée (${e.neige_cm.map(Math.round).join(" à ")} cm selon les modèles)`);
  if (m.precip_mm - m.neige_cm >= 1) o.push("pluie");
  o.push(v == null ? "vent inconnu" : v < 25 ? "vent faible" : v < 40 ? "vent modéré" : `vent fort (${v} km/h)`);
  if (m.iso0_m > 2500) o.push(`redoux (0 °C à ${m.iso0_m} m)`);
  return o.join(", ");
}
export function formatWeekEnd(r) {
  const L = [`# Où skier : ${r.jours.map(JJ).join(" et ")}`, ""];
  L.push(`| Rang | Massif | Note | Jour | Avalanche (${r.jours.map((j) => JJ(j).slice(0, 3)).join("/")}) | Raison | Route | Attention |`, "|---|---|---|---|---|---|---|---|");
  r.classes.forEach((l, i) => L.push(`| ${i + 1} | ${l.massif} | ${l.mieux.note} | ${JJ(l.mieux.jour)} | ${l.jours.map((x) => txtRisque(x.risque)).join("/")} | ${raison(l.mieux)}, ${l.mieux.sol_cm == null ? "neige au sol inconnue" : `${l.mieux.sol_cm} cm au sol vers 2000 m`} | ${duree(l.route_min)} | ${[prudence(l), l.tunnel && "tunnel du Mont-Blanc payant", ...l.jours.filter((x) => x.exclu).map((x) => `${JJ(x.jour)} écarté : ${x.exclu}`)].filter(Boolean).join(" ; ") || "-"} |`));
  const autre = r.classes.slice(0, 3).flatMap((l) => l.jours.filter((x) => x !== l.mieux && !x.exclu).map((x) => `- ${l.massif}, ${JJ(x.jour)} (${x.note}) : ${raison(x)}`));
  if (autre.length) L.push("", "L'autre jour, pour les trois premiers :", ...autre);
  if (r.exclus.length) L.push("", "Écartés :", ...r.exclus.map((l) => `- ${l.massif} : ${[...new Set(l.jours.map((x) => x.exclu))].join(" ; ")}`));
  if (r.sans_bera.length) L.push("", "Non classés (pas de bulletin avalanche valable) :", ...r.sans_bera.map((l) => `- ${l.massif} : ${l.sans_bera}`));
  const est = [...new Set(r.classes.concat(r.exclus).flatMap((l) => l.jours.filter((x) => x.risque.estime).map((x) => x.jour)))].sort();
  if (est.length) L.push("", `* Risque estimé : aucun bulletin avalanche ne couvre encore ${est.map(JJ).join(" et ")}`);
  const t = r.classes.filter((l) => l.terrain);
  if (t.length) L.push("", "Terrain :", ...t.map((l) => `- ${l.massif} : ${l.terrain}`));
  if (r.manques.length) L.push("", "Données manquantes :", ...r.manques.map((x) => `- ${x}`));
  L.push("", `Modèles météo : ${Math.min(...r.classes.concat(r.exclus, r.sans_bera).flatMap((l) => l.jours.map((x) => x.modeles)))} au minimum par massif. Sources : BERA Météo-France ; ${r.source}.`);
  return L.join("\n");
}
